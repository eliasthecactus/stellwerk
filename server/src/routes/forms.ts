import { Type } from 'typebox';
import { all, one, run, parse } from '../db.js';
import { now, uuid } from '../crypto.js';
import { actorOf, need, notFound, str, type AuthUser } from '../http.js';
import type { FormRequestRow, FormRow } from '../rows.js';
import type { FormSummary, SentForm } from '../shared.js';
import { audit } from '../services/audit.js';
import {
  FORM_FIELD_TYPES,
  cleanFormFields,
  createFormRequest,
  getForm,
  publicView,
  requestDetail,
  saveDraft,
  submitForm,
  type FormField,
} from '../services/forms.js';
import { mayRead } from '../services/records.js';
import { Emptyable, IdOf, IsoDate, Loose, Nullable, OneOf, TokenParams, everybody, type App } from '../schemas.js';

const tags = ['Forms'];
const FormParams = Type.Object({ id: IdOf('The id of the form') });
const CopyParams = Type.Object({ id: IdOf('The id of the sent copy') });

/**
 * A question of a form, or a heading or a text between the questions. `cleanFormFields` reads it: it gives a
 * question without a usable key one, cuts what is too long, and says in its own words what a question lacks.
 */
const Question = Type.Object({
  key: Loose(
    'What the answer is kept under: lower-case letters, digits and underscores, at most 60. Left out, null or anything else: `q1`, `q2` and so on, by position',
  ),
  label: Type.String({
    description: 'The question as the recipient reads it, or the heading or the text. Cut after 500 characters',
  }),
  type: OneOf(FORM_FIELD_TYPES, '`section` is a heading and `info` a text to read: neither is answered'),
  help: Loose('A hint under the question. Cut after 2000 characters'),
  required: Type.Optional(
    Nullable(
      Type.Boolean(),
      'true: the form cannot be submitted without an answer to this. Passed over for `section` and `info`',
    ),
  ),
  options: Type.Optional(
    Nullable(
      Type.Array(Type.String()),
      'The choices of `select`, `radio` and `checkbox`, which need at least one. Empty ones and repeats are left out, each is cut after 300 characters',
    ),
  ),
});

const texts = {
  description: Loose('What the form is for. At most 2000 characters. Null or empty: none'),
  intro: Loose('What the recipient reads above the questions. At most 10000 characters. Null or empty: none'),
};
// A new form is active: it is archived later, with a change or by deleting it once it was sent.
const NewForm = Type.Object({
  name: Type.String({ description: 'At most 200 characters' }),
  ...texts,
  fields: Type.Optional(
    Nullable(Type.Array(Question), 'The questions, in their order: at most 200. Left out or null: none yet'),
  ),
  require_signature: Type.Optional(
    Nullable(
      Type.Boolean(),
      'false: the form is submitted without a signature. Left out, null or true: the recipient signs with their name and a drawn signature',
    ),
  ),
});
// What is left out stays as it is. Null is no way to leave a flag or the questions out: it said "off" for a flag
// before the route had a schema, and nobody reading a request would guess that.
const FormChange = Type.Object({
  name: Type.Optional(Type.String({ description: 'At most 200 characters' })),
  ...texts,
  fields: Type.Optional(
    Type.Array(Question, {
      description: 'All questions, in their order: they take the place of the ones the form has. At most 200',
    }),
  ),
  require_signature: Type.Optional(Type.Boolean({ description: 'Whether the recipient signs' })),
  active: Type.Optional(
    Type.Boolean({ description: 'false: the form is archived and can no longer be sent. true: it is back' }),
  ),
});
const DeleteQuery = Type.Object({
  // `withRequests=` with nothing after it counts as left out: where nothing is allowed, empty text in an address is
  // nothing.
  withRequests: Type.Optional(
    Nullable(
      Type.Boolean(),
      'true: the form is deleted with every copy that was sent and every answer. Left out or false: a form that was sent is archived',
    ),
  ),
});
const deleted = {
  200: {
    description: 'Whether the form was archived or deleted, and how many sent copies it had',
    schema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        archived: { type: 'boolean', description: 'true: the form is still there, switched off. false: it is gone' },
        requests: { type: 'integer', description: 'Copies that were sent' },
        submitted: { type: 'integer', description: 'Copies that came back with answers' },
      },
    },
  },
};

const CopiesQuery = Type.Object({
  formId: Type.Optional(Type.String({ description: 'Only the copies of this form, by its id' })),
  recordId: Type.Optional(Type.String({ description: 'Only the copies that belong to this record, by its id' })),
  status: Type.Optional(Type.String({ description: 'sent, opened, submitted or revoked. Anything else: none' })),
});
const list = { type: 'array', items: { type: 'object' } };

/**
 * A form to send. `createFormRequest` reads it: it takes the recipient from the record where none is named, and
 * says in its own words what does not hold.
 */
const SendForm = Type.Object({
  formId: Type.String({ description: 'The form to send, by its id. It must be active' }),
  recordId: Loose(
    'The record the answers belong to, usually a supplier, by id or by reference such as SUP-0001. Left out, null or empty: none',
  ),
  recipientName: Loose('Who fills it in. Left out, null or empty: the contact of the record, if it has one'),
  recipientEmail: Loose(
    'Where the personal link is mailed to. Left out, null or empty: the contact address of the record. Without any address no mail is sent',
  ),
  dueDate: Type.Optional(Emptyable(IsoDate, 'The day the answers are due. Left out, null or empty: none')),
  message: Loose('A few words for the mail. Cut after 5000 characters'),
  notify: Type.Optional(
    Nullable(
      Type.Boolean(),
      'false: no mail is sent, the link is passed on by other means. Left out, null or true: the recipient gets a mail',
    ),
  ),
});
const sent = {
  201: {
    description: 'Created. The personal link is in this answer and in no later one',
    schema: { type: 'object', properties: { id: { type: 'string' }, url: { type: 'string', format: 'uri' } } },
  },
};

// What a form looks like is decided by whoever built it, so the answers are checked against the form, not here.
const Answers = Type.Record(Type.String(), Type.Unknown(), { description: 'The answers, by the key of their field' });

const Draft = Type.Object({ answers: Type.Optional(Answers) });

// Name and drawing are looked at only if the form asks for a signature, and then in the words of the page.
const Submission = Type.Object({
  answers: Type.Optional(Answers),
  signature: Type.Optional(
    Type.Object({
      name: Type.Optional(Type.String({ description: 'Full name of the person who signs' })),
      image: Type.Optional(Type.String({ description: 'The drawn signature, a PNG as a data URL' })),
    }),
  ),
});

export function registerFormRoutes(app: App): void {
  const READ = ['forms.read', 'forms.manage'];
  // A request that belongs to a record is part of it, with its recipient and its answers. For somebody who may not
  // read the record it does not exist.
  const visible = (user: AuthUser, recordId: string | null) => !recordId || mayRead(user, recordId);

  const forms = {
    tags,
    summary: 'List forms',
    description: 'The active ones first, each with how many copies of it were sent and how many came back.',
    answers: { 200: { description: 'List', schema: list } },
  };
  app.get('/api/forms', { schema: forms }, async (req) => {
    need(req, ...READ);
    return all<FormRow & { requests: number; submitted: number }>(
      `SELECT f.*, (SELECT COUNT(*) FROM form_requests r WHERE r.form_id = f.id) AS requests,
              (SELECT COUNT(*) FROM form_requests r WHERE r.form_id = f.id AND r.status = 'submitted') AS submitted FROM forms f ORDER BY f.active DESC, f.name`,
    ).map((f): FormSummary => ({
      ...f,
      fields: parse<FormField[]>(f.fields, []),
      require_signature: !!f.require_signature,
      active: !!f.active,
    }));
  });

  const meta = { tags, summary: 'Question types a form can have' };
  app.get('/api/forms/meta', { schema: meta }, async (req) => {
    need(req, ...READ);
    return { fieldTypes: FORM_FIELD_TYPES };
  });

  const make = {
    tags,
    summary: 'Create a form',
    body: NewForm,
    answers: { 201: { description: 'The form' } },
  };
  app.post('/api/forms', { schema: make }, async (req, reply) => {
    const user = need(req, 'forms.manage');
    const b = req.body;
    const id = uuid();
    run(
      'INSERT INTO forms (id, name, description, intro, fields, require_signature, active, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,1,?,?,?)',
      id,
      str(b.name, 'name', { max: 200 }),
      str(b.description, 'description', { optional: true, max: 2000 }),
      str(b.intro, 'intro', { optional: true, max: 10_000 }),
      JSON.stringify(cleanFormFields(b.fields ?? [])),
      b.require_signature === false ? 0 : 1,
      user.id,
      now(),
      now(),
    );
    audit({ actor: actorOf(req), action: 'form.created', entityType: 'form', entityId: id, summary: b.name });
    reply.code(201);
    return getForm(id);
  });

  const read = { tags, summary: 'Get a form', params: FormParams, answers: { 200: { description: 'Form' } } };
  app.get('/api/forms/:id', { schema: read }, async (req) => {
    need(req, ...READ);
    return getForm(req.params.id);
  });

  const change = {
    tags,
    summary: 'Update a form',
    description:
      'What is left out stays as it is. Copies that were sent before keep the questions they were sent with.',
    params: FormParams,
    body: FormChange,
    answers: { 200: { description: 'Form' } },
  };
  app.put('/api/forms/:id', { schema: change }, async (req) => {
    need(req, 'forms.manage');
    const f = getForm(req.params.id);
    const b = req.body;
    run(
      'UPDATE forms SET name = ?, description = ?, intro = ?, fields = ?, require_signature = ?, active = ?, updated_at = ? WHERE id = ?',
      b.name !== undefined ? str(b.name, 'name', { max: 200 }) : f.name,
      b.description !== undefined ? str(b.description, 'description', { optional: true, max: 2000 }) : f.description,
      b.intro !== undefined ? str(b.intro, 'intro', { optional: true, max: 10_000 }) : f.intro,
      JSON.stringify(b.fields !== undefined ? cleanFormFields(b.fields) : f.fields),
      (b.require_signature ?? f.require_signature) ? 1 : 0,
      (b.active ?? f.active) ? 1 : 0,
      now(),
      f.id,
    );
    audit({
      actor: actorOf(req),
      action: 'form.updated',
      entityType: 'form',
      entityId: f.id,
      summary: b.name ?? f.name,
    });
    return getForm(f.id);
  });

  const remove = {
    tags,
    summary: 'Archive a form that was sent, or delete it (with ?withRequests=true also every sent copy)',
    description:
      'A form that was never sent is deleted. One that was sent is evidence: it is archived, and deleted only when that is asked for.',
    params: FormParams,
    querystring: DeleteQuery,
    answers: deleted,
  };
  app.delete('/api/forms/:id', { schema: remove }, async (req) => {
    need(req, 'forms.manage');
    const f = getForm(req.params.id);
    const used = one<{ n: number; submitted: number }>(
      "SELECT COUNT(*) AS n, COALESCE(SUM(status = 'submitted'), 0) AS submitted FROM form_requests WHERE form_id = ?",
      f.id,
    )!;
    // Forms that were already sent keep their evidence: they are archived, unless deleting them with every
    // sent copy and answer is asked for explicitly (?withRequests=true).
    if (used.n && req.query.withRequests !== true) {
      run('UPDATE forms SET active = 0 WHERE id = ?', f.id);
      audit({ actor: actorOf(req), action: 'form.archived', entityType: 'form', entityId: f.id, summary: f.name });
      return { ok: true, archived: true, requests: used.n, submitted: used.submitted };
    }
    run('DELETE FROM forms WHERE id = ?', f.id);
    audit({
      actor: actorOf(req),
      action: 'form.deleted',
      entityType: 'form',
      entityId: f.id,
      summary: f.name,
      details: { requestsDeleted: used.n, submittedDeleted: used.submitted },
    });
    return { ok: true, archived: false, requests: used.n, submitted: used.submitted };
  });

  const copies = {
    tags,
    summary: 'List form requests',
    description:
      'The copies of forms that were sent, newest first, 300 at most. A copy that belongs to a record the caller may not read is left out.',
    querystring: CopiesQuery,
    answers: { 200: { description: 'Requests', schema: list } },
  };
  app.get('/api/form-requests', { schema: copies }, async (req): Promise<SentForm[]> => {
    const user = need(req, ...READ);
    const q = req.query;
    const where: string[] = [],
      params: unknown[] = [];
    if (q.formId) {
      where.push('fr.form_id = ?');
      params.push(q.formId);
    }
    if (q.recordId) {
      where.push('fr.record_id = ?');
      params.push(q.recordId);
    }
    if (q.status) {
      where.push('fr.status = ?');
      params.push(q.status);
    }
    const seen = new Map<string | null, boolean>();
    return all<
      Pick<
        FormRequestRow,
        'id' | 'form_id' | 'status' | 'recipient_name' | 'recipient_email' | 'due_date' | 'created_at' | 'submitted_at'
      > & {
        form_name: string;
        record_id: string | null;
        record_ref: string | null;
        record_title: string | null;
        record_module: string | null;
      }
    >(
      `SELECT fr.id, fr.form_id, f.name AS form_name, fr.status, fr.recipient_name, fr.recipient_email, fr.due_date, fr.created_at, fr.submitted_at,
              rec.id AS record_id, rec.ref AS record_ref, rec.title AS record_title, rec.module AS record_module
       FROM form_requests fr JOIN forms f ON f.id = fr.form_id LEFT JOIN records rec ON rec.id = fr.record_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY fr.created_at DESC`,
      // As one list, not behind `...`: see `db.ts`.
      params,
    )
      .filter((r) => {
        if (!seen.has(r.record_id)) seen.set(r.record_id, visible(user, r.record_id));
        return seen.get(r.record_id);
      })
      .slice(0, 300);
  });

  const send = {
    tags,
    summary: 'Send a form to a supplier or another person',
    description:
      'Makes a copy of the form as it is now, with a personal link. The link is mailed to the recipient, unless there is no address or `notify` is false.',
    body: SendForm,
    answers: sent,
  };
  app.post('/api/form-requests', { schema: send }, async (req, reply) => {
    const user = need(req, 'forms.manage');
    const b = req.body;
    const r = createFormRequest(
      {
        formId: str(b.formId, 'formId'),
        recordId: b.recordId || null,
        recipientName: b.recipientName ?? undefined,
        recipientEmail: b.recipientEmail ?? undefined,
        dueDate: b.dueDate || null,
        message: b.message ?? undefined,
        notify: b.notify ?? undefined,
      },
      actorOf(req),
      user,
    );
    reply.code(201);
    // The personal link is returned once, so it can be passed on by other means than mail.
    return { id: r.id, url: r.url };
  });

  const copy = {
    tags,
    summary: 'Get a request with answers, signature and seal check',
    params: CopyParams,
    answers: { 200: { description: 'Request' } },
  };
  app.get('/api/form-requests/:id', { schema: copy }, async (req) => {
    const user = need(req, ...READ);
    const d = requestDetail(req.params.id);
    if (!visible(user, d.record?.id ?? null)) throw notFound('Form request not found');
    return d;
  });

  const revoke = {
    tags,
    summary: 'Withdraw a request that was not submitted yet',
    description: 'The personal link stops working. A copy that was submitted stays as it is.',
    params: CopyParams,
    answers: { 200: { description: 'Revoked' } },
  };
  app.post('/api/form-requests/:id/revoke', { schema: revoke }, async (req) => {
    const user = need(req, 'forms.manage');
    const { id } = req.params;
    const r = one<Pick<FormRequestRow, 'status' | 'record_id'>>(
      'SELECT status, record_id FROM form_requests WHERE id = ?',
      id,
    );
    if (!r || !visible(user, r.record_id)) throw notFound('Form request not found');
    if (r.status !== 'submitted') run("UPDATE form_requests SET status = 'revoked' WHERE id = ?", id);
    audit({ actor: actorOf(req), action: 'form.revoked', entityType: 'form_request', entityId: id });
    return { ok: true };
  });

  const drop = {
    tags,
    summary: 'Delete a sent copy; its link stops working',
    params: CopyParams,
    answers: { 200: { description: 'Deleted' } },
  };
  app.delete('/api/form-requests/:id', { schema: drop }, async (req) => {
    const user = need(req, 'forms.manage');
    const { id } = req.params;
    const r = one<Pick<FormRequestRow, 'id' | 'status' | 'recipient_email' | 'seal' | 'record_id'> & { name: string }>(
      'SELECT r.id, r.status, r.recipient_email, r.seal, r.record_id, f.name FROM form_requests r JOIN forms f ON f.id = r.form_id WHERE r.id = ?',
      id,
    );
    if (!r || !visible(user, r.record_id)) throw notFound('Form request not found');
    // The link stops working with the row. A submitted copy is evidence: the audit log keeps its seal.
    run('DELETE FROM form_requests WHERE id = ?', id);
    audit({
      actor: actorOf(req),
      action: 'form-request.deleted',
      entityType: 'form_request',
      entityId: id,
      summary: `${r.name} (${r.recipient_email || 'no address'}, ${r.status})`,
      details: { status: r.status, seal: r.seal },
    });
    return { ok: true };
  });

  // ----- public, reached with the personal link only -----
  const limit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  const link = { security: everybody, params: TokenParams };

  const view = { ...limit, schema: { summary: 'A sent form as its recipient sees it', ...link } };
  app.get('/api/public/forms/:token', view, async (req) => publicView(req.params.token));

  const draft = { ...limit, schema: { summary: 'Save the answers as a draft', ...link, body: Draft } };
  app.put('/api/public/forms/:token', draft, async (req) => {
    saveDraft(req.params.token, req.body.answers);
    return { ok: true };
  });

  const submit = {
    ...limit,
    schema: {
      summary: 'Submit the answers, with the signature if the form asks for one',
      ...link,
      body: Submission,
    },
  };
  app.post('/api/public/forms/:token/submit', submit, async (req) =>
    submitForm(req.params.token, req.body, {
      ip: req.ip,
      userAgent: String(req.headers['user-agent'] || ''),
    }),
  );
}
