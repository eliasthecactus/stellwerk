import { buildApp, shutdown, startScheduler } from './app.js';
import { config } from './config.js';

const app = await buildApp();
const stopScheduler = startScheduler(app);

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    app.log.info(`${signal} received, shutting down`);
    stopScheduler();
    try { await shutdown(app); } finally { process.exit(0); }
  });
}

try {
  await app.listen({ port: config.port, host: config.host });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
