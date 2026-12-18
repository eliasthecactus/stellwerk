import { config } from './config.js';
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
      title: 'Stellwerk ISMS API', version: config.version,
      description: 'REST API of the Stellwerk information security management system.\n\nAuthenticate with a personal API token (`Authorization: Bearer swk_...`), created under *Profile → API tokens*. A token acts with the permissions of its user. The same token works for the MCP endpoint at `/mcp`.',
    },
    servers: [{ url: config.baseUrl }],
    security: [{ bearer: [] }],
    tags: [
      { name: 'Records', description: 'All ISMS registers share one record API. The `module` path parameter selects the register.' },
      { name: 'Links' }, { name: 'Forms', description: 'Questionnaires for suppliers and other external parties, with signature.' },
      { name: 'Workflows' }, { name: 'Integrations', description: 'AI text assistance, and references to d.3 documents and TOPdesk assets and tickets.' }, { name: 'Administration' }, { name: 'Account' },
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
      '/api/links': { post: { tags: ['Links'], summary: 'Link two records', requestBody: json({ type: 'object', required: ['a', 'b'], properties: { a: { type: 'string', description: 'Record id or reference' }, b: { type: 'string' }, relation: { type: 'string', enum: RELATIONS, default: 'related' } } }), responses: { 201: { description: 'Created' } } } },
      '/api/links/{id}': { parameters: [idParam], delete: { tags: ['Links'], summary: 'Remove a link', responses: ok('Deleted') } },
      ...crud('Forms', '/api/forms', 'form', { get: { tags: ['Forms'], summary: 'Get a form', responses: ok('Form') }, put: { tags: ['Forms'], summary: 'Update a form', requestBody: json({ type: 'object' }), responses: ok('Form') }, delete: { tags: ['Forms'], summary: 'Delete or archive a form', responses: ok('Deleted') } }),
      '/api/form-requests': {
        get: { tags: ['Forms'], summary: 'List form requests', parameters: ['formId', 'recordId', 'status'].map((n) => ({ name: n, in: 'query', schema: { type: 'string' } })), responses: ok('Requests', { type: 'array', items: { type: 'object' } }) },
        post: { tags: ['Forms'], summary: 'Send a form to a supplier or another person', requestBody: json({ type: 'object', required: ['formId'], properties: { formId: { type: 'string' }, recordId: { type: 'string', description: 'Record the answers belong to, usually a supplier' }, recipientName: { type: 'string' }, recipientEmail: { type: 'string' }, dueDate: { type: 'string', format: 'date' }, message: { type: 'string' }, notify: { type: 'boolean', default: true } } }), responses: { 201: { description: 'Created. Contains the personal link.' } } },
      },
      '/api/form-requests/{id}': { parameters: [idParam], get: { tags: ['Forms'], summary: 'Get a request with answers, signature and seal check', responses: ok('Request') } },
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
      '/api/admin/backup': { get: { tags: ['Administration'], summary: 'Download a consistent database backup', responses: { 200: { description: 'SQLite database file' } } } },
      '/api/me': { get: { tags: ['Account'], summary: 'Current user and permissions', responses: ok('User') } },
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
