import type { FastifyInstance, FastifyRequest } from 'fastify';
import { actorOf, authed, badRequest, can, forbidden, need, notFound } from '../http.js';
import { all } from '../db.js';
import {
  byToken, campaignDetail, campaignVisible, closeCampaign, createCampaign, csvOf, deleteCampaign, extendCampaign, getCampaign, handlerOf, itemsOf, listCampaigns, mine, remind,
  removeItem, sendCampaign, updateCampaign,
} from '../services/campaigns.js';
import {
  defenderSimulations, followUp, importCompletions, importDefender, mayDeclare, recordCompletions, selfDeclare, trainingRecord, trainingView,
} from '../services/training.js';
import { assetsOf, decide, decideSession, keepRemaining, loadAccounts, loadCsvAccounts, myReview, reviewView } from '../services/accessReviews.js';
import { readable } from './records.js';

const meta = (req: FastifyRequest) => ({ ip: req.ip, userAgent: String(req.headers['user-agent'] || '') });
const csv = (reply: any, name: string, body: string) => { reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${name}.csv"`); return body; };

/** Training campaigns and access reviews. Reading needs campaigns.read; starting, importing and closing campaigns.manage. */
export function registerCampaignRoutes(app: FastifyInstance): void {
  const read = (req: FastifyRequest) => need(req, 'campaigns.read', 'campaigns.manage');
  const manage = (req: FastifyRequest) => need(req, 'campaigns.manage');
  /** The campaign of the address, if this person may read what it is about. For everybody else it does not exist. */
  const campaign = (req: FastifyRequest) => {
    const c = getCampaign((req.params as any).id);
    if (!campaignVisible(authed(req), c)) throw notFound('Campaign not found');
    return c;
  };
  const id = (req: FastifyRequest) => campaign(req).id;
  /** Reviewers and trainees do their part also when they may not read the register. */
  const own = (req: FastifyRequest) => (req.params as any).id as string;

  app.get('/api/campaigns', async (req) => {
    const user = read(req);
    const q = req.query as { kind?: string; recordId?: string };
    if (q.recordId) readable(req, q.recordId);
    return listCampaigns({ kind: q.kind || undefined, recordId: q.recordId || undefined }, user);
  });
  app.post('/api/campaigns', async (req, reply) => {
    const user = manage(req);
    const b = (req.body || {}) as any;
    if (b.recordId) readable(req, String(b.recordId), handlerOf(String(b.kind ?? '')).module);
    for (const a of Array.isArray(b.options?.assets) ? b.options.assets : []) readable(req, String(a), 'assets');
    reply.code(201);
    return createCampaign(b, user, actorOf(req));
  });

  // ----- what the signed-in person has to do -----
  app.get('/api/campaigns/mine', async (req) => mine(authed(req)));
  app.get('/api/me/trainings', async (req) => trainingRecord(authed(req).id));
  app.get('/api/campaigns/mine/:iid', async (req) => trainingView(mayDeclare(authed(req), (req.params as any).iid)));
  app.post('/api/campaigns/mine/:iid/complete', async (req) => {
    const user = authed(req);
    const item = mayDeclare(user, (req.params as any).iid);
    const b = (req.body || {}) as any;
    if (b.confirm !== true) throw badRequest('Please confirm that you have completed the training');
    return selfDeclare(item.id, { id: user.id, name: user.name, method: 'session', ...meta(req) }, b.completedOn);
  });

  // ----- defender (before /:id) -----
  app.get('/api/campaigns/defender/simulations', async (req) => { manage(req); return defenderSimulations(); });

  app.get('/api/campaigns/:id', async (req) => {
    const user = read(req);
    return campaignDetail(id(req), can(user, 'campaigns.manage'));
  });
  app.get('/api/campaigns/:id/export.csv', async (req, reply) => {
    const user = read(req);
    const d = campaignDetail(id(req), can(user, 'campaigns.manage'));
    const keys = [...new Set(d.items.flatMap((i) => Object.keys(i)).filter((k) => !['id', 'user_id', 'asset', 'reviewer', 'task', 'escalated', 'previous'].includes(k)))];
    const rows = d.items.map((i: any) => [...(d.kind === 'access_review' ? [i.asset?.ref, i.reviewer?.email, i.task?.ref, i.task?.status] : []), ...keys.map((k) => i[k])]);
    return csv(reply, 'campaign', csvOf([...(d.kind === 'access_review' ? ['system', 'reviewer', 'task', 'task_status'] : []), ...keys], rows));
  });
  app.patch('/api/campaigns/:id', async (req) => {
    manage(req);
    const b = (req.body || {}) as any;
    for (const a of Array.isArray(b.options?.assets) ? b.options.assets : []) readable(req, String(a), 'assets');
    return updateCampaign(id(req), b, actorOf(req));
  });
  app.delete('/api/campaigns/:id', async (req) => { manage(req); deleteCampaign(id(req), actorOf(req)); return { ok: true }; });
  app.post('/api/campaigns/:id/send', async (req) => { manage(req); return sendCampaign(id(req), actorOf(req)); });
  app.post('/api/campaigns/:id/remind', async (req) => {
    manage(req);
    const t = (req.body as any)?.targetId;
    return remind(id(req), typeof t === 'string' && t ? t : null, actorOf(req));
  });
  app.post('/api/campaigns/:id/close', async (req) => { manage(req); return closeCampaign(id(req), actorOf(req), (req.body as any)?.force === true); });
  app.post('/api/campaigns/:id/people', async (req) => { manage(req); return extendCampaign(id(req), (req.body || {}) as any, actorOf(req)); });
  app.delete('/api/campaigns/:id/items/:iid', async (req) => { manage(req); return removeItem(id(req), (req.params as any).iid, actorOf(req)); });

  // ----- training -----
  /** A trainer's list, or a learning platform that pushes completions: [{email, completed_on, score, passed, status}]. */
  app.post('/api/campaigns/:id/items/complete', async (req) => {
    manage(req);
    const b = (req.body || {}) as any;
    const source = ['trainer', 'lms', 'api'].includes(b.source) ? b.source : 'trainer';
    return recordCompletions(id(req), b.items, { source, actor: actorOf(req), addMissing: b.addMissing === true, dryRun: b.dryRun === true });
  });
  /** CSV: completions of a training, results of a phishing simulation, or the accounts of an access review. */
  app.post('/api/campaigns/:id/import', async (req) => {
    manage(req);
    const c = campaign(req);
    const b = (req.body || {}) as any;
    if (c.kind === 'access_review') return loadCsvAccounts(c.id, b.csv, actorOf(req));
    return importCompletions(c.id, b, actorOf(req));
  });
  app.post('/api/campaigns/:id/defender', async (req) => { manage(req); return importDefender(id(req), (req.body as any)?.simulationId, actorOf(req)); });
  app.post('/api/campaigns/:id/follow-up', async (req, reply) => {
    const user = manage(req);
    const b = (req.body || {}) as any;
    readable(req, String(b.trainingId ?? ''), 'trainings');
    reply.code(201);
    return followUp(id(req), b, user, actorOf(req));
  });

  // ----- access reviews -----
  app.post('/api/campaigns/:id/load', async (req) => {
    manage(req);
    const c = campaign(req);
    for (const a of assetsOf(c)) readable(req, a, 'assets');
    return loadAccounts(c.id, (req.body || {}) as any, actorOf(req));
  });
  app.get('/api/campaigns/:id/review', async (req) => myReview(own(req), authed(req)));
  app.post('/api/campaigns/:id/review', async (req) => decideSession(own(req), authed(req), (req.body as any)?.decisions, meta(req)));
  app.post('/api/campaigns/:id/review/keep-remaining', async (req) => {
    const user = authed(req);
    const ids = all<{ id: string }>('SELECT id FROM campaign_reviewers WHERE campaign_id = ? AND user_id = ?', own(req), user.id).map((r) => r.id);
    if (!ids.length) throw forbidden();
    return keepRemaining(own(req), ids, { user_id: user.id, name: user.name, method: 'session', ...meta(req) });
  });

  // ----- personal links (/c/:token): no sign-in, rate limited, the link is the secret -----
  const limit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  const linkName = (b: any) => {
    const name = typeof b?.name === 'string' ? b.name.trim().slice(0, 200) : '';
    if (!name) throw badRequest('Please enter your full name');
    return name;
  };
  app.get('/api/public/campaigns/:token', limit, async (req) => {
    const t = byToken((req.params as any).token);
    if (t.item) return trainingView(t.item);
    return reviewView(t.campaign, [t.reviewer!.id]);
  });
  app.post('/api/public/campaigns/:token/complete', limit, async (req) => {
    const t = byToken((req.params as any).token);
    if (!t.item) throw notFound('Not found');
    const b = (req.body || {}) as any;
    const name = linkName(b);
    if (b.confirm !== true) throw badRequest('Please confirm that you have completed the training');
    return selfDeclare(t.item.id, { id: t.item.user_id, name, method: 'link', ...meta(req) }, b.completedOn);
  });
  app.post('/api/public/campaigns/:token/decide', limit, async (req) => {
    const t = byToken((req.params as any).token);
    if (!t.reviewer) throw notFound('Not found');
    const b = (req.body || {}) as any;
    const by = { user_id: null, name: linkName(b), method: 'link' as const, ...meta(req) };
    if (b.keepRemaining === true) return keepRemaining(t.campaign.id, [t.reviewer.id], by);
    return decide(t.campaign.id, [t.reviewer.id], b.decisions, by);
  });

}
