import request from 'supertest';
import axios from 'axios';
import { ethers } from 'ethers';
import app from '../src/index';
import { fahVerificationDb } from '../src/models/fahVerification.db';

const ADMIN = 'test-admin-key';
const WALLET = ethers.getAddress('0x' + '33'.repeat(20));

describe('Folding@home reward routes', () => {
  beforeEach(() => {
    process.env.ADMIN_API_KEY = ADMIN;
    delete process.env.ENABLE_FAH_REWARDS;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('does not credit a wallet when ENABLE_FAH_REWARDS is off', async () => {
    const spy = jest.spyOn(axios, 'get');
    const res = await request(app)
      .post('/api/fah/verify-workunit')
      .send({ username: 'alice', walletAddress: WALLET });

    expect(res.status).toBe(403);
    expect(res.body.rewardsEnabled).toBe(false);
    expect(res.body.error).toMatch(/ENABLE_FAH_REWARDS/);
    expect(res.body.error).toMatch(/BOINC/);
    expect(spy).not.toHaveBeenCalled();
    expect(fahVerificationDb.count()).toBe(0);
  });

  it('requires the admin key to rebuild the tree and still refuses while the flag is off', async () => {
    const missing = await request(app).post('/api/fah/rebuild-tree').send({});
    expect(missing.status).toBe(401);

    const disabled = await request(app)
      .post('/api/fah/rebuild-tree')
      .set('X-API-Key', ADMIN)
      .send({});
    expect(disabled.status).toBe(403);
    expect(disabled.body.error).toMatch(/ENABLE_FAH_REWARDS/);

    const proof = await request(app).get(`/api/fah/proof/${WALLET}/alice`);
    expect(proof.status).toBe(403);

    const claims = await request(app).get(`/api/fah/claims/${WALLET}`);
    expect(claims.status).toBe(200);
    expect(claims.body.claims).toEqual([]);
    expect(claims.body.totalPendingReward).toBe('0 FLKC');
  });

  it('credits only after ENABLE_FAH_REWARDS=true and still requires admin to rebuild', async () => {
    process.env.ENABLE_FAH_REWARDS = 'true';
    jest.spyOn(axios, 'get').mockResolvedValue({
      data: { name: 'alice', score: 5000, wus: 2, teams: [] },
    } as never);

    const credited = await request(app)
      .post('/api/fah/verify-workunit')
      .send({ username: 'alice', walletAddress: WALLET.toLowerCase() });
    expect(credited.status).toBe(200);
    expect(credited.body.success).toBe(true);
    expect(credited.body.warning).toMatch(/does not prove/);
    expect(fahVerificationDb.count()).toBe(1);
    const saved = fahVerificationDb.findByWalletAndUsername(WALLET, 'alice');
    expect(saved?.walletAddress).toBe(WALLET);

    const openRebuild = await request(app).post('/api/fah/rebuild-tree').send({});
    expect(openRebuild.status).toBe(401);

    const rebuilt = await request(app)
      .post('/api/fah/rebuild-tree')
      .set('Authorization', `Bearer ${ADMIN}`)
      .send({});
    expect(rebuilt.status).toBe(200);
    expect(rebuilt.body.success).toBe(true);
    expect(rebuilt.body.claimCount).toBe(1);
  });
});
