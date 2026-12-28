import { one, run, parse } from '../db.js';
import { canonical, hmac, now, randomToken, sha256, uuid } from '../crypto.js';
import { config } from '../config.js';
import { badRequest, notFound, HttpError, isEmail, type Actor } from '../http.js';
import type { FormRequestRow, FormRow } from '../rows.js';
import type {
  FormAnswer,
  FormDetail,
  FormQuestion,
  FormQuestionType,
  FormSignature,
  FormSnapshot,
  PublicFormView,
  SentFormDetail,
} from '../shared.js';
import { audit } from './audit.js';
import { emit } from './events.js';
import { enqueueMail } from './mail.js';
import { getSettings, productName } from './settings.js';
import { findRecord, getRecord, mayRead, type Viewer } from './records.js';

export const FORM_FIELD_TYPES = [
  'text',
  'textarea',
  'select',
  'radio',
  'checkbox',
  'yesno',
  'date',
  'number',
  'email',
  'section',
  'info',
] as const satisfies readonly FormQuestionType[];
// What a form looks like is described once, for the server and for the web app that shows it.
export type FormField = FormQuestion;
export type Snapshot = FormSnapshot;
/** A signature as it is stored with the answers. The seal covers its name, time, address and the hash of the image. */
type Signature = FormSignature;

export function cleanFormFields(input: unknown): FormField[] {
  if (!Array.isArray(input)) throw badRequest('fields must be a list');
  if (input.length > 200) throw badRequest('A form can have at most 200 fields');
  const seen = new Set<string>();
  return input.map((raw: { [K in keyof FormField]?: unknown }, i) => {
    const type = raw?.type as FormField['type'];
    if (!FORM_FIELD_TYPES.includes(type))
      throw badRequest(`fields[${i}].type must be one of ${FORM_FIELD_TYPES.join(', ')}`);
    const label = typeof raw.label === 'string' ? raw.label.trim().slice(0, 500) : '';
    if (!label) throw badRequest(`fields[${i}].label is required`);
    let key = typeof raw.key === 'string' && /^[a-z0-9_]{1,60}$/.test(raw.key) ? raw.key : `q${i + 1}`;
    while (seen.has(key)) key += '_';
    seen.add(key);
    const f: FormField = { key, label, type };
    if (typeof raw.help === 'string' && raw.help.trim()) f.help = raw.help.trim().slice(0, 2000);
    if (raw.required === true && type !== 'section' && type !== 'info') f.required = true;
    if (['select', 'radio', 'checkbox'].includes(type)) {
      const options = Array.isArray(raw.options)
        ? raw.options
            .filter((x: unknown) => typeof x === 'string' && x.trim())
            .map((x: string) => x.trim().slice(0, 300))
        : [];
      if (!options.length) throw badRequest(`fields[${i}] needs at least one option`);
      f.options = [...new Set<string>(options)];
    }
    return f;
  });
}

/** Checks answers against the form. With `final`, required fields must be answered. */
export function cleanAnswers(fields: FormField[], input: unknown, final: boolean): Record<string, unknown> {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const issues: string[] = [];
  for (const f of fields) {
    if (f.type === 'section' || f.type === 'info') continue;
    let v = src[f.key];
    if (v === '' || v === undefined) v = null;
    if (Array.isArray(v) && !v.length) v = null;
    if (v === null) {
      if (final && f.required) issues.push(`"${f.label}" is required`);
      continue;
    }
    switch (f.type) {
      case 'checkbox':
        if (!Array.isArray(v) || v.some((x) => !f.options!.includes(x as string)))
          issues.push(`"${f.label}" has an invalid choice`);
        else out[f.key] = v;
        break;
      case 'select':
      case 'radio':
        if (!f.options!.includes(v as string)) issues.push(`"${f.label}" has an invalid choice`);
        else out[f.key] = v;
        break;
      case 'yesno':
        if (typeof v !== 'boolean') issues.push(`"${f.label}" must be yes or no`);
        else out[f.key] = v;
        break;
      case 'number': {
        const n = typeof v === 'string' ? Number(v) : v;
        if (typeof n !== 'number' || !Number.isFinite(n)) issues.push(`"${f.label}" must be a number`);
        else out[f.key] = n;
        break;
      }
      case 'email':
        if (!isEmail(v)) issues.push(`"${f.label}" must be an email address`);
        else out[f.key] = v;
        break;
      case 'date':
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) issues.push(`"${f.label}" must be a date`);
        else out[f.key] = v;
        break;
      default:
        if (typeof v !== 'string') issues.push(`"${f.label}" must be text`);
        else out[f.key] = v.slice(0, 20_000);
    }
  }
  if (issues.length) throw badRequest('Please check your answers', issues);
  return out;
}

export function getForm(id: string): FormDetail {
  const f = one<FormRow>('SELECT * FROM forms WHERE id = ?', id);
  if (!f) throw notFound('Form not found');
  return {
    ...f,
    fields: parse<FormField[]>(f.fields, []),
    require_signature: !!f.require_signature,
    active: !!f.active,
  };
}

export type RequestInput = {
  formId: string;
  recordId?: string | null;
  recipientName?: string;
  recipientEmail?: string;
  dueDate?: string | null;
  message?: string;
  notify?: boolean;
};

/** With a `viewer`, the person sending it: the record it belongs to must be one they may read. */
export function createFormRequest(input: RequestInput, actor: Actor, viewer?: Viewer) {
  const form = getForm(input.formId);
  if (!form.active) throw badRequest('This form is archived');
  const record = input.recordId ? getRecord<{ contact_email?: string; contact_name?: string }>(input.recordId) : null;
  // Its contact would become the recipient and its title would show in the list of requests.
  if (record && viewer && !mayRead(viewer, record.id)) throw notFound('Record not found');
  const email = (input.recipientEmail || record?.data.contact_email || '').trim();
  const name = (input.recipientName || record?.data.contact_name || '').trim();
  if (email && !isEmail(email)) throw badRequest('recipientEmail must be an email address');
  if (input.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate))
    throw badRequest('dueDate must be a date (YYYY-MM-DD)');
  const snapshot: Snapshot = {
    name: form.name,
    description: form.description,
    intro: form.intro,
    fields: form.fields,
    require_signature: form.require_signature,
  };
  const token = randomToken(32);
  const id = uuid();
  run(
    'INSERT INTO form_requests (id, form_id, snapshot, record_id, recipient_name, recipient_email, message, token_hash, status, due_date, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    id,
    form.id,
    JSON.stringify(snapshot),
    record?.id ?? null,
    name,
    email,
    (input.message || '').slice(0, 5000),
    sha256(token),
    'sent',
    input.dueDate || null,
    actor.id,
    now(),
  );
  const url = `${config.baseUrl}/f/${token}`;
  audit({
    actor,
    action: 'form.requested',
    entityType: 'form_request',
    entityId: id,
    summary: `${form.name} → ${email || name || 'link only'}`,
    details: { record: record?.ref },
  });
  if (email && input.notify !== false) {
    const org = getSettings().general.orgName || productName();
    const lines = [`${name ? `Hello ${name},` : 'Hello,'}`, `${org} asks you to complete the form "${form.name}".`];
    if (input.message) lines.push(input.message);
    if (input.dueDate) lines.push(`Please complete it by ${input.dueDate}.`);
    lines.push('The link is personal. Please do not forward it.');
    enqueueMail(email, `${org}: ${form.name}`, lines.join('\n\n'), { label: 'Open form', url });
  }
  return { id, token, url };
}

function byToken(token: string) {
  const r = one<FormRequestRow>('SELECT * FROM form_requests WHERE token_hash = ?', sha256(token || ''));
  if (!r) throw notFound('This link is not valid');
  if (r.status === 'revoked') throw new HttpError(410, 'This link has been withdrawn');
  return r;
}

/**
 * The form as it was when the request was sent. A copy that cannot be read has no questions to show or to check
 * answers against, and the recipient cannot do anything about it.
 */
function snapshotOf(r: Pick<FormRequestRow, 'snapshot'>): Snapshot {
  const snapshot = parse<Snapshot | null>(r.snapshot, null);
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.fields))
    throw new HttpError(409, 'This form cannot be read any more. Please ask the sender for a new link.');
  return snapshot;
}

export function publicView(token: string): PublicFormView {
  const r = byToken(token);
  const form = snapshotOf(r);
  if (r.status === 'sent') {
    run("UPDATE form_requests SET status = 'opened', opened_at = ? WHERE id = ?", now(), r.id);
    r.status = 'opened';
  }
  const signature = parse<Signature | null>(r.signature, null);
  return {
    status: r.status,
    form,
    answers: parse<Record<string, FormAnswer>>(r.answers, {}),
    recipientName: r.recipient_name,
    message: r.message,
    dueDate: r.due_date,
    submittedAt: r.submitted_at,
    signature: signature ? { name: signature.name, signedAt: signature.signedAt, image: signature.image } : null,
    seal: r.seal,
    orgName: getSettings().general.orgName || productName(),
    locale: getSettings().general.locale,
  };
}

export function saveDraft(token: string, answers: unknown): void {
  const r = byToken(token);
  if (r.status === 'submitted') throw new HttpError(409, 'This form has already been submitted');
  const snapshot = snapshotOf(r);
  run(
    'UPDATE form_requests SET answers = ? WHERE id = ?',
    JSON.stringify(cleanAnswers(snapshot.fields, answers, false)),
    r.id,
  );
}

export function sealOf(r: {
  id: string;
  snapshot: string;
  answers: string;
  signature: string | null;
  submitted_at: string;
}): string {
  const sig = parse<Signature | null>(r.signature, null);
  return hmac(
    canonical({
      id: r.id,
      form: parse(r.snapshot, {}),
      answers: parse(r.answers, {}),
      submittedAt: r.submitted_at,
      signer: sig ? { name: sig.name, signedAt: sig.signedAt, imageHash: sig.imageHash, ip: sig.ip } : null,
    }),
  );
}

export function submitForm(
  token: string,
  body: { answers?: unknown; signature?: { name?: unknown; image?: unknown } },
  meta: { ip: string; userAgent: string },
) {
  const r = byToken(token);
  if (r.status === 'submitted') throw new HttpError(409, 'This form has already been submitted');
  const snapshot = snapshotOf(r);
  const answers = cleanAnswers(snapshot.fields, body.answers, true);
  const ts = now();
  let signature: Signature | null = null;
  if (snapshot.require_signature) {
    const name = typeof body.signature?.name === 'string' ? body.signature.name.trim().slice(0, 200) : '';
    const image = typeof body.signature?.image === 'string' ? body.signature.image : '';
    if (!name) throw badRequest('Please enter your full name to sign');
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image) || image.length < 200)
      throw badRequest('Please draw your signature');
    if (image.length > 700_000) throw badRequest('The signature image is too large');
    signature = {
      name,
      image,
      imageHash: sha256(image),
      signedAt: ts,
      ip: meta.ip,
      userAgent: meta.userAgent.slice(0, 300),
    };
  }
  const row = {
    id: r.id,
    snapshot: r.snapshot,
    answers: JSON.stringify(answers),
    signature: signature ? JSON.stringify(signature) : null,
    submitted_at: ts,
  };
  const seal = sealOf(row);
  run(
    "UPDATE form_requests SET status = 'submitted', answers = ?, signature = ?, seal = ?, submitted_at = ? WHERE id = ?",
    row.answers,
    row.signature,
    seal,
    ts,
    r.id,
  );
  const record = r.record_id ? findRecord(r.record_id) : null;
  const who = signature?.name || r.recipient_name || r.recipient_email || 'external party';
  audit({
    actor: { id: null, label: `${who} (external)`, ip: meta.ip },
    action: 'form.submitted',
    entityType: 'form_request',
    entityId: r.id,
    summary: `${snapshot.name}${signature ? ' signed' : ' submitted'} by ${who}`,
    details: { seal, record: record?.ref },
  });
  if (record) {
    run(
      'INSERT INTO comments (id, record_id, user_id, body, created_at) VALUES (?,?,?,?,?)',
      uuid(),
      record.id,
      null,
      `Form "${snapshot.name}" was ${signature ? 'completed and signed' : 'completed'} by ${who}.`,
      ts,
    );
  }
  emit({ type: 'form.submitted', requestId: r.id, formId: r.form_id, record, depth: 0 });
  return { seal, submittedAt: ts };
}

/** Internal view of a request, including a check that the stored answers still match the seal. */
export function requestDetail(id: string): SentFormDetail {
  const r = one<
    FormRequestRow & {
      form_name: string;
      record_ref: string | null;
      record_title: string | null;
      record_module: string | null;
    }
  >(
    'SELECT fr.*, f.name AS form_name, rec.ref AS record_ref, rec.title AS record_title, rec.module AS record_module FROM form_requests fr JOIN forms f ON f.id = fr.form_id LEFT JOIN records rec ON rec.id = fr.record_id WHERE fr.id = ?',
    id,
  );
  if (!r) throw notFound('Form request not found');
  const signature = parse<Signature | null>(r.signature, null);
  return {
    id: r.id,
    formId: r.form_id,
    formName: r.form_name,
    status: r.status,
    recipientName: r.recipient_name,
    recipientEmail: r.recipient_email,
    message: r.message,
    dueDate: r.due_date,
    createdAt: r.created_at,
    openedAt: r.opened_at,
    submittedAt: r.submitted_at,
    record: r.record_id ? { id: r.record_id, ref: r.record_ref, title: r.record_title, module: r.record_module } : null,
    form: parse<Snapshot | null>(r.snapshot, null),
    answers: parse<SentFormDetail['answers']>(r.answers, {}),
    signature,
    seal: r.seal,
    // What was submitted has the time of it: both are written together.
    sealValid: r.status === 'submitted' ? sealOf(r as typeof r & { submitted_at: string }) === r.seal : null,
  };
}
