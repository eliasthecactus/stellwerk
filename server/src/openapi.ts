import { config } from './config.js';
import { productName } from './services/settings.js';
import { modules, type Field } from './modules.js';
import { RELATIONS } from './services/records.js';

function fieldSchema(f: Field): object {
  const base: any = { description: f.label.en };
  switch (f.type) {
    case 'number': return { ...base, type: ['number', 'null'] };
    case 'rating': return { ...base, type: ['integer', 'null'], minimum: 1, maximum: 5 };
    case 'boolean': return { ...base, type: ['boolean', 'null'] };
    case 'select': return { ...base, type: ['string', 'null'], enum: [...f.options!.map((o) => o.value), null] };
    case 'date': return { ...base, type: ['string', 'null'], format: 'date' };
    case 'datetime': return { ...base, type: ['string', 'null'], format: 'date-time' };
    default: return { ...base, type: ['string', 'null'] };
  }
}

const json = (schema: object) => ({ content: { 'application/json': { schema } } });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const ok = (description: string, schema: object = { type: 'object' }) => ({ 200: { description, ...json(schema) } });
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };

/** Builds the OpenAPI 3.1 description of the REST API from the module registry. */
export function buildOpenApi(): object {
  const moduleParam = { name: 'module', in: 'path', required: true, schema: { type: 'string', enum: modules.map((m) => m.key) } };
  const recordParam = { name: 'id', in: 'path', required: true, description: 'Record id or reference such as RSK-0001', schema: { type: 'string' } };
  const dataSchemas = Object.fromEntries(modules.map((m) => [
    `${m.key}_data`,
    { type: 'object', description: `Fields of ${m.labelPlural.en}. Statuses: ${m.statuses.map((s) => s.value).join(', ')}.`, properties: Object.fromEntries(m.fields.map((f) => [f.key, { ...fieldSchema(f), readOnly: f.computed || undefined }])) },
  ]));
  const crud = (tag: string, base: string, name: string, extra: object = {}) => ({
    [base]: {
      get: { tags: [tag], summary: `List ${name}s`, responses: ok('List', { type: 'array', items: { type: 'object' } }) },
      post: { tags: [tag], summary: `Create a ${name}`, requestBody: json({ type: 'object' }), responses: { 201: { description: 'Created' } } },
    },
    [`${base}/{id}`]: {
      parameters: [idParam],
      ...extra,
    },
  });
  return {
    openapi: '3.1.0',
    info: {
      title: `${productName()} ISMS API`, version: config.version,
      description: `REST API of the ${productName()} information security management system.` + '\n\nAuthenticate with a personal API token (`Authorization: Bearer swk_...`), created under *Profile → API tokens*. A token acts with the permissions of its user. The same token works for the MCP endpoint at `/mcp`.',
    },
    servers: [{ url: config.baseUrl }],
    security: [{ bearer: [] }],
    tags: [
      { name: 'Records', description: 'All ISMS registers share one record API. The `module` path parameter selects the register.' },
      { name: 'Links' }, { name: 'Forms', description: 'Questionnaires for suppliers and other external parties, with signature.' },
      { name: 'Workflows' }, { name: 'Integrations', description: 'AI text assistance, and references to d.3 documents and TOPdesk assets and tickets.' }, { name: 'Assurance', description: 'Control tests and evidence, frameworks with maturity ratings, policy acknowledgements, KPIs and gap checks.' }, { name: 'Administration' }, { name: 'Backup', description: 'Backups to BACKUP_DIR, schedules and restore.' }, { name: 'Account' },
    ],
    paths: {
      '/api/meta': { get: { tags: ['Records'], summary: 'Modules, fields, statuses and permissions', responses: ok('Metadata') } },
      '/api/records/{module}': {
        parameters: [moduleParam],
        get: {
          tags: ['Records'], summary: 'List records',
          parameters: [
            { name: 'search', in: 'query', schema: { type: 'string' } }, { name: 'status', in: 'query', description: 'One status or several separated by commas', schema: { type: 'string' } },
            { name: 'open', in: 'query', description: 'Leave out closed records', schema: { type: 'boolean' } }, { name: 'owner', in: 'query', description: 'User id, or `me`', schema: { type: 'string' } },
            { name: 'f.<field>', in: 'query', description: 'Filter by a field value, for example `f.severity=high`', schema: { type: 'string' } },
            { name: 'sort', in: 'query', schema: { type: 'string' } }, { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 1000 } }, { name: 'offset', in: 'query', schema: { type: 'integer' } },
          ],
          responses: ok('Records', { type: 'object', properties: { total: { type: 'integer' }, items: { type: 'array', items: ref('Record') } } }),
        },
        post: { tags: ['Records'], summary: 'Create a record', requestBody: json(ref('RecordInput')), responses: { 201: { description: 'Created', ...json(ref('Record')) } } },
      },
      '/api/records/{module}/export.csv': { parameters: [moduleParam], get: { tags: ['Records'], summary: 'Export records as CSV', responses: { 200: { description: 'CSV file' } } } },
      '/api/records/{module}/{id}': {
        parameters: [moduleParam, recordParam],
        get: { tags: ['Records'], summary: 'Get a record with links, comments and attachments', responses: ok('Record', ref('Record')) },
        patch: { tags: ['Records'], summary: 'Update a record', description: 'Only the given properties and data fields change.', requestBody: json(ref('RecordInput')), responses: ok('Record', ref('Record')) },
        delete: { tags: ['Records'], summary: 'Delete a record', responses: ok('Deleted') },
      },
      '/api/records/{module}/{id}/comments': { parameters: [moduleParam, recordParam], post: { tags: ['Records'], summary: 'Add a comment', requestBody: json({ type: 'object', required: ['body'], properties: { body: { type: 'string' } } }), responses: { 201: { description: 'Created' } } } },
      '/api/records/{module}/{id}/activity': { parameters: [moduleParam, recordParam], get: { tags: ['Records'], summary: 'Change history of a record', responses: ok('History', { type: 'array', items: { type: 'object' } }) } },
      '/api/records/{module}/{id}/attachments': { parameters: [moduleParam, recordParam], post: { tags: ['Records'], summary: 'Upload an attachment', requestBody: { content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } } } }, responses: { 201: { description: 'Created' } } } },
      '/api/attachments/{id}': { parameters: [idParam], get: { tags: ['Records'], summary: 'Download an attachment', responses: { 200: { description: 'File' } } }, delete: { tags: ['Records'], summary: 'Delete an attachment', responses: ok('Deleted') } },
      '/api/search': { get: { tags: ['Records'], summary: 'Search across all registers', parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }], responses: ok('Matches', { type: 'array', items: { type: 'object' } }) } },
      '/api/dashboard': { get: { tags: ['Records'], summary: 'Figures for the dashboard', responses: ok('Dashboard') } },
      '/api/my-work': { get: { tags: ['Records'], summary: 'Tasks, owned records and approvals of the current user', responses: ok('Work') } },
      '/api/integrations': { get: { tags: ['Integrations'], summary: 'Which connections are switched on (AI, d.3, TOPdesk)', responses: ok('Status') } },
      '/api/integrations/{source}/search': {
        parameters: [{ name: 'source', in: 'path', required: true, schema: { type: 'string', enum: ['d3', 'topdesk'] } }],
        get: { tags: ['Integrations'], summary: 'Search documents in d.3, or assets and tickets in TOPdesk', parameters: [{ name: 'kind', in: 'query', required: true, schema: { type: 'string', enum: ['document', 'asset', 'incident'] } }, { name: 'q', in: 'query', required: true, schema: { type: 'string' } }], responses: ok('Matches', { type: 'object', properties: { items: { type: 'array', items: ref('ExternalReference') } } }) },
      },
      '/api/records/{module}/{id}/references': {
        parameters: [moduleParam, recordParam],
        get: { tags: ['Integrations'], summary: 'External references of a record', responses: ok('References', { type: 'array', items: ref('ExternalReference') }) },
        post: { tags: ['Integrations'], summary: 'Reference a d.3 document or a TOPdesk asset or ticket', description: 'Give `lookup` (id, ticket number, asset name or a pasted link) to have the object fetched from the other system, or `external_id` and `title` from a search result.', requestBody: json({ type: 'object', required: ['source', 'kind'], properties: { source: { type: 'string', enum: ['d3', 'topdesk'] }, kind: { type: 'string', enum: ['document', 'asset', 'incident'] }, lookup: { type: 'string' }, external_id: { type: 'string' }, title: { type: 'string' }, url: { type: 'string' }, meta: { type: 'object' } } }), responses: { 201: { description: 'Created', ...json(ref('ExternalReference')) } } },
      },
      '/api/references/{id}': { parameters: [idParam], delete: { tags: ['Integrations'], summary: 'Remove an external reference', responses: ok('Deleted') } },
      '/api/ai/assist': { post: { tags: ['Integrations'], summary: 'Rewrite, expand, shorten or draft the text of a field', description: 'Returns the new text and saves nothing. With `module` and `recordId` the other fields of the record and its links are given to the model as context.', requestBody: json({ type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ['rewrite', 'expand', 'shorten', 'proofread', 'formal', 'simplify', 'translate_de', 'translate_en', 'draft', 'custom'] }, text: { type: 'string' }, instruction: { type: 'string', description: 'Required for `custom`, optional otherwise' }, module: { type: 'string' }, recordId: { type: 'string' }, field: { type: 'string' }, draft: { type: 'object', description: 'Unsaved values of the form: title, status, data' } } }), responses: ok('Text', { type: 'object', properties: { text: { type: 'string' }, model: { type: 'string' } } }) } },
      ...(([
        ['get', '/api/assurance', 'How many controls are proven, tests that are due and evidence that expires'],
        ['get', '/api/controls/{id}/evidence', 'Evidence and mapped requirements of a control'],
        ['post', '/api/controls/{id}/evidence', 'Record the result of a control test as evidence', { required: ['result'], properties: { result: { enum: ['pass', 'partial', 'fail'] }, method: { type: 'string' }, collected_on: { type: 'string', format: 'date' }, valid_until: { type: 'string', format: 'date' }, description: { type: 'string' } } }],
        ['put', '/api/controls/{id}/requirements', 'Set the requirements a control covers', { properties: { requirements: { type: 'array', items: { type: 'string' } } } }],
        ['get', '/api/frameworks', 'Frameworks with maturity and coverage figures'],
        ['post', '/api/frameworks', 'Create an own framework', { required: ['name', 'requirements'], properties: { name: { type: 'string' }, version: { type: 'string' }, requirements: { type: 'array', items: { type: 'object', properties: { code: { type: 'string' }, title: { type: 'string' }, group: { type: 'string' } } } } } }],
        ['get', '/api/frameworks/{id}', 'A framework with its requirements, ratings, mapped controls and snapshots'],
        ['patch', '/api/frameworks/{id}', 'Set the default target of a framework', { properties: { defaultTarget: { type: ['number', 'null'] } } }],
        ['get', '/api/frameworks/{id}/export.csv', 'Export the assessment as CSV'],
        ['put', '/api/frameworks/{id}/requirements/{rid}', 'Rate a requirement', { properties: { maturity: { type: ['integer', 'null'] }, target: { type: ['number', 'null'] }, applicable: { type: 'boolean' }, note: { type: 'string' } } }],
        ['put', '/api/frameworks/{id}/requirements/{rid}/controls', 'Set the controls that cover a requirement', { properties: { controls: { type: 'array', items: { type: 'string' } } } }],
        ['post', '/api/frameworks/{id}/apply-suggestions', 'Map the suggested Annex A controls to the requirements'],
        ['post', '/api/frameworks/{id}/snapshots', 'Freeze the current ratings', { properties: { label: { type: 'string' } } }],
        ['get', '/api/policies/{id}/versions', 'Approved versions of a policy and its acknowledgement campaigns'],
        ['get', '/api/acknowledgements', 'Acknowledgement campaigns'],
        ['post', '/api/acknowledgements', 'Ask people to acknowledge an approved policy', { required: ['policyId'], properties: { policyId: { type: 'string' }, groups: { type: 'array', items: { type: 'string' } }, users: { type: 'array', items: { type: 'string' } }, externals: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, email: { type: 'string' } } } }, dueDate: { type: 'string', format: 'date' }, reminderDays: { type: 'integer' }, followGroups: { type: 'boolean' }, message: { type: 'string' } } }],
        ['get', '/api/acknowledgements/{id}', 'A campaign with its recipients and a check of every seal'],
        ['post', '/api/acknowledgements/{id}/remind', 'Remind everyone who has not confirmed, or one recipient', { properties: { recipientId: { type: 'string' } } }],
        ['post', '/api/acknowledgements/{id}/recipients', 'Add recipients to a running campaign', { properties: { groups: { type: 'array', items: { type: 'string' } }, users: { type: 'array', items: { type: 'string' } }, externals: { type: 'array', items: { type: 'object' } } } }],
        ['post', '/api/acknowledgements/{id}/close', 'Close a campaign'],
        ['get', '/api/acknowledgements/{id}/export.csv', 'Export the recipients with their confirmations'],
        ['get', '/api/acknowledgements/mine', 'What the current user has to confirm'],
        ['post', '/api/acknowledgements/mine/{id}/confirm', 'Confirm as the signed-in user', { required: ['confirm'], properties: { confirm: { const: true } } }],
        ['get', '/api/kpis', 'KPIs with latest value, status and trend'],
        ['post', '/api/kpis', 'Create a KPI', { required: ['name'], properties: { name: { type: 'string' }, unit: { type: 'string' }, direction: { enum: ['up', 'down'] }, target: { type: ['number', 'null'] }, warn: { type: ['number', 'null'] }, frequency: { enum: ['manual', 'hourly', 'daily', 'weekly', 'monthly'] }, definition: { type: 'object', description: 'Either {"type":"manual"} or {"type":"computed","measures":[…],"formula":"100 * a / b"}' } } }],
        ['get', '/api/kpis/{id}', 'A KPI with its values'],
        ['put', '/api/kpis/{id}', 'Update a KPI', {}],
        ['post', '/api/kpis/{id}/values', 'Record a value by hand', { required: ['value'], properties: { value: { type: 'number' }, date: { type: 'string', format: 'date' }, note: { type: 'string' } } }],
        ['post', '/api/kpis/{id}/run', 'Compute a KPI now'],
        ['post', '/api/kpis/test', 'Try a definition without saving: returns the value, the measures and sample items', { required: ['definition'], properties: { definition: { type: 'object' } } }],
        ['get', '/api/report-types', 'Report types'],
        ['post', '/api/report-types', 'Create a report type', { required: ['name', 'definition'], properties: { name: { type: 'string' }, description: { type: 'string' }, definition: { type: 'object', description: 'format, header, footer, fields and pages with blocks on a grid of twelve columns' } } }],
        ['get', '/api/report-types/{id}', 'A report type with its layout'],
        ['patch', '/api/report-types/{id}', 'Change a report type', {}],
        ['delete', '/api/report-types/{id}', 'Delete a report type'],
        ['post', '/api/report-types/{id}/duplicate', 'Copy a report type', { properties: { name: { type: 'string' } } }],
        ['post', '/api/report-types/preview', 'Fill an unsaved layout with the data of a period', { required: ['definition', 'period'], properties: { definition: { type: 'object' }, period: { type: 'object' }, values: { type: 'object' }, language: { enum: ['en', 'de'] } } }],
        ['get', '/api/report-sources', 'Registers, fields, KPIs, frameworks and ready-made figures a report type can use'],
        ['get', '/api/reports', 'Reports'],
        ['post', '/api/reports', 'Create a draft report for a period', { required: ['typeId', 'title', 'period'], properties: { typeId: { type: 'string' }, title: { type: 'string' }, language: { enum: ['en', 'de'] }, period: { type: 'object', required: ['start', 'end'], properties: { start: { type: 'string', format: 'date' }, end: { type: 'string', format: 'date' }, compareStart: { type: 'string', format: 'date' }, compareEnd: { type: 'string', format: 'date' }, compare: { enum: ['none'] } } }, copyFrom: { type: 'string' } } }],
        ['get', '/api/reports/{id}', 'A report with its layout and data: current data for a draft, frozen data once published'],
        ['patch', '/api/reports/{id}', 'Fill in fields of a draft or change its title or period', { properties: { title: { type: 'string' }, period: { type: 'object' }, values: { type: 'object' } } }],
        ['post', '/api/reports/{id}/publish', 'Freeze layout and data'],
        ['post', '/api/reports/{id}/reopen', 'Turn a published report back into a draft'],
        ['post', '/api/reports/{id}/draft', 'AI draft for a text field from the data of the report', { required: ['field'], properties: { field: { type: 'string' } } }],
        ['delete', '/api/reports/{id}', 'Delete a report'],
        ['get', '/api/checks', 'All gaps the built-in checks find in the registers the user may read'],
        ['get', '/api/records/{module}/{id}/check', 'Gaps of one record'],
        ['post', '/api/ai/review', 'AI review of one record', { required: ['module', 'id'], properties: { module: { type: 'string' }, id: { type: 'string' } } }],
        ['post', '/api/ai/ask', 'Ask a question across the whole ISMS. With allowChanges the answer can carry proposals, applied one by one with /api/ai/apply', { required: ['question'], properties: { question: { type: 'string' }, allowChanges: { type: 'boolean' }, history: { type: 'array', items: { type: 'object', properties: { role: { enum: ['user', 'assistant'] }, text: { type: 'string' } } } } } }],
        ['get', '/api/admin/registers', 'Registers with their additional fields'],
        ['post', '/api/admin/registers', 'Create a register', { required: ['labelPlural', 'label', 'prefix'], properties: { label: { type: 'object' }, labelPlural: { type: 'object' }, prefix: { type: 'string' }, statuses: { type: 'array', items: { type: 'object' } }, fields: { type: 'array', items: { type: 'object' } } } }],
        ['patch', '/api/admin/registers/{key}', 'Change a register or the additional fields of a built-in one', { properties: { fields: { type: 'array', items: { type: 'object' } } } }],
      ] as [string, string, string, object?][]).reduce((acc, [method, path, summary, body]) => {
        const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
        const tag = path.startsWith('/api/admin') ? 'Administration' : path.startsWith('/api/ai') ? 'Integrations' : 'Assurance';
        (acc[path] ??= { ...(params.length ? { parameters: params } : {}) })[method] = { tags: [tag], summary, ...(body ? { requestBody: json({ type: 'object', ...body }) } : {}), responses: path.endsWith('.csv') ? { 200: { description: 'CSV file', content: { 'text/csv': {} } } } : ok('Result') };
        return acc;
      }, {} as Record<string, any>)),
      '/api/links': { post: { tags: ['Links'], summary: 'Link two records', requestBody: json({ type: 'object', required: ['a', 'b'], properties: { a: { type: 'string', description: 'Record id or reference' }, b: { type: 'string' }, relation: { type: 'string', enum: RELATIONS, default: 'related' } } }), responses: { 201: { description: 'Created' } } } },
      '/api/links/{id}': { parameters: [idParam], delete: { tags: ['Links'], summary: 'Remove a link', responses: ok('Deleted') } },
      ...crud('Forms', '/api/forms', 'form', { get: { tags: ['Forms'], summary: 'Get a form', responses: ok('Form') }, put: { tags: ['Forms'], summary: 'Update a form', requestBody: json({ type: 'object' }), responses: ok('Form') }, delete: { tags: ['Forms'], summary: 'Archive a form that was sent, or delete it (with ?withRequests=true also every sent copy)', parameters: [{ name: 'withRequests', in: 'query', schema: { type: 'boolean' } }], responses: ok('Deleted') } }),
      '/api/form-requests': {
        get: { tags: ['Forms'], summary: 'List form requests', parameters: ['formId', 'recordId', 'status'].map((n) => ({ name: n, in: 'query', schema: { type: 'string' } })), responses: ok('Requests', { type: 'array', items: { type: 'object' } }) },
        post: { tags: ['Forms'], summary: 'Send a form to a supplier or another person', requestBody: json({ type: 'object', required: ['formId'], properties: { formId: { type: 'string' }, recordId: { type: 'string', description: 'Record the answers belong to, usually a supplier' }, recipientName: { type: 'string' }, recipientEmail: { type: 'string' }, dueDate: { type: 'string', format: 'date' }, message: { type: 'string' }, notify: { type: 'boolean', default: true } } }), responses: { 201: { description: 'Created. Contains the personal link.' } } },
      },
      '/api/form-requests/{id}': { parameters: [idParam], get: { tags: ['Forms'], summary: 'Get a request with answers, signature and seal check', responses: ok('Request') }, delete: { tags: ['Forms'], summary: 'Delete a sent copy; its link stops working', responses: ok('Deleted') } },
      '/api/form-requests/{id}/revoke': { parameters: [idParam], post: { tags: ['Forms'], summary: 'Withdraw a request that was not submitted yet', responses: ok('Revoked') } },
      ...crud('Workflows', '/api/workflows', 'workflow', { get: { tags: ['Workflows'], summary: 'Get a workflow', responses: ok('Workflow') }, put: { tags: ['Workflows'], summary: 'Update a workflow', requestBody: json(ref('WorkflowInput')), responses: ok('Workflow') }, delete: { tags: ['Workflows'], summary: 'Delete a workflow', responses: ok('Deleted') } }),
      '/api/workflows/{id}/runs': { parameters: [idParam], get: { tags: ['Workflows'], summary: 'Runs of a workflow with their log', responses: ok('Runs', { type: 'array', items: { type: 'object' } }) } },
      '/api/workflows/{id}/run': { parameters: [idParam], post: { tags: ['Workflows'], summary: 'Start a workflow by hand', requestBody: json({ type: 'object', properties: { recordId: { type: 'string' } } }), responses: ok('Run') } },
      '/api/approvals': { get: { tags: ['Workflows'], summary: 'List approvals', parameters: [{ name: 'status', in: 'query', schema: { type: 'string', enum: ['pending', 'approved', 'rejected'] } }], responses: ok('Approvals', { type: 'array', items: { type: 'object' } }) } },
      '/api/approvals/{id}/decide': { parameters: [idParam], post: { tags: ['Workflows'], summary: 'Approve or reject', requestBody: json({ type: 'object', required: ['decision'], properties: { decision: { type: 'string', enum: ['approved', 'rejected'] }, comment: { type: 'string' } } }), responses: ok('Decided') } },
      ...crud('Administration', '/api/admin/users', 'user', { patch: { tags: ['Administration'], summary: 'Update a user', requestBody: json({ type: 'object' }), responses: ok('User') }, delete: { tags: ['Administration'], summary: 'Delete a user', responses: ok('Deleted') } }),
      ...crud('Administration', '/api/admin/groups', 'group', { patch: { tags: ['Administration'], summary: 'Update a group, its members and roles', requestBody: json({ type: 'object' }), responses: ok('Group') }, delete: { tags: ['Administration'], summary: 'Delete a group', responses: ok('Deleted') } }),
      ...crud('Administration', '/api/admin/roles', 'role', { patch: { tags: ['Administration'], summary: 'Update a role', requestBody: json({ type: 'object' }), responses: ok('Role') }, delete: { tags: ['Administration'], summary: 'Delete a role', responses: ok('Deleted') } }),
      '/api/admin/settings': { get: { tags: ['Administration'], summary: 'Read settings (secrets masked)', responses: ok('Settings') }, put: { tags: ['Administration'], summary: 'Change settings', requestBody: json({ type: 'object' }), responses: ok('Settings') } },
      '/api/admin/audit': { get: { tags: ['Administration'], summary: 'Read the audit log', responses: ok('Entries') } },
      '/api/admin/audit/verify': { get: { tags: ['Administration'], summary: 'Verify the hash chain of the audit log', responses: ok('Result') } },
      '/api/admin/backup': { get: { tags: ['Administration'], summary: 'Download a copy of the database alone (the archives under /api/admin/backups are the complete backup)', responses: { 200: { description: 'SQLite database file' } } } },
      '/api/admin/http-connections': { get: { tags: ['Administration'], summary: 'HTTP connections for KPIs and workflow steps (secrets never returned)', responses: ok('Connections') }, post: { tags: ['Administration'], summary: 'Add an HTTP connection', requestBody: json({ type: 'object', required: ['name', 'baseUrl'], properties: { name: { type: 'string' }, baseUrl: { type: 'string' }, authType: { enum: ['none', 'bearer', 'basic', 'header'] }, token: { type: 'string' }, username: { type: 'string' }, password: { type: 'string' }, headerName: { type: 'string' }, headerValue: { type: 'string' }, headers: { type: 'array', items: { type: 'object' } } } }), responses: { 201: { description: 'Connection' } } } },
      '/api/admin/http-connections/{id}': { parameters: [idParam], put: { tags: ['Administration'], summary: 'Change an HTTP connection; empty secrets keep the stored ones', requestBody: json({ type: 'object' }), responses: ok('Connection') }, delete: { tags: ['Administration'], summary: 'Delete an HTTP connection', responses: ok('Deleted') } },
      '/api/http-connections': { get: { tags: ['Workflows'], summary: 'Names and addresses of the HTTP connections, for KPI and workflow editors', responses: ok('Connections', { type: 'array', items: { type: 'object' } }) } },
      '/api/http/test': { post: { tags: ['Workflows'], summary: 'Send a request as a test and return the answer; recordId fills the placeholders', requestBody: json({ type: 'object', required: ['request'], properties: { request: { type: 'object', required: ['method'], properties: { connection: { type: 'string', description: 'ID of an HTTP connection' }, method: { enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }, url: { type: 'string', description: 'Path below the connection, or a full URL without one' }, headers: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'string' } } } }, bodyType: { enum: ['json', 'form', 'text', 'none'] }, body: { type: 'string' } } }, recordId: { type: 'string' } } }), responses: ok('Answer') } },
      '/api/admin/backups': { get: { tags: ['Backup'], summary: 'Backup folder, backups and schedules', responses: ok('Backups') }, post: { tags: ['Backup'], summary: 'Make a backup now', responses: { 201: { description: 'The new backup' } } } },
      '/api/admin/backups/upload': { post: { tags: ['Backup'], summary: 'Upload a backup archive (multipart, field file)', responses: { 201: { description: 'The stored backup' } } } },
      '/api/admin/backups/{name}/download': { parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }], get: { tags: ['Backup'], summary: 'Download a backup archive', responses: { 200: { description: 'Archive' } } } },
      '/api/admin/backups/{name}': { parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }], delete: { tags: ['Backup'], summary: 'Delete a backup', responses: ok('Deleted') } },
      '/api/admin/backups/{name}/restore': { parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }], post: { tags: ['Backup'], summary: 'Check a backup, back up the current state and restore it at a restart', requestBody: json({ type: 'object', required: ['confirm'], properties: { confirm: { type: 'boolean', enum: [true] }, password: { type: 'string' } } }), responses: ok('Staged') } },
      '/api/admin/backup-schedules': { post: { tags: ['Backup'], summary: 'Add a backup schedule', requestBody: json({ type: 'object', required: ['name', 'frequency'], properties: { name: { type: 'string' }, frequency: { type: 'string', enum: ['hourly', 'daily', 'weekly', 'monthly'] }, time: { type: 'string', example: '02:00' }, weekday: { type: 'integer', minimum: 0, maximum: 6 }, dayOfMonth: { type: 'integer', minimum: 1, maximum: 28 }, keep: { type: 'integer' }, enabled: { type: 'boolean' } } }), responses: { 201: { description: 'Schedule' } } } },
      '/api/admin/backup-schedules/{id}': { parameters: [idParam], patch: { tags: ['Backup'], summary: 'Change a backup schedule', requestBody: json({ type: 'object' }), responses: ok('Schedule') }, delete: { tags: ['Backup'], summary: 'Delete a backup schedule', responses: ok('Deleted') } },
      '/api/admin/backup-schedules/{id}/run': { parameters: [idParam], post: { tags: ['Backup'], summary: 'Run a backup schedule now', responses: ok('Schedule') } },
      '/api/me': { get: { tags: ['Account'], summary: 'Current user and permissions', responses: ok('User') }, patch: { tags: ['Account'], summary: 'Change name, language and whether assignments are mailed', requestBody: json({ type: 'object', properties: { name: { type: 'string' }, locale: { enum: ['en', 'de', null] }, notifyAssigned: { type: 'boolean' } } }), responses: ok('User') } },
      '/api/me/tokens': { get: { tags: ['Account'], summary: 'List personal API tokens', responses: ok('Tokens', { type: 'array', items: { type: 'object' } }) } },
    },
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'Personal API token' } },
      schemas: {
        Record: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' }, module: { type: 'string' }, ref: { type: 'string', examples: ['RSK-0001'] }, title: { type: 'string' }, status: { type: 'string' },
            owner_id: { type: ['string', 'null'] }, owner: { type: ['object', 'null'], properties: { id: { type: 'string' }, name: { type: 'string' } } },
            data: { description: 'Module specific fields', anyOf: modules.map((m) => ref(`${m.key}_data`)) },
            created_by: { type: ['string', 'null'] }, created_at: { type: 'string', format: 'date-time' }, updated_at: { type: 'string', format: 'date-time' },
          },
        },
        ExternalReference: { type: 'object', properties: { id: { type: 'string' }, source: { type: 'string', enum: ['d3', 'topdesk'] }, kind: { type: 'string', enum: ['document', 'asset', 'incident'] }, external_id: { type: 'string' }, title: { type: 'string' }, url: { type: 'string' }, meta: { type: 'object', additionalProperties: { type: 'string' } } } },
        RecordInput: { type: 'object', properties: { title: { type: 'string' }, status: { type: 'string' }, owner_id: { type: ['string', 'null'] }, data: { type: 'object', description: 'See the `<module>_data` schemas' } } },
        WorkflowInput: {
          type: 'object',
          properties: {
            name: { type: 'string' }, description: { type: 'string' }, enabled: { type: 'boolean' },
            definition: { type: 'object', properties: { trigger: { type: 'object' }, conditions: { type: 'array', items: { type: 'object' } }, steps: { type: 'array', items: { type: 'object' } } } },
          },
        },
        ...dataSchemas,
      },
    },
  };
}
