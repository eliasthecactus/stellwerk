import { randomUUID } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
import { ADMIN } from './e2e/helpers';

// The browser tests run against the built application (`npm run build`), started by `e2e/server.mjs` on a port of
// its own with the example data. Nothing of a running installation is touched.
const port = Number(process.env.E2E_PORT || 8491);
const baseURL = `https://localhost:${port}`;

// The administrator gets a password made for this run. This file is read first by the process that starts the server
// and then by each process that runs tests. Those are started from the first one and find the value already set.
process.env.E2E_ADMIN_PASSWORD ||= randomUUID();

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'e2e/results',
  // One server and one database for all tests: they run one after the other, so that a test which changes the
  // language or a record does not get in the way of another. Sign-in is limited to ten attempts in five minutes.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  use: {
    baseURL,
    // The server speaks HTTPS with a certificate it makes for itself.
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    locale: 'en-GB',
    timezoneId: 'Europe/Zurich',
  },
  webServer: {
    command: 'node e2e/server.mjs',
    url: `${baseURL}/readyz`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    timeout: 60_000,
    // Asked to stop, the server closes its database and the start script removes the data folder.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      PORT: String(port),
      HOST: '127.0.0.1',
      BASE_URL: baseURL,
      ADMIN_EMAIL: ADMIN.email,
      ADMIN_PASSWORD: ADMIN.password,
      SEED_DEMO: 'true',
      LOG_LEVEL: 'warn',
    },
  },
  projects: [
    // Signs in once and keeps the sessions for the browsers below.
    { name: 'setup', testMatch: /.*\.setup\.ts/ },
    {
      name: 'chromium',
      // `E2E_CHANNEL=chrome` uses the Chrome that is installed instead of the Chromium that Playwright downloads.
      use: { ...devices['Desktop Chrome'], channel: process.env.E2E_CHANNEL || undefined },
      dependencies: ['setup'],
    },
    // The engine of Safari. A person picked in a form field was removed again there only (0.37.2).
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, dependencies: ['setup'] },
  ],
});
