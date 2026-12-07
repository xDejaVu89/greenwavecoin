import { ethers } from 'ethers';

// FLKC Token ABI (minimal for balanceOf and approve)
export const FLKC_TOKEN_ABI = [
  'function balanceOf(address account) view returns (uint256)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)',
];

// RewardEscrowV2 ABI (minimal for claim)
export const REWARD_ESCROW_ABI = [
  'function claim(uint256 index, address account, uint256 amount, bytes32[] calldata merkleProof)',
  'function isClaimed(uint256 index) view returns (bool)',
  'function merkleRoots(uint256 epoch) view returns (bytes32)',
];

/**
 * FolkCompute is not deployed. Zero addresses mean "no FLKC contract".
 * Do not replace them with the retired GreenWaveCoin (LEGACY_GWC) addresses below.
 */
export const LEGACY_GWC_CONTRACTS = {
  // LEGACY_GWC Polygon Amoy token and escrow. Not FolkCompute.
  80002: {
    TOKEN: '0x6D938b4C48300A29905FBa272cCdC1207538865f',
    REWARD_ESCROW: '0x6a5e4DE78a5Be75c308fCb5833ECC35412511D86',
  },
};

// FolkCompute addresses. All zero until a real deployment exists.
export const CONTRACTS = {
  137: {
    FLKC_TOKEN: '0x0000000000000000000000000000000000000000',
    REWARD_ESCROW: '0x0000000000000000000000000000000000000000',
  },
  1: {
    FLKC_TOKEN: '0x0000000000000000000000000000000000000000',
    REWARD_ESCROW: '0x0000000000000000000000000000000000000000',
  },
  80001: {
    FLKC_TOKEN: '0x0000000000000000000000000000000000000000',
    REWARD_ESCROW: '0x0000000000000000000000000000000000000000',
  },
  80002: {
    FLKC_TOKEN: '0x0000000000000000000000000000000000000000',
    REWARD_ESCROW: '0x0000000000000000000000000000000000000000',
  },
};

export function getContracts(chainId: number) {
  return CONTRACTS[chainId as keyof typeof CONTRACTS] || null;
}

export async function getFLKCBalance(
  provider: ethers.providers.Web3Provider,
  address: string,
  chainId: number
): Promise<string> {
  const contracts = getContracts(chainId);
  if (!contracts || contracts.FLKC_TOKEN === '0x0000000000000000000000000000000000000000') {
    return '0';
  }

  const tokenContract = new ethers.Contract(
    contracts.FLKC_TOKEN,
    FLKC_TOKEN_ABI,
    provider
  );

  const balance = await tokenContract.balanceOf(address);
  return ethers.utils.formatEther(balance);
}

export async function claimRewards(
  signer: ethers.Signer,
  chainId: number,
  index: number,
  account: string,
  amount: string,
  proof: string[]
): Promise<ethers.ContractTransaction> {
  const contracts = getContracts(chainId);
  if (!contracts) {
    throw new Error('Contracts not deployed on this network');
  }

  const escrowContract = new ethers.Contract(
    contracts.REWARD_ESCROW,
    REWARD_ESCROW_ABI,
    signer
  );

  // Convert amount to wei
  const amountWei = ethers.utils.parseEther(amount);

  const tx = await escrowContract.claim(index, account, amountWei, proof);
  return tx;
}
