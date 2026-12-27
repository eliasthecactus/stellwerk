import { sourceInfo } from '../services/kpis.js';
import type { FastifyInstance } from 'fastify';
import { createSchedule, deleteSchedule, listSchedules, updateSchedule } from '../services/reportSchedules.js';
import { actorOf, authed, can, need, type AuthUser } from '../http.js';
import { getSettings } from '../services/settings.js';
import { sources, type Lang } from '../services/reportData.js';
import {
  cleanDefinition,
  cleanPeriod,
  cleanValues,
  createReport,
  createType,
  deleteReport,
  deleteType,
  draftField,
  duplicateType,
  getReport,
  getType,
  listReports,
  listTypes,
  previousOf,
  publishReport,
  reopenReport,
  resolve,
  updateReport,
  updateType,
} from '../services/reports.js';

const langOf = (user: AuthUser, wanted?: unknown): Lang =>
  wanted === 'de' || wanted === 'en'
    ? wanted
    : user.locale === 'de' || user.locale === 'en'
      ? user.locale
      : getSettings().general.locale;

export function registerReportRoutes(app: FastifyInstance): void {
  const read = ['reports.read', 'reports.write', 'reports.design'];

  app.get('/api/report-types', async (req) => {
    need(req, ...read);
    return listTypes();
  });
  app.get('/api/report-types/:id', async (req) => {
    need(req, ...read);
    return getType((req.params as any).id);
  });
  app.post('/api/report-types', async (req, reply) => {
    need(req, 'reports.design');
    reply.code(201);
    return createType(req.body || {}, actorOf(req));
  });
  app.patch('/api/report-types/:id', async (req) => {
    need(req, 'reports.design');
    return updateType((req.params as any).id, req.body || {}, actorOf(req));
  });
  app.post('/api/report-types/:id/duplicate', async (req, reply) => {
    need(req, 'reports.design');
    reply.code(201);
    return duplicateType((req.params as any).id, (req.body as any)?.name, actorOf(req));
  });
  app.delete('/api/report-types/:id', async (req) => {
    need(req, 'reports.design');
    deleteType((req.params as any).id, actorOf(req));
    return { ok: true };
  });

  /** What the editor offers to choose from: registers with fields, KPIs, frameworks, ready-made figures. */
  app.get('/api/report-sources', async (req) => {
    const user = need(req, 'reports.design', 'reports.write');
    const k = await sourceInfo();
    return {
      ...sources(user, langOf(user)),
      calc: { topdesk: k.topdesk, m365: k.m365, ops: k.ops, aggregates: k.aggregates, frequencies: [], presets: [] },
    };
  });

  /** Fills a layout that is not saved yet, so the editor can show real data while somebody designs. */
  app.post(
    '/api/report-types/preview',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req) => {
      const user = need(req, 'reports.design');
      const body = (req.body || {}) as any;
      const definition = cleanDefinition(body.definition);
      return {
        definition,
        data: await resolve(
          definition,
          cleanPeriod(body.period ?? {}),
          cleanValues(definition, body.values),
          langOf(user, body.language),
          user,
          String(body.title ?? '').slice(0, 200),
        ),
      };
    },
  );

  // Scheduled reports: drafts that appear by themselves when a period has ended.
  app.get('/api/report-schedules', async (req) => {
    need(req, ...read);
    return listSchedules();
  });
  app.post('/api/report-schedules', async (req, reply) => {
    need(req, 'reports.write');
    reply.code(201);
    return createSchedule(req.body || {}, actorOf(req));
  });
  app.patch('/api/report-schedules/:id', async (req) => {
    need(req, 'reports.write');
    return updateSchedule((req.params as any).id, req.body || {}, actorOf(req));
  });
  app.delete('/api/report-schedules/:id', async (req) => {
    need(req, 'reports.write');
    deleteSchedule((req.params as any).id, actorOf(req));
    return { ok: true };
  });

  app.get('/api/reports', async (req) => {
    const user = need(req, ...read);
    return { reports: listReports(), can: { write: can(user, 'reports.write'), design: can(user, 'reports.design') } };
  });
  app.post('/api/reports', async (req, reply) => {
    need(req, 'reports.write');
    reply.code(201);
    return createReport(req.body || {}, actorOf(req));
  });
  app.get('/api/reports/previous', async (req) => {
    need(req, ...read);
    const q = req.query as any;
    return { previous: previousOf(String(q.type ?? ''), q.before ? String(q.before) : undefined) };
  });
  app.get('/api/reports/:id', async (req) => {
    const user = need(req, ...read);
    const report = await getReport((req.params as any).id, user);
    return { ...report, can: { write: can(user, 'reports.write') } };
  });
  app.patch('/api/reports/:id', async (req) => {
    need(req, 'reports.write');
    return updateReport((req.params as any).id, req.body || {}, actorOf(req));
  });
  app.post('/api/reports/:id/publish', async (req) => {
    const user = need(req, 'reports.write');
    return publishReport((req.params as any).id, user, actorOf(req));
  });
  app.post('/api/reports/:id/draft', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const user = need(req, 'reports.write');
    return draftField((req.params as any).id, (req.body as any)?.field, user);
  });
  app.post('/api/reports/:id/reopen', async (req) => {
    need(req, 'reports.write');
    return reopenReport((req.params as any).id, actorOf(req));
  });
  app.delete('/api/reports/:id', async (req) => {
    authed(req);
    need(req, 'reports.write');
    deleteReport((req.params as any).id, actorOf(req));
    return { ok: true };
  });
}
