import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Every test file gets its own empty data directory and database.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'stellwerk-test-'));
process.env.ADMIN_EMAIL = 'admin@test.example';
process.env.ADMIN_PASSWORD = 'correct-horse-battery';
process.env.BASE_URL = 'http://isms.test';
process.env.WEB_DIR = path.join(process.env.DATA_DIR, 'no-web');
