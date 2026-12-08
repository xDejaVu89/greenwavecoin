const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flkc-jest-'));
process.env.DB_PATH = path.join(dir, 'flkc.db');
process.env.FAH_DB_PATH = path.join(dir, 'fah.db');
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_MAX_REQUESTS = '100000';
