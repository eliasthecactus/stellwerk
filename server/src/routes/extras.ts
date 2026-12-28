import type { FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import { all, one, parse, run } from '../db.js';
import type { SavedViewRow, UserRow } from '../rows.js';
import { now, uuid, verifyPassword } from '../crypto.js';
import { config } from '../config.js';
import { HttpError, actorOf, authed, badRequest, can, forbidden, need, notFound } from '../http.js';
import { audit } from '../services/audit.js';
import { deadlinesOf, markDeadline } from '../services/deadlines.js';
import { importRecords } from '../services/import.js';
import { deleteRecord, getModule, updateRecord } from '../services/records.js';
import { addDecision, decisionsOf, isManagementReview } from '../services/reviewDecisions.js';
import { acceptRisk, acceptancesOf, revokeAcceptance } from '../services/riskAcceptance.js';
import { applyControlSuggestions, controlSuggestions } from '../services/threats.js';
import { getSettings, productName } from '../services/settings.js';
import type { RiskHistory, SavedView, ViewQuery } from '../shared.js';
import {
  clearTotp,
  matchStep,
  newRecoveryCodes,
  newSecret,
  otpauthUri,
  pendingSecret,
  storeSecret,
  verifySecondFactor,
} from '../services/totp.js';
import {
  Emptyable,
  IdOf,
  IdParams,
  IsoDate,
  Loose,
  ModuleParams,
  Nullable,
  Password,
  Text,
  shape,
  type App,
} from '../schemas.js';
import { readable, record } from './records.js';

const VIEW_KEYS = ['search', 'status', 'owner', 'open', 'sort', 'order'] as const;

/** A list view as somebody saves it. What `query` holds is what the list of a register takes as its own query. */
const NewView = Type.Object({
  module: Type.String({ description: 'The key of the register' }),
  name: Text(80),
  shared: Type.Optional(Type.Boolean({ description: 'Everybody who may read the register sees the view' })),
  query: Type.Optional(
    Type.Object({
      search: Type.Optional(Type.String()),
      status: Type.Optional(Type.String()),
      owner: Type.Optional(Type.String()),
      open: Type.Optional(Type.Boolean()),
      sort: Type.Optional(Type.String()),
      order: Type.Optional(Type.Union([Type.Literal('asc'), Type.Literal('desc')])),
      filters: Type.Optional(Type.Record(Type.String(), Type.String(), { description: 'Field key and value' })),
    }),
  ),
});

/** An answer that is an object, for the API reference: what it holds is said in words. */
const object = (description: string) => ({ description, schema: { type: 'object' } });

const RiskParams = Type.Object({ id: IdOf('The id of the risk, or its reference such as RSK-0001') });
const ReviewParams = Type.Object({
  id: IdOf('The id of the management review, or its reference such as AUD-0001'),
});
const IncidentParams = Type.Object({ id: IdOf('The id of the incident, or its reference such as INC-0001') });

const ChosenControls = Type.Object({
  controls: Type.Array(Type.String(), {
    description: 'The ids of the controls to link: at least one, each of them one the suggestions offer',
  }),
});

/**
 * A file to import. A column name is whatever the first line of the file says, so the names in `mapping` are any
 * text: also one with a line break in it, as a spreadsheet writes a heading over two lines. A test holds that.
 */
const Import = Type.Object({
  csv: Type.String({
    description:
      'The file as text: column names in the first line; comma, semicolon or tab as separator. A `ref` column updates the record with that reference.',
  }),
  mapping: Type.Optional(
    Nullable(
      Type.Record(Type.String(), Nullable(Type.String())),
      'Column name to field key, `ref`, `title`, `status`, `owner`, or empty text to leave the column out. A column that is not named, or named with null, is matched by key or label',
    ),
  ),
  dryRun: Type.Optional(
    Nullable(
      Type.Boolean(),
      'false: import. Left out, null or true: nothing is written, the answer says per row what would happen',
    ),
  ),
  skipErrors: Type.Optional(
    Nullable(
      Type.Boolean(),
      'true: import the rows without errors and leave the others out. Left out, null or false: a file with a row in error is refused as a whole',
    ),
  ),
});

/** A change to several records. What `set` holds is what a change to one record takes, without the title. */
const BulkChange = Type.Object({
  ids: Type.Array(Type.String(), {
    description: 'The records, each by its id or its reference: at least one, at most 500',
  }),
  set: Type.Optional(
    Nullable(
      Type.Object({
        status: Loose('One of the statuses of the register'),
        owner_id: record.owner_id,
        restricted_to: record.restricted_to,
        data: record.data,
      }),
      'What changes in every record. Needed unless `delete` is true',
    ),
  ),
  delete: Type.Optional(
    Nullable(
      Type.Boolean(),
      'true: the records go to the recycle bin and `set` is passed over. It needs the permission to delete in the register',
    ),
  ),
});
const bulkAnswer = {
  200: {
    description: 'How many records were changed and how many were not, and for every record whether and why not',
    schema: {
      type: 'object',
      properties: {
        done: { type: 'integer' },
        failed: { type: 'integer' },
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              ref: { type: ['string', 'null'] },
              ok: { type: 'boolean' },
              error: { type: 'string', description: 'Why this record was left as it is' },
            },
          },
        },
      },
    },
  },
};

const NewDecision = Type.Object({
  title: Type.String({ description: 'What was decided: the title of the task. At most 300 characters' }),
  description: Loose('More about it. Null or empty: none'),
  owner_id: Loose('Who sees to it: a user, by id. Null or empty: nobody'),
  due_date: Loose('The day it is due (YYYY-MM-DD). Null or empty: none'),
});

const Acceptance = Type.Object({
  reason: Type.String({ description: 'Why the risk is accepted: a sentence, 10 to 4000 characters' }),
  validUntil: Type.Optional(
    Emptyable(IsoDate, 'The last day the acceptance holds, not in the past. Left out, null or empty: without an end'),
  ),
});
const AcceptanceParams = Type.Object({
  ...RiskParams.properties,
  aid: IdOf('The id of the acceptance'),
});

const DeadlineParams = Type.Object({
  ...IncidentParams.properties,
  rule: IdOf('The id of the reporting deadline as the settings name it, such as gdpr-breach'),
});
const Report = Type.Object({
  done: Type.Optional(
    Nullable(Type.Boolean(), 'false: take the note back. Left out, null or true: the report was made'),
  ),
  at: Loose(
    'When the report was made: a date and time such as 2026-12-01T10:00:00Z, not in the future. Left out, null or empty: now',
  ),
});

export function registerExtraRoutes(app: App): void {
  // ----- threats and the controls they suggest -----
  const suggestions = {
    summary: 'Threats and weaknesses linked to a risk, and the Annex A controls they suggest',
    params: RiskParams,
  };
  app.get('/api/risks/:id/control-suggestions', { schema: suggestions }, async (req) => {
    const user = need(req, 'risks.read');
    const rec = readable(req, req.params.id, 'risks');
    return controlSuggestions(rec.id, user);
  });
  const linkSuggested = {
    summary: 'Link suggested controls to the risk',
    params: RiskParams,
    body: ChosenControls,
    answers: { 200: object('The suggestions as they are now, and how many controls were linked') },
  };
  app.post('/api/risks/:id/control-suggestions', { schema: linkSuggested }, async (req) => {
    const user = need(req, 'risks.update');
    const rec = readable(req, req.params.id, 'risks');
    return applyControlSuggestions(rec.id, req.body.controls, actorOf(req), user);
  });

  // ----- import -----
  const importFile = {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: {
      summary: 'Import records from CSV text. A dry run (the default) reports per row what would happen',
      params: ModuleParams,
      body: Import,
      answers: { 200: object('The columns as they were matched, and per row what happened or would happen') },
    },
  };
  app.post('/api/records/:module/import', importFile, async (req) => {
    const { module } = req.params;
    getModule(module);
    const user = need(req, `${module}.create`, `${module}.update`);
    return importRecords(module, req.body, user, actorOf(req));
  });

  // ----- bulk edit -----
  const changeMany = {
    summary: 'Change or delete several records at once',
    description:
      'Every record is changed on its own: one that cannot be changed, or that the caller does not see, is named in the answer with the reason, and the others are changed all the same.',
    params: ModuleParams,
    body: BulkChange,
    answers: bulkAnswer,
  };
  app.post('/api/records/:module/bulk', { schema: changeMany }, async (req) => {
    const { module } = req.params;
    getModule(module);
    const user = authed(req);
    const { ids } = req.body;
    if (!ids.length) throw badRequest('ids: a list of record ids or references is required');
    if (ids.length > 500) throw badRequest('At most 500 records at once');
    const remove = req.body.delete === true;
    if (!can(user, remove ? `${module}.delete` : `${module}.update`)) throw forbidden();
    // What is left out stays as it is. Null is passed on: it takes the owner or the restriction away.
    const set = req.body.set ?? {};
    const patch: Record<string, unknown> = {};
    for (const k of ['status', 'owner_id', 'data', 'restricted_to'] as const)
      if (set[k] !== undefined) patch[k] = set[k];
    if (!remove && !Object.keys(patch).length)
      throw badRequest('set: give status, owner_id, restricted_to or data, or delete: true');
    const actor = actorOf(req);
    const results: { id: string; ref: string | null; ok: boolean; error?: string }[] = [];
    for (const id of new Set(ids)) {
      try {
        const rec = readable(req, id, module);
        if (remove) deleteRecord(rec.id, actor);
        else updateRecord(rec.id, patch, actor, { bulk: true });
        results.push({ id: rec.id, ref: rec.ref, ok: true });
      } catch (e) {
        const { message, details } = e as { message?: string; details?: unknown };
        results.push({
          id,
          ref: null,
          ok: false,
          error: [message, ...(Array.isArray(details) ? details : [])].filter(Boolean).join(': '),
        });
      }
    }
    const done = results.filter((r) => r.ok).length;
    audit({
      actor,
      action: remove ? 'records.bulk_deleted' : 'records.bulk_updated',
      entityType: module,
      summary: `${done} of ${results.length} records`,
      details: { set: remove ? undefined : patch },
    });
    return { done, failed: results.length - done, results };
  });

  // ----- saved views -----
  const viewsOf = {
    summary: 'Saved list views of a register: the own ones and the shared ones',
    querystring: Type.Object({ module: Type.String({ description: 'The key of the register' }) }),
  };
  app.get('/api/views', { schema: viewsOf }, async (req): Promise<SavedView[]> => {
    const user = authed(req);
    const { module } = req.query;
    getModule(module);
    return all<Pick<SavedViewRow, 'id' | 'name' | 'query' | 'shared' | 'user_id'> & { owner: string | null }>(
      'SELECT v.id, v.name, v.query, v.shared, v.user_id, u.name AS owner FROM saved_views v LEFT JOIN users u ON u.id = v.user_id WHERE v.module = ? AND (v.user_id = ? OR v.shared = 1) ORDER BY v.name COLLATE NOCASE',
      module,
      user.id,
    ).map((v) => ({
      id: v.id,
      name: v.name,
      query: parse<ViewQuery>(v.query, {}),
      shared: !!v.shared,
      mine: v.user_id === user.id,
      owner: v.owner,
    }));
  });

  app.post('/api/views', { schema: { summary: 'Save a list view', body: NewView } }, async (req, reply) => {
    const user = authed(req);
    const { module } = req.body;
    getModule(module);
    if (!can(user, `${module}.read`) && !can(user, `${module}.create`)) throw forbidden();
    const name = req.body.name.trim();
    const q: Record<string, unknown> = req.body.query ?? {};
    const query: Record<string, unknown> = {};
    for (const k of VIEW_KEYS)
      if (typeof q[k] === 'string' && q[k] !== '') query[k] = (q[k] as string).slice(0, 300);
      else if (k === 'open' && q[k] === true) query[k] = true;
    if (q.filters && typeof q.filters === 'object')
      query.filters = Object.fromEntries(
        Object.entries(q.filters as object)
          .filter(([k, v]) => /^\w{1,60}$/.test(k) && typeof v === 'string' && v !== '')
          .slice(0, 20),
      );
    // A view everybody sees is for people who look after the register.
    const shared = req.body.shared === true;
    if (shared && !can(user, `${module}.update`))
      throw forbidden('Only people who may edit this register can share a view');
    if (
      one<{ n: number }>('SELECT COUNT(*) AS n FROM saved_views WHERE user_id = ? AND module = ?', user.id, module)!
        .n >= 50
    )
      throw badRequest('At most 50 views per register');
    const id = uuid();
    run(
      'INSERT INTO saved_views (id, user_id, module, name, query, shared, created_at) VALUES (?,?,?,?,?,?,?)',
      id,
      user.id,
      module,
      name,
      JSON.stringify(query),
      shared ? 1 : 0,
      now(),
    );
    reply.code(201);
    return { id, name, query, shared, mine: true, owner: user.name };
  });

  app.delete('/api/views/:id', { schema: { summary: 'Delete a saved view', params: IdParams } }, async (req) => {
    const user = authed(req);
    const v = one<SavedViewRow>('SELECT * FROM saved_views WHERE id = ?', req.params.id);
    if (!v || (v.user_id !== user.id && !v.shared)) throw notFound('View not found');
    if (v.user_id !== user.id && !can(user, 'admin.settings')) throw forbidden();
    run('DELETE FROM saved_views WHERE id = ?', v.id);
    return { ok: true };
  });

  // ----- decisions of a management review -----
  const review = (req: FastifyRequest, id: string) => {
    const rec = readable(req, id, 'audits');
    if (!isManagementReview(rec)) throw badRequest('Only a management review has decisions');
    return rec;
  };
  const decisions = {
    summary:
      'The decisions of a management review, the open ones of earlier reviews and how the previous review stands',
    params: ReviewParams,
  };
  app.get('/api/audits/:id/decisions', { schema: decisions }, async (req) =>
    decisionsOf(review(req, req.params.id), authed(req)),
  );
  const decide = {
    summary:
      'Record a decision of a management review as a task linked to it (permissions tasks.create and audits.update)',
    params: ReviewParams,
    body: NewDecision,
    answers: { 201: { description: 'The task', schema: shape('Record') } },
  };
  app.post('/api/audits/:id/decisions', { schema: decide }, async (req, reply) => {
    need(req, 'tasks.create');
    need(req, 'audits.update');
    reply.code(201);
    return addDecision(review(req, req.params.id), req.body, actorOf(req));
  });

  // ----- risk score over time -----
  // The history of a risk knows every change of its two scores. Read forwards it is the course of the risk.
  const scores = {
    summary: 'The inherent and residual score of a risk after each change, oldest first',
    params: RiskParams,
  };
  app.get('/api/risks/:id/score-history', { schema: scores }, async (req): Promise<RiskHistory> => {
    const rec = readable(req, req.params.id, 'risks');
    const num = (v: unknown) => (typeof v === 'number' ? v : null);
    const changes = all<{ ts: string; actor: string; details: string }>(
      "SELECT ts, actor, details FROM audit_log WHERE entity_id = ? AND action = 'record.updated' ORDER BY seq",
      rec.id,
    )
      .map((a) => ({
        ts: a.ts,
        actor: a.actor,
        c: parse<{ changes?: Record<string, [unknown, unknown]> }>(a.details, {}).changes ?? {},
      }))
      .filter((a) => a.c.score || a.c.residual_score);
    // The values at creation are the ones before the first change of each score, or today's when it never changed.
    const first = (key: 'score' | 'residual_score') => {
      const a = changes.find((x) => x.c[key]);
      return num(a ? a.c[key][0] : rec.data[key]);
    };
    let score = first('score'),
      residual = first('residual_score');
    const points: RiskHistory['points'] = [{ ts: rec.created_at, actor: null, score, residual }];
    for (const a of changes) {
      if (a.c.score) score = num(a.c.score[1]);
      if (a.c.residual_score) residual = num(a.c.residual_score[1]);
      points.push({ ts: a.ts, actor: a.actor, score, residual });
    }
    return { appetite: getSettings().risk.appetite, points };
  });

  // ----- risk acceptance -----
  const acceptances = {
    summary: 'Risk appetite, score and the formal acceptances of a risk, with seal check',
    params: RiskParams,
  };
  app.get('/api/risks/:id/acceptance', { schema: acceptances }, async (req) =>
    acceptancesOf(readable(req, req.params.id, 'risks').id),
  );
  const accept = {
    summary: 'Accept a risk formally (permission risks.accept)',
    params: RiskParams,
    body: Acceptance,
    answers: { 201: object('The acceptances of the risk as they are now') },
  };
  app.post('/api/risks/:id/acceptance', { schema: accept }, async (req, reply) => {
    const user = need(req, 'risks.accept');
    const rec = readable(req, req.params.id, 'risks');
    reply.code(201);
    return acceptRisk(rec.id, req.body, user, actorOf(req));
  });
  const revoke = {
    summary: 'Revoke an acceptance',
    params: AcceptanceParams,
    answers: { 200: object('The acceptances of the risk as they are now') },
  };
  app.delete('/api/risks/:id/acceptance/:aid', { schema: revoke }, async (req) => {
    need(req, 'risks.accept');
    const { id, aid } = req.params;
    return revokeAcceptance(readable(req, id, 'risks').id, aid, actorOf(req));
  });

  // ----- reporting deadlines of incidents -----
  const deadlineList = { type: 'array', items: { type: 'object' } };
  const deadlines = {
    summary: 'Reporting deadlines of an incident and their state',
    params: IncidentParams,
    answers: { 200: { description: 'The deadlines, the nearest first', schema: deadlineList } },
  };
  app.get('/api/incidents/:id/deadlines', { schema: deadlines }, async (req) =>
    deadlinesOf(readable(req, req.params.id, 'incidents')),
  );
  const report = {
    summary: 'Note that a report was made, or take the note back',
    params: DeadlineParams,
    body: Report,
    answers: { 200: { description: 'The deadlines of the incident as they are now', schema: deadlineList } },
  };
  app.put('/api/incidents/:id/deadlines/:rule', { schema: report }, async (req) => {
    need(req, 'incidents.update');
    const { id, rule } = req.params;
    return markDeadline(readable(req, id, 'incidents').id, rule, req.body, actorOf(req));
  });

  // ----- second factor -----
  const sessionOnly = (req: FastifyRequest) => {
    const u = authed(req);
    if (u.via !== 'session') throw new HttpError(403, 'The second factor can only be managed in the browser');
    return u;
  };
  const limit = { config: { rateLimit: { max: 10, timeWindow: '5 minutes' } } };

  const setUp = {
    ...limit,
    schema: {
      summary: 'Start setting up a second factor: returns the secret for the authenticator app (browser session only)',
      body: Type.Object({ password: Password() }),
    },
  };
  app.post('/api/me/totp/setup', setUp, async (req) => {
    const u = sessionOnly(req);
    const row = one<Pick<UserRow, 'password_hash' | 'totp_enabled'>>(
      'SELECT password_hash, totp_enabled FROM users WHERE id = ?',
      u.id,
    );
    if (!row?.password_hash)
      throw badRequest('This account signs in through single sign-on. The second factor is asked for there.');
    if (row.totp_enabled) throw badRequest('A second factor is set up already. Remove it first.');
    if (!(await verifyPassword(req.body.password, row.password_hash))) throw badRequest('The password is not correct');
    const secret = newSecret();
    storeSecret(u.id, secret);
    return { secret, uri: otpauthUri(secret, u.email, productName()) };
  });

  const confirm = {
    ...limit,
    schema: {
      summary: 'Confirm the setup with a code; returns the recovery codes once',
      body: Type.Object({ code: Type.String({ maxLength: 100, description: 'The code the authenticator app shows' }) }),
    },
  };
  app.post('/api/me/totp/enable', confirm, async (req) => {
    const u = sessionOnly(req);
    const row = one<Pick<UserRow, 'totp_secret' | 'totp_enabled'>>(
      'SELECT totp_secret, totp_enabled FROM users WHERE id = ?',
      u.id,
    );
    const secret = row ? pendingSecret(row) : null;
    if (!secret || row?.totp_enabled) throw badRequest('Start the setup first');
    const step = matchStep(secret, req.body.code);
    if (step === null) throw badRequest('The code is not correct. Check the time on your phone and try the next code.');
    const codes = newRecoveryCodes();
    run(
      'UPDATE users SET totp_enabled = 1, totp_recovery = ?, totp_last_step = ? WHERE id = ?',
      JSON.stringify(codes.hashed),
      step,
      u.id,
    );
    audit({ actor: actorOf(req), action: 'auth.totp_enabled', entityType: 'user', entityId: u.id, summary: u.email });
    return { recoveryCodes: codes.plain };
  });

  const Removal = Type.Object({
    password: Type.Optional(Type.String({ maxLength: 1000, format: 'password' })),
    code: Type.Optional(Type.String({ maxLength: 100, description: 'A code from the app or a recovery code' })),
  });
  const remove = {
    ...limit,
    schema: {
      summary: 'Remove the second factor',
      description:
        'Password and code are asked for when a second factor is switched on. A setup that was only started is dropped without them.',
      body: Removal,
    },
  };
  app.post('/api/me/totp/disable', remove, async (req) => {
    const u = sessionOnly(req);
    const row = one<Pick<UserRow, 'password_hash' | 'totp_enabled'>>(
      'SELECT password_hash, totp_enabled FROM users WHERE id = ?',
      u.id,
    );
    if (!row?.totp_enabled) {
      clearTotp(u.id);
      return { ok: true };
    }
    if (!(await verifyPassword(req.body.password ?? '', row.password_hash)))
      throw badRequest('The password is not correct');
    if (!verifySecondFactor(u.id, req.body.code)) throw badRequest('The code is not correct');
    clearTotp(u.id);
    audit({ actor: actorOf(req), action: 'auth.totp_disabled', entityType: 'user', entityId: u.id, summary: u.email });
    return { ok: true };
  });

  /** For someone who lost the phone and the recovery codes. The emergency administrator uses the command line instead. */
  const reset = {
    summary: 'Remove the second factor of a user who lost it, and end their sessions',
    params: IdParams,
  };
  app.delete('/api/admin/users/:id/totp', { schema: reset }, async (req) => {
    need(req, 'admin.users');
    const target = one<Pick<UserRow, 'id' | 'email'>>('SELECT id, email FROM users WHERE id = ?', req.params.id);
    if (!target) throw notFound('User not found');
    if (target.email === config.adminEmail)
      throw forbidden('The second factor of the emergency administrator is reset on the command line (reset-admin)');
    clearTotp(target.id);
    run('DELETE FROM sessions WHERE user_id = ?', target.id);
    audit({
      actor: actorOf(req),
      action: 'auth.totp_reset',
      entityType: 'user',
      entityId: target.id,
      summary: target.email,
    });
    return { ok: true };
  });
}
