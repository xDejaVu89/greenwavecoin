import { db } from '../src/db/database';
import '../src/services/reward.service';
import { fahVerificationDb } from '../src/models/fahVerification.db';

beforeEach(() => {
  delete process.env.ENABLE_SELF_REPORTED_REWARDS;
  delete process.env.ENABLE_FAH_REWARDS;
  delete process.env.FLKC_PER_TASK;
  delete process.env.FLKC_ACCURACY_MULTIPLIER;
  db.exec(`
    DELETE FROM reward_claims;
    DELETE FROM reward_epochs;
    DELETE FROM results;
    DELETE FROM tasks;
  `);
  fahVerificationDb.clearAll();
});
