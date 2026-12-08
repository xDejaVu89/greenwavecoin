import { Router, Request, Response } from 'express';
import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { fahVerificationDb } from '../models/fahVerification.db';
import { merkleTreeManager } from '../services/merkle.manager';
import { requireAdminKey } from '../middleware/auth';
import { fahRewardsEnabled, FAH_REWARDS_DISABLED_ERROR } from '../utils/flags';
import { normalizeWallet } from '../utils/wallet';

const router = Router();

interface FAHUser {
  name: string;
  score: number;
  wus: number;
  teams: any[]; // Array of team objects
}

interface FAHVerificationRequest {
  username: string;
  walletAddress: string;
}

router.post('/verify-workunit', async (req: Request, res: Response) => {
  if (!fahRewardsEnabled()) {
    return res.status(403).json({
      success: false,
      rewardsEnabled: false,
      error: FAH_REWARDS_DISABLED_ERROR,
    });
  }

  try {
    const { username, walletAddress }: FAHVerificationRequest = req.body;
    const wallet = normalizeWallet(walletAddress);

    if (!username || !wallet) {
      return res.status(400).json({
        success: false,
        error: 'Username and a valid Ethereum address are required'
      });
    }

    const fahApiUrl = `https://api.foldingathome.org/user/${encodeURIComponent(username)}`;

    console.log(`Fetching FAH stats for user: ${username}`);
    const response = await axios.get(fahApiUrl, {
      timeout: 10000,
      headers: {
        'User-Agent': 'FolkCompute/1.0'
      }
    });

    if (!response.data) {
      return res.status(404).json({
        success: false,
        error: 'User not found in Folding@Home database'
      });
    }

    const userData: FAHUser = response.data;
    const totalCredits = userData.score || 0;
    const workUnits = userData.wus || 0;

    const existingVerification = fahVerificationDb.findByWalletAndUsername(
      wallet,
      username
    );

    const lastClaimedCredits = existingVerification?.lastClaimedCredits || 0;
    let claimableCredits = totalCredits - lastClaimedCredits;
    
    // Cap rewards at 50 FLKC for testing (50,000 credits)
    const MAX_CLAIMABLE_CREDITS = 50000;
    if (claimableCredits > MAX_CLAIMABLE_CREDITS) {
      claimableCredits = MAX_CLAIMABLE_CREDITS;
    }
    
    const rewardAmount = (claimableCredits / 1000).toFixed(4);

    fahVerificationDb.save({
      id: existingVerification?.id || uuidv4(),
      walletAddress: wallet,
      fahUsername: userData.name,
      totalCredits,
      workUnits,
      lastClaimedCredits,
      rewardAmount,
      verified: true,
      createdAt: existingVerification?.createdAt || new Date(),
      updatedAt: new Date()
    });

    // Rebuild Merkle tree after new verification
    try {
      await merkleTreeManager.rebuild();
    } catch (rebuildError: any) {
      console.error('Merkle tree rebuild failed:', rebuildError.message);
      // Continue anyway - claiming might not work but verification is saved
    }

    console.log(`Verified FAH user ${username}: ${totalCredits} total credits, ${claimableCredits} claimable = ${rewardAmount} FLKC`);
    
    return res.json({
      success: true,
      rewardsEnabled: true,
      username: userData.name,
      totalCredits,
      workUnits,
      rewardAmount,
      lastUpdated: new Date().toISOString(),
      warning: 'ENABLE_FAH_REWARDS is on. This does not prove the wallet owner controls the Folding@home account.',
    });

  } catch (error: any) {
    console.error('FAH verification error:', error.message);

    if (error.response?.status === 404) {
      return res.status(404).json({
        success: false,
        error: 'Folding@Home username not found. Make sure you have completed at least one work unit.'
      });
    }

    return res.status(500).json({
      success: false,
      error: 'Failed to verify Folding@Home contributions'
    });
  }
});

router.get('/stats/:username', async (req: Request, res: Response) => {
  try {
    const { username } = req.params;

    if (!username) {
      return res.status(400).json({
        success: false,
        error: 'Username is required'
      });
    }

    const fahApiUrl = `https://api.foldingathome.org/user/${encodeURIComponent(username)}`;

    const response = await axios.get(fahApiUrl, {
      timeout: 10000,
      headers: {
        'User-Agent': 'FolkCompute/1.0'
      }
    });

    if (!response.data) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    const userData: FAHUser = response.data;

    return res.json({
      success: true,
      username: userData.name,
      totalCredits: userData.score || 0,
      workUnits: userData.wus || 0,
      teams: userData.teams || [],
      potentialReward: '0 FLKC',
      rewardsEnabled: fahRewardsEnabled(),
      note: 'Folding@home points are not an FLKC balance. Username-to-wallet crediting is off unless ENABLE_FAH_REWARDS=true.',
    });

  } catch (error: any) {
    console.error('FAH stats error:', error.message);

    if (error.response?.status === 404) {
      return res.status(404).json({
        success: false,
        error: 'Username not found'
      });
    }

    return res.status(500).json({
      success: false,
      error: 'Failed to fetch FAH stats'
    });
  }
});

router.get('/claims/:walletAddress', async (req: Request, res: Response) => {
  const { walletAddress } = req.params;
  if (!fahRewardsEnabled()) {
    return res.json({
      success: true,
      rewardsEnabled: false,
      walletAddress,
      totalPendingReward: '0 FLKC',
      claims: [],
      message: FAH_REWARDS_DISABLED_ERROR,
    });
  }

  try {

    if (!walletAddress) {
      return res.status(400).json({
        success: false,
        error: 'Wallet address is required'
      });
    }

    const pendingClaims = fahVerificationDb.getPendingClaims(walletAddress);

    const claimsWithDetails = pendingClaims.map(claim => {
      const claimableCredits = Math.min(
        claim.totalCredits - claim.lastClaimedCredits,
        50000 // Cap at 50 FLKC for testing
      );
      const claimableReward = (claimableCredits / 1000).toFixed(4);

      return {
        username: claim.fahUsername,
        totalCredits: claim.totalCredits,
        lastClaimedCredits: claim.lastClaimedCredits,
        claimableCredits,
        claimableReward: `${claimableReward} FLKC`,
        verified: claim.verified,
        lastUpdated: claim.updatedAt.toISOString()
      };
    });

    return res.json({
      success: true,
      walletAddress,
      totalPendingReward: claimsWithDetails.reduce((sum, claim) =>
        sum + parseFloat(claim.claimableReward), 0
      ).toFixed(4) + ' FLKC',
      claims: claimsWithDetails
    });

  } catch (error: any) {
    console.error('Get claims error:', error.message);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch pending claims'
    });
  }
});


/**
 * Get Merkle proof for claiming rewards
 * GET /api/fah/proof/:walletAddress/:fahUsername
 */
router.get('/proof/:walletAddress/:fahUsername', async (req: Request, res: Response) => {
  if (!fahRewardsEnabled()) {
    return res.status(403).json({
      success: false,
      rewardsEnabled: false,
      error: FAH_REWARDS_DISABLED_ERROR,
    });
  }

  try {
    const { walletAddress, fahUsername } = req.params;

    if (!walletAddress || !fahUsername) {
      return res.status(400).json({
        success: false,
        error: 'Wallet address and FAH username are required'
      });
    }

    // Get proof from merkle tree manager
    const result = await merkleTreeManager.getProof(walletAddress, fahUsername);

    if (!result.success) {
      return res.status(400).json(result);
    }

    return res.json({
      success: true,
      walletAddress,
      fahUsername,
      proof: result.proof,
      merkleRoot: result.root,
      index: result.index,
      amount: result.amount,
      claimableCredits: parseFloat(result.amount!) * 1000
    });

  } catch (error: any) {
    console.error('Get proof error:', error.message);
    return res.status(500).json({
      success: false,
      error: 'Failed to generate proof'
    });
  }
});

/**
 * Get current Merkle root
 * GET /api/fah/merkle-root
 */
router.get('/merkle-root', async (req: Request, res: Response) => {
  if (!fahRewardsEnabled()) {
    return res.json({
      success: true,
      rewardsEnabled: false,
      root: null,
      message: FAH_REWARDS_DISABLED_ERROR,
    });
  }

  try {
    const currentRoot = merkleTreeManager.getCurrentRoot();
    if (!currentRoot) {
      return res.json({
        success: true,
        rewardsEnabled: true,
        root: null,
        message: 'Tree has not been built. POST /api/fah/rebuild-tree with the admin API key.',
      });
    }

    return res.json({
      success: true,
      rewardsEnabled: true,
      root: currentRoot
    });
  } catch (error: any) {
    console.error('Get merkle root error:', error.message);
    return res.status(500).json({
      success: false,
      error: 'Failed to get merkle root'
    });
  }
});

/**
 * Rebuild Merkle tree (admin endpoint)
 * POST /api/fah/rebuild-tree
 */
router.post('/rebuild-tree', requireAdminKey, async (req: Request, res: Response) => {
  if (!fahRewardsEnabled()) {
    return res.status(403).json({
      success: false,
      rewardsEnabled: false,
      error: FAH_REWARDS_DISABLED_ERROR,
    });
  }

  try {
    const result = await merkleTreeManager.buildTree();
    
    return res.json({
      success: true,
      root: result.root,
      claimCount: result.claimCount,
      message: 'Merkle tree rebuilt successfully'
    });
  } catch (error: any) {
    console.error('Rebuild tree error:', error.message);
    return res.status(500).json({
      success: false,
      error: 'Failed to rebuild tree'
    });
  }
});

export default router;

