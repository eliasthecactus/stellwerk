import { applyProposal, chat, discardProposal } from '../services/assistant.js';
import { currentVersion } from '../services/documents.js';
import type { FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import fs from 'node:fs';
import path from 'node:path';
import { buildEvidencePackage } from '../services/evidencePackage.js';
import { actorOf, authed, badRequest, can, forbidden, need, type AuthUser } from '../http.js';
import { one } from '../db.js';
import { getSettings } from '../services/settings.js';
import { readable } from './records.js';
import { recordContext } from './integrations.js';
import { createRegister, customView, deleteRegister, updateRegister } from '../services/customize.js';
import { assuranceSummary, evidenceOf, recordEvidenceWith } from '../services/assurance.js';
import { evidenceReuse } from '../services/evidenceReuse.js';
import {
  applySuggestions,
  assessRequirement,
  createFramework,
  deleteFramework,
  frameworkCsv,
  getFramework,
  listFrameworks,
  requirementIndex,
  requirementsOfControl,
  setControlRequirements,
  setRequirementControls,
  takeSnapshot,
  updateFramework,
  carryOver,
  compareFrameworks,
} from '../services/frameworks.js';
import {
  campaignCsv,
  campaignDetail,
  closeCampaign,
  createCampaign,
  extendCampaign,
  getVersion,
  listCampaigns,
  mine,
  mineConfirm,
  mineView,
  publicConfirm,
  publicView,
  remind,
  removeRecipient,
  versionsOf,
} from '../services/acknowledgements.js';
import {
  addValue,
  cleanDefinition,
  createKpi,
  deleteKpi,
  deleteValue,
  evaluate,
  getKpi,
  listKpis,
  runKpi,
  sourceInfo,
  topdeskTemplateList,
  updateKpi,
} from '../services/kpis.js';
import { checkAll, checkRecord } from '../services/checks.js';
import { review } from '../services/knowledge.js';
import { audit } from '../services/audit.js';
import { TokenParams, everybody, type App } from '../schemas.js';

const localeOf = (user: AuthUser): 'en' | 'de' =>
  user.locale === 'de' || user.locale === 'en' ? user.locale : getSettings().general.locale;
const meta = (req: FastifyRequest) => ({ ip: req.ip, userAgent: String(req.headers['user-agent'] || '') });
const csv = (reply: any, name: string, body: string) => {
  reply
    .header('content-type', 'text/csv; charset=utf-8')
    .header('content-disposition', `attachment; filename="${name}.csv"`);
  return body;
};

// Through a personal link. Name and tick are asked for in the words of the page, so they are plain here.
const Confirmation = Type.Object({
  name: Type.String({ description: 'Full name of the person who confirms' }),
  confirm: Type.Boolean({ description: 'Must be true: the person says they read and understood the document' }),
});

export function registerIsmsRoutes(app: App): void {
  // ----- registers and fields -----
  app.get('/api/admin/registers', async (req) => {
    need(req, 'admin.settings');
    return customView();
  });
  app.post('/api/admin/registers', async (req, reply) => {
    need(req, 'admin.settings');
    reply.code(201);
    return createRegister((req.body || {}) as any, actorOf(req));
  });
  app.patch('/api/admin/registers/:key', async (req) => {
    need(req, 'admin.settings');
    return updateRegister((req.params as any).key, (req.body || {}) as any, actorOf(req));
  });
  app.delete('/api/admin/registers/:key', async (req) => {
    need(req, 'admin.settings');
    deleteRegister((req.params as any).key, actorOf(req));
    return { ok: true };
  });

  // ----- control testing and evidence -----
  app.get('/api/assurance', async (req) => {
    need(req, 'controls.read');
    return assuranceSummary();
  });

  app.get('/api/controls/:id/evidence', async (req) => {
    const user = authed(req);
    const control = readable(req, (req.params as any).id, 'controls');
    return {
      evidence: can(user, 'evidence.read') ? evidenceOf(control.id) : [],
      requirements:
        can(user, 'frameworks.read') || can(user, 'frameworks.manage') ? requirementsOfControl(control.id) : [],
      can: { record: can(user, 'evidence.create'), map: can(user, 'frameworks.manage') },
    };
  });

  app.post('/api/controls/:id/evidence', async (req, reply) => {
    need(req, 'evidence.create');
    const control = readable(req, (req.params as any).id, 'controls');
    reply.code(201);
    return recordEvidenceWith(control.id, (req.body || {}) as any, actorOf(req));
  });

  // What each piece of evidence proves: its controls and, through them, the requirements of every framework.
  app.get('/api/evidence/reuse', async (req) => {
    need(req, 'evidence.read');
    return evidenceReuse(authed(req));
  });
  app.get('/api/evidence/:id/reuse', async (req) => {
    need(req, 'evidence.read');
    const rec = readable(req, (req.params as any).id, 'evidence');
    return evidenceReuse(authed(req), rec.id).items[0] ?? null;
  });

  app.put('/api/controls/:id/requirements', async (req) => {
    need(req, 'frameworks.manage');
    const control = readable(req, (req.params as any).id, 'controls');
    return setControlRequirements(control.id, (req.body as any)?.requirements, actorOf(req));
  });

  // ----- frameworks -----
  const fwRead = (req: FastifyRequest) => need(req, 'frameworks.read', 'frameworks.manage');
  app.get('/api/frameworks', async (req) => {
    fwRead(req);
    return listFrameworks();
  });
  app.get('/api/frameworks/requirements', async (req) => {
    fwRead(req);
    return requirementIndex();
  });
  app.get('/api/frameworks/:id', async (req) => {
    fwRead(req);
    return getFramework((req.params as any).id);
  });
  app.get('/api/frameworks/:id/export.csv', async (req, reply) => {
    const user = fwRead(req);
    const f = getFramework((req.params as any).id);
    return csv(reply, f.key, frameworkCsv(f.id, localeOf(user)));
  });
  // One archive for the auditor: the framework, its controls, their evidence and every attached file.
  app.get(
    '/api/frameworks/:id/evidence-package.zip',
    { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const user = fwRead(req);
      need(req, 'controls.read');
      need(req, 'evidence.read');
      const { file, name } = buildEvidencePackage((req.params as any).id, user, localeOf(user), actorOf(req));
      const stream = fs.createReadStream(file);
      // The archive is a temporary file: it goes once it has been sent, or when the download is aborted.
      stream.on('close', () => fs.rm(path.dirname(file), { recursive: true, force: true }, () => {}));
      return reply
        .header('content-type', 'application/zip')
        .header('content-length', fs.statSync(file).size)
        .header('content-disposition', `attachment; filename="${name}"`)
        .send(stream);
    },
  );
  // Two editions side by side, and taking ratings and mappings over from the older one.
  app.get('/api/frameworks/:id/compare/:other', async (req) => {
    fwRead(req);
    return compareFrameworks((req.params as any).id, (req.params as any).other);
  });
  app.post('/api/frameworks/:id/carry-over', async (req) => {
    need(req, 'frameworks.manage');
    const from = (req.body as any)?.from;
    if (typeof from !== 'string' || !from) throw badRequest('from is required');
    return carryOver((req.params as any).id, from, actorOf(req));
  });
  app.post('/api/frameworks', async (req, reply) => {
    need(req, 'frameworks.manage');
    reply.code(201);
    return createFramework((req.body || {}) as any, actorOf(req));
  });
  app.patch('/api/frameworks/:id', async (req) => {
    need(req, 'frameworks.manage');
    return updateFramework((req.params as any).id, (req.body || {}) as any, actorOf(req));
  });
  app.delete('/api/frameworks/:id', async (req) => {
    need(req, 'frameworks.manage');
    deleteFramework((req.params as any).id, actorOf(req));
    return { ok: true };
  });
  app.put('/api/frameworks/:id/requirements/:rid', async (req) => {
    need(req, 'frameworks.manage');
    const { id, rid } = req.params as any;
    return assessRequirement(id, rid, (req.body || {}) as any, actorOf(req));
  });
  app.put('/api/frameworks/:id/requirements/:rid/controls', async (req) => {
    need(req, 'frameworks.manage');
    const { id, rid } = req.params as any;
    return setRequirementControls(id, rid, (req.body as any)?.controls, actorOf(req));
  });
  app.post('/api/frameworks/:id/apply-suggestions', async (req) => {
    need(req, 'frameworks.manage');
    return applySuggestions((req.params as any).id, actorOf(req));
  });
  app.post('/api/frameworks/:id/snapshots', async (req, reply) => {
    need(req, 'frameworks.manage');
    reply.code(201);
    return takeSnapshot((req.params as any).id, (req.body as any)?.label, actorOf(req));
  });

  // ----- policy versions and acknowledgements -----
  const ackRead = (req: FastifyRequest) => need(req, 'acknowledgements.read', 'acknowledgements.manage');
  app.get('/api/policies/:id/versions', async (req) => {
    const user = authed(req);
    const policy = readable(req, (req.params as any).id, 'policies');
    const sees = can(user, 'acknowledgements.read') || can(user, 'acknowledgements.manage');
    return {
      versions: versionsOf(policy.id),
      campaigns: sees ? listCampaigns(policy.id) : [],
      can: {
        request: can(user, 'acknowledgements.manage') && policy.status !== 'retired' && !!currentVersion(policy.id),
      },
    };
  });
  app.get('/api/policies/:id/versions/:vid', async (req) => {
    const policy = readable(req, (req.params as any).id, 'policies');
    return getVersion(policy.id, (req.params as any).vid);
  });

  app.get('/api/acknowledgements', async (req) => {
    ackRead(req);
    return listCampaigns();
  });
  app.get('/api/acknowledgements/mine', async (req) => mine(authed(req)));
  app.get('/api/acknowledgements/mine/:rid', async (req) => mineView((req.params as any).rid, authed(req)));
  app.post('/api/acknowledgements/mine/:rid/confirm', async (req) =>
    mineConfirm((req.params as any).rid, authed(req), (req.body || {}) as any, meta(req)),
  );
  app.post('/api/acknowledgements', async (req, reply) => {
    need(req, 'acknowledgements.manage');
    readable(req, String((req.body as any)?.policyId ?? ''), 'policies');
    reply.code(201);
    return createCampaign((req.body || {}) as any, actorOf(req));
  });
  app.get('/api/acknowledgements/:id', async (req) => {
    ackRead(req);
    return campaignDetail((req.params as any).id);
  });
  app.get('/api/acknowledgements/:id/export.csv', async (req, reply) => {
    ackRead(req);
    return csv(reply, 'acknowledgements', campaignCsv((req.params as any).id));
  });
  app.post('/api/acknowledgements/:id/close', async (req) => {
    need(req, 'acknowledgements.manage');
    return closeCampaign((req.params as any).id, actorOf(req));
  });
  app.post('/api/acknowledgements/:id/remind', async (req) => {
    need(req, 'acknowledgements.manage');
    const rid = (req.body as any)?.recipientId;
    return remind((req.params as any).id, typeof rid === 'string' && rid ? rid : null, actorOf(req));
  });
  app.post('/api/acknowledgements/:id/recipients', async (req) => {
    need(req, 'acknowledgements.manage');
    return extendCampaign((req.params as any).id, (req.body || {}) as any, actorOf(req));
  });
  app.delete('/api/acknowledgements/:id/recipients/:rid', async (req) => {
    need(req, 'acknowledgements.manage');
    const { id, rid } = req.params as any;
    return removeRecipient(id, rid, actorOf(req));
  });

  // The personal link works without signing in. It is rate limited, and the link itself is the secret.
  const limit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  const link = { security: everybody, params: TokenParams };
  const policy = { ...limit, schema: { summary: 'A policy as an external recipient sees it', ...link } };
  app.get('/api/public/acknowledgements/:token', policy, async (req) => publicView(req.params.token));
  const confirm = {
    ...limit,
    schema: { summary: 'Confirm a policy through the personal link', ...link, body: Confirmation },
  };
  app.post('/api/public/acknowledgements/:token/confirm', confirm, async (req) =>
    publicConfirm(req.params.token, req.body, meta(req)),
  );

  // ----- KPIs -----
  const kpiRead = (req: FastifyRequest) => need(req, 'kpis.read', 'kpis.manage');
  app.get('/api/kpis', async (req) => {
    kpiRead(req);
    return listKpis();
  });
  app.get('/api/kpis/sources', async (req) => {
    need(req, 'kpis.manage');
    return sourceInfo();
  });
  app.get('/api/kpis/sources/topdesk-templates', async (req) => {
    need(req, 'kpis.manage');
    return topdeskTemplateList();
  });
  app.post('/api/kpis/test', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    need(req, 'kpis.manage');
    const result = await evaluate(cleanDefinition((req.body as any)?.definition));
    audit({
      actor: actorOf(req),
      action: 'kpi.tested',
      entityType: 'kpi',
      summary: `Definition tested: ${result.value}`,
    });
    return result;
  });
  app.post('/api/kpis', async (req, reply) => {
    need(req, 'kpis.manage');
    reply.code(201);
    return createKpi((req.body || {}) as any, actorOf(req));
  });
  app.get('/api/kpis/:id', async (req) => {
    kpiRead(req);
    return getKpi((req.params as any).id);
  });
  app.put('/api/kpis/:id', async (req) => {
    need(req, 'kpis.manage');
    return updateKpi((req.params as any).id, (req.body || {}) as any, actorOf(req));
  });
  app.delete('/api/kpis/:id', async (req) => {
    need(req, 'kpis.manage');
    deleteKpi((req.params as any).id, actorOf(req));
    return { ok: true };
  });
  app.post('/api/kpis/:id/values', async (req, reply) => {
    need(req, 'kpis.manage');
    reply.code(201);
    return addValue((req.params as any).id, (req.body || {}) as any, actorOf(req));
  });
  app.delete('/api/kpis/:id/values/:vid', async (req) => {
    need(req, 'kpis.manage');
    const { id, vid } = req.params as any;
    return deleteValue(id, vid, actorOf(req));
  });
  app.post('/api/kpis/:id/run', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    need(req, 'kpis.manage');
    return runKpi((req.params as any).id, actorOf(req));
  });

  // ----- gaps and AI -----
  app.get('/api/checks', async (req) => {
    const user = authed(req);
    return checkAll((m) => can(user, `${m.key}.read`), user);
  });
  app.get('/api/records/:module/:id/check', async (req) => {
    const { module, id } = req.params as any;
    return checkRecord(readable(req, id, module).id);
  });

  const aiLimit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };
  app.post('/api/ai/review', aiLimit, async (req) => {
    const user = authed(req);
    const body = (req.body || {}) as any;
    if (typeof body.module !== 'string' || typeof body.id !== 'string') throw badRequest('module and id are required');
    if (!can(user, `${body.module}.read`)) throw forbidden();
    const rec = readable(req, body.id, body.module);
    return review(recordContext(user, rec.module, '', rec, {}), checkRecord(rec.id), localeOf(user));
  });
  app.post('/api/ai/ask', aiLimit, async (req) => {
    const user = authed(req);
    const body = (req.body || {}) as any;
    return chat(user, body);
  });
  app.post('/api/ai/apply', async (req) => applyProposal(authed(req), ((req.body || {}) as any).id, req.ip));
  app.post('/api/ai/discard', async (req) => {
    discardProposal(authed(req), ((req.body || {}) as any).id);
    return { ok: true };
  });

  /** One call for the dashboard tiles of the newer features, each part only for people who may see it. */
  app.get('/api/overview', async (req) => {
    const user = authed(req);
    const sees = (...p: string[]) => p.some((x) => can(user, x));
    const gaps = checkAll((m) => can(user, `${m.key}.read`), user);
    return {
      assurance: sees('controls.read') ? assuranceSummary() : null,
      frameworks: sees('frameworks.read', 'frameworks.manage') ? listFrameworks() : [],
      kpis: sees('kpis.read', 'kpis.manage') ? listKpis().filter((k) => k.pinned) : [],
      campaigns: sees('acknowledgements.read', 'acknowledgements.manage')
        ? listCampaigns().filter((c) => c.status === 'active')
        : [],
      gaps: { counts: gaps.counts, total: gaps.total, byModule: gaps.byModule },
      mine: mine(user).filter((m) => m.status === 'pending').length,
      // Approvals this person has to decide, alone or as a member of a group.
      approvals: one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending' AND (assignee_user_id = ? OR assignee_group_id IN (${user.groups.map(() => '?').join(',') || "''"}))`,
        user.id,
        ...user.groups,
      )!.n,
    };
  });
}
