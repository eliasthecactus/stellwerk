import { Type } from 'typebox';
import { connectionChoices, tryRequest } from '../services/requests.js';
import type {
  Workflow,
  WorkflowDefinition,
  WorkflowDetail,
  WorkflowOutcome,
  WorkflowRun,
  WorkflowRunLog,
  WorkflowVersion,
} from '../shared.js';
import { all, one, run, parse } from '../db.js';
import { now, uuid } from '../crypto.js';
import { actorOf, authed, can, need, notFound } from '../http.js';
import type { ApprovalRow, WorkflowRow, WorkflowRunRow } from '../rows.js';
import { IdOf, Loose, Nullable, Text, created, type App } from '../schemas.js';
import { audit } from '../services/audit.js';
import { canSee, findRecord, getRecord } from '../services/records.js';
import {
  OPS,
  STEP_TYPES,
  TRIGGERS,
  canDecide,
  cleanDefinition,
  currentVersion,
  decideApproval,
  keepVersion,
  render,
  retryRun,
  revertTo,
  sampleScope,
  startRun,
  versionsOf,
} from '../services/workflows.js';

/** A workflow as it is stored, and for the list with how often it ran and when last. */
type Stored = WorkflowRow & { runs?: number; last_run?: string | null };
/**
 * A definition that cannot be read any more is shown as the server runs it: started by hand, with no steps. The list
 * and the editor can then show the workflow, and somebody can set it up again or delete it.
 */
const UNREADABLE: WorkflowDefinition = { trigger: { type: 'manual' }, conditions: [], steps: [] };
const view = (w: Stored): Workflow => ({
  id: w.id,
  name: w.name,
  description: w.description,
  enabled: !!w.enabled,
  definition: parse<WorkflowDefinition>(w.definition, UNREADABLE),
  created_at: w.created_at,
  updated_at: w.updated_at,
  runs: w.runs ?? undefined,
  last_run: w.last_run ?? undefined,
});
const stored = (id: string) => one<WorkflowRow>('SELECT * FROM workflows WHERE id = ?', id);
function workflow(id: string): WorkflowRow {
  const w = stored(id);
  if (!w) throw notFound('Workflow not found');
  return w;
}
/** What starting a run and trying one again answer with: how far it came. */
function outcome(runId: string): WorkflowOutcome {
  const r = one<Pick<WorkflowRunRow, 'status' | 'log'>>('SELECT status, log FROM workflow_runs WHERE id = ?', runId)!;
  return { runId, status: r.status, log: parse<WorkflowRunLog[]>(r.log, []) };
}

const tags = ['Workflows'];
/** For the API reference: a route that answers with a list. */
const listOf = (description: string) => ({
  200: { description, schema: { type: 'array', items: { type: 'object' } } },
});

const WorkflowParams = Type.Object({ id: IdOf('The id of the workflow') });
const VersionParams = Type.Object({
  ...WorkflowParams.properties,
  version: Type.Integer({ description: 'The number of the version, as the list of versions gives it' }),
});
const RunParams = Type.Object({ id: IdOf('The id of the run') });
const ApprovalParams = Type.Object({ id: IdOf('The id of the approval') });

/**
 * A request to another system, as a workflow step holds it and as the test button of the editors sends it.
 * `cleanRequest` reads it and says in its own words what does not hold: a method there is none of, an address that
 * is none, a header the server sets itself.
 */
const HttpRequest = Type.Object({
  connection: Loose(
    'The id of an HTTP connection: the request goes to its address, with its sign-in and its headers. Null or empty: none',
  ),
  method: Loose('GET, POST, PUT, PATCH or DELETE, in capitals or not. Left out: GET'),
  url: Loose(
    'With a connection: the path below its address. Without one: the whole address, starting with https:// or http://. At most 4000 characters',
  ),
  headers: Type.Optional(
    Nullable(
      Type.Array(Type.Object({ name: Loose('An entry without a name is left out'), value: Loose() })),
      'At most 30. Host, Content-Length, Connection, Transfer-Encoding and Cookie are set by the server',
    ),
  ),
  bodyType: Loose('json, form, text or none. Anything else: none for GET and DELETE, json for the others'),
  body: Loose('What is sent, as text, also where it is JSON. Cut after 100,000 characters'),
});

// ----- the definition of a workflow -----
// `cleanDefinition` checks what a schema cannot say, in its own words: that a register and its fields exist, that a
// step has what its type asks for, that there are 1 to 30 steps. It names a part without `definition.` in front.

const Trigger = Type.Object({
  type: Type.String({ description: `What starts the workflow: ${TRIGGERS.join(', ')}` }),
  module: Loose(
    'The key of the register the workflow is about, such as risks. Needed, except for form.submitted, which has none, and for manual, where it may be left out',
  ),
  toStatus: Loose('status_changed: only when the record gets this status. Left out: whenever the status changes'),
  formId: Loose('form.submitted: only for this form, by id. Left out: for every form'),
  field: Loose('date_reached: needed. The key of a date field of the register'),
  daysBefore: Type.Optional(
    Nullable(
      Type.Number(),
      'date_reached: how many days before the date the workflow starts, 0 to 365. A number outside counts as the nearest. Left out: 0',
    ),
  ),
});
const Condition = Type.Object({
  field: Type.String({
    description: 'title, status, owner_id, ref, module, the key of a field, or answers.<question> for a submitted form',
  }),
  op: Type.String({ description: OPS.join(', ') }),
  value: Type.Optional(
    Type.Unknown({ description: 'What the field is compared with. Not read by empty and not_empty' }),
  ),
});
/** Who a step turns to. A step that names somebody there is none of fails when it runs, not when it is saved. */
const somebody = 'owner or creator of the record, or user:<id>';
/**
 * One step. What it holds depends on its type, and a choice between objects does not go together with dropping what
 * a schema does not name (`validation.ts`), so this is one object with the properties of every type. Each says which
 * types read it. `cleanDefinition` keeps those of the type and drops the others.
 */
const Step = Type.Object({
  type: Type.String({ description: `What the step does: ${STEP_TYPES.join(', ')}` }),
  title: Loose('create_task, approval: needed. The title of the task, or what is to be approved'),
  description: Loose('create_task, approval: more about it'),
  assignee: Loose(`create_task: who gets the task: ${somebody}. Left out: owner`),
  dueInDays: Type.Optional(
    Nullable(
      Type.Number(),
      'create_task, send_form: due this many days after the step ran. Left out, null or 0: no due date',
    ),
  ),
  priority: Loose('create_task: low, medium, high or critical. Left out: medium'),
  to: Loose(
    'send_mail: needed. One or several, separated by commas: owner, creator, supplier, user:<id>, group:<id> or an email address',
  ),
  subject: Loose('send_mail: needed'),
  body: Loose('send_mail, add_comment: needed. The text of the mail or of the comment'),
  field: Loose('set_field: needed. The key of a field of the register, or status, owner_id or title'),
  value: Type.Optional(
    Type.Unknown({ description: 'set_field: the new value. Left out or null: the field is emptied' }),
  ),
  approver: Loose(`approval: who decides: ${somebody}, or group:<id>. Left out: owner`),
  onRejectStatus: Loose(
    'approval: the status the record gets when the request is rejected. Left out: it keeps its status',
  ),
  formId: Loose('send_form: needed. The id of the form'),
  message: Loose('send_form: a few words to the recipient'),
  url: Loose('webhook: needed. An http or https address, which gets what happened as JSON'),
  request: Type.Optional(Nullable(HttpRequest, 'http_request: needed')),
  save: Type.Optional(
    Nullable(
      Type.Array(
        Type.Object({
          path: Loose('Where the value is in the JSON answer, such as ticket.key. Left out: the whole answer'),
          field: Loose('The field of the record it is written to. An entry without one is left out'),
        }),
      ),
      'http_request: what to keep of the answer. The first 10 count',
    ),
  ),
  failOnError: Type.Optional(
    Type.Boolean({
      description:
        'http_request: false lets the workflow go on when the other system answers with an error. Left out: true',
    }),
  ),
});
const Definition = Type.Object({
  trigger: Trigger,
  conditions: Type.Optional(
    Nullable(Type.Array(Condition), 'The workflow runs only if all of them hold. Left out or null: always'),
  ),
  steps: Type.Array(Step, { description: '1 to 30 steps, run in this order' }),
});
const texts =
  'Texts of a step may hold placeholders such as {{record.ref}}, {{record.title}}, {{record.data.<field>}}, {{answers.<question>}}, {{url}} and {{today}}.';

const workflowBody = {
  description: Type.Optional(
    Nullable(Type.String({ maxLength: 2000 }), 'What the workflow is for. At most 2000 characters'),
  ),
  enabled: Type.Optional(
    Type.Boolean({ description: 'False: the workflow is kept and does not start. Left out for a new one: true' }),
  ),
};
const NewWorkflow = Type.Object({ name: Text(200, 'At most 200 characters'), ...workflowBody, definition: Definition });
const WorkflowChange = Type.Object({
  name: Type.Optional(Text(200, 'At most 200 characters')),
  ...workflowBody,
  definition: Type.Optional(Definition),
});

const RunsQuery = Type.Object({
  // `limit=` with nothing after it counts as left out: where nothing is allowed, empty text in an address is nothing.
  limit: Type.Optional(
    Nullable(
      Type.Integer(),
      'How many runs to answer with: 100 if left out or 0, 500 at most. A number out of that range counts as the nearest in it',
    ),
  ),
  offset: Type.Optional(Nullable(Type.Integer(), 'How many runs to skip, newest first')),
});
const RunByHand = Type.Object({
  recordId: Loose(
    'The record the workflow runs for, by id or by reference such as TSK-0001. Left out, null or empty: none',
  ),
});
const RequestToTry = Type.Object({
  request: HttpRequest,
  recordId: Loose(
    'A record to fill the placeholders of the request from, by id or by reference. One the caller may not read counts as not found',
  ),
});
const ApprovalsQuery = Type.Object({
  status: Type.Optional(
    Type.String({ description: 'pending, approved or rejected. Left out or empty: pending. Anything else: none' }),
  ),
});
const Decision = Type.Object({
  decision: Type.Union([Type.Literal('approved'), Type.Literal('rejected')]),
  comment: Loose('A few words on why. Cut after 5000 characters'),
});

export function registerWorkflowRoutes(app: App): void {
  const meta = { tags, summary: 'Triggers, step types and condition operators the workflow editor offers' };
  app.get('/api/workflows/meta', { schema: meta }, async (req) => {
    authed(req);
    return { triggers: TRIGGERS, stepTypes: STEP_TYPES, operators: OPS };
  });

  // HTTP requests in KPIs and workflow steps: the connections to choose from, and a test that shows the answer.
  const connections = {
    tags,
    summary: 'Names and addresses of the HTTP connections, for KPI and workflow editors',
    answers: listOf('Connections'),
  };
  app.get('/api/http-connections', { schema: connections }, async (req) => {
    need(req, 'workflows.manage', 'kpis.manage');
    return connectionChoices();
  });

  const tryOut = {
    tags,
    summary: 'Send a request as a test and return the answer; recordId fills the placeholders',
    description:
      'The request is really sent. Never to a link-local or metadata address, and redirects are not followed. At most 30 a minute.',
    body: RequestToTry,
    answers: { 200: { description: 'Answer' } },
  };
  app.post(
    '/api/http/test',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: tryOut },
    async (req) => {
      const user = need(req, 'workflows.manage', 'kpis.manage');
      const { request, recordId } = req.body;
      let scope: object = {};
      if (recordId) {
        const rec = findRecord(recordId);
        if (!rec || !can(user, `${rec.module}.read`) || !canSee(user, rec)) throw notFound('Record not found');
        scope = sampleScope(rec.id);
      }
      audit({
        actor: actorOf(req),
        action: 'http.tested',
        entityType: 'settings',
        summary: `${request.method ?? 'GET'} ${(request.url ?? '').slice(0, 200)}`,
      });
      return tryRequest(request, (s, mode) => render(s, scope, mode));
    },
  );

  const list = { tags, summary: 'List workflows', answers: listOf('List') };
  app.get('/api/workflows', { schema: list }, async (req) => {
    need(req, 'workflows.read', 'workflows.manage');
    return all<Stored>(
      'SELECT w.*, (SELECT COUNT(*) FROM workflow_runs r WHERE r.workflow_id = w.id) AS runs, (SELECT MAX(started_at) FROM workflow_runs r WHERE r.workflow_id = w.id) AS last_run FROM workflows w ORDER BY w.name',
    ).map(view);
  });

  const make = {
    tags,
    summary: 'Create a workflow',
    description: texts,
    body: NewWorkflow,
    answers: created('The workflow'),
  };
  app.post('/api/workflows', { schema: make }, async (req, reply) => {
    const user = need(req, 'workflows.manage');
    const b = req.body;
    const id = uuid();
    const def = cleanDefinition(b.definition);
    run(
      'INSERT INTO workflows (id, name, description, enabled, definition, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
      id,
      b.name.trim(),
      (b.description ?? '').trim(),
      b.enabled === false ? 0 : 1,
      JSON.stringify(def),
      user.id,
      now(),
      now(),
    );
    keepVersion(id, user.name);
    audit({ actor: actorOf(req), action: 'workflow.created', entityType: 'workflow', entityId: id, summary: b.name });
    reply.code(201);
    return view(workflow(id));
  });

  const detail = {
    tags,
    summary: 'Get a workflow',
    description: 'With its current version, and with how many of its runs wait for an approval.',
    params: WorkflowParams,
    answers: { 200: { description: 'Workflow' } },
  };
  app.get('/api/workflows/:id', { schema: detail }, async (req): Promise<WorkflowDetail> => {
    need(req, 'workflows.read', 'workflows.manage');
    const w = workflow(req.params.id);
    // Runs that wait for an approval: deleting the workflow removes them together with their open approvals.
    return {
      ...view(w),
      version: currentVersion(w.id) || null,
      waiting: one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM workflow_runs WHERE workflow_id = ? AND status = 'waiting'",
        w.id,
      )!.n,
    };
  });

  const change = {
    tags,
    summary: 'Update a workflow',
    description: `What is left out stays as it is. A changed name, description or definition is kept as a new version, switching the workflow on or off is not. Runs that are under way go on with the definition they started with. ${texts}`,
    params: WorkflowParams,
    body: WorkflowChange,
    answers: { 200: { description: 'Workflow' } },
  };
  app.put('/api/workflows/:id', { schema: change }, async (req) => {
    const user = need(req, 'workflows.manage');
    const { id } = req.params;
    const w = workflow(id);
    const b = req.body;
    const def = b.definition !== undefined ? JSON.stringify(cleanDefinition(b.definition)) : w.definition;
    // A workflow that came without versions (demo data) gets its state before this change as the first one.
    if (!currentVersion(id)) keepVersion(id, null);
    run(
      'UPDATE workflows SET name = ?, description = ?, enabled = ?, definition = ?, updated_at = ? WHERE id = ?',
      b.name !== undefined ? b.name.trim() : w.name,
      b.description !== undefined ? (b.description ?? '').trim() : w.description,
      b.enabled !== undefined ? (b.enabled ? 1 : 0) : w.enabled,
      def,
      now(),
      id,
    );
    const version = keepVersion(id, user.name);
    audit({
      actor: actorOf(req),
      action: 'workflow.updated',
      entityType: 'workflow',
      entityId: id,
      summary: b.name ?? w.name,
      details: { version },
    });
    return view(workflow(id));
  });

  const discard = {
    tags,
    summary: 'Delete a workflow',
    description: 'With its runs, and with the approvals of those that still wait for one.',
    params: WorkflowParams,
    answers: { 200: 'Deleted' },
  };
  app.delete('/api/workflows/:id', { schema: discard }, async (req) => {
    need(req, 'workflows.manage');
    const { id } = req.params;
    const w = workflow(id);
    run('DELETE FROM workflows WHERE id = ?', id);
    audit({ actor: actorOf(req), action: 'workflow.deleted', entityType: 'workflow', entityId: id, summary: w.name });
    return { ok: true };
  });

  const runs = {
    tags,
    summary: 'Runs of a workflow with their log',
    description: 'Newest first. A workflow there is none of has no runs: the answer is an empty list.',
    params: WorkflowParams,
    querystring: RunsQuery,
    answers: listOf('Runs'),
  };
  app.get('/api/workflows/:id/runs', { schema: runs }, async (req) => {
    need(req, 'workflows.read', 'workflows.manage');
    const q = req.query;
    type Row = WorkflowRunRow & {
      record_id: string | null;
      record_ref: string | null;
      record_title: string | null;
      record_module: string | null;
    };
    return all<Row>(
      `SELECT wr.*, r.ref AS record_ref, r.title AS record_title, r.module AS record_module, r.id AS record_id FROM workflow_runs wr
       LEFT JOIN records r ON r.id = json_extract(wr.context, '$.recordId') WHERE wr.workflow_id = ? ORDER BY wr.started_at DESC LIMIT ? OFFSET ?`,
      req.params.id,
      Math.min(Math.max(q.limit || 100, 1), 500),
      Math.max(q.offset || 0, 0),
    ).map((r): WorkflowRun => ({
      id: r.id,
      status: r.status as WorkflowRun['status'],
      started_at: r.started_at,
      finished_at: r.finished_at,
      step_index: r.step_index,
      version: r.workflow_version ?? null,
      log: parse<WorkflowRunLog[]>(r.log, []),
      record: r.record_id
        ? { id: r.record_id, ref: r.record_ref!, title: r.record_title!, module: r.record_module! }
        : null,
    }));
  });

  const versions = {
    tags,
    summary: 'Every saved state of a workflow, newest first',
    params: WorkflowParams,
    answers: listOf('Versions'),
  };
  app.get('/api/workflows/:id/versions', { schema: versions }, async (req): Promise<WorkflowVersion[]> => {
    need(req, 'workflows.read', 'workflows.manage');
    return versionsOf(workflow(req.params.id).id);
  });

  const restore = {
    tags,
    summary: 'Make an earlier version the current one',
    description:
      'The restored state becomes a new version. Runs that are under way keep the version they started with.',
    params: VersionParams,
    answers: { 200: { description: 'Workflow' } },
  };
  app.post('/api/workflows/:id/versions/:version/restore', { schema: restore }, async (req) => {
    const user = need(req, 'workflows.manage');
    const { id, version } = req.params;
    const w = workflow(id);
    if (!currentVersion(id)) keepVersion(id, null);
    const made = revertTo(id, version, user.name);
    audit({
      actor: actorOf(req),
      action: 'workflow.reverted',
      entityType: 'workflow',
      entityId: id,
      summary: `${w.name}: version ${version}`,
      details: { from: version, version: made },
    });
    return view(workflow(id));
  });

  const again = {
    tags,
    summary: 'Run a failed run again from the step that failed',
    description: 'Uses the definition and the data the run started with. Steps before the failed one are not repeated.',
    params: RunParams,
    answers: { 200: { description: 'Run' } },
  };
  app.post('/api/workflow-runs/:id/retry', { schema: again }, async (req) => {
    const user = need(req, 'workflows.manage');
    const { id } = req.params;
    const r = one<{ workflow_id: string; name: string }>(
      'SELECT wr.workflow_id, w.name FROM workflow_runs wr JOIN workflows w ON w.id = wr.workflow_id WHERE wr.id = ?',
      id,
    );
    if (!r) throw notFound('Run not found');
    await retryRun(id, user.name);
    audit({
      actor: actorOf(req),
      action: 'workflow.retried',
      entityType: 'workflow',
      entityId: r.workflow_id,
      summary: r.name,
      details: { run: id },
    });
    return outcome(id);
  });

  /** Starts a workflow by hand, optionally for one record. */
  const start = {
    tags,
    summary: 'Start a workflow by hand',
    description:
      'Whatever its trigger is, without looking at its conditions, and also while it is switched off. The answer says how far the run came: completed, waiting for an approval, or failed, with its log.',
    params: WorkflowParams,
    body: RunByHand,
    answers: { 200: { description: 'Run' } },
  };
  app.post('/api/workflows/:id/run', { schema: start }, async (req) => {
    const user = need(req, 'workflows.manage');
    const { id } = req.params;
    const w = workflow(id);
    const record = req.body.recordId ? getRecord(req.body.recordId) : null;
    const runId = await startRun(id, { recordId: record?.id ?? null, depth: 0, trigger: 'manual', startedBy: user.id });
    audit({
      actor: actorOf(req),
      action: 'workflow.started',
      entityType: 'workflow',
      entityId: id,
      summary: `${w.name}${record ? ` for ${record.ref}` : ''}`,
    });
    return outcome(runId);
  });

  const approvals = {
    tags,
    summary: 'List approvals',
    description: 'Those the caller may decide, and all of them for somebody who may read workflows. The newest 200.',
    querystring: ApprovalsQuery,
    answers: listOf('Approvals'),
  };
  app.get('/api/approvals', { schema: approvals }, async (req) => {
    const user = authed(req);
    type Row = ApprovalRow & {
      record_ref: string | null;
      record_title: string | null;
      record_module: string | null;
      decided_by_name: string | null;
      assignee_user: string | null;
      assignee_group: string | null;
    };
    return all<Row>(
      `SELECT a.*, r.ref AS record_ref, r.title AS record_title, r.module AS record_module, u.name AS decided_by_name, au.name AS assignee_user, ag.name AS assignee_group
       FROM approvals a LEFT JOIN records r ON r.id = a.record_id LEFT JOIN users u ON u.id = a.decided_by
       LEFT JOIN users au ON au.id = a.assignee_user_id LEFT JOIN groups ag ON ag.id = a.assignee_group_id
       WHERE a.status = ? ORDER BY a.created_at DESC`,
      req.query.status || 'pending',
    )
      .filter((a) => canDecide(user, a) || can(user, 'workflows.read'))
      .slice(0, 200);
  });

  const decide = {
    tags,
    summary: 'Approve or reject',
    description:
      'For the person or a member of the group the approval is assigned to, their deputy while they are away, and somebody who manages workflows. What asked for it goes on, or ends where it was rejected: the run of a workflow, or the review of a document.',
    params: ApprovalParams,
    body: Decision,
    answers: { 200: 'Decided' },
  };
  app.post('/api/approvals/:id/decide', { schema: decide }, async (req) => {
    const user = authed(req);
    await decideApproval(req.params.id, req.body.decision, req.body.comment ?? '', user, req.ip);
    return { ok: true };
  });
}
