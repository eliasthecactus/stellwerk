import { Type } from 'typebox';
import { all, one, run, parse } from '../db.js';
import { now, uuid } from '../crypto.js';
import { actorOf, need, notFound, str, type AuthUser } from '../http.js';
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
} from '../services/forms.js';
import { mayRead } from '../services/records.js';
import { TokenParams, everybody, type App } from '../schemas.js';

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

  app.get('/api/forms', async (req) => {
    need(req, ...READ);
    return all<any>(
      `SELECT f.*, (SELECT COUNT(*) FROM form_requests r WHERE r.form_id = f.id) AS requests,
              (SELECT COUNT(*) FROM form_requests r WHERE r.form_id = f.id AND r.status = 'submitted') AS submitted FROM forms f ORDER BY f.active DESC, f.name`,
    ).map((f) => ({
      ...f,
      fields: parse(f.fields, []),
      require_signature: !!f.require_signature,
      active: !!f.active,
      fieldTypes: undefined,
    }));
  });

  app.get('/api/forms/meta', async (req) => {
    need(req, ...READ);
    return { fieldTypes: FORM_FIELD_TYPES };
  });

  app.post('/api/forms', async (req, reply) => {
    const user = need(req, 'forms.manage');
    const b = (req.body || {}) as any;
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

  app.get('/api/forms/:id', async (req) => {
    need(req, ...READ);
    return getForm((req.params as any).id);
  });

  app.put('/api/forms/:id', async (req) => {
    need(req, 'forms.manage');
    const f = getForm((req.params as any).id);
    const b = (req.body || {}) as any;
    run(
      'UPDATE forms SET name = ?, description = ?, intro = ?, fields = ?, require_signature = ?, active = ?, updated_at = ? WHERE id = ?',
      b.name !== undefined ? str(b.name, 'name', { max: 200 }) : f.name,
      b.description !== undefined ? str(b.description, 'description', { optional: true, max: 2000 }) : f.description,
      b.intro !== undefined ? str(b.intro, 'intro', { optional: true, max: 10_000 }) : f.intro,
      JSON.stringify(b.fields !== undefined ? cleanFormFields(b.fields) : f.fields),
      (b.require_signature !== undefined ? b.require_signature : f.require_signature) ? 1 : 0,
      (b.active !== undefined ? b.active : f.active) ? 1 : 0,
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

  app.delete('/api/forms/:id', async (req) => {
    need(req, 'forms.manage');
    const f = getForm((req.params as any).id);
    const used = one<{ n: number; submitted: number }>(
      "SELECT COUNT(*) AS n, COALESCE(SUM(status = 'submitted'), 0) AS submitted FROM form_requests WHERE form_id = ?",
      f.id,
    )!;
    // Forms that were already sent keep their evidence: they are archived, unless deleting them with every
    // sent copy and answer is asked for explicitly (?withRequests=true).
    const all = (req.query as any)?.withRequests === 'true';
    if (used.n && !all) {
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

  app.get('/api/form-requests', async (req) => {
    const user = need(req, ...READ);
    const q = req.query as Record<string, string>;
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
    return all<any>(
      `SELECT fr.id, fr.form_id, f.name AS form_name, fr.status, fr.recipient_name, fr.recipient_email, fr.due_date, fr.created_at, fr.submitted_at,
              rec.id AS record_id, rec.ref AS record_ref, rec.title AS record_title, rec.module AS record_module
       FROM form_requests fr JOIN forms f ON f.id = fr.form_id LEFT JOIN records rec ON rec.id = fr.record_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY fr.created_at DESC`,
      ...params,
    )
      .filter((r) => {
        if (!seen.has(r.record_id)) seen.set(r.record_id, visible(user, r.record_id));
        return seen.get(r.record_id);
      })
      .slice(0, 300);
  });

  app.post('/api/form-requests', async (req, reply) => {
    const user = need(req, 'forms.manage');
    const b = (req.body || {}) as any;
    const r = createFormRequest(
      {
        formId: str(b.formId, 'formId'),
        recordId: b.recordId || null,
        recipientName: b.recipientName,
        recipientEmail: b.recipientEmail,
        dueDate: b.dueDate || null,
        message: b.message,
        notify: b.notify,
      },
      actorOf(req),
      user,
    );
    reply.code(201);
    // The personal link is returned once, so it can be passed on by other means than mail.
    return { id: r.id, url: r.url };
  });

  app.get('/api/form-requests/:id', async (req) => {
    const user = need(req, ...READ);
    const d = requestDetail((req.params as any).id);
    if (!visible(user, d.record?.id ?? null)) throw notFound('Form request not found');
    return d;
  });

  app.post('/api/form-requests/:id/revoke', async (req) => {
    const user = need(req, 'forms.manage');
    const { id } = req.params as { id: string };
    const r = one<any>('SELECT status, record_id FROM form_requests WHERE id = ?', id);
    if (!r || !visible(user, r.record_id)) throw notFound('Form request not found');
    if (r.status !== 'submitted') run("UPDATE form_requests SET status = 'revoked' WHERE id = ?", id);
    audit({ actor: actorOf(req), action: 'form.revoked', entityType: 'form_request', entityId: id });
    return { ok: true };
  });

  app.delete('/api/form-requests/:id', async (req) => {
    const user = need(req, 'forms.manage');
    const { id } = req.params as { id: string };
    const r = one<any>(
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
