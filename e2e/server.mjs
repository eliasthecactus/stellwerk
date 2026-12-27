// Starts the built server for the browser tests. `playwright.config.ts` gives it its port, its administrator and the
// example data through the environment; the data folder is made here and thrown away when the server stops.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stellwerk-e2e-'));
process.env.DATA_DIR = dataDir;
process.on('exit', () => fs.rmSync(dataDir, { recursive: true, force: true }));

// The server stops on SIGINT and SIGTERM by itself and then ends the process, which runs the clean-up above.
await import('../server/dist/index.js');
