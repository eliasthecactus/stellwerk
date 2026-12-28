// A staged restore is applied before the configuration reads the secret key and before the database opens.
import { applyPendingRestore } from './restore-boot.js';

applyPendingRestore();

const { buildApp, shutdown, startScheduler } = await import('./app.js');
const { config } = await import('./config.js');
const { setRestartHandler } = await import('./services/backup.js');

const app = await buildApp();
const stopScheduler = startScheduler(app);

let closing = false;
const stop = async (reason: string, code: number) => {
  if (closing) return;
  closing = true;
  app.log.info(`${reason}, shutting down`);
  stopScheduler();
  try {
    await shutdown(app);
  } finally {
    process.exit(code);
  }
};
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void stop(`${signal} received`, 0));
// After a restore is staged the process ends. The container's restart policy starts it again, and the start applies it.
// A non-zero code makes "on-failure" policies restart it too.
setRestartHandler(() => void stop('Restore staged', 75));

try {
  await app.listen({ port: config.port, host: config.host });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
