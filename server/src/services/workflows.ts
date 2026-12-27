import { cleanRequest, exchange, pick, send, type RequestInput, type RequestSpec } from './requests.js';
import { reviewDecided } from './documents.js';
import { all, one, run, parse } from '../db.js';
import { now, uuid } from '../crypto.js';
import { config } from '../config.js';
import { moduleMap } from '../modules.js';
import { badRequest, notFound, forbidden, can, isEmail, systemActor, type AuthUser, type HttpError } from '../http.js';
import type { ApprovalRow, FormRequestRow, WorkflowRow, WorkflowRunRow, WorkflowVersionRow } from '../rows.js';
import type { WorkflowVersion } from '../shared.js';
import { audit } from './audit.js';
import { subscribe, type AppEvent } from './events.js';
import { enqueueMail } from './mail.js';
import { membersOf, notify } from './inbox.js';
import { deputyOf } from './absence.js';
import { addComment, createRecord, findRecord, linkRecords, updateRecord, type Rec } from './records.js';
import { createFormRequest, type Snapshot } from './forms.js';

export const TRIGGERS = [
  'record.created',
  'record.updated',
  'status_changed',
  'form.submitted',
  'date_reached',
  'manual',
] as const;
export const STEP_TYPES = [
  'create_task',
  'send_mail',
  'set_field',
  'approval',
  'send_form',
  'add_comment',
  'webhook',
  'http_request',
] as const;
export const OPS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'empty', 'not_empty'] as const;

export type Trigger = {
  type: (typeof TRIGGERS)[number];
  module?: string;
  toStatus?: string;
  formId?: string;
  field?: string;
  daysBefore?: number;
};
export type Condition = { field: string; op: (typeof OPS)[number]; value?: unknown };
/** The steps as `cleanDefinition` writes them. */
export type Step =
  | { type: 'create_task'; title: string; description: string; assignee: string; dueInDays: number; priority: string }
  | { type: 'send_mail'; to: string; subject: string; body: string }
  | { type: 'set_field'; field: string; value: unknown }
  | { type: 'approval'; title: string; description: string; approver: string; onRejectStatus: string }
  | { type: 'send_form'; formId: string; dueInDays: number; message: string }
  | { type: 'add_comment'; body: string }
  | { type: 'webhook'; url: string }
  | { type: 'http_request'; request: RequestSpec; save: { path: string; field: string }[]; failOnError: boolean };
export type Definition = { trigger: Trigger; conditions: Condition[]; steps: Step[] };
type Ctx = {
  recordId?: string | null;
  requestId?: string | null;
  depth: number;
  trigger: string;
  startedBy?: string | null;
};

const MAX_DEPTH = 3;

/** A definition as somebody sends it. Nothing in it is checked yet. */
type DefinitionInput = {
  trigger?: {
    type?: unknown;
    module?: unknown;
    toStatus?: unknown;
    formId?: unknown;
    field?: unknown;
    daysBefore?: unknown;
  } | null;
  conditions?: unknown;
  steps?: unknown;
};

/** A step as somebody sends it. The texts named here are optional and taken as they come: nothing checks that they are text. */
type StepInput = {
  type?: unknown;
  description?: string;
  assignee?: string;
  priority?: string;
  approver?: string;
  onRejectStatus?: string;
  message?: string;
  [k: string]: unknown;
};

export function cleanDefinition(input: DefinitionInput): Definition {
  const t = input?.trigger;
  if (!t || !TRIGGERS.includes(t.type as Trigger['type']))
    throw badRequest(`trigger.type must be one of ${TRIGGERS.join(', ')}`);
  const trigger: Trigger = { type: t.type as Trigger['type'] };
  if (t.type !== 'form.submitted') {
    if (t.type !== 'manual' || t.module) {
      if (!moduleMap.has(t.module as string)) throw badRequest('trigger.module is not a known module');
      trigger.module = t.module as string;
    }
  }
  if (t.type === 'status_changed' && t.toStatus) {
    if (!moduleMap.get(trigger.module!)!.statuses.some((s) => s.value === t.toStatus))
      throw badRequest('trigger.toStatus is not a status of this module');
    trigger.toStatus = t.toStatus as string;
  }
  if (t.type === 'form.submitted' && t.formId) trigger.formId = String(t.formId);
  if (t.type === 'date_reached') {
    const f = moduleMap.get(trigger.module!)!.fields.find((x) => x.key === t.field);
    if (!f || (f.type !== 'date' && f.type !== 'datetime'))
      throw badRequest('trigger.field must be a date field of the module');
    trigger.field = t.field as string;
    trigger.daysBefore = Math.max(0, Math.min(365, Number(t.daysBefore) || 0));
  }
  const conditions: Condition[] = (Array.isArray(input.conditions) ? input.conditions : []).map(
    (c: { field?: unknown; op?: unknown; value?: unknown }, i: number) => {
      if (typeof c?.field !== 'string' || !c.field) throw badRequest(`conditions[${i}].field is required`);
      if (!OPS.includes(c.op as Condition['op']))
        throw badRequest(`conditions[${i}].op must be one of ${OPS.join(', ')}`);
      return { field: c.field, op: c.op as Condition['op'], value: c.value ?? null };
    },
  );
  if (!Array.isArray(input.steps) || !input.steps.length) throw badRequest('A workflow needs at least one step');
  if (input.steps.length > 30) throw badRequest('A workflow can have at most 30 steps');
  const steps: Step[] = input.steps.map((s: StepInput, i: number): Step => {
    if (!STEP_TYPES.includes(s?.type as Step['type']))
      throw badRequest(`steps[${i}].type must be one of ${STEP_TYPES.join(', ')}`);
    const need = (k: string) => {
      if (typeof s[k] !== 'string' || !s[k].trim()) throw badRequest(`steps[${i}].${k} is required`);
      return s[k] as string;
    };
    switch (s.type) {
      case 'create_task':
        return {
          type: s.type,
          title: need('title'),
          description: s.description || '',
          assignee: s.assignee || 'owner',
          dueInDays: Number(s.dueInDays) || 0,
          priority: s.priority || 'medium',
        };
      case 'send_mail':
        return { type: s.type, to: need('to'), subject: need('subject'), body: need('body') };
      case 'set_field':
        return { type: s.type, field: need('field'), value: s.value ?? null };
      case 'approval':
        return {
          type: s.type,
          title: need('title'),
          description: s.description || '',
          approver: s.approver || 'owner',
          onRejectStatus: s.onRejectStatus || '',
        };
      case 'send_form':
        return { type: s.type, formId: need('formId'), dueInDays: Number(s.dueInDays) || 0, message: s.message || '' };
      case 'add_comment':
        return { type: s.type, body: need('body') };
      case 'webhook': {
        const url = need('url');
        if (!/^https?:\/\//i.test(url)) throw badRequest(`steps[${i}].url must be an http(s) URL`);
        return { type: s.type, url };
      }
      case 'http_request': {
        // Whether it is a request at all is for `cleanRequest` to say.
        const request = cleanRequest(s.request as RequestInput | undefined, `steps[${i}]`);
        const save = (Array.isArray(s.save) ? s.save : [])
          .slice(0, 10)
          .filter((x: { field?: unknown } | null) => x?.field)
          .map((x: { path?: unknown; field?: unknown }) => {
            const field = String(x.field).trim();
            if (!/^[\w.]{1,80}$/.test(field)) throw badRequest(`steps[${i}]: "${field}" is not a field`);
            return {
              path: String(x.path ?? '')
                .trim()
                .slice(0, 200),
              field,
            };
          });
        return { type: s.type, request, save, failOnError: s.failOnError !== false };
      }
    }
    throw badRequest('Unknown step');
  });
  return { trigger, conditions, steps };
}

type Fields = Record<string, unknown>;
const lookup = (scope: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((x, k) => (x === null || x === undefined ? undefined : (x as Fields)[k]), scope);

function fieldValue(scope: { record: Rec | null; answers: Record<string, unknown> }, field: string): unknown {
  if (field.startsWith('answers.')) return scope.answers[field.slice(8)];
  const r = scope.record;
  if (!r) return undefined;
  if (['title', 'status', 'owner_id', 'ref', 'module'].includes(field))
    return r[field as 'title' | 'status' | 'owner_id' | 'ref' | 'module'];
  return r.data[field.replace(/^data\./, '')];
}

const DAY = /^\d{4}-\d{2}-\d{2}/;
/** Below zero, zero or above: numbers by their value, dates by the day. Anything else has no order, and no comparison holds. */
function order(a: unknown, b: unknown): number {
  const [s, t] = [String(a), String(b)];
  if (!DAY.test(s) || !DAY.test(t))
    return (typeof a === 'number' ? a : Number(a)) - (typeof b === 'number' ? b : Number(b));
  // A date against a date with a time is compared by the day.
  const n = Math.min(s.length, t.length);
  return s.slice(0, n) < t.slice(0, n) ? -1 : s.slice(0, n) > t.slice(0, n) ? 1 : 0;
}

export function matches(
  conditions: Condition[],
  scope: { record: Rec | null; answers: Record<string, unknown> },
): boolean {
  return conditions.every((c) => {
    const v = fieldValue(scope, c.field);
    const empty = v === null || v === undefined || v === '';
    switch (c.op) {
      case 'empty':
        return empty;
      case 'not_empty':
        return !empty;
      case 'eq':
        return String(v ?? '') === String(c.value ?? '');
      case 'ne':
        return String(v ?? '') !== String(c.value ?? '');
      case 'contains':
        return String(v ?? '')
          .toLowerCase()
          .includes(String(c.value ?? '').toLowerCase());
      case 'gt':
        return !empty && order(v, c.value) > 0;
      case 'gte':
        return !empty && order(v, c.value) >= 0;
      case 'lt':
        return !empty && order(v, c.value) < 0;
      case 'lte':
        return !empty && order(v, c.value) <= 0;
    }
  });
}

/** The placeholders of a workflow for one record, for the test button in the editor. */
export const sampleScope = (recordId?: string | null) =>
  scopeOf({ recordId: recordId || null, depth: 0, trigger: 'test' });

function scopeOf(ctx: Ctx) {
  const record = ctx.recordId ? findRecord(ctx.recordId) : null;
  const req = ctx.requestId ? one<FormRequestRow>('SELECT * FROM form_requests WHERE id = ?', ctx.requestId) : null;
  const answers = parse<Record<string, unknown>>(req?.answers, {});
  const form = req
    ? {
        name: parse<Partial<Snapshot>>(req.snapshot, {}).name,
        recipient: req.recipient_name,
        email: req.recipient_email,
        submittedAt: req.submitted_at,
      }
    : null;
  const url = record ? `${config.baseUrl}/m/${record.module}/${record.id}` : config.baseUrl;
  return { record, answers, form, url, today: new Date().toISOString().slice(0, 10) };
}

export function render(template: string, scope: object, mode: 'text' | 'url' | 'json' = 'text'): string {
  // {{path}} inserts a value escaped for where it stands: URL-encoded in a URL, as JSON string content in a JSON body.
  // {{json path}} inserts the value as JSON (with quotes for text), {{raw path}} inserts it unchanged.
  return template.replace(/\{\{\s*(?:(json|raw|url)\s+)?([\w.]+)\s*\}\}/g, (_, how, path) => {
    const v = lookup(scope, path);
    if (how === 'json') return JSON.stringify(v ?? null);
    const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (how === 'raw') return s;
    if (how === 'url' || mode === 'url') return encodeURIComponent(s);
    if (mode === 'json') return JSON.stringify(s).slice(1, -1);
    return s;
  });
}

function userEmail(id: string | null | undefined): string[] {
  if (!id) return [];
  const u = one<{ email: string }>('SELECT email FROM users WHERE id = ? AND active = 1', id);
  return u ? [u.email] : [];
}

/** Resolves a recipient expression: owner, creator, supplier, user:<id>, group:<id> or a plain address. */
function recipients(to: string, record: Rec | null): string[] {
  const out = new Set<string>();
  for (const part of to
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (part === 'owner') userEmail(record?.owner_id).forEach((e) => out.add(e));
    else if (part === 'creator') userEmail(record?.created_by).forEach((e) => out.add(e));
    else if (part === 'supplier') {
      if (isEmail(record?.data.contact_email)) out.add(record!.data.contact_email);
    } else if (part.startsWith('user:')) userEmail(part.slice(5)).forEach((e) => out.add(e));
    else if (part.startsWith('group:'))
      all<{ email: string }>(
        'SELECT u.email FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ? AND u.active = 1',
        part.slice(6),
      ).forEach((u) => out.add(u.email));
    else if (isEmail(part)) out.add(part);
  }
  return [...out];
}

function resolveUser(expr: string, record: Rec | null): string | null {
  if (expr === 'owner') return record?.owner_id ?? null;
  if (expr === 'creator') return record?.created_by ?? null;
  if (expr.startsWith('user:')) return one('SELECT 1 FROM users WHERE id = ?', expr.slice(5)) ? expr.slice(5) : null;
  return null;
}

const addDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function executeStep(
  step: Step,
  ctx: Ctx,
  runId: string,
  index: number,
): Promise<{ wait?: boolean; note: string }> {
  const scope = scopeOf(ctx);
  const { record } = scope;
  const opts = { depth: ctx.depth + 1 };
  switch (step.type) {
    case 'create_task': {
      const task = createRecord(
        'tasks',
        {
          title: render(step.title, scope),
          owner_id: resolveUser(step.assignee, record),
          data: {
            description: render(step.description || '', scope),
            priority: step.priority,
            due_date: step.dueInDays ? addDays(step.dueInDays) : null,
          },
          // The task names the record it is about, so it is seen by the same people.
          restricted_to: record?.restricted_to ?? null,
        },
        systemActor,
        opts,
      );
      if (record) linkRecords(task.id, record.id, 'related', systemActor);
      return { note: `Created task ${task.ref}` };
    }
    case 'send_mail': {
      const to = recipients(step.to, record);
      for (const addr of to)
        enqueueMail(
          addr,
          render(step.subject, scope),
          render(step.body, scope),
          record ? { label: `Open ${record.ref}`, url: scope.url } : undefined,
        );
      return { note: to.length ? `Queued mail to ${to.join(', ')}` : 'No recipients found, no mail sent' };
    }
    case 'set_field': {
      if (!record) return { note: 'No record in context, skipped' };
      const value = typeof step.value === 'string' ? render(step.value, scope) : step.value;
      const patch = ['status', 'title', 'owner_id'].includes(step.field)
        ? { [step.field]: value }
        : { data: { [step.field]: value } };
      updateRecord(record.id, patch, systemActor, opts);
      return { note: `Set ${step.field} to ${JSON.stringify(value)}` };
    }
    case 'add_comment': {
      if (!record) return { note: 'No record in context, skipped' };
      addComment(record.id, render(step.body, scope), systemActor);
      return { note: 'Added comment' };
    }
    case 'send_form': {
      const r = createFormRequest(
        {
          formId: step.formId,
          recordId: record?.id,
          dueDate: step.dueInDays ? addDays(step.dueInDays) : null,
          message: render(step.message || '', scope),
        },
        systemActor,
      );
      return { note: `Sent form request ${r.id}` };
    }
    case 'webhook': {
      let target: URL;
      try {
        target = new URL(step.url);
      } catch {
        throw new Error('The webhook address is not a valid URL');
      }
      const res = await exchange(target, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'Stellwerk' },
        body: JSON.stringify({ event: ctx.trigger, record, answers: scope.answers, form: scope.form, url: scope.url }),
        timeout: 10_000,
        read: false,
      });
      if (!res.ok) throw new Error(`Webhook answered with status ${res.status}`);
      return { note: `Webhook delivered (${res.status})` };
    }
    case 'http_request': {
      const res = await send(step.request, (s, mode) => render(s, scope, mode));
      if (!res.ok && step.failOnError !== false)
        throw new Error(
          `${step.request.method} ${res.url} answered with status ${res.status}: ${res.text.slice(0, 200)}`,
        );
      const saved: string[] = [];
      if (record && res.ok && step.save?.length) {
        const answer = res.json !== undefined ? res.json : res.text;
        const patch: { status?: unknown; title?: unknown; data: Record<string, unknown> } = { data: {} };
        for (const s of step.save) {
          const v = pick(answer, s.path);
          const value = v === undefined ? null : typeof v === 'object' && v !== null ? JSON.stringify(v) : v;
          if (['status', 'title'].includes(s.field)) patch[s.field as 'status' | 'title'] = value;
          else patch.data[s.field.replace(/^data\./, '')] = value;
          saved.push(s.field);
        }
        updateRecord(record.id, patch, systemActor, opts);
      }
      return {
        note: `${step.request.method} ${res.url} answered ${res.status}${saved.length ? `, saved ${saved.join(', ')}` : ''}`,
      };
    }
    case 'approval': {
      const approver = String(step.approver);
      const userId = resolveUser(approver, record);
      const groupId =
        approver.startsWith('group:') && one('SELECT 1 FROM groups WHERE id = ?', approver.slice(6))
          ? approver.slice(6)
          : null;
      if (!userId && !groupId)
        throw new Error('Approval step has no approver (record has no owner, or the user or group no longer exists)');
      const id = uuid();
      const title = render(step.title, scope);
      run(
        'INSERT INTO approvals (id, run_id, step_index, record_id, title, description, assignee_user_id, assignee_group_id, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        id,
        runId,
        index,
        record?.id ?? null,
        title,
        render(step.description || '', scope),
        userId,
        groupId,
        'pending',
        now(),
      );
      // Somebody who is away is still asked, and so is their deputy, who can decide in their place.
      const deputy = deputyOf(userId);
      const to = userId
        ? [...userEmail(userId), ...(deputy ? [deputy.email] : [])]
        : recipients(`group:${groupId}`, record);
      for (const addr of to)
        enqueueMail(
          addr,
          `Approval requested: ${title}`,
          `Your decision is requested${record ? ` for ${record.ref} ${record.title}` : ''}.`,
          { label: 'Review and decide', url: `${config.baseUrl}/work` },
        );
      notify(userId ? [userId, deputy?.id] : membersOf(groupId!), {
        kind: 'approval',
        title,
        ref: record?.ref,
        link: '/work',
        recordId: record?.id,
      });
      return { wait: true, note: `Waiting for approval "${title}"` };
    }
  }
  return { note: 'Unknown step, skipped' };
}

function log(runId: string, entry: object): void {
  const r = one<{ log: string }>('SELECT log FROM workflow_runs WHERE id = ?', runId);
  const list = parse<object[]>(r?.log, []);
  list.push({ ts: now(), ...entry });
  run('UPDATE workflow_runs SET log = ? WHERE id = ?', JSON.stringify(list), runId);
}

/**
 * A run follows the definition it started with: editing a workflow while somebody still has to decide an approval
 * must not repeat, skip or swap the steps that come after. Changes apply to new runs.
 *
 * A run from before version 0.9.3 has no definition of its own. It follows the version of the workflow that was the
 * current one when it started. Where the versions do not reach back that far, because the workflow was changed
 * between the start of the run and the upgrade that began to keep them, nobody knows its steps and there is none.
 */
const RUN_WITH_DEFINITION = `SELECT wr.id, wr.status, wr.context, wr.step_index, COALESCE(wr.definition,
  (SELECT v.definition FROM workflow_versions v WHERE v.workflow_id = wr.workflow_id AND v.saved_at <= wr.started_at ORDER BY v.version DESC LIMIT 1)
  ) AS definition FROM workflow_runs wr WHERE wr.id = ?`;
type RunWithDefinition = Pick<WorkflowRunRow, 'id' | 'status' | 'context' | 'step_index'> & {
  definition: string | null;
};
const STEPS_UNKNOWN =
  'The steps this run started with are not known any more: it is from before runs kept them, and the workflow was changed afterwards. It stops here rather than go on with other steps. Start the workflow again.';

/** Ends a run for a reason that lies in the run itself, not in one of its steps. */
function failRun(runId: string, note: string): void {
  log(runId, { ok: false, note });
  run("UPDATE workflow_runs SET status = 'failed', finished_at = ? WHERE id = ?", now(), runId);
}

async function executeRun(runId: string): Promise<void> {
  const r = one<RunWithDefinition>(RUN_WITH_DEFINITION, runId);
  if (!r || r.status !== 'running') return;
  if (r.definition === null) return failRun(runId, STEPS_UNKNOWN);
  const def = parse<Definition>(r.definition, { trigger: { type: 'manual' }, conditions: [], steps: [] });
  const ctx = parse<Ctx>(r.context, { depth: 0, trigger: 'manual' });
  for (let i = r.step_index; i < def.steps.length; i++) {
    try {
      const result = await executeStep(def.steps[i], ctx, runId, i);
      log(runId, { step: i, type: def.steps[i].type, ok: true, note: result.note });
      if (result.wait) {
        run("UPDATE workflow_runs SET status = 'waiting', step_index = ? WHERE id = ?", i, runId);
        return;
      }
    } catch (err) {
      const message = (err as Partial<HttpError> | null)?.details
        ? `${(err as HttpError).message}: ${([] as unknown[]).concat((err as HttpError).details).join('; ')}`
        : String((err as Error | null)?.message || err);
      log(runId, { step: i, type: def.steps[i].type, ok: false, note: message });
      run("UPDATE workflow_runs SET status = 'failed', step_index = ?, finished_at = ? WHERE id = ?", i, now(), runId);
      return;
    }
  }
  run(
    "UPDATE workflow_runs SET status = 'completed', step_index = ?, finished_at = ? WHERE id = ?",
    def.steps.length,
    now(),
    runId,
  );
}

// ----- versions -----

export const currentVersion = (workflowId: string): number =>
  one<{ v: number }>('SELECT COALESCE(MAX(version), 0) AS v FROM workflow_versions WHERE workflow_id = ?', workflowId)!
    .v;

/** Keeps the state of a workflow as its next version, unless nothing that a version holds has changed. */
export function keepVersion(workflowId: string, savedBy: string | null, note?: string): number {
  const w = one<{ name: string; description: string; definition: string }>(
    'SELECT name, description, definition FROM workflows WHERE id = ?',
    workflowId,
  );
  if (!w) return 0;
  const last = one<{ version: number; name: string; description: string; definition: string }>(
    'SELECT version, name, description, definition FROM workflow_versions WHERE workflow_id = ? ORDER BY version DESC LIMIT 1',
    workflowId,
  );
  if (last && last.name === w.name && last.description === w.description && last.definition === w.definition)
    return last.version;
  const version = (last?.version ?? 0) + 1;
  run(
    'INSERT INTO workflow_versions (workflow_id, version, name, description, definition, saved_by, saved_at, note) VALUES (?,?,?,?,?,?,?,?)',
    workflowId,
    version,
    w.name,
    w.description,
    w.definition,
    savedBy,
    now(),
    note ?? null,
  );
  return version;
}

export function versionsOf(workflowId: string): WorkflowVersion[] {
  const rows = all<Omit<WorkflowVersionRow, 'workflow_id'>>(
    'SELECT version, name, description, definition, saved_by, saved_at, note FROM workflow_versions WHERE workflow_id = ? ORDER BY version DESC',
    workflowId,
  );
  return rows.map((v, i) => ({ ...v, definition: parse(v.definition, {}), current: i === 0 }));
}

/** Makes an earlier version the current one again. It becomes a new version, so nothing in between is lost. Running runs keep theirs. */
export function revertTo(workflowId: string, version: number, savedBy: string | null): number {
  const v = one<{ name: string; description: string; definition: string }>(
    'SELECT name, description, definition FROM workflow_versions WHERE workflow_id = ? AND version = ?',
    workflowId,
    version,
  );
  if (!v) throw notFound('This workflow has no such version');
  // Registers, fields and people may have changed since: the old definition is checked like a new one.
  const def = JSON.stringify(cleanDefinition(parse(v.definition, {})));
  run(
    'UPDATE workflows SET name = ?, description = ?, definition = ?, updated_at = ? WHERE id = ?',
    v.name,
    v.description,
    def,
    now(),
    workflowId,
  );
  return keepVersion(workflowId, savedBy, `Version ${version} restored`);
}

/**
 * Runs a failed run again from the step that failed, with the definition and the data it started with. The steps
 * before it are not repeated. This is for failures outside the workflow: a mail server, an endpoint, a missing owner.
 */
export async function retryRun(runId: string, by: string): Promise<void> {
  const r = one<{ status: string }>('SELECT status FROM workflow_runs WHERE id = ?', runId);
  if (!r) throw notFound('Run not found');
  if (r.status !== 'failed') throw badRequest('Only a failed run can be tried again');
  run("UPDATE workflow_runs SET status = 'running', finished_at = NULL WHERE id = ?", runId);
  log(runId, { retry: true, ok: true, note: `Tried again by ${by}` });
  await executeRun(runId);
}

export async function startRun(workflowId: string, ctx: Ctx): Promise<string> {
  const id = uuid();
  run(
    "INSERT INTO workflow_runs (id, workflow_id, status, context, step_index, log, started_at, definition, workflow_version) SELECT ?, id, 'running', ?, 0, '[]', ?, definition, ? FROM workflows WHERE id = ?",
    id,
    JSON.stringify(ctx),
    now(),
    currentVersion(workflowId) || null,
    workflowId,
  );
  await executeRun(id);
  return id;
}

function enabledWorkflows(): { id: string; def: Definition }[] {
  return all<Pick<WorkflowRow, 'id' | 'definition'>>('SELECT id, definition FROM workflows WHERE enabled = 1')
    .map((w) => ({ id: w.id, def: parse<Definition | null>(w.definition, null) }))
    .filter((w) => w.def) as { id: string; def: Definition }[];
}

async function onEvent(e: AppEvent): Promise<void> {
  if (e.depth >= MAX_DEPTH || e.type === 'record.deleted' || e.type === 'link.changed') return;
  for (const { id, def } of enabledWorkflows()) {
    const t = def.trigger;
    let hit = false;
    if (e.type === 'form.submitted') hit = t.type === 'form.submitted' && (!t.formId || t.formId === e.formId);
    else if (t.module === e.record.module) {
      if (e.type === 'record.created') hit = t.type === 'record.created';
      else
        hit =
          t.type === 'record.updated' ||
          (t.type === 'status_changed' && 'status' in e.changes && (!t.toStatus || t.toStatus === e.record.status));
    }
    if (!hit) continue;
    const ctx: Ctx = {
      recordId: e.record?.id ?? null,
      requestId: e.type === 'form.submitted' ? e.requestId : null,
      depth: e.depth,
      trigger: e.type,
    };
    const scope = scopeOf(ctx);
    if (!matches(def.conditions, scope)) continue;
    await startRun(id, ctx);
  }
}

export function initWorkflows(): void {
  subscribe(onEvent);
}

/** Starts runs for "date reached" triggers. Each workflow fires once per record and date value. */
export async function runDateTriggers(): Promise<void> {
  for (const { id, def } of enabledWorkflows()) {
    const t = def.trigger;
    if (t.type !== 'date_reached' || !t.module || !t.field) continue;
    const limit = addDays(t.daysBefore || 0);
    const mod = moduleMap.get(t.module);
    if (!mod) continue;
    const rows = all<{ id: string; d: string }>(
      `SELECT id, substr(json_extract(data, '$.${t.field}'), 1, 10) AS d FROM records WHERE module = ? AND deleted_at IS NULL AND json_extract(data, '$.${t.field}') IS NOT NULL
       AND status NOT IN (${mod.closedStatuses.map(() => '?').join(',') || "''"})`,
      t.module,
      ...mod.closedStatuses,
    );
    for (const row of rows) {
      if (!row.d || row.d > limit) continue;
      const key = `${t.field}:${row.d}`;
      if (one('SELECT 1 FROM workflow_fired WHERE workflow_id = ? AND record_id = ? AND key = ?', id, row.id, key))
        continue;
      const ctx: Ctx = { recordId: row.id, depth: 0, trigger: 'date_reached' };
      // Marked as fired only when it fires: a record that meets the conditions later, with the date still reached, starts then.
      if (!matches(def.conditions, scopeOf(ctx))) continue;
      run('INSERT INTO workflow_fired (workflow_id, record_id, key) VALUES (?,?,?)', id, row.id, key);
      await startRun(id, ctx);
    }
  }
}

export function canDecide(
  user: AuthUser,
  approval: Pick<ApprovalRow, 'assignee_user_id' | 'assignee_group_id'>,
): boolean {
  return (
    can(user, 'workflows.manage') ||
    approval.assignee_user_id === user.id ||
    (!!approval.assignee_group_id && user.groups.includes(approval.assignee_group_id)) ||
    // The deputy of somebody who is away decides in their place.
    (!!approval.assignee_user_id && deputyOf(approval.assignee_user_id)?.id === user.id)
  );
}

export async function decideApproval(
  id: string,
  decision: 'approved' | 'rejected',
  comment: string,
  user: AuthUser,
  ip?: string,
): Promise<void> {
  const a = one<ApprovalRow>('SELECT * FROM approvals WHERE id = ?', id);
  if (!a) throw notFound('Approval not found');
  if (a.status !== 'pending') throw badRequest('This approval has already been decided');
  if (!canDecide(user, a)) throw forbidden('This approval is not assigned to you');
  run(
    'UPDATE approvals SET status = ?, decided_by = ?, decided_at = ?, comment = ? WHERE id = ?',
    decision,
    user.id,
    now(),
    comment.slice(0, 5000),
    id,
  );
  audit({
    actor: { id: user.id, label: user.name, ip },
    action: `approval.${decision}`,
    entityType: 'approval',
    entityId: id,
    summary: a.title,
    details: { comment, record: a.record_id },
  });
  // The owner of the record learns how it was decided.
  const about = a.record_id
    ? one<{ id: string; module: string; ref: string; owner_id: string | null }>(
        'SELECT id, module, ref, owner_id FROM records WHERE id = ? AND deleted_at IS NULL',
        a.record_id,
      )
    : null;
  if (about)
    notify([about.owner_id], {
      kind: decision,
      title: a.title,
      ref: about.ref,
      link: `/m/${about.module}/${about.id}`,
      recordId: about.id,
      actorId: user.id,
    });
  if (a.record_id && findRecord(a.record_id)) {
    run(
      'INSERT INTO comments (id, record_id, user_id, body, created_at) VALUES (?,?,?,?,?)',
      uuid(),
      a.record_id,
      user.id,
      `${decision === 'approved' ? 'Approved' : 'Rejected'}: ${a.title}${comment ? `\n\n${comment}` : ''}`,
      now(),
    );
  }
  if (a.kind === 'document_review') {
    reviewDecided(a, decision, comment, user);
    return;
  }
  if (!a.run_id) return;
  const r = one<RunWithDefinition>(RUN_WITH_DEFINITION, a.run_id);
  if (!r || r.status !== 'waiting') return;
  log(a.run_id, {
    step: a.step_index,
    type: 'approval',
    ok: decision === 'approved',
    note: `${decision} by ${user.name}`,
  });
  if (decision === 'approved') {
    // An approval of a run names its step. Without one, nobody knows where the run goes on.
    if (a.step_index === null)
      return failRun(a.run_id, 'The approval does not say which step asked for it, so the run cannot go on after it.');
    run("UPDATE workflow_runs SET status = 'running', step_index = ? WHERE id = ?", a.step_index + 1, a.run_id);
    await executeRun(a.run_id);
  } else {
    run("UPDATE workflow_runs SET status = 'rejected', finished_at = ? WHERE id = ?", now(), a.run_id);
    // Where the steps of the run or the step of the approval are not known, no status is set.
    const asked = a.step_index === null ? undefined : parse<Definition | null>(r.definition, null)?.steps[a.step_index];
    const step = asked?.type === 'approval' ? asked : undefined;
    if (step?.onRejectStatus && a.record_id && findRecord(a.record_id)) {
      try {
        updateRecord(a.record_id, { status: step.onRejectStatus }, systemActor, { depth: MAX_DEPTH });
      } catch {
        /* status no longer valid */
      }
    }
  }
}
