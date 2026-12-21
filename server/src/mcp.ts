import type { FastifyInstance } from 'fastify';
import { all, one, parse } from './db.js';
import { config } from './config.js';
import { productName } from './services/settings.js';
import { modules } from './modules.js';
import { HttpError, badRequest, can, forbidden, notFound, type Actor, type AuthUser } from './http.js';
import { readScope } from './routes/records.js';
import { RELATIONS, addComment, canSee, commentsOf, createRecord, getModule, getRecord, linkRecords, linksOf, listRecords, updateRecord } from './services/records.js';
import { createFormRequest } from './services/forms.js';
import { startRun } from './services/workflows.js';
import { addRef, integrationStatus, refsOf, searchExternal, setRefRole } from './services/integrations.js';
import { canEditSomething } from './routes/integrations.js';
import { assuranceSummary, recordEvidenceWith } from './services/assurance.js';
import { assessRequirement, getFramework, listFrameworks } from './services/frameworks.js';
import { addValue, listKpis } from './services/kpis.js';
import { checkAll, checkRecord } from './services/checks.js';
import { listCampaigns } from './services/acknowledgements.js';
import { createReport, getReport, getType, listReports, listTypes, publishReport, updateReport } from './services/reports.js';

const needReports = (user: AuthUser) => { if (!can(user, 'reports.read') && !can(user, 'reports.write') && !can(user, 'reports.design')) throw forbidden(); };

/**
 * Model Context Protocol endpoint (Streamable HTTP, stateless). AI assistants connect with a personal API token
 * and act with exactly the permissions of the user who owns the token.
 */
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

type Tool = { name: string; description: string; inputSchema: object; annotations?: object; run: (args: any, user: AuthUser, actor: Actor) => unknown | Promise<unknown> };

const obj = (properties: object, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const brief = (r: any) => ({ id: r.id, ref: r.ref, module: r.module, title: r.title, status: r.status, owner: r.owner?.name ?? null, data: r.data, updated_at: r.updated_at, url: `${config.baseUrl}/m/${r.module}/${r.id}` });

const refBrief = (r: any) => ({ id: r.id, source: r.source, kind: r.kind, external_id: r.external_id, title: r.title, url: r.url, meta: r.meta, role: r.role ?? null, gone_at: r.gone_at ?? null });

function readableRecord(user: AuthUser, idOrRef: string) {
  const rec = getRecord(String(idOrRef));
  if (readScope(user, rec.module) === 'own' && rec.created_by !== user.id && rec.owner_id !== user.id) throw notFound('Record not found');
  if (!canSee(user, rec)) throw notFound('Record not found');
  return rec;
}

function ownerId(email: unknown): string | null | undefined {
  if (email === undefined) return undefined;
  if (email === null || email === '') return null;
  const u = one<{ id: string }>('SELECT id FROM users WHERE email = ?', String(email).toLowerCase());
  if (!u) throw new HttpError(400, `No user with email ${email}`);
  return u.id;
}

export const tools: Tool[] = [
  {
    name: 'list_modules',
    description: 'Lists the ISMS registers (modules) with their statuses and fields. Call this first to learn which fields a record can have.',
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: (_a, user) => modules.filter((m) => can(user, `${m.key}.read`) || can(user, `${m.key}.create`)).map((m) => ({
      key: m.key, name: m.labelPlural.en, description: m.description.en, statuses: m.statuses.map((s) => s.value),
      fields: m.fields.filter((f) => !f.computed).map((f) => ({ key: f.key, label: f.label.en, type: f.type, required: !!f.required, options: f.options?.map((o) => o.value) })),
    })),
  },
  {
    name: 'search_records',
    description: 'Searches one register. Returns matching records with their data. Use `open` to leave out closed records.',
    inputSchema: obj({
      module: { type: 'string', description: 'Register key from list_modules, for example risks' }, search: { type: 'string', description: 'Free text, matched against title, reference and content' },
      status: { type: 'string', description: 'One status or several separated by commas' }, open: { type: 'boolean' },
      mine: { type: 'boolean', description: 'Only records owned by the token user' }, limit: { type: 'integer', minimum: 1, maximum: 200 },
    }, ['module']),
    annotations: { readOnlyHint: true },
    run: (a, user) => {
      getModule(a.module);
      const r = listRecords(a.module, { search: a.search, status: a.status, open: a.open, owner: a.mine ? user.id : undefined, limit: a.limit ?? 50, viewer: user, restrictToUser: readScope(user, a.module) === 'own' ? user.id : undefined });
      return { total: r.total, records: r.items.map(brief) };
    },
  },
  {
    name: 'get_record',
    description: 'Returns one record by id or reference (for example RSK-0004) with its links and comments.',
    inputSchema: obj({ record: { type: 'string', description: 'Record id or reference' } }, ['record']),
    annotations: { readOnlyHint: true },
    run: (a, user) => {
      const rec = readableRecord(user, a.record);
      return { ...brief(rec), links: linksOf(rec.id, user).filter((l) => can(user, `${l.record.module}.read`)).map((l) => ({ relation: l.relation, ref: l.record.ref, module: l.record.module, title: l.record.title, status: l.record.status })), references: refsOf(rec.id).map(refBrief), comments: commentsOf(rec.id) };
    },
  },
  {
    name: 'create_record',
    description: 'Creates a record in a register, for example a risk, an incident or accident report, a supplier or a task. Field keys come from list_modules.',
    inputSchema: obj({
      module: { type: 'string', description: 'Register key from list_modules, for example risks' }, title: { type: 'string' }, status: { type: 'string' },
      owner_email: { type: 'string', description: 'Email of the responsible user' }, data: { type: 'object', description: 'Field values by field key' },
    }, ['module', 'title']),
    run: (a, user, actor) => {
      getModule(a.module);
      if (!can(user, `${a.module}.create`)) throw forbidden();
      const full = can(user, `${a.module}.update`);
      return brief(createRecord(a.module, { title: a.title, data: a.data, ...(full ? { status: a.status, owner_id: ownerId(a.owner_email) } : {}) }, actor));
    },
  },
  {
    name: 'update_record',
    description: 'Changes the title, status, owner or field values of a record. Only the given fields change.',
    inputSchema: obj({ record: { type: 'string' }, title: { type: 'string' }, status: { type: 'string' }, owner_email: { type: ['string', 'null'] }, data: { type: 'object' } }, ['record']),
    run: (a, user, actor) => {
      const rec = readableRecord(user, a.record);
      if (!can(user, `${rec.module}.update`)) throw forbidden();
      return brief(updateRecord(rec.id, { title: a.title, status: a.status, owner_id: ownerId(a.owner_email), data: a.data }, actor));
    },
  },
  {
    name: 'link_records',
    description: `Links two records, for example a control that mitigates a risk. Relations: ${RELATIONS.join(', ')}.`,
    inputSchema: obj({ from: { type: 'string' }, to: { type: 'string' }, relation: { type: 'string', enum: RELATIONS } }, ['from', 'to']),
    run: (a, user, actor) => {
      const from = readableRecord(user, a.from), to = readableRecord(user, a.to);
      if (!can(user, `${from.module}.update`) || !can(user, `${to.module}.read`)) throw forbidden();
      const l = linkRecords(from.id, to.id, a.relation || 'related', actor);
      return { id: l.id, from: from.ref, to: to.ref, relation: l.relation };
    },
  },
  {
    name: 'add_comment',
    description: 'Adds a comment to a record.',
    inputSchema: obj({ record: { type: 'string' }, body: { type: 'string' } }, ['record', 'body']),
    run: (a, user, actor) => addComment(readableRecord(user, a.record).id, a.body, actor),
  },
  {
    name: 'search_external',
    description: 'Searches a connected system: documents in d.3 (source d3, kind document), or assets and tickets in TOPdesk (source topdesk, kind asset or incident). Returns objects that add_reference can attach to a record.',
    inputSchema: obj({ source: { type: 'string', enum: ['d3', 'topdesk'] }, kind: { type: 'string', enum: ['document', 'asset', 'incident'] }, query: { type: 'string' } }, ['source', 'kind', 'query']),
    annotations: { readOnlyHint: true, openWorldHint: true },
    run: async (a, user) => {
      if (!canEditSomething(user)) throw forbidden();
      return { connected: integrationStatus(), items: await searchExternal(a.source, a.kind, a.query) };
    },
  },
  {
    name: 'add_reference',
    description: 'Attaches a d.3 document or a TOPdesk asset or ticket to a record. Give `lookup` (document id, ticket number, asset name or a link) to have the object fetched, or external_id and title from search_external. On a policy, `policy_source: true` marks a d.3 document as the file the policy is kept in: its version is then compared with the policy.',
    inputSchema: obj({
      record: { type: 'string' }, source: { type: 'string', enum: ['d3', 'topdesk'] }, kind: { type: 'string', enum: ['document', 'asset', 'incident'] },
      lookup: { type: 'string' }, external_id: { type: 'string' }, title: { type: 'string' }, url: { type: 'string' }, policy_source: { type: 'boolean' },
    }, ['record', 'source', 'kind']),
    run: async (a, user, actor) => {
      const rec = readableRecord(user, a.record);
      if (!can(user, `${rec.module}.update`)) throw forbidden();
      if (a.policy_source === true && (rec.module !== 'policies' || a.source !== 'd3' || a.kind !== 'document')) throw badRequest('policy_source needs a d.3 document on a policy');
      const added = await addRef(rec.id, a, actor);
      return refBrief(a.policy_source === true ? setRefRole(added.id, 'source', actor) : added);
    },
  },
  {
    name: 'request_exception',
    description: 'Requests an exception to one or more policies or controls: creates it in the Exceptions register and links it with "exempts" (and a risk with "related"). It is approved or rejected later by somebody else in Stellwerk, never through this tool.',
    inputSchema: obj({
      title: { type: 'string' }, description: { type: 'string', description: 'What deviates from what' }, reason: { type: 'string', description: 'Why it is needed' },
      valid_until: { type: 'string', description: 'YYYY-MM-DD: every exception ends' }, compensating: { type: 'string', description: 'Compensating measures' }, scope: { type: 'string' },
      risk_level: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
      exempts: { type: 'array', items: { type: 'string' }, description: 'Ids or references of the policies and controls, for example CTL-0042' },
      risk: { type: 'string', description: 'Optional: id or reference of the risk the exception leaves open' },
    }, ['title', 'description', 'reason', 'valid_until', 'exempts']),
    run: (a, user, actor) => {
      if (!can(user, 'exceptions.create')) throw forbidden();
      const targets = (Array.isArray(a.exempts) ? a.exempts : []).map((x: string) => readableRecord(user, x));
      if (!targets.length || targets.some((t: any) => !['policies', 'controls'].includes(t.module))) throw badRequest('exempts: give at least one policy or control');
      const risk = a.risk ? readableRecord(user, a.risk) : null;
      if (risk && risk.module !== 'risks') throw badRequest('risk: not a risk');
      const rec = createRecord('exceptions', { title: a.title, data: { description: a.description, reason: a.reason, valid_until: a.valid_until, compensating: a.compensating, scope: a.scope, risk_level: a.risk_level, requested_by: user.name } }, actor);
      for (const t of targets) linkRecords(rec.id, t.id, 'exempts', actor);
      if (risk) linkRecords(rec.id, risk.id, 'related', actor);
      return brief(getRecord(rec.id));
    },
  },
  {
    name: 'record_evidence',
    description: 'Records the result of a control test as evidence and links it to the control. The control then counts as proven until the evidence expires.',
    inputSchema: obj({
      control: { type: 'string', description: 'Control id or reference, for example CTL-0042' }, result: { type: 'string', enum: ['pass', 'partial', 'fail'] },
      method: { type: 'string', enum: ['test', 'inspection', 'sample', 'report', 'interview', 'automated'] }, description: { type: 'string', description: 'What was checked and found' },
      collected_on: { type: 'string', description: 'YYYY-MM-DD. Default: the day the d.3 document was last changed, if one is given, otherwise today' }, valid_until: { type: 'string', description: 'YYYY-MM-DD, default from the test frequency of the control' },
      document: { type: 'string', description: 'Optional: the id or link of a d.3 document that proves the test. It is looked up and referenced on the evidence.' },
    }, ['control', 'result']),
    run: async (a, user, actor) => {
      if (!can(user, 'evidence.create')) throw forbidden();
      const control = readableRecord(user, a.control);
      const reference = typeof a.document === 'string' && a.document.trim() ? { source: 'd3', kind: 'document', lookup: a.document } : undefined;
      return brief(await recordEvidenceWith(control.id, { ...a, reference }, actor));
    },
  },
  {
    name: 'control_assurance',
    description: 'How many controls are proven by valid evidence, which tests are due and which controls have expired or failed evidence.',
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: (_a, user) => { if (!can(user, 'controls.read')) throw forbidden(); return assuranceSummary(); },
  },
  {
    name: 'list_frameworks',
    description: 'Lists the frameworks (IKT-Minimalstandard, ISO 27001 Annex A, NIS 2, DSG and own ones) with average maturity, target and coverage by controls.',
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: (_a, user) => { if (!can(user, 'frameworks.read') && !can(user, 'frameworks.manage')) throw forbidden(); return listFrameworks(); },
  },
  {
    name: 'get_framework',
    description: 'Returns one framework with all requirements, their maturity rating, target, note and the controls mapped to them.',
    inputSchema: obj({ framework: { type: 'string', description: 'Framework id or key, for example ikt-minimalstandard' } }, ['framework']), annotations: { readOnlyHint: true },
    run: (a, user) => { if (!can(user, 'frameworks.read') && !can(user, 'frameworks.manage')) throw forbidden(); return getFramework(String(a.framework)); },
  },
  {
    name: 'assess_requirement',
    description: 'Rates one requirement of a framework: maturity on the scale of the framework, target, whether it applies, and a note.',
    inputSchema: obj({
      framework: { type: 'string' }, requirement: { type: 'string', description: 'Requirement id or code, for example PR.AC-1' },
      maturity: { type: ['integer', 'null'] }, target: { type: ['number', 'null'] }, applicable: { type: 'boolean' }, note: { type: 'string' },
    }, ['framework', 'requirement']),
    run: (a, user, actor) => { if (!can(user, 'frameworks.manage')) throw forbidden(); const { framework, requirement, ...rest } = a; return assessRequirement(String(framework), String(requirement), rest, actor); },
  },
  {
    name: 'list_kpis',
    description: 'Lists the KPIs with their latest value, target and status.',
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: (_a, user) => {
      if (!can(user, 'kpis.read') && !can(user, 'kpis.manage')) throw forbidden();
      return listKpis().map(({ trend: _t, definition, ...k }) => ({ ...k, computed: definition.type === 'computed' }));
    },
  },
  {
    name: 'record_kpi_value',
    description: 'Records a value for a KPI by hand.',
    inputSchema: obj({ kpi: { type: 'string', description: 'KPI id from list_kpis' }, value: { type: 'number' }, date: { type: 'string', description: 'YYYY-MM-DD, default now' }, note: { type: 'string' } }, ['kpi', 'value']),
    run: (a, user, actor) => { if (!can(user, 'kpis.manage')) throw forbidden(); const k = addValue(String(a.kpi), a, actor); return { id: k.id, name: k.name, latest: k.latest, status: k.status }; },
  },
  {
    name: 'find_gaps',
    description: 'Runs the built-in "what is missing" checks: risks without controls, controls without evidence, suppliers never assessed and so on. Give `record` to check one record, or nothing for the whole ISMS.',
    inputSchema: obj({ record: { type: 'string', description: 'Record id or reference' }, severity: { type: 'string', enum: ['high', 'medium', 'low'], description: 'Only findings of at least this severity' } }),
    annotations: { readOnlyHint: true },
    run: (a, user) => {
      if (a.record) { const rec = readableRecord(user, a.record); return { record: rec.ref, findings: checkRecord(rec.id).map((f) => ({ severity: f.severity, code: f.code, message: f.message.en })) }; }
      const rank = { high: 0, medium: 1, low: 2 } as Record<string, number>;
      const min = rank[a.severity] ?? 2;
      const all = checkAll((m) => can(user, `${m.key}.read`), user);
      return { counts: all.counts, isms: all.system.filter((f) => rank[f.severity] <= min).map((f) => ({ severity: f.severity, message: f.message.en })), items: all.items.map((i) => ({ record: i.record.ref, title: i.record.title, module: i.record.module, findings: i.findings.filter((f) => rank[f.severity] <= min).map((f) => ({ severity: f.severity, message: f.message.en })) })).filter((i) => i.findings.length).slice(0, 200) };
    },
  },
  {
    name: 'list_report_types',
    description: 'Lists the report types (board report, management review, statement of applicability and own ones) with their format and the fields an author fills in per report.',
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: (_a, user) => { needReports(user); return listTypes().map((t) => ({ id: t.id, key: t.key, name: t.name, description: t.description, builtin: t.builtin, format: t.format, pages: t.pages, fields: (getType(t.id).definition?.fields ?? []).map((f) => ({ key: f.key, label: typeof f.label === 'string' ? f.label : f.label.en, type: f.type })) })); },
  },
  {
    name: 'list_reports',
    description: 'Lists the reports with type, period and whether they are a draft or published.',
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: (_a, user) => { needReports(user); return listReports(); },
  },
  {
    name: 'get_report',
    description: 'Returns one report: its period, the values filled in, and the data of every page (figures, risks, KPIs, tables) as the reader sees them. A draft shows current data, a published report the data frozen at publication.',
    inputSchema: obj({ report: { type: 'string', description: 'Report id from list_reports' } }, ['report']), annotations: { readOnlyHint: true },
    run: async (a, user) => {
      needReports(user);
      const r = await getReport(String(a.report), user);
      return {
        id: r.id, title: r.title, type: r.typeName, status: r.status, language: r.language, period: r.period, publishedAt: r.publishedAt, fields: r.data.fields, denied: r.data.denied,
        pages: r.definition.pages.map((p) => ({ title: r.data.texts.pages[p.id] ?? '', blocks: p.blocks.filter((b) => b.type !== 'image').map((b) => ({ type: b.type, title: r.data.texts.blocks[b.id] ?? '', data: r.data.blocks[b.id] })) })),
      };
    },
  },
  {
    name: 'create_report',
    description: 'Creates a draft report of a type for a period. The comparison period defaults to the equally long span before. Returns the id; fill its fields with update_report.',
    inputSchema: obj({ type: { type: 'string', description: 'Report type id or key from list_report_types, for example board-report' }, title: { type: 'string' }, start: { type: 'string', description: 'First day, YYYY-MM-DD' }, end: { type: 'string', description: 'Last day, YYYY-MM-DD' }, language: { type: 'string', enum: ['en', 'de'] }, copy_from: { type: 'string', description: 'Id of an earlier report whose texts and lists are taken over' } }, ['type', 'title', 'start', 'end']),
    run: (a, user, actor) => {
      if (!can(user, 'reports.write')) throw forbidden();
      const type = listTypes().find((t) => t.id === a.type || t.key === a.type);
      if (!type) throw notFound('Report type not found');
      return createReport({ typeId: type.id, title: a.title, language: a.language, period: { start: a.start, end: a.end }, copyFrom: a.copy_from }, actor);
    },
  },
  {
    name: 'update_report',
    description: 'Fills in fields of a draft report or changes its title or period. `values` maps field keys to values: text for text fields, a number, a date, a list of row objects for list fields, a list of record ids for a selection of records.',
    inputSchema: obj({ report: { type: 'string' }, values: { type: 'object' }, title: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' } }, ['report']),
    run: (a, user, actor) => {
      if (!can(user, 'reports.write')) throw forbidden();
      return updateReport(String(a.report), { values: a.values, title: a.title, ...(a.start && a.end ? { period: { start: a.start, end: a.end } } : {}) }, actor);
    },
  },
  {
    name: 'publish_report',
    description: 'Publishes a draft report: its layout and data are frozen as they are now. Only on an explicit request of the user.',
    inputSchema: obj({ report: { type: 'string' } }, ['report']),
    run: (a, user, actor) => { if (!can(user, 'reports.write')) throw forbidden(); return publishReport(String(a.report), user, actor); },
  },
  {
    name: 'list_acknowledgements',
    description: 'Lists the policy acknowledgement campaigns with how many people have confirmed.',
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: (_a, user) => {
      if (!can(user, 'acknowledgements.read') && !can(user, 'acknowledgements.manage')) throw forbidden();
      return listCampaigns().map((c) => ({ id: c.id, policy: c.policy_ref, title: c.policy_title, version: c.version, status: c.status, due_date: c.due_date, total: c.total, acknowledged: c.acknowledged, rate: c.rate, overdue: c.overdue }));
    },
  },
  {
    name: 'isms_overview',
    description: 'Summarises the state of the ISMS: record counts per register and status, open incidents, top risks and items due for review.',
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: (_a, user) => {
      const visible = modules.filter((m) => can(user, `${m.key}.read`));
      const registers = visible.map((m) => ({
        module: m.key,
        byStatus: Object.fromEntries(all<any>('SELECT status, COUNT(*) AS n FROM records WHERE module = ? AND deleted_at IS NULL GROUP BY status', m.key).map((r) => [r.status, r.n])),
      }));
      const topRisks = visible.some((m) => m.key === 'risks')
        ? listRecords('risks', { viewer: user, open: true, sort: 'score', order: 'desc', limit: 10 }).items.map((r) => ({ ref: r.ref, title: r.title, status: r.status, score: r.data.score, residual: r.data.residual_score }))
        : [];
      const openIncidents = visible.some((m) => m.key === 'incidents')
        ? listRecords('incidents', { viewer: user, open: true, limit: 20 }).items.map((r) => ({ ref: r.ref, title: r.title, status: r.status, severity: r.data.severity, type: r.data.type }))
        : [];
      return { registers, topRisks, openIncidents };
    },
  },
  {
    name: 'my_work',
    description: 'Lists what waits for the token user: open tasks, records they own and approvals to decide.',
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: (_a, user) => ({
      tasks: listRecords('tasks', { owner: user.id, open: true, limit: 100 }).items.map(brief),
      approvals: all<any>(`SELECT id, title, description, created_at FROM approvals WHERE status = 'pending' AND (assignee_user_id = ? OR assignee_group_id IN (${user.groups.map(() => '?').join(',') || "''"}))`, user.id, ...user.groups),
    }),
  },
  {
    name: 'list_workflows',
    description: 'Lists the automation workflows with their trigger and steps.',
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: (_a, user) => {
      if (!can(user, 'workflows.read') && !can(user, 'workflows.manage')) throw forbidden();
      return all<any>('SELECT id, name, description, enabled, definition FROM workflows ORDER BY name').map((w) => ({ ...w, enabled: !!w.enabled, definition: parse(w.definition, {}) }));
    },
  },
  {
    name: 'run_workflow',
    description: 'Starts a workflow by hand, optionally for one record.',
    inputSchema: obj({ workflow_id: { type: 'string' }, record: { type: 'string', description: 'Record id or reference' } }, ['workflow_id']),
    run: async (a, user) => {
      if (!can(user, 'workflows.manage')) throw forbidden();
      if (!one('SELECT 1 FROM workflows WHERE id = ?', a.workflow_id)) throw notFound('Workflow not found');
      const rec = a.record ? getRecord(String(a.record)) : null;
      const runId = await startRun(a.workflow_id, { recordId: rec?.id ?? null, depth: 0, trigger: 'manual', startedBy: user.id });
      const r = one<any>('SELECT status, log FROM workflow_runs WHERE id = ?', runId);
      return { runId, status: r.status, log: parse(r.log, []) };
    },
  },
  {
    name: 'list_forms',
    description: 'Lists the questionnaires that can be sent to suppliers or other people to fill in and sign.',
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: (_a, user) => {
      if (!can(user, 'forms.read') && !can(user, 'forms.manage')) throw forbidden();
      return all('SELECT id, name, description, require_signature, active FROM forms ORDER BY name');
    },
  },
  {
    name: 'send_form',
    description: 'Sends a form to a person to fill in and sign. With a supplier record, the contact of the supplier is used unless an email is given.',
    inputSchema: obj({
      form_id: { type: 'string' }, record: { type: 'string', description: 'Supplier (or other record) the answers belong to' },
      recipient_email: { type: 'string' }, recipient_name: { type: 'string' }, due_date: { type: 'string', description: 'YYYY-MM-DD' }, message: { type: 'string' },
    }, ['form_id']),
    run: (a, user, actor) => {
      if (!can(user, 'forms.manage')) throw forbidden();
      const rec = a.record ? getRecord(String(a.record)) : null;
      const r = createFormRequest({ formId: a.form_id, recordId: rec?.id, recipientEmail: a.recipient_email, recipientName: a.recipient_name, dueDate: a.due_date, message: a.message }, actor);
      return { id: r.id, url: r.url };
    },
  },
];

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };

async function handle(msg: Rpc, user: AuthUser, ip: string): Promise<object | null> {
  const isNotification = msg.id === undefined || msg.id === null;
  const ok = (result: object) => (isNotification ? null : { jsonrpc: '2.0', id: msg.id, result });
  const fail = (code: number, message: string) => (isNotification ? null : { jsonrpc: '2.0', id: msg.id, error: { code, message } });
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid request');
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return ok({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'stellwerk', title: `${productName()} ISMS`, version: config.version },
        instructions: `${productName()} is an information security management system. Start with list_modules to learn the registers and their fields. Records are addressed by id or by reference such as RSK-0001.`,
      });
    }
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: tools.map(({ run: _r, ...t }) => t) });
    case 'resources/list': return ok({ resources: [] });
    case 'prompts/list': return ok({ prompts: [] });
    case 'tools/call': {
      const tool = tools.find((t) => t.name === msg.params?.name);
      if (!tool) return fail(-32602, `Unknown tool: ${msg.params?.name}`);
      try {
        const result = await tool.run(msg.params?.arguments || {}, user, { id: user.id, label: `${user.name} (via MCP)`, ip });
        return ok({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], isError: false });
      } catch (err: any) {
        if (!(err instanceof HttpError)) throw err;
        const detail = err.details ? `: ${[].concat(err.details as any).join('; ')}` : '';
        return ok({ content: [{ type: 'text', text: `${err.message}${detail}` }], isError: true });
      }
    }
    default:
      if (msg.method.startsWith('notifications/')) return null;
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

export function registerMcp(app: FastifyInstance): void {
  app.post('/mcp', async (req, reply) => {
    // Only API tokens are accepted here, never the browser session.
    if (!req.user || req.user.via !== 'token') {
      reply.code(401).header('www-authenticate', 'Bearer realm="stellwerk"');
      return { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Send a personal API token as bearer token' } };
    }
    const body = req.body as Rpc | Rpc[];
    const list = Array.isArray(body) ? body : [body];
    const out: object[] = [];
    for (const msg of list) {
      const res = await handle(msg || {}, req.user, req.ip);
      if (res) out.push(res);
    }
    if (!out.length) return reply.code(202).send();
    return Array.isArray(body) ? out : out[0];
  });
  // No server-initiated stream is offered, which the specification allows.
  app.get('/mcp', async (_req, reply) => reply.code(405).header('allow', 'POST').send({ error: 'Use POST' }));
  app.delete('/mcp', async (_req, reply) => reply.code(405).header('allow', 'POST').send({ error: 'Use POST' }));
}
