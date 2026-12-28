// Starts the built server for the browser tests. `playwright.config.ts` gives it its port, its administrator and the
// example data through the environment; the data folder is made here and thrown away when the server stops.
import { scryptSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stellwerk-e2e-'));
process.env.DATA_DIR = dataDir;
process.on('exit', () => fs.rmSync(dataDir, { recursive: true, force: true }));

// The server signs the personal links it mails with its key. The tests send no mail and work such a link out
// themselves (`personalToken` in `helpers.ts`), so the key is derived from the password of the run, here and there.
// Started by hand without that password, the server makes a key of its own as usual.
if (process.env.ADMIN_PASSWORD) {
  process.env.SECRET_KEY = scryptSync(process.env.ADMIN_PASSWORD, 'stellwerk e2e key', 32).toString('hex');
}

// The server stops on SIGINT and SIGTERM by itself and then ends the process, which runs the clean-up above.
await import('../server/dist/index.js');
