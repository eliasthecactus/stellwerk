import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import swagger, { type StaticDocumentSpec } from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { db, migrate, one, run } from './db.js';
import { HttpError, decodedPath } from './http.js';
import { schemaError, validatorCompiler } from './validation.js';
import { everybody, type RouteEntry } from './schemas.js';
import { ensureAdmin, registerAuth } from './auth.js';
import { registerRecordRoutes } from './routes/records.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerWorkflowRoutes } from './routes/workflows.js';
import { registerFormRoutes } from './routes/forms.js';
import { registerScimRoutes } from './routes/scim.js';
import { registerIntegrationRoutes } from './routes/integrations.js';
import { registerContextRoutes } from './routes/context.js';
import { registerCampaignRoutes } from './routes/campaigns.js';
import { registerVulnerabilityRoutes } from './routes/vulnerabilities.js';
import { registerDocumentRoutes } from './routes/documents.js';
import { registerTemplateRoutes } from './routes/templates.js';
import { registerIsmsRoutes } from './routes/isms.js';
import { registerReportRoutes } from './routes/reports.js';
import { registerExtraRoutes } from './routes/extras.js';
import { sendDigests, sendReminders } from './services/reminders.js';
import { loadCustom } from './services/customize.js';
import { productName } from './services/settings.js';
import { expireEvidence, initAssurance, testReminders } from './services/assurance.js';
import { refreshStaleRefs } from './services/integrations.js';
import { expireExceptions, initExceptions } from './services/exceptions.js';
import { initRiskMethod } from './services/riskMethod.js';
import { initProtection } from './services/protection.js';
import { continuityHousekeeping, initContinuity } from './services/continuity.js';
import { campaignHousekeeping } from './services/campaigns.js';
import './services/training.js';
import { initAccessReviews, startDueReviews } from './services/accessReviews.js';
import { initVulnerabilities, vulnerabilityHousekeeping } from './services/vulnerabilities.js';
import { shadowedBuiltins } from './modules.js';
import { acknowledgementHousekeeping } from './services/acknowledgements.js';
import { initNotifications } from './services/notifications.js';
import { initRecurrence } from './services/recurrence.js';
import { initSupplierCycle, startReassessments } from './services/supplierCycle.js';
import { initAssetReviews, startAssetReviews } from './services/assetReviews.js';
import { pruneNotifications } from './services/inbox.js';
import { runDueReports } from './services/reportSchedules.js';
import { runDueKpis } from './services/kpis.js';
import { registerMcp } from './mcp.js';
import { registerAccess, registerAccessRoutes, trustsProxy } from './access.js';
import { buildOpenApi } from './openapi.js';
import { applyCertificates } from './services/certificates.js';
import { finishRestore, runDueBackups } from './services/backup.js';
import { loadServerCertificate, startCertificateRenewal } from './services/tls.js';
import { seed, seedDemo } from './seed.js';
import { initWorkflows, runDateTriggers } from './services/workflows.js';
import { setEventErrorHandler, settle } from './services/events.js';
import { processOutbox } from './services/mail.js';

declare module 'fastify' {
  interface FastifyInstance {
    routeList: RouteEntry[];
  }
}

let workflowsReady = false;

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  // Always HTTPS: a mounted certificate, an own one from the settings, or a self-signed one made here.
  const https = await loadServerCertificate();
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : { level: config.logLevel, redact: ['req.headers.authorization', 'req.headers.cookie'] },
    // Forwarding headers count from the proxies named under Settings, Access. Without any, TRUST_PROXY decides.
    trustProxy: trustsProxy,
    bodyLimit: 2 * 1024 * 1024,
    // A parameter given twice counts once, with its last value. No route takes lists, and all of them expect text.
    routerOptions: { querystringParser: (s: string) => Object.fromEntries(new URLSearchParams(s)) },
    // A request that does not fit the schema of its route is refused in the words of the hand-written checks.
    schemaErrorFormatter: schemaError,
    https,
  }).withTypeProvider<TypeBoxTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);

  // Every route that gets registered, so the API description can be checked for completeness. A route with a schema
  // is described from it.
  const routes: RouteEntry[] = [];
  app.addHook('onRoute', (r) => {
    for (const method of [r.method].flat()) routes.push({ method, url: r.url, schema: r.schema });
  });
  app.decorate('routeList', routes);

  migrate();
  finishRestore();
  applyCertificates();
  const stopRenewal = startCertificateRenewal(app.server, app.log);
  app.addHook('onClose', async () => stopRenewal());
  loadCustom();
  if (shadowedBuiltins.length)
    app.log.warn(
      `Registers made in the interface stand in for the built-in registers ${shadowedBuiltins.join(', ')} (same key or prefix). The built-in ones are left out.`,
    );
  seed();
  ensureAdmin(app.log);
  seedDemo();
  if (!workflowsReady) {
    initWorkflows();
    workflowsReady = true;
  }
  initAssurance();
  initRiskMethod();
  initProtection();
  initContinuity();
  initAccessReviews();
  initExceptions();
  initVulnerabilities();
  initNotifications();
  initRecurrence();
  initSupplierCycle();
  initAssetReviews();
  setEventErrorHandler((err) => app.log.error({ err }, 'Event handler failed'));

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
    hsts: config.cookieSecure,
    crossOriginEmbedderPolicy: false,
  });
  // Before sign-in and everything else: a network that may not reach an area gets no further.
  registerAccess(app);
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(multipart, { limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 } });

  // Anything can be thrown: an answer of ours, an error of Fastify with its code and status, or any other error.
  app.setErrorHandler((err: HttpError | Partial<FastifyError>, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message, details: err.details });
    if (err.code === 'FST_REQ_FILE_TOO_LARGE')
      return reply.code(413).send({ error: `The file is larger than ${config.maxUploadMb} MB` });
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
  registerExtraRoutes(app);
  registerContextRoutes(app);
  registerCampaignRoutes(app);
  registerVulnerabilityRoutes(app);
  registerDocumentRoutes(app);
  registerTemplateRoutes(app);
  registerMcp(app);
  registerAccessRoutes(app);

  // The description is built for every request, so registers added in the interface show up at once.
  const description = { summary: 'This description, with the registers as they are now', security: everybody };
  app.get('/api/openapi.json', { schema: description }, async () => buildOpenApi(routes));
  // Its types know a document given like this only up to OpenAPI 3.0. It hands on any, and ours is 3.1.
  const document = buildOpenApi(routes) as unknown as StaticDocumentSpec['document'];
  await app.register(swagger, { mode: 'static', specification: { document } });
  await app.register(swaggerUi, {
    routePrefix: '/api/docs',
    staticCSP: true,
    // The bar with the address field is of no use here: there is one description, this one.
    theme: {
      title: `${productName()} API reference`,
      css: [{ filename: 'stellwerk.css', content: '.swagger-ui .topbar { display: none }' }],
    },
    transformSpecification: () => buildOpenApi(routes),
    transformSpecificationClone: false,
    uiConfig: {
      docExpansion: 'none',
      deepLinking: true,
      persistAuthorization: true,
      filter: true,
      tryItOutEnabled: true,
      displayRequestDuration: true,
      defaultModelsExpandDepth: 0,
      // Someone signed in to the web app can try calls with that session. Writes then need this header (see auth.ts).
      // The page hands over a request of its own making, whose headers are a plain object, not the browser's `Headers`.
      requestInterceptor: (request) => {
        (request.headers as unknown as Record<string, string>)['X-Requested-With'] = 'swagger';
        return request;
      },
    },
  });

  // The built frontend is served by the same process. Unknown paths fall back to the single-page app.
  const hasWeb = fs.existsSync(path.join(config.webDir, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: config.webDir,
      wildcard: false,
      // The web build leaves a Brotli and a gzip copy next to each text file (web/scripts/precompress.mjs). The one the
      // browser accepts is sent, and every answer says `vary: accept-encoding`. The copies have no address of their
      // own. Nothing else is compressed: an answer of the API can hold a record next to text somebody else chose, and
      // its compressed length would tell an observer of the connection when the two agree. The one exception is an
      // answer sent with `sendShared` (http.ts), which says when that is safe.
      preCompressed: true,
      globIgnore: ['**/*.br', '**/*.gz'],
      setHeaders(res, file) {
        res.header(
          'cache-control',
          file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    const url = decodedPath(req.url);
    if (req.method !== 'GET' || /^\/(api|scim|mcp|assets)(\/|$)/.test(url) || !hasWeb)
      return reply.code(404).send({ error: 'Not found' });
    // Sent like `/` itself: compressed when the browser accepts it, and with `cache-control: no-cache` from above.
    return reply.sendFile('index.html');
  });

  return app;
}

type Job = [name: string, run: () => unknown];

/** Runs the jobs one after the other. A job that fails is reported and does not keep the others from running. */
export async function runJobs(jobs: Job[], onError: (err: unknown, job: string) => void): Promise<void> {
  for (const [name, job] of jobs) {
    try {
      await job();
    } catch (err) {
      onError(err, name);
    }
  }
}

export const JOBS: Job[] = [
  ['mail', processOutbox],
  ['evidence', expireEvidence],
  ['exceptions', expireExceptions],
  ['control tests', testReminders],
  ['continuity', continuityHousekeeping],
  ['date triggers', runDateTriggers],
  ['acknowledgements', acknowledgementHousekeeping],
  ['campaigns', campaignHousekeeping],
  ['access reviews', startDueReviews],
  ['vulnerabilities', () => vulnerabilityHousekeeping()],
  ['KPIs', () => runDueKpis()],
  ['reminders', () => sendReminders()],
  ['digests', () => sendDigests()],
  ['notifications', () => pruneNotifications()],
  ['reports', () => runDueReports()],
  ['reassessments', () => startReassessments()],
  ['asset reviews', () => startAssetReviews()],
  ['references', () => refreshStaleRefs()],
  ['sessions', () => run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString())],
];

/** Background work: mail delivery, date-based workflow triggers and housekeeping. */
export function startScheduler(app: FastifyInstance): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await runJobs(JOBS, (err, job) => app.log.error({ err, job }, 'Background job failed'));
    } finally {
      busy = false;
    }
  };
  const fast = setInterval(() => {
    void processOutbox().catch((err) => app.log.error({ err }));
  }, 15_000);
  const slow = setInterval(() => {
    void tick();
  }, 5 * 60_000);
  const backups = setInterval(() => {
    void runDueBackups().catch((err) => app.log.error({ err }, 'Backup schedule failed'));
  }, 60_000);
  setTimeout(() => {
    void tick();
  }, 5_000).unref();
  return () => {
    clearInterval(fast);
    clearInterval(slow);
    clearInterval(backups);
  };
}

export async function shutdown(app: FastifyInstance): Promise<void> {
  await app.close();
  await settle();
  db.close();
}
