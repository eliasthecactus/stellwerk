import { connectionChoices, tryRequest } from '../services/requests.js';
import type { WorkflowRun } from '../shared.js';
import type { FastifyInstance } from 'fastify';
import { all, one, run, parse } from '../db.js';
import { now, uuid } from '../crypto.js';
import { actorOf, authed, badRequest, can, need, notFound, str } from '../http.js';
import { audit } from '../services/audit.js';
import { findRecord, getRecord } from '../services/records.js';
import { OPS, STEP_TYPES, TRIGGERS, canDecide, cleanDefinition, decideApproval, render, sampleScope, startRun } from '../services/workflows.js';

const view = (w: any) => ({ id: w.id, name: w.name, description: w.description, enabled: !!w.enabled, definition: parse(w.definition, {}), created_at: w.created_at, updated_at: w.updated_at, runs: w.runs ?? undefined, last_run: w.last_run ?? undefined });

export function registerWorkflowRoutes(app: FastifyInstance): void {
  app.get('/api/workflows/meta', async (req) => {
    authed(req);
    return { triggers: TRIGGERS, stepTypes: STEP_TYPES, operators: OPS };
  });

  // HTTP requests in KPIs and workflow steps: the connections to choose from, and a test that shows the answer.
  app.get('/api/http-connections', async (req) => { need(req, 'workflows.manage', 'kpis.manage'); return connectionChoices(); });
  app.post('/api/http/test', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const user = need(req, 'workflows.manage', 'kpis.manage');
    const b = (req.body || {}) as any;
    let scope: object = {};
    if (b.recordId) {
      const rec = findRecord(String(b.recordId));
      if (!rec || !can(user, `${rec.module}.read`)) throw notFound('Record not found');
      scope = sampleScope(rec.id);
    }
    audit({ actor: actorOf(req), action: 'http.tested', entityType: 'settings', summary: `${String(b.request?.method ?? 'GET')} ${String(b.request?.url ?? '').slice(0, 200)}` });
    return tryRequest(b.request, (s, mode) => render(s, scope, mode));
  });

  app.get('/api/workflows', async (req) => {
    need(req, 'workflows.read', 'workflows.manage');
    return all('SELECT w.*, (SELECT COUNT(*) FROM workflow_runs r WHERE r.workflow_id = w.id) AS runs, (SELECT MAX(started_at) FROM workflow_runs r WHERE r.workflow_id = w.id) AS last_run FROM workflows w ORDER BY w.name').map(view);
  });

  app.post('/api/workflows', async (req, reply) => {
    const user = need(req, 'workflows.manage');
    const b = (req.body || {}) as any;
    const id = uuid();
    const def = cleanDefinition(b.definition);
    run('INSERT INTO workflows (id, name, description, enabled, definition, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, str(b.name, 'name', { max: 200 }), str(b.description, 'description', { optional: true, max: 2000 }), b.enabled === false ? 0 : 1, JSON.stringify(def), user.id, now(), now());
    audit({ actor: actorOf(req), action: 'workflow.created', entityType: 'workflow', entityId: id, summary: b.name });
    reply.code(201);
    return view(one('SELECT * FROM workflows WHERE id = ?', id));
  });

  app.get('/api/workflows/:id', async (req) => {
    need(req, 'workflows.read', 'workflows.manage');
    const w = one<any>('SELECT * FROM workflows WHERE id = ?', (req.params as any).id);
    if (!w) throw notFound('Workflow not found');
    // Runs that wait for an approval: deleting the workflow removes them together with their open approvals.
    return { ...view(w), waiting: one<{ n: number }>("SELECT COUNT(*) AS n FROM workflow_runs WHERE workflow_id = ? AND status = 'waiting'", w.id)!.n };
  });

  app.put('/api/workflows/:id', async (req) => {
    need(req, 'workflows.manage');
    const { id } = req.params as { id: string };
    const w = one<any>('SELECT * FROM workflows WHERE id = ?', id);
    if (!w) throw notFound('Workflow not found');
    const b = (req.body || {}) as any;
    const def = b.definition !== undefined ? JSON.stringify(cleanDefinition(b.definition)) : w.definition;
    run('UPDATE workflows SET name = ?, description = ?, enabled = ?, definition = ?, updated_at = ? WHERE id = ?',
      b.name !== undefined ? str(b.name, 'name', { max: 200 }) : w.name, b.description !== undefined ? str(b.description, 'description', { optional: true, max: 2000 }) : w.description,
      b.enabled !== undefined ? (b.enabled ? 1 : 0) : w.enabled, def, now(), id);
    audit({ actor: actorOf(req), action: 'workflow.updated', entityType: 'workflow', entityId: id, summary: b.name ?? w.name });
    return view(one('SELECT * FROM workflows WHERE id = ?', id));
  });

  app.delete('/api/workflows/:id', async (req) => {
    need(req, 'workflows.manage');
    const { id } = req.params as { id: string };
    const w = one<any>('SELECT * FROM workflows WHERE id = ?', id);
    if (!w) throw notFound('Workflow not found');
    run('DELETE FROM workflows WHERE id = ?', id);
    audit({ actor: actorOf(req), action: 'workflow.deleted', entityType: 'workflow', entityId: id, summary: w.name });
    return { ok: true };
  });

  app.get('/api/workflows/:id/runs', async (req) => {
    need(req, 'workflows.read', 'workflows.manage');
    const q = (req.query || {}) as { limit?: string; offset?: string };
    const runs: WorkflowRun[] = all<any>(
      `SELECT wr.*, r.ref AS record_ref, r.title AS record_title, r.module AS record_module, r.id AS record_id FROM workflow_runs wr
       LEFT JOIN records r ON r.id = json_extract(wr.context, '$.recordId') WHERE wr.workflow_id = ? ORDER BY wr.started_at DESC LIMIT ? OFFSET ?`, (req.params as any).id,
      Math.min(Math.max(Number(q.limit) || 100, 1), 500), Math.max(Number(q.offset) || 0, 0),
    ).map((r) => ({ id: r.id, status: r.status, started_at: r.started_at, finished_at: r.finished_at, step_index: r.step_index, log: parse(r.log, []), record: r.record_id ? { id: r.record_id, ref: r.record_ref, title: r.record_title, module: r.record_module } : null }));
    return runs;
  });

  /** Starts a workflow by hand, optionally for one record. */
  app.post('/api/workflows/:id/run', async (req) => {
    const user = need(req, 'workflows.manage');
    const { id } = req.params as { id: string };
    const w = one<any>('SELECT * FROM workflows WHERE id = ?', id);
    if (!w) throw notFound('Workflow not found');
    const recordId = (req.body as any)?.recordId;
    const record = recordId ? getRecord(String(recordId)) : null;
    const runId = await startRun(id, { recordId: record?.id ?? null, depth: 0, trigger: 'manual', startedBy: user.id });
    audit({ actor: actorOf(req), action: 'workflow.started', entityType: 'workflow', entityId: id, summary: `${w.name}${record ? ` for ${record.ref}` : ''}` });
    const r = one<any>('SELECT status, log FROM workflow_runs WHERE id = ?', runId);
    return { runId, status: r.status, log: parse(r.log, []) };
  });

  app.get('/api/approvals', async (req) => {
    const user = authed(req);
    const status = (req.query as any).status || 'pending';
    return all<any>(
      `SELECT a.*, r.ref AS record_ref, r.title AS record_title, r.module AS record_module, u.name AS decided_by_name, au.name AS assignee_user, ag.name AS assignee_group
       FROM approvals a LEFT JOIN records r ON r.id = a.record_id LEFT JOIN users u ON u.id = a.decided_by
       LEFT JOIN users au ON au.id = a.assignee_user_id LEFT JOIN groups ag ON ag.id = a.assignee_group_id
       WHERE a.status = ? ORDER BY a.created_at DESC LIMIT 200`, status,
    ).filter((a) => canDecide(user, a) || can(user, 'workflows.read'));
  });

  app.post('/api/approvals/:id/decide', async (req) => {
    const user = authed(req);
    const b = (req.body || {}) as any;
    if (b.decision !== 'approved' && b.decision !== 'rejected') throw badRequest('decision must be approved or rejected');
    await decideApproval((req.params as any).id, b.decision, typeof b.comment === 'string' ? b.comment : '', user, req.ip);
    return { ok: true };
  });
}
