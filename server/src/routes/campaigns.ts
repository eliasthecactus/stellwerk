import type { FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import { actorOf, authed, badRequest, forbidden, need, notFound, type AuthUser } from '../http.js';
import { all } from '../db.js';
import {
  KINDS,
  byToken,
  campaignDetail,
  campaignVisible,
  closeCampaign,
  createCampaign,
  csvOf,
  deleteCampaign,
  extendCampaign,
  getCampaign,
  handlerOf,
  listCampaigns,
  mayManageKind,
  mayReadKind,
  mine,
  remind,
  removeItem,
  sendCampaign,
  updateCampaign,
  type Kind,
} from '../services/campaigns.js';
import {
  defenderSimulations,
  followUp,
  importCompletions,
  importDefender,
  mayDeclare,
  recordCompletions,
  selfDeclare,
  trainingRecord,
  trainingView,
} from '../services/training.js';
import {
  assetsOf,
  decide,
  decideSession,
  keepRemaining,
  loadAccounts,
  loadCsvAccounts,
  myReview,
  reviewView,
} from '../services/accessReviews.js';
import { readable } from './records.js';
import { Emptyable, IsoDate, Nullable, TokenParams, everybody, type App } from '../schemas.js';

const meta = (req: FastifyRequest) => ({ ip: req.ip, userAgent: String(req.headers['user-agent'] || '') });
type Level = 'read' | 'manage';
const csv = (reply: any, name: string, body: string) => {
  reply
    .header('content-type', 'text/csv; charset=utf-8')
    .header('content-disposition', `attachment; filename="${name}.csv"`);
  return body;
};

/**
 * Training campaigns and access reviews. Each kind has its own permissions: campaigns.read and campaigns.manage for
 * training campaigns, access_reviews.read and access_reviews.manage for access reviews.
 */
// Through a personal link. The name is asked for in the words of the page, so it is plain text here.
const Signer = Type.String({ description: 'Full name of the person, as it is sealed with what they declare' });

const Completion = Type.Object({
  confirm: Type.Boolean({ description: 'Must be true: the person says they completed the training' }),
  name: Signer,
  completedOn: Type.Optional(
    Emptyable(IsoDate, 'The day the training was completed, not after today. Left out: today'),
  ),
});

const Decisions = Type.Object({
  name: Signer,
  decisions: Type.Optional(
    Type.Array(
      Type.Object({
        id: Type.String({ description: 'The account to decide, as the view of the link lists it' }),
        decision: Type.String({ description: 'keep, remove, change or not_sure' }),
        note: Type.Optional(
          Nullable(Type.String(), 'Needed for change and not_sure: what is to change, or what is unclear'),
        ),
      }),
    ),
  ),
  keepRemaining: Type.Optional(Type.Boolean({ description: 'true keeps every account that is not decided yet' })),
});

export function registerCampaignRoutes(app: App): void {
  const may = (user: AuthUser, kind: string, level: Level) =>
    level === 'manage' ? mayManageKind(user, kind) : mayReadKind(user, kind);
  /**
   * The campaign of the address, for somebody who holds the permission of its kind. Without a right on any kind
   * nothing is looked up; a campaign about records the person may not read does not exist for them.
   */
  const campaign = (req: FastifyRequest, level: Level = 'read') => {
    const user = authed(req);
    if (!KINDS.some((k) => may(user, k, level))) throw forbidden();
    const c = getCampaign((req.params as any).id);
    if (!campaignVisible(user, c)) throw notFound('Campaign not found');
    if (!may(user, c.kind, level)) throw forbidden();
    return c;
  };
  const managed = (req: FastifyRequest) => campaign(req, 'manage').id;
  /** Phishing simulations and follow-up trainings are training campaigns. */
  const manageTraining = (req: FastifyRequest) => need(req, 'campaigns.manage');
  /** Reviewers and trainees do their part also when they may not read the register. */
  const own = (req: FastifyRequest) => (req.params as any).id as string;

  app.get('/api/campaigns', async (req) => {
    const user = authed(req);
    const q = req.query as { kind?: string; recordId?: string };
    // Without a kind, the list holds the kinds this person may read.
    const kinds = KINDS.filter((k) => mayReadKind(user, k));
    if (!kinds.length) throw forbidden();
    if (q.kind) {
      handlerOf(q.kind);
      if (!kinds.includes(q.kind as Kind)) throw forbidden();
    }
    if (q.recordId) readable(req, q.recordId);
    return listCampaigns({ kind: q.kind || undefined, recordId: q.recordId || undefined }, user).filter((c) =>
      kinds.includes(c.kind),
    );
  });
  app.post('/api/campaigns', async (req, reply) => {
    const user = authed(req);
    const b = (req.body || {}) as any;
    if (!KINDS.some((k) => mayManageKind(user, k))) throw forbidden();
    handlerOf(String(b.kind ?? ''));
    if (!mayManageKind(user, String(b.kind))) throw forbidden();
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
  app.get('/api/campaigns/defender/simulations', async (req) => {
    manageTraining(req);
    return defenderSimulations();
  });

  app.get('/api/campaigns/:id', async (req) => {
    const c = campaign(req);
    return campaignDetail(c.id, mayManageKind(authed(req), c.kind));
  });
  app.get('/api/campaigns/:id/export.csv', async (req, reply) => {
    const c = campaign(req);
    const d = campaignDetail(c.id, mayManageKind(authed(req), c.kind));
    const keys = [
      ...new Set(
        d.items
          .flatMap((i) => Object.keys(i))
          .filter((k) => !['id', 'user_id', 'asset', 'reviewer', 'task', 'escalated', 'previous'].includes(k)),
      ),
    ];
    const rows = d.items.map((i: any) => [
      ...(d.kind === 'access_review' ? [i.asset?.ref, i.reviewer?.email, i.task?.ref, i.task?.status] : []),
      ...keys.map((k) => i[k]),
    ]);
    return csv(
      reply,
      'campaign',
      csvOf([...(d.kind === 'access_review' ? ['system', 'reviewer', 'task', 'task_status'] : []), ...keys], rows),
    );
  });
  app.patch('/api/campaigns/:id', async (req) => {
    const id = managed(req);
    const b = (req.body || {}) as any;
    for (const a of Array.isArray(b.options?.assets) ? b.options.assets : []) readable(req, String(a), 'assets');
    return updateCampaign(id, b, actorOf(req));
  });
  app.delete('/api/campaigns/:id', async (req) => {
    deleteCampaign(managed(req), actorOf(req));
    return { ok: true };
  });
  app.post('/api/campaigns/:id/send', async (req) => sendCampaign(managed(req), actorOf(req)));
  app.post('/api/campaigns/:id/remind', async (req) => {
    const id = managed(req);
    const t = (req.body as any)?.targetId;
    return remind(id, typeof t === 'string' && t ? t : null, actorOf(req));
  });
  app.post('/api/campaigns/:id/close', async (req) =>
    closeCampaign(managed(req), actorOf(req), (req.body as any)?.force === true),
  );
  app.post('/api/campaigns/:id/people', async (req) =>
    extendCampaign(managed(req), (req.body || {}) as any, actorOf(req)),
  );
  app.delete('/api/campaigns/:id/items/:iid', async (req) =>
    removeItem(managed(req), (req.params as any).iid, actorOf(req)),
  );

  // ----- training -----
  /** A trainer's list, or a learning platform that pushes completions: [{email, completed_on, score, passed, status}]. */
  app.post('/api/campaigns/:id/items/complete', async (req) => {
    const id = managed(req);
    const b = (req.body || {}) as any;
    const source = ['trainer', 'lms', 'api'].includes(b.source) ? b.source : 'trainer';
    return recordCompletions(id, b.items, {
      source,
      actor: actorOf(req),
      addMissing: b.addMissing === true,
      dryRun: b.dryRun === true,
    });
  });
  /** CSV: completions of a training, results of a phishing simulation, or the accounts of an access review. */
  app.post('/api/campaigns/:id/import', async (req) => {
    const c = campaign(req, 'manage');
    const b = (req.body || {}) as any;
    if (c.kind === 'access_review') return loadCsvAccounts(c.id, b.csv, actorOf(req));
    return importCompletions(c.id, b, actorOf(req));
  });
  app.post('/api/campaigns/:id/defender', async (req) =>
    importDefender(managed(req), (req.body as any)?.simulationId, actorOf(req)),
  );
  app.post('/api/campaigns/:id/follow-up', async (req, reply) => {
    const user = manageTraining(req);
    const id = managed(req);
    const b = (req.body || {}) as any;
    readable(req, String(b.trainingId ?? ''), 'trainings');
    reply.code(201);
    return followUp(id, b, user, actorOf(req));
  });

  // ----- access reviews -----
  app.post('/api/campaigns/:id/load', async (req) => {
    const c = campaign(req, 'manage');
    for (const a of assetsOf(c)) readable(req, a, 'assets');
    return loadAccounts(c.id, (req.body || {}) as any, actorOf(req));
  });
  app.get('/api/campaigns/:id/review', async (req) => myReview(own(req), authed(req)));
  app.post('/api/campaigns/:id/review', async (req) =>
    decideSession(own(req), authed(req), (req.body as any)?.decisions, meta(req)),
  );
  app.post('/api/campaigns/:id/review/keep-remaining', async (req) => {
    const user = authed(req);
    const ids = all<{ id: string }>(
      'SELECT id FROM campaign_reviewers WHERE campaign_id = ? AND user_id = ?',
      own(req),
      user.id,
    ).map((r) => r.id);
    if (!ids.length) throw forbidden();
    return keepRemaining(own(req), ids, { user_id: user.id, name: user.name, method: 'session', ...meta(req) });
  });

  // ----- personal links (/c/:token): no sign-in, rate limited, the link is the secret -----
  const limit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  const link = { security: everybody, params: TokenParams };
  const linkName = (typed: string) => {
    const name = typed.trim().slice(0, 200);
    if (!name) throw badRequest('Please enter your full name');
    return name;
  };
  const view = {
    ...limit,
    schema: {
      summary: 'A training or an access review as its recipient sees it through the personal link',
      ...link,
    },
  };
  app.get('/api/public/campaigns/:token', view, async (req) => {
    const t = byToken(req.params.token);
    if (t.item) return trainingView(t.item);
    return reviewView(t.campaign, [t.reviewer!.id]);
  });
  const complete = {
    ...limit,
    schema: {
      summary: 'Declare a training completed through the personal link (sealed)',
      ...link,
      body: Completion,
    },
  };
  app.post('/api/public/campaigns/:token/complete', complete, async (req) => {
    const t = byToken(req.params.token);
    if (!t.item) throw notFound('Not found');
    const b = req.body;
    const name = linkName(b.name);
    if (!b.confirm) throw badRequest('Please confirm that you have completed the training');
    return selfDeclare(t.item.id, { id: t.item.user_id, name, method: 'link', ...meta(req) }, b.completedOn);
  });
  const decideByLink = {
    ...limit,
    schema: {
      summary:
        'Decide accounts through the personal link of a reviewer outside the organisation (sealed with the name given)',
      ...link,
      body: Decisions,
    },
  };
  app.post('/api/public/campaigns/:token/decide', decideByLink, async (req) => {
    const t = byToken(req.params.token);
    if (!t.reviewer) throw notFound('Not found');
    const b = req.body;
    const by = { user_id: null, name: linkName(b.name), method: 'link' as const, ...meta(req) };
    if (b.keepRemaining === true) return keepRemaining(t.campaign.id, [t.reviewer.id], by);
    // Without decisions the service says that there is nothing to decide.
    return decide(t.campaign.id, [t.reviewer.id], b.decisions ?? [], by);
  });
}
