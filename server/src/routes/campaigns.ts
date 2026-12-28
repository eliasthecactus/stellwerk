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
import {
  Emptyable,
  Id,
  IdOf,
  IsoDate,
  Loose,
  Nullable,
  TokenParams,
  audience,
  created,
  everybody,
  type App,
} from '../schemas.js';

const meta = (req: FastifyRequest) => ({ ip: req.ip, userAgent: String(req.headers['user-agent'] || '') });
type Level = 'read' | 'manage';
/** A request whose address names a campaign. */
type ForCampaign = FastifyRequest & { params: { id: string } };
const csv = (reply: { header: (name: string, value: string) => unknown }, name: string, body: string) => {
  reply.header('content-type', 'text/csv; charset=utf-8');
  reply.header('content-disposition', `attachment; filename="${name}.csv"`);
  return body;
};
/** A part of something an item shows, such as the reference of its system. */
const part = (of: unknown, key: string): unknown =>
  of && typeof of === 'object' ? (of as Record<string, unknown>)[key] : undefined;

/*
 * Training campaigns and access reviews. Each kind has its own permissions: campaigns.read and campaigns.manage for
 * training campaigns, access_reviews.read and access_reviews.manage for access reviews.
 *
 * The schemas say of what kind a value is. Which kinds of campaign there are, what a date may be and what a decision
 * may say, the services check, in words of their own.
 */

const CampaignParams = Type.Object({ id: IdOf('The id of the campaign') });
const ItemParams = Type.Object({
  ...CampaignParams.properties,
  iid: IdOf('The id of the item: a person of a training, or an account of a review'),
});
const AssignmentParams = Type.Object({
  iid: IdOf('The id of the assignment, as GET /api/campaigns/mine lists it'),
});

const ListQuery = Type.Object({
  kind: Type.Optional(
    Type.String({ description: 'training or access_review. Left out or empty: every kind the caller may read' }),
  ),
  recordId: Type.Optional(
    Type.String({ description: 'Only the campaigns about this record: a training or a system, by id or reference' }),
  ),
});

/**
 * What a campaign is set up with. Which ones count depends on its kind, and what is left out keeps its value: the
 * `prepare` of the kind reads them, and says in its own words what is missing.
 */
const Options = Type.Object({
  selfDeclare: Type.Optional(
    Type.Boolean({
      description: 'Training: false, and only the trainer records who completed it. Left out: people declare it',
    }),
  ),
  continuous: Type.Optional(
    Type.Boolean({ description: 'Training: true assigns it again when it runs out, and to whoever joins the groups' }),
  ),
  source: Loose('Training: where completions come from, at most 40 characters'),
  byManager: Type.Optional(
    Type.Boolean({ description: 'Access review: true, and every manager reviews the access of their own people' }),
  ),
  assets: Type.Optional(Nullable(Type.Array(Id), 'Access review by manager: the systems under review, by id')),
  reviewerEmail: Loose('Access review: who reviews, instead of the reviewer the system names. Empty: nobody else'),
  externalReviewers: Type.Optional(
    Type.Boolean({ description: 'Access review: true lets somebody without an account review, through a link' }),
  ),
  privileged: Type.Optional(
    Type.Boolean({ description: 'Access review: true, and every account counts as privileged' }),
  ),
  http: Type.Optional(
    Nullable(
      Type.Record(Type.String(), Type.Unknown()),
      'Access review: the request of an HTTP source, as POST /api/campaigns/{id}/load takes it. Checked when the accounts are loaded',
    ),
  ),
});

const dueDate = Type.Optional(Emptyable(IsoDate, 'The day to be done by. Null or empty: none'));
const reminderDays = Type.Optional(
  Type.Integer({
    description: 'After how many days somebody who is still open is reminded: 0 to 90. 0: never. On a new one: 7',
  }),
);
const followGroups = Type.Optional(
  Type.Boolean({ description: 'False: somebody who joins a group later is not assigned. On a new one: true' }),
);

const NewCampaign = Type.Object({
  kind: Type.String({ description: 'training or access_review' }),
  recordId: Loose(
    'The training to assign, or the system under review: its id or reference. None for a review by manager',
  ),
  title: Loose('At most 300 characters. Left out, null or empty: named after the record and the day'),
  message: Loose('A note that goes out with the request, at most 3000 characters'),
  dueDate,
  reminderDays,
  followGroups,
  ...audience,
  options: Type.Optional(Nullable(Options, 'What the kind is set up with')),
  send: Type.Optional(Type.Boolean({ description: 'true sends the campaign at once. Left out: it stays a draft' })),
});
const CampaignChange = Type.Object({
  title: Type.Optional(Type.String({ description: 'At most 300 characters, not empty' })),
  message: Type.Optional(Type.String({ description: 'At most 3000 characters. Empty: none' })),
  dueDate,
  reminderDays,
  followGroups,
  options: Type.Optional(Options),
});
const MorePeople = Type.Object(audience);
const Reminder = Type.Object({
  targetId: Type.Optional(
    Emptyable(Id, 'One person or reviewer who is still open, by id. Left out, null or empty: everybody who is'),
  ),
});
const Closing = Type.Object({
  force: Type.Optional(
    Type.Boolean({ description: 'true closes a campaign that still has open work, and records what is open' }),
  ),
});

// What somebody declares about a training. Name and tick are asked for in the words of the page, so they are plain.
const Signer = Type.String({ description: 'Full name of the person, as it is sealed with what they declare' });
const ticked = Type.Boolean({ description: 'Must be true: the person says they completed the training' });
const completedOn = Type.Optional(
  Emptyable(IsoDate, 'The day the training was completed, not after today. Left out: today'),
);
/** Through a personal link. */
const Completion = Type.Object({ confirm: ticked, name: Signer, completedOn });
/** Signed in: the name is the one of the account. */
const OwnCompletion = Type.Object({ confirm: ticked, completedOn });

/**
 * A line of a trainer's list, or of what a learning platform pushes. Each value is of the kind such a list holds, so
 * a score may come as `85` or as `"85 %"`. A line that says something the service cannot read is reported with its
 * number and does not keep the other lines from being recorded.
 */
const CompletionLine = Type.Object({
  email: Loose('Who completed the training: the address they were assigned it under'),
  completed_on: Loose('The day, as 2026-12-27 or with a time after it, not after today. Left out: today'),
  score: Type.Optional(
    Type.Union([Type.Number(), Type.String(), Type.Null()], { description: 'A percentage, 0 to 100' }),
  ),
  passed: Type.Optional(
    Type.Union([Type.Boolean(), Type.String(), Type.Number(), Type.Null()], {
      description: 'true or false, yes or no, 1 or 0. Left out: by the score and the pass mark of the training',
    }),
  ),
  status: Loose('completed, failed or exempt. Left out: by passed'),
  note: Loose('At most 500 characters'),
});
const Completions = Type.Object({
  items: Type.Array(CompletionLine, { description: 'The lines, at most 2000 at a time' }),
  source: Loose('Where the lines come from: trainer, lms or api. Anything else counts as trainer'),
  addMissing: Type.Optional(
    Type.Boolean({ description: 'true adds somebody who was not assigned the training. Left out: they are reported' }),
  ),
  dryRun: Type.Optional(Type.Boolean({ description: 'true records nothing and says what would change' })),
});
const CsvImport = Type.Object({
  csv: Type.String({ description: 'The file as text, with a header row' }),
  dryRun: Type.Optional(
    Type.Boolean({
      description:
        'false writes. Left out or true: only says what would change. The accounts of an access review are loaded at once',
    }),
  ),
  addMissing: Type.Optional(
    Type.Boolean({ description: 'Completions: true adds somebody who was not assigned the training' }),
  ),
});
const DefenderImport = Type.Object({
  simulationId: Type.String({
    description: 'The id of the simulation, as GET /api/campaigns/defender/simulations lists it',
  }),
});
const FollowUp = Type.Object({
  trainingId: IdOf('The training to assign: its id, or its reference such as TRN-0001'),
  dueDate,
});

const AccountsFrom = Type.Object({
  source: Loose(
    'entra_group, entra_app, http, copy (the last review) or csv. Left out: as the system says under "Accounts come from"',
  ),
  ref: Loose('entra_group and entra_app: the object ID. Left out: the one the system names'),
  csv: Loose('csv: the list as text, with a header row and a column account'),
  request: Type.Optional(
    Nullable(
      Type.Record(Type.String(), Type.Unknown()),
      'http: the request, as a connection describes it: url, method, headers, body. Left out: the one of the last review',
    ),
  ),
  itemsPath: Loose('http: where the list of accounts is in the answer'),
  nextPath: Loose('http: where the address of the next page is in the answer'),
  map: Type.Optional(
    Nullable(
      Type.Record(Type.String(), Nullable(Type.String())),
      'http: where each value is in an item: account, display_name, entitlement, privileged, last_sign_in',
    ),
  ),
});

const Decision = Type.Object({
  id: Type.String({ description: 'The account to decide, as the view of the reviewer lists it' }),
  decision: Type.String({ description: 'keep, remove, change or not_sure' }),
  note: Type.Optional(Nullable(Type.String(), 'Needed for change and not_sure: what is to change, or what is unclear')),
});
/** Through a personal link. */
const Decisions = Type.Object({
  name: Signer,
  decisions: Type.Optional(Type.Array(Decision)),
  keepRemaining: Type.Optional(Type.Boolean({ description: 'true keeps every account that is not decided yet' })),
});
/** Signed in. */
const OwnDecisions = Type.Object({ decisions: Type.Array(Decision, { description: 'At most 5000 at a time' }) });

export function registerCampaignRoutes(app: App): void {
  const may = (user: AuthUser, kind: string, level: Level) =>
    level === 'manage' ? mayManageKind(user, kind) : mayReadKind(user, kind);
  /**
   * The campaign of the address, for somebody who holds the permission of its kind. Without a right on any kind
   * nothing is looked up; a campaign about records the person may not read does not exist for them.
   */
  const campaign = (req: ForCampaign, level: Level = 'read') => {
    const user = authed(req);
    if (!KINDS.some((k) => may(user, k, level))) throw forbidden();
    const c = getCampaign(req.params.id);
    if (!campaignVisible(user, c)) throw notFound('Campaign not found');
    if (!may(user, c.kind, level)) throw forbidden();
    return c;
  };
  const managed = (req: ForCampaign) => campaign(req, 'manage').id;
  /** Phishing simulations and follow-up trainings are training campaigns. */
  const manageTraining = (req: FastifyRequest) => need(req, 'campaigns.manage');

  const list = {
    summary:
      'Training campaigns (also phishing simulations, permission campaigns.read) and access reviews (permission access_reviews.read), with their figures. Without a kind: the kinds the caller may read',
    querystring: ListQuery,
  };
  app.get('/api/campaigns', { schema: list }, async (req) => {
    const user = authed(req);
    const q = req.query;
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
  const start = {
    summary:
      'Start a campaign as a draft: a training for an audience, or an access review of an asset (or of several, by manager). With send true it is sent at once',
    body: NewCampaign,
    answers: created('The campaign, with its items'),
  };
  app.post('/api/campaigns', { schema: start }, async (req, reply) => {
    const user = authed(req);
    const b = req.body;
    if (!KINDS.some((k) => mayManageKind(user, k))) throw forbidden();
    const kind = handlerOf(b.kind);
    if (!mayManageKind(user, b.kind)) throw forbidden();
    if (b.recordId) readable(req, b.recordId, kind.module);
    for (const a of b.options?.assets ?? []) readable(req, a, 'assets');
    reply.code(201);
    return createCampaign(b, user, actorOf(req));
  });

  // ----- what the signed-in person has to do -----
  const ownWork = { summary: 'The trainings assigned to the current user and the access reviews they review' };
  app.get('/api/campaigns/mine', { schema: ownWork }, async (req) => mine(authed(req)));
  const ownRecord = {
    summary: 'The training record of the current user: what they completed, when it runs out, what is open',
  };
  app.get('/api/me/trainings', { schema: ownRecord }, async (req) => trainingRecord(authed(req).id));
  const ownTraining = { summary: 'One training assigned to the current user', params: AssignmentParams };
  app.get('/api/campaigns/mine/:iid', { schema: ownTraining }, async (req) =>
    trainingView(mayDeclare(authed(req), req.params.iid)),
  );
  const declare = {
    summary: 'Declare a training completed (sealed)',
    params: AssignmentParams,
    body: OwnCompletion,
  };
  app.post('/api/campaigns/mine/:iid/complete', { schema: declare }, async (req) => {
    const user = authed(req);
    const item = mayDeclare(user, req.params.iid);
    const b = req.body;
    if (!b.confirm) throw badRequest('Please confirm that you have completed the training');
    return selfDeclare(item.id, { id: user.id, name: user.name, method: 'session', ...meta(req) }, b.completedOn);
  });

  // ----- defender (before /:id) -----
  const simulations = {
    summary:
      'Attack simulations in Microsoft Defender (Microsoft 365 connection, permission AttackSimulation.Read.All)',
  };
  app.get('/api/campaigns/defender/simulations', { schema: simulations }, async (req) => {
    manageTraining(req);
    return defenderSimulations();
  });

  const detail = {
    summary:
      'A campaign with its items. Needs the permission of its kind. Per-person phishing results only for campaigns.manage',
    params: CampaignParams,
  };
  app.get('/api/campaigns/:id', { schema: detail }, async (req) => {
    const c = campaign(req);
    return campaignDetail(c.id, mayManageKind(authed(req), c.kind));
  });
  const exported = { summary: 'The items of a campaign as CSV', params: CampaignParams, produces: ['text/csv'] };
  app.get('/api/campaigns/:id/export.csv', { schema: exported }, async (req, reply) => {
    const c = campaign(req);
    const d = campaignDetail(c.id, mayManageKind(authed(req), c.kind));
    const keys = [
      ...new Set(
        d.items
          .flatMap((i) => Object.keys(i))
          .filter((k) => !['id', 'user_id', 'asset', 'reviewer', 'task', 'escalated', 'previous'].includes(k)),
      ),
    ];
    const rows = d.items.map((i) => [
      ...(d.kind === 'access_review'
        ? [part(i.asset, 'ref'), part(i.reviewer, 'email'), part(i.task, 'ref'), part(i.task, 'status')]
        : []),
      ...keys.map((k) => i[k]),
    ]);
    return csv(
      reply,
      'campaign',
      csvOf([...(d.kind === 'access_review' ? ['system', 'reviewer', 'task', 'task_status'] : []), ...keys], rows),
    );
  });
  const change = {
    summary: 'Change the title, message, due date, reminders or options',
    params: CampaignParams,
    body: CampaignChange,
  };
  app.patch('/api/campaigns/:id', { schema: change }, async (req) => {
    const id = managed(req);
    for (const a of req.body.options?.assets ?? []) readable(req, a, 'assets');
    return updateCampaign(id, req.body, actorOf(req));
  });
  const discard = { summary: 'Delete a draft', params: CampaignParams, answers: { 200: 'Deleted' } };
  app.delete('/api/campaigns/:id', { schema: discard }, async (req) => {
    deleteCampaign(managed(req), actorOf(req));
    return { ok: true };
  });
  const send = {
    summary: 'Send a draft: mails with personal links; an access review freezes its accounts and assigns reviewers',
    params: CampaignParams,
  };
  app.post('/api/campaigns/:id/send', { schema: send }, async (req) => sendCampaign(managed(req), actorOf(req)));
  const again = { summary: 'Remind one open person or reviewer, or all', params: CampaignParams, body: Reminder };
  app.post('/api/campaigns/:id/remind', { schema: again }, async (req) =>
    remind(managed(req), req.body.targetId || null, actorOf(req)),
  );
  const close = {
    summary: 'Close a campaign: evidence for the linked controls, the next cycle. With open work only with force',
    params: CampaignParams,
    body: Closing,
  };
  app.post('/api/campaigns/:id/close', { schema: close }, async (req) =>
    closeCampaign(managed(req), actorOf(req), req.body.force === true),
  );
  const more = {
    summary: 'Add groups, users or external people to a training campaign',
    params: CampaignParams,
    body: MorePeople,
  };
  app.post('/api/campaigns/:id/people', { schema: more }, async (req) =>
    extendCampaign(managed(req), req.body, actorOf(req)),
  );
  const takeOff = {
    summary: 'Take a person off a training, or an account off a draft review',
    params: ItemParams,
  };
  app.delete('/api/campaigns/:id/items/:iid', { schema: takeOff }, async (req) =>
    removeItem(managed(req), req.params.iid, actorOf(req)),
  );

  // ----- training -----
  const completions = {
    summary:
      "Record completions: a trainer's list, or a learning platform that pushes them. With dryRun only says what would change",
    params: CampaignParams,
    body: Completions,
  };
  app.post('/api/campaigns/:id/items/complete', { schema: completions }, async (req) => {
    const id = managed(req);
    const b = req.body;
    const source = b.source && ['trainer', 'lms', 'api'].includes(b.source) ? b.source : 'trainer';
    return recordCompletions(id, b.items, {
      source,
      actor: actorOf(req),
      addMissing: b.addMissing === true,
      dryRun: b.dryRun === true,
    });
  });
  /** CSV: completions of a training, results of a phishing simulation, or the accounts of an access review. */
  const fromCsv = {
    summary:
      'Import a CSV: training completions (dryRun true by default shows what would change), phishing results, or the accounts of a draft access review',
    params: CampaignParams,
    body: CsvImport,
  };
  app.post('/api/campaigns/:id/import', { schema: fromCsv }, async (req) => {
    const c = campaign(req, 'manage');
    if (c.kind === 'access_review') return loadCsvAccounts(c.id, req.body.csv, actorOf(req));
    return importCompletions(c.id, req.body, actorOf(req));
  });
  const fromDefender = {
    summary: 'Import the results of a Microsoft Defender attack simulation into a phishing campaign',
    params: CampaignParams,
    body: DefenderImport,
  };
  app.post('/api/campaigns/:id/defender', { schema: fromDefender }, async (req) =>
    importDefender(managed(req), req.body.simulationId, actorOf(req)),
  );
  const follow = {
    summary: 'Assign a training to everyone who clicked in a phishing simulation (needs per-person results)',
    params: CampaignParams,
    body: FollowUp,
    answers: created('The new campaign, with the people it was assigned to'),
  };
  app.post('/api/campaigns/:id/follow-up', { schema: follow }, async (req, reply) => {
    const user = manageTraining(req);
    const id = managed(req);
    readable(req, req.body.trainingId, 'trainings');
    reply.code(201);
    return followUp(id, req.body, user, actorOf(req));
  });

  // ----- access reviews -----
  const load = {
    summary:
      "Load the accounts of a draft access review: from the asset's source, an Entra ID group or application, an HTTP connection, or a copy of the last review",
    params: CampaignParams,
    body: AccountsFrom,
  };
  app.post('/api/campaigns/:id/load', { schema: load }, async (req) => {
    const c = campaign(req, 'manage');
    for (const a of assetsOf(c)) readable(req, a, 'assets');
    return loadAccounts(c.id, req.body, actorOf(req));
  });
  // Reviewers do their part also when they may not read the register: no permission is asked for here.
  const ownReview = {
    summary: 'The accounts the current user reviews in an access review',
    params: CampaignParams,
  };
  app.get('/api/campaigns/:id/review', { schema: ownReview }, async (req) => myReview(req.params.id, authed(req)));
  const decideOwn = {
    summary:
      'Decide accounts: keep, remove, change (with a note) or not_sure (goes to the campaign owner). Sealed; removals become tasks',
    params: CampaignParams,
    body: OwnDecisions,
  };
  app.post('/api/campaigns/:id/review', { schema: decideOwn }, async (req) =>
    decideSession(req.params.id, authed(req), req.body.decisions, meta(req)),
  );
  const keepRest = {
    summary: 'Keep every account the current user has not decided yet',
    params: CampaignParams,
  };
  app.post('/api/campaigns/:id/review/keep-remaining', { schema: keepRest }, async (req) => {
    const user = authed(req);
    const ids = all<{ id: string }>(
      'SELECT id FROM campaign_reviewers WHERE campaign_id = ? AND user_id = ?',
      req.params.id,
      user.id,
    ).map((r) => r.id);
    if (!ids.length) throw forbidden();
    return keepRemaining(req.params.id, ids, { user_id: user.id, name: user.name, method: 'session', ...meta(req) });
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
