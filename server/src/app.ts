import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { db, migrate, one, run } from './db.js';
import { HttpError } from './http.js';
import { ensureAdmin, registerAuth } from './auth.js';
import { registerRecordRoutes } from './routes/records.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerWorkflowRoutes } from './routes/workflows.js';
import { registerFormRoutes } from './routes/forms.js';
import { registerScimRoutes } from './routes/scim.js';
import { registerIntegrationRoutes } from './routes/integrations.js';
import { registerIsmsRoutes } from './routes/isms.js';
import { registerReportRoutes } from './routes/reports.js';
import { loadCustom } from './services/customize.js';
import { expireEvidence, initAssurance, testReminders } from './services/assurance.js';
import { acknowledgementHousekeeping, initAcknowledgements } from './services/acknowledgements.js';
import { initNotifications } from './services/notifications.js';
import { runDueKpis } from './services/kpis.js';
import { registerMcp } from './mcp.js';
import { buildOpenApi } from './openapi.js';
import { applyCertificates } from './services/certificates.js';
import { finishRestore, runDueBackups } from './services/backup.js';
import { loadServerCertificate, startCertificateRenewal } from './services/tls.js';
import { seed, seedDemo } from './seed.js';
import { initWorkflows, runDateTriggers } from './services/workflows.js';
import { setEventErrorHandler, settle } from './services/events.js';
import { processOutbox } from './services/mail.js';

let workflowsReady = false;

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  // Always HTTPS: a mounted certificate, an own one from the settings, or a self-signed one made here.
  const https = await loadServerCertificate();
  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.logLevel, redact: ['req.headers.authorization', 'req.headers.cookie'] },
    trustProxy: config.trustProxy,
    bodyLimit: 2 * 1024 * 1024,
    https,
  } as any) as unknown as FastifyInstance;

  migrate();
  finishRestore();
  applyCertificates();
  const stopRenewal = startCertificateRenewal(app.server, app.log);
  app.addHook('onClose', async () => stopRenewal());
  loadCustom();
  seed();
  ensureAdmin(app.log);
  seedDemo();
  if (!workflowsReady) { initWorkflows(); workflowsReady = true; }
  initAssurance();
  initAcknowledgements();
  initNotifications();
  setEventErrorHandler((err) => app.log.error({ err }, 'Event handler failed'));

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
    hsts: config.cookieSecure,
    crossOriginEmbedderPolicy: false,
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(multipart, { limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 } });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message, details: err.details });
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: `The file is larger than ${config.maxUploadMb} MB` });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    req.log.error({ err }, 'Unhandled error');
    return reply.code(500).send({ error: 'Something went wrong on the server' });
  });

  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async () => {
    one('SELECT 1');
    return { status: 'ready', version: config.version };
  });

  registerAuth(app);
  registerRecordRoutes(app);
  registerAdminRoutes(app);
  registerWorkflowRoutes(app);
  registerFormRoutes(app);
  registerScimRoutes(app);
  registerIntegrationRoutes(app);
  registerIsmsRoutes(app);
  registerReportRoutes(app);
  registerMcp(app);

  const spec = buildOpenApi();
  // Registers added in the interface show up here at once. The interactive page is rebuilt when the server starts.
  app.get('/api/openapi.json', async () => buildOpenApi());
  await app.register(swagger, { mode: 'static', specification: { document: spec as any } });
  await app.register(swaggerUi, { routePrefix: '/api/docs', uiConfig: { docExpansion: 'list', deepLinking: true, persistAuthorization: true }, staticCSP: true });

  // The built frontend is served by the same process. Unknown paths fall back to the single-page app.
  const hasWeb = fs.existsSync(path.join(config.webDir, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: config.webDir, wildcard: false,
      setHeaders(res, file) {
        res.header('cache-control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    const url = req.url.split('?')[0];
    if (req.method !== 'GET' || /^\/(api|scim|mcp|assets)(\/|$)/.test(url) || !hasWeb) return reply.code(404).send({ error: 'Not found' });
    return reply.header('cache-control', 'no-cache').type('text/html').send(fs.readFileSync(path.join(config.webDir, 'index.html')));
  });

  return app;
}

/** Background work: mail delivery, date-based workflow triggers and housekeeping. */
export function startScheduler(app: FastifyInstance): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await processOutbox();
      expireEvidence();
      testReminders();
      await runDateTriggers();
      acknowledgementHousekeeping();
      await runDueKpis();
      run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString());
    } catch (err) {
      app.log.error({ err }, 'Scheduler tick failed');
    } finally {
      busy = false;
    }
  };
  const fast = setInterval(() => { void processOutbox().catch((err) => app.log.error({ err })); }, 15_000);
  const slow = setInterval(tick, 5 * 60_000);
  const backups = setInterval(() => { void runDueBackups().catch((err) => app.log.error({ err }, 'Backup schedule failed')); }, 60_000);
  setTimeout(tick, 5_000).unref();
  return () => { clearInterval(fast); clearInterval(slow); clearInterval(backups); };
}

export async function shutdown(app: FastifyInstance): Promise<void> {
  await app.close();
  await settle();
  db.close();
}
