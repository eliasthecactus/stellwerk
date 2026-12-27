import { config } from './config.js';
import { productName } from './services/settings.js';
import { modules, type Field } from './modules.js';
import { RELATIONS } from './services/records.js';
import { AREAS } from './services/acl.js';
import type { RouteEntry } from './schemas.js';

function fieldSchema(f: Field): object {
  const base: any = { description: f.label.en };
  switch (f.type) {
    case 'number':
      return { ...base, type: ['number', 'null'] };
    case 'rating':
      return { ...base, type: ['integer', 'null'], minimum: 1, maximum: 5 };
    case 'boolean':
      return { ...base, type: ['boolean', 'null'] };
    case 'select':
      return { ...base, type: ['string', 'null'], enum: [...f.options!.map((o) => o.value), null] };
    case 'date':
      return { ...base, type: ['string', 'null'], format: 'date' };
    case 'datetime':
      return { ...base, type: ['string', 'null'], format: 'date-time' };
    default:
      return { ...base, type: ['string', 'null'] };
  }
}

const json = (schema: object) => ({ content: { 'application/json': { schema } } });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const ok = (description: string, schema: object = { type: 'object' }) => ({ 200: { description, ...json(schema) } });
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
/** For operations that work without signing in. */
const open = { security: [] };

/** The group an operation is listed under, from its path. The first match counts. */
const TAGS: [string, string][] = [
  ['/api/public', 'Public links'],
  ['/api/auth', 'Sign-in'],
  ['/api/openapi.json', 'Sign-in'],
  ['/api/me', 'Account'],
  ['/api/admin/backup', 'Backup'],
  ['/api/admin/access', 'Access'],
  ['/api/admin', 'Administration'],
  ['/api/ai', 'Integrations'],
  ['/api/report', 'Reports'],
  ['/api/workflows', 'Workflows'],
  ['/api/forms', 'Forms'],
  ['/api/directory', 'Records'],
  ['/api/people', 'Records'],
  ['/api/records', 'Records'],
  ['/api/views', 'Records'],
];
const tagOf = (path: string): string => TAGS.find(([prefix]) => path.startsWith(prefix))?.[1] ?? 'Assurance';

type JsonSchema = {
  properties?: Record<string, { description?: string }>;
  required?: string[];
};
type Operation = { parameters?: object[] } & Record<string, unknown>;
const DESCRIBED = ['get', 'post', 'put', 'patch', 'delete'];

/**
 * Describes the routes that say in their schema what they take. A route counts as described by its schema once the
 * schema has a `summary`. Its entry by hand, further down, is then taken out: a route is described in one place.
 */
function describeFromSchemas(paths: Record<string, Record<string, unknown>>, routes: RouteEntry[]): void {
  for (const { method, url, schema } of routes) {
    const verb = method.toLowerCase();
    if (!schema?.summary || !DESCRIBED.includes(verb)) continue;
    const path = url.replace(/:(\w+)/g, '{$1}');
    const params = schema.params as JsonSchema | undefined;
    const query = schema.querystring as JsonSchema | undefined;
    const parameters = [
      ...[...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => {
        const { description, ...rest } = params?.properties?.[name] ?? { type: 'string' };
        return { name, in: 'path', required: true, ...(description ? { description } : {}), schema: rest };
      }),
      ...Object.entries(query?.properties ?? {}).map(([name, { description, ...rest }]) => ({
        name,
        in: 'query',
        required: !!query?.required?.includes(name),
        ...(description ? { description } : {}),
        schema: rest,
      })),
    ];
    const operation: Operation = {
      tags: schema.tags ?? [tagOf(path)],
      summary: schema.summary,
      ...(schema.description ? { description: schema.description } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(schema.body ? { requestBody: json(schema.body) } : {}),
      responses: schema.produces?.includes('text/csv')
        ? { 200: { description: 'CSV file', content: { 'text/csv': {} } } }
        : ok('Result'),
      ...(schema.security ? { security: schema.security } : {}),
    };
    (paths[path] ??= {})[verb] = operation;
  }
}

/**
 * Builds the OpenAPI 3.1 description of the REST API: from the schemas of the routes that have one, from the entries
 * written here for the others, and from the module registry for the fields of a record.
 */
export function buildOpenApi(routes: RouteEntry[] = []): object {
  const moduleParam = {
    name: 'module',
    in: 'path',
    required: true,
    schema: { type: 'string', enum: modules.map((m) => m.key) },
  };
  const recordParam = {
    name: 'id',
    in: 'path',
    required: true,
    description: 'Record id or reference such as RSK-0001',
    schema: { type: 'string' },
  };
  const dataSchemas = Object.fromEntries(
    modules.map((m) => [
      `${m.key}_data`,
      {
        type: 'object',
        description: `Fields of ${m.labelPlural.en}. Statuses: ${m.statuses.map((s) => s.value).join(', ')}.`,
        properties: Object.fromEntries(
          m.fields.map((f) => [f.key, { ...fieldSchema(f), readOnly: f.computed || undefined }]),
        ),
      },
    ]),
  );
  const crud = (tag: string, base: string, name: string, extra: object = {}) => ({
    [base]: {
      get: {
        tags: [tag],
        summary: `List ${name}s`,
        responses: ok('List', { type: 'array', items: { type: 'object' } }),
      },
      post: {
        tags: [tag],
        summary: `Create a ${name}`,
        requestBody: json({ type: 'object' }),
        responses: { 201: { description: 'Created' } },
      },
    },
    [`${base}/{id}`]: {
      parameters: [idParam],
      ...extra,
    },
  });
  const spec = {
    openapi: '3.1.0',
    info: {
      title: `${productName()} ISMS API`,
      version: config.version,
      description: [
        `REST API of the ${productName()} information security management system. Everything the web app does goes through it.`,
        '**Signing in.** Create a personal API token under *Profile → API tokens* and send it as `Authorization: Bearer swk_...`. A token acts with the permissions of its user. Press *Authorize* on this page to try calls with it. If you are signed in to the web app in this browser, calls from this page work without a token: they use your session.',
        '**Errors.** Failed calls answer with a JSON object `{ "error": "…", "details": […] }` and the matching status: 400 for input that does not hold, 401 without sign-in, 403 without the permission or from a network the access rules do not allow, 404 for what does not exist.',
        '**Beyond REST.** AI assistants connect through the Model Context Protocol at `/mcp` with the same token. Identity providers provision users and groups through SCIM 2.0 at `/scim/v2`. This description is also available as JSON at `/api/openapi.json`.',
      ].join('\n\n'),
    },
    servers: [{ url: config.baseUrl }],
    security: [{ bearer: [] }, { session: [] }],
    tags: [
      {
        name: 'Records',
        description: 'All ISMS registers share one record API. The `module` path parameter selects the register.',
      },
      { name: 'Links' },
      { name: 'Forms', description: 'Questionnaires for suppliers and other external parties, with signature.' },
      { name: 'Workflows' },
      {
        name: 'Integrations',
        description: 'AI text assistance, and references to d.3 documents and TOPdesk assets and tickets.',
      },
      {
        name: 'Assurance',
        description:
          'Control tests and evidence, frameworks with maturity ratings, policy acknowledgements, KPIs and gap checks.',
      },
      { name: 'Reports', description: 'Report types and the reports made from them.' },
      { name: 'Administration' },
      {
        name: 'Access',
        description:
          'Which networks and reverse proxies may reach which part of the server. The rules themselves are part of the settings.',
      },
      { name: 'Backup', description: 'Backups to BACKUP_DIR, schedules and restore.' },
      { name: 'Account' },
      { name: 'Sign-in', description: 'What the sign-in page uses. Scripts use an API token instead.' },
      {
        name: 'Public links',
        description:
          'What the personal links in mails use: forms to fill in and sign, and policies to confirm. The token in the link is the only key.',
      },
    ],
    paths: {
      '/api/meta': {
        get: {
          tags: ['Records'],
          summary: 'Modules, fields, statuses and permissions',
          description:
            'The answer carries an `ETag`. Sent back as `If-None-Match`, it is answered with `304` and no body as long as nothing changed.',
          responses: { ...ok('Metadata'), 304: { description: 'Nothing changed since the answer with this `ETag`' } },
        },
      },
      '/api/records/{module}': {
        parameters: [moduleParam],
        get: {
          tags: ['Records'],
          summary: 'List records',
          parameters: [
            { name: 'search', in: 'query', schema: { type: 'string' } },
            {
              name: 'status',
              in: 'query',
              description: 'One status or several separated by commas',
              schema: { type: 'string' },
            },
            { name: 'open', in: 'query', description: 'Leave out closed records', schema: { type: 'boolean' } },
            { name: 'owner', in: 'query', description: 'User id, or `me`', schema: { type: 'string' } },
            {
              name: 'f.<field>',
              in: 'query',
              description: 'Filter by a field value, for example `f.severity=high`',
              schema: { type: 'string' },
            },
            { name: 'sort', in: 'query', schema: { type: 'string' } },
            { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 1000 } },
            { name: 'offset', in: 'query', schema: { type: 'integer' } },
          ],
          responses: ok('Records', {
            type: 'object',
            properties: { total: { type: 'integer' }, items: { type: 'array', items: ref('Record') } },
          }),
        },
        post: {
          tags: ['Records'],
          summary: 'Create a record',
          requestBody: json(ref('RecordInput')),
          responses: { 201: { description: 'Created', ...json(ref('Record')) } },
        },
      },
      '/api/records/{module}/{id}/versions/{seq}': {
        parameters: [
          moduleParam,
          recordParam,
          {
            name: 'seq',
            in: 'path',
            required: true,
            description: 'Number of a history entry of the record',
            schema: { type: 'integer' },
          },
        ],
        get: {
          tags: ['Records'],
          summary: 'The record as it was after a history entry, as the fields that differ from today',
          responses: ok('Version'),
        },
      },
      '/api/records/{module}/{id}/versions/{seq}/restore': {
        parameters: [
          moduleParam,
          recordParam,
          {
            name: 'seq',
            in: 'path',
            required: true,
            description: 'Number of a history entry of the record',
            schema: { type: 'integer' },
          },
        ],
        post: {
          tags: ['Records'],
          summary: 'Bring fields back to their values of an earlier version',
          description:
            'With `fields` only those, without all that can be restored. The change is logged like any other.',
          requestBody: json({ type: 'object', properties: { fields: { type: 'array', items: { type: 'string' } } } }),
          responses: ok('Record', ref('Record')),
        },
      },
      '/api/notifications': {
        get: {
          tags: ['Records'],
          summary: 'The latest notifications of the current user and the number of unread ones',
          responses: ok('Notifications'),
        },
      },
      '/api/notifications/read': {
        post: {
          tags: ['Records'],
          summary: 'Mark notifications as read',
          description: 'With `ids` only those, without all of them.',
          requestBody: json({ type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } } }),
          responses: ok('Notifications'),
        },
      },
      '/api/recycle-bin': {
        get: {
          tags: ['Records'],
          summary: 'Deleted records of the registers the caller may delete in',
          responses: ok('Deleted records', {
            type: 'object',
            properties: {
              total: { type: 'integer' },
              items: { type: 'array', items: { type: 'object' } },
              can: { type: 'object', properties: { purge: { type: 'boolean' } } },
            },
          }),
        },
      },
      '/api/recycle-bin/{id}/restore': {
        parameters: [recordParam],
        post: {
          tags: ['Records'],
          summary: 'Put a deleted record back',
          description:
            'The record returns with its fields, links, comments, attachments and history. Needs the delete permission of its register.',
          responses: ok('Record', ref('Record')),
        },
      },
      '/api/recycle-bin/{id}': {
        parameters: [recordParam],
        delete: {
          tags: ['Records'],
          summary: 'Delete a record for good',
          description:
            'Removes a deleted record with its links, comments and attachments. This cannot be undone. Needs admin.settings.',
          responses: ok('Deleted'),
        },
      },
      '/api/records/{module}/export.csv': {
        parameters: [moduleParam],
        get: { tags: ['Records'], summary: 'Export records as CSV', responses: { 200: { description: 'CSV file' } } },
      },
      '/api/records/{module}/{id}': {
        parameters: [moduleParam, recordParam],
        get: {
          tags: ['Records'],
          summary: 'Get a record with links, comments and attachments',
          responses: ok('Record', ref('Record')),
        },
        patch: {
          tags: ['Records'],
          summary: 'Update a record',
          description:
            'Only the given properties and data fields change. With `base_version` (the `version` of the record as read), the answer is 409 when somebody else has changed one of the same fields since; its details name those fields.',
          requestBody: json(ref('RecordInput')),
          responses: ok('Record', ref('Record')),
        },
        delete: { tags: ['Records'], summary: 'Delete a record', responses: ok('Deleted') },
      },
      '/api/records/{module}/{id}/comments': {
        parameters: [moduleParam, recordParam],
        post: {
          tags: ['Records'],
          summary: 'Add a comment',
          requestBody: json({ type: 'object', required: ['body'], properties: { body: { type: 'string' } } }),
          responses: { 201: { description: 'Created' } },
        },
      },
      '/api/records/{module}/{id}/activity': {
        parameters: [moduleParam, recordParam],
        get: {
          tags: ['Records'],
          summary: 'Change history of a record',
          responses: ok('History', { type: 'array', items: { type: 'object' } }),
        },
      },
      '/api/records/{module}/{id}/attachments': {
        parameters: [moduleParam, recordParam],
        post: {
          tags: ['Records'],
          summary: 'Upload an attachment',
          requestBody: {
            content: {
              'multipart/form-data': {
                schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
              },
            },
          },
          responses: { 201: { description: 'Created' } },
        },
      },
      '/api/attachments/{id}': {
        parameters: [idParam],
        get: { tags: ['Records'], summary: 'Download an attachment', responses: { 200: { description: 'File' } } },
        delete: { tags: ['Records'], summary: 'Delete an attachment', responses: ok('Deleted') },
      },
      '/api/search': {
        get: {
          tags: ['Records'],
          summary: 'Search across all registers',
          parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }],
          responses: ok('Matches', { type: 'array', items: { type: 'object' } }),
        },
      },
      '/api/dashboard': {
        get: { tags: ['Records'], summary: 'Figures for the dashboard', responses: ok('Dashboard') },
      },
      '/api/my-work': {
        get: {
          tags: ['Records'],
          summary: 'Tasks, owned records and approvals of the current user',
          responses: ok('Work'),
        },
      },
      '/api/integrations': {
        get: {
          tags: ['Integrations'],
          summary: 'Which connections are switched on (AI, d.3, TOPdesk, Tenable)',
          responses: ok('Status'),
        },
      },
      '/api/integrations/{source}/search': {
        parameters: [
          {
            name: 'source',
            in: 'path',
            required: true,
            schema: { type: 'string', enum: ['d3', 'topdesk', 'tenable'] },
          },
        ],
        get: {
          tags: ['Integrations'],
          summary: 'Search documents in d.3, assets and tickets in TOPdesk, or vulnerabilities and assets in Tenable',
          parameters: [
            {
              name: 'kind',
              in: 'query',
              required: true,
              schema: { type: 'string', enum: ['document', 'asset', 'incident', 'vulnerability'] },
            },
            { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
          ],
          responses: ok('Matches', {
            type: 'object',
            properties: { items: { type: 'array', items: ref('ExternalReference') } },
          }),
        },
      },
      '/api/records/{module}/{id}/references': {
        parameters: [moduleParam, recordParam],
        get: {
          tags: ['Integrations'],
          summary: 'External references of a record',
          responses: ok('References', { type: 'array', items: ref('ExternalReference') }),
        },
        post: {
          tags: ['Integrations'],
          summary: 'Reference a d.3 document, a TOPdesk asset or ticket, or a Tenable vulnerability or asset',
          description:
            'Only the reference is stored. Give `lookup` (id, ticket number, asset name, Tenable plugin ID or a pasted link) to have the object fetched from the other system, or `external_id` and `title` from a search result.',
          requestBody: json({
            type: 'object',
            required: ['source', 'kind'],
            properties: {
              source: { type: 'string', enum: ['d3', 'topdesk', 'tenable'] },
              kind: { type: 'string', enum: ['document', 'asset', 'incident', 'vulnerability'] },
              lookup: { type: 'string' },
              external_id: { type: 'string' },
              title: { type: 'string' },
              url: { type: 'string' },
              meta: { type: 'object' },
            },
          }),
          responses: { 201: { description: 'Created', ...json(ref('ExternalReference')) } },
        },
      },
      '/api/records/{module}/{id}/references/refresh': {
        parameters: [moduleParam, recordParam],
        post: {
          tags: ['Integrations'],
          summary: 'Check the references of a record',
          description:
            'Reads the referenced d.3 documents and TOPdesk assets and tickets again, at most every 15 minutes per reference, and never writes to d.3 or TOPdesk. What is found refreshes the copy kept here. What the other system no longer has gets `gone_at` and keeps its last copy. The server also checks every reference once a day in the background.',
          responses: ok('References', { type: 'array', items: ref('ExternalReference') }),
        },
      },
      '/api/references/{id}': {
        parameters: [idParam],
        delete: { tags: ['Integrations'], summary: 'Remove an external reference', responses: ok('Deleted') },
      },
      '/api/references/{id}/role': {
        parameters: [idParam],
        put: {
          tags: ['Integrations'],
          summary: 'Mark a d.3 document as the source of a policy',
          description:
            'A policy has at most one source document, so the mark moves from the previous one. Its d.3 version and state are compared with the policy in the gap checks. `null` takes the mark away.',
          requestBody: json({
            type: 'object',
            required: ['role'],
            properties: { role: { type: ['string', 'null'], enum: ['source', null] } },
          }),
          responses: ok('Reference', ref('ExternalReference')),
        },
      },
      '/api/ai/assist': {
        post: {
          tags: ['Integrations'],
          summary: 'Rewrite, expand, shorten or draft the text of a field',
          description:
            'Returns the new text and saves nothing. With `module` and `recordId` the other fields of the record and its links are given to the model as context.',
          requestBody: json({
            type: 'object',
            required: ['action'],
            properties: {
              action: {
                type: 'string',
                enum: [
                  'rewrite',
                  'expand',
                  'shorten',
                  'proofread',
                  'formal',
                  'simplify',
                  'translate_de',
                  'translate_en',
                  'draft',
                  'custom',
                ],
              },
              text: { type: 'string' },
              instruction: { type: 'string', description: 'Required for `custom`, optional otherwise' },
              module: { type: 'string' },
              recordId: { type: 'string' },
              field: { type: 'string' },
              draft: { type: 'object', description: 'Unsaved values of the form: title, status, data' },
            },
          }),
          responses: ok('Text', {
            type: 'object',
            properties: { text: { type: 'string' }, model: { type: 'string' } },
          }),
        },
      },
      ...(
        [
          ['get', '/api/assurance', 'How many controls are proven, tests that are due and evidence that expires'],
          ['get', '/api/controls/{id}/evidence', 'Evidence and mapped requirements of a control'],
          [
            'post',
            '/api/controls/{id}/evidence',
            'Record the result of a control test as evidence',
            {
              required: ['result'],
              properties: {
                result: { enum: ['pass', 'partial', 'fail'] },
                method: { type: 'string' },
                collected_on: {
                  type: 'string',
                  format: 'date',
                  description: 'Default: the day the referenced document was last changed, otherwise today',
                },
                valid_until: { type: 'string', format: 'date' },
                description: { type: 'string' },
                reference: {
                  type: 'object',
                  description:
                    'A d.3 document (or TOPdesk object) that proves the test, referenced on the new evidence. Same fields as adding a reference: source, kind and lookup, or external_id and title.',
                  properties: {
                    source: { type: 'string', enum: ['d3', 'topdesk', 'tenable'] },
                    kind: { type: 'string', enum: ['document', 'asset', 'incident', 'vulnerability'] },
                    lookup: { type: 'string' },
                    external_id: { type: 'string' },
                    title: { type: 'string' },
                    url: { type: 'string' },
                  },
                },
              },
            },
          ],
          [
            'put',
            '/api/controls/{id}/requirements',
            'Set the requirements a control covers',
            { properties: { requirements: { type: 'array', items: { type: 'string' } } } },
          ],
          ['get', '/api/frameworks', 'Frameworks with maturity and coverage figures'],
          [
            'post',
            '/api/frameworks',
            'Create an own framework',
            {
              required: ['name', 'requirements'],
              properties: {
                name: { type: 'string' },
                version: { type: 'string' },
                requirements: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { code: { type: 'string' }, title: { type: 'string' }, group: { type: 'string' } },
                  },
                },
              },
            },
          ],
          ['get', '/api/frameworks/{id}', 'A framework with its requirements, ratings, mapped controls and snapshots'],
          [
            'patch',
            '/api/frameworks/{id}',
            'Set the default target of a framework',
            { properties: { defaultTarget: { type: ['number', 'null'] } } },
          ],
          ['get', '/api/frameworks/{id}/export.csv', 'Export the assessment as CSV'],
          [
            'get',
            '/api/evidence/reuse',
            'Every piece of evidence with the controls it proves and the requirements it serves per framework, the most reused first',
          ],
          [
            'get',
            '/api/evidence/{id}/reuse',
            'The controls one piece of evidence proves and the requirements it serves per framework',
          ],
          [
            'get',
            '/api/frameworks/{id}/compare/{other}',
            'Compare a framework with another edition by requirement code: added, removed, changed, and what could be taken over',
          ],
          [
            'post',
            '/api/frameworks/{id}/carry-over',
            'Take ratings and mapped controls over from another edition for requirements with the same code (permission frameworks.manage)',
            { required: ['from'], properties: { from: { type: 'string' } } },
          ],
          [
            'get',
            '/api/frameworks/{id}/evidence-package.zip',
            'The framework with its controls, their evidence and all attached files as one ZIP for an audit',
          ],
          [
            'put',
            '/api/frameworks/{id}/requirements/{rid}',
            'Rate a requirement',
            {
              properties: {
                maturity: { type: ['integer', 'null'] },
                target: { type: ['number', 'null'] },
                applicable: { type: 'boolean' },
                note: { type: 'string' },
              },
            },
          ],
          [
            'put',
            '/api/frameworks/{id}/requirements/{rid}/controls',
            'Set the controls that cover a requirement',
            { properties: { controls: { type: 'array', items: { type: 'string' } } } },
          ],
          ['post', '/api/frameworks/{id}/apply-suggestions', 'Map the suggested Annex A controls to the requirements'],
          [
            'post',
            '/api/frameworks/{id}/snapshots',
            'Freeze the current ratings',
            { properties: { label: { type: 'string' } } },
          ],
          ['get', '/api/policies/{id}/versions', 'Approved versions of a policy and its acknowledgement campaigns'],
          ['get', '/api/acknowledgements', 'Acknowledgement campaigns'],
          [
            'post',
            '/api/acknowledgements',
            'Ask people to acknowledge an approved policy',
            {
              required: ['policyId'],
              properties: {
                policyId: { type: 'string' },
                groups: { type: 'array', items: { type: 'string' } },
                users: { type: 'array', items: { type: 'string' } },
                externals: {
                  type: 'array',
                  items: { type: 'object', properties: { name: { type: 'string' }, email: { type: 'string' } } },
                },
                dueDate: { type: 'string', format: 'date' },
                reminderDays: { type: 'integer' },
                followGroups: { type: 'boolean' },
                message: { type: 'string' },
              },
            },
          ],
          ['get', '/api/acknowledgements/{id}', 'A campaign with its recipients and a check of every seal'],
          [
            'post',
            '/api/acknowledgements/{id}/remind',
            'Remind everyone who has not confirmed, or one recipient',
            { properties: { recipientId: { type: 'string' } } },
          ],
          [
            'post',
            '/api/acknowledgements/{id}/recipients',
            'Add recipients to a running campaign',
            {
              properties: {
                groups: { type: 'array', items: { type: 'string' } },
                users: { type: 'array', items: { type: 'string' } },
                externals: { type: 'array', items: { type: 'object' } },
              },
            },
          ],
          ['post', '/api/acknowledgements/{id}/close', 'Close a campaign'],
          ['get', '/api/acknowledgements/{id}/export.csv', 'Export the recipients with their confirmations'],
          ['get', '/api/acknowledgements/mine', 'What the current user has to confirm'],
          [
            'post',
            '/api/acknowledgements/mine/{rid}/confirm',
            'Confirm as the signed-in user',
            { required: ['confirm'], properties: { confirm: { const: true } } },
          ],
          ['get', '/api/kpis', 'KPIs with latest value, status and trend'],
          [
            'post',
            '/api/kpis',
            'Create a KPI',
            {
              required: ['name'],
              properties: {
                name: { type: 'string' },
                unit: { type: 'string' },
                direction: { enum: ['up', 'down'] },
                target: { type: ['number', 'null'] },
                warn: { type: ['number', 'null'] },
                frequency: { enum: ['manual', 'hourly', 'daily', 'weekly', 'monthly'] },
                definition: {
                  type: 'object',
                  description: 'Either {"type":"manual"} or {"type":"computed","measures":[…],"formula":"100 * a / b"}',
                },
              },
            },
          ],
          ['get', '/api/kpis/{id}', 'A KPI with its values'],
          ['put', '/api/kpis/{id}', 'Update a KPI', {}],
          [
            'post',
            '/api/kpis/{id}/values',
            'Record a value by hand',
            {
              required: ['value'],
              properties: {
                value: { type: 'number' },
                date: { type: 'string', format: 'date' },
                note: { type: 'string' },
              },
            },
          ],
          ['post', '/api/kpis/{id}/run', 'Compute a KPI now'],
          [
            'post',
            '/api/kpis/test',
            'Try a definition without saving: returns the value, the measures and sample items',
            { required: ['definition'], properties: { definition: { type: 'object' } } },
          ],
          ['get', '/api/report-types', 'Report types'],
          [
            'post',
            '/api/report-types',
            'Create a report type',
            {
              required: ['name', 'definition'],
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
                definition: {
                  type: 'object',
                  description: 'format, header, footer, fields and pages with blocks on a grid of twelve columns',
                },
              },
            },
          ],
          ['get', '/api/report-types/{id}', 'A report type with its layout'],
          ['patch', '/api/report-types/{id}', 'Change a report type', {}],
          ['delete', '/api/report-types/{id}', 'Delete a report type'],
          [
            'post',
            '/api/report-types/{id}/duplicate',
            'Copy a report type',
            { properties: { name: { type: 'string' } } },
          ],
          [
            'post',
            '/api/report-types/preview',
            'Fill an unsaved layout with the data of a period',
            {
              required: ['definition', 'period'],
              properties: {
                definition: { type: 'object' },
                period: { type: 'object' },
                values: { type: 'object' },
                language: { enum: ['en', 'de'] },
              },
            },
          ],
          [
            'get',
            '/api/report-sources',
            'Registers, fields, KPIs, frameworks and ready-made figures a report type can use',
          ],
          ['get', '/api/report-schedules', 'Schedules that create a draft report when a calendar period has ended'],
          [
            'post',
            '/api/report-schedules',
            'Create a report schedule',
            {
              required: ['typeId', 'title', 'cadence'],
              properties: {
                typeId: { type: 'string' },
                title: { type: 'string', description: 'The name of the period is added, for example "Q3 2026"' },
                cadence: { enum: ['monthly', 'quarterly', 'half_yearly', 'yearly'] },
                language: { enum: ['en', 'de'] },
                copyPrevious: { type: 'boolean' },
                enabled: { type: 'boolean' },
                startNow: { type: 'boolean', description: 'Also create the draft for the period that has just ended' },
              },
            },
          ],
          ['patch', '/api/report-schedules/{id}', 'Change a report schedule', {}],
          ['delete', '/api/report-schedules/{id}', 'Delete a report schedule. Reports it created stay.'],
          ['get', '/api/reports', 'Reports'],
          [
            'post',
            '/api/reports',
            'Create a draft report for a period',
            {
              required: ['typeId', 'title', 'period'],
              properties: {
                typeId: { type: 'string' },
                title: { type: 'string' },
                language: { enum: ['en', 'de'] },
                period: {
                  type: 'object',
                  required: ['start', 'end'],
                  properties: {
                    start: { type: 'string', format: 'date' },
                    end: { type: 'string', format: 'date' },
                    compareStart: { type: 'string', format: 'date' },
                    compareEnd: { type: 'string', format: 'date' },
                    compare: { enum: ['none'] },
                  },
                },
                copyFrom: { type: 'string' },
              },
            },
          ],
          [
            'get',
            '/api/reports/{id}',
            'A report with its layout and data: current data for a draft, frozen data once published',
          ],
          [
            'patch',
            '/api/reports/{id}',
            'Fill in fields of a draft or change its title or period',
            { properties: { title: { type: 'string' }, period: { type: 'object' }, values: { type: 'object' } } },
          ],
          ['post', '/api/reports/{id}/publish', 'Freeze layout and data'],
          ['post', '/api/reports/{id}/reopen', 'Turn a published report back into a draft'],
          [
            'post',
            '/api/reports/{id}/draft',
            'AI draft for a text field from the data of the report',
            { required: ['field'], properties: { field: { type: 'string' } } },
          ],
          ['delete', '/api/reports/{id}', 'Delete a report'],
          ['get', '/api/checks', 'All gaps the built-in checks find in the registers the user may read'],
          [
            'post',
            '/api/records/{module}/import',
            'Import records from CSV text. A dry run (the default) reports per row what would happen',
            {
              required: ['csv'],
              properties: {
                csv: {
                  type: 'string',
                  description:
                    'The file as text: column names in the first line; comma, semicolon or tab as separator. A `ref` column updates the record with that reference.',
                },
                mapping: {
                  type: 'object',
                  description:
                    'Column name to field key, `ref`, `title`, `status`, `owner` or an empty string to leave the column out. Columns not named are matched by key or label.',
                  additionalProperties: { type: 'string' },
                },
                dryRun: { type: 'boolean', default: true },
                skipErrors: { type: 'boolean', description: 'Import the rows without errors and leave the others out' },
              },
            },
          ],
          [
            'post',
            '/api/records/{module}/bulk',
            'Change or delete several records at once',
            {
              required: ['ids'],
              properties: {
                ids: { type: 'array', maxItems: 500, items: { type: 'string', description: 'Record id or reference' } },
                set: {
                  type: 'object',
                  properties: {
                    status: { type: 'string' },
                    owner_id: { type: ['string', 'null'] },
                    restricted_to: { type: ['array', 'null'], items: { type: 'string' } },
                    data: { type: 'object' },
                  },
                },
                delete: { type: 'boolean' },
              },
            },
          ],
          [
            'get',
            '/api/audits/{id}/decisions',
            'The decisions of a management review, the open ones of earlier reviews and how the previous review stands',
          ],
          [
            'post',
            '/api/audits/{id}/decisions',
            'Record a decision of a management review as a task linked to it (permissions tasks.create and audits.update)',
            {
              required: ['title'],
              properties: {
                title: { type: 'string' },
                description: { type: 'string' },
                owner_id: { type: 'string' },
                due_date: { type: 'string', format: 'date' },
              },
            },
          ],
          [
            'get',
            '/api/risks/{id}/score-history',
            'The inherent and residual score of a risk after each change, oldest first',
          ],
          [
            'get',
            '/api/risks/{id}/control-suggestions',
            'Threats and weaknesses linked to a risk, and the Annex A controls they suggest',
          ],
          [
            'post',
            '/api/risks/{id}/control-suggestions',
            'Link suggested controls to the risk (body: controls, a list of control ids)',
          ],
          [
            'get',
            '/api/risks/{id}/acceptance',
            'Risk appetite, score and the formal acceptances of a risk, with seal check',
          ],
          [
            'post',
            '/api/risks/{id}/acceptance',
            'Accept a risk formally (permission risks.accept)',
            {
              required: ['reason'],
              properties: {
                reason: { type: 'string', minLength: 10 },
                validUntil: { type: ['string', 'null'], format: 'date' },
              },
            },
          ],
          ['delete', '/api/risks/{id}/acceptance/{aid}', 'Revoke an acceptance'],
          [
            'get',
            '/api/records/{module}/{id}/document',
            'Document control of a controlled document (policies): status, version in force, published versions with seal check, reviews, decisions, d.3 source and what the current user may do',
          ],
          [
            'post',
            '/api/records/{module}/{id}/document/submit',
            'Submit a draft for review. The reviewers set for its type each get a review in My work',
            { properties: { note: { type: 'string' } } },
          ],
          ['post', '/api/records/{module}/{id}/document/withdraw', 'Take a document in review back to draft'],
          [
            'post',
            '/api/records/{module}/{id}/document/approve',
            'Approve a document in review and publish it as the version in force (permission <register>.approve; not the last author unless the settings allow it). With a d.3 source document, d.3 is read again first',
            {
              properties: {
                version: { type: 'string', description: 'New version number, never published before' },
                changeNote: { type: 'string' },
                major: {
                  type: 'boolean',
                  default: true,
                  description: 'A major version asks for a new acknowledgement',
                },
                effectiveFrom: { type: 'string', format: 'date' },
                override: {
                  type: 'string',
                  description: 'Reason to approve although d.3 has another version or state, at least 10 characters',
                },
              },
            },
          ],
          [
            'post',
            '/api/records/{module}/{id}/document/revise',
            'Start a revision of an approved document. The version in force stays in force until the next approval',
            {
              properties: {
                fromSource: { type: 'boolean', description: 'Take the version number from the d.3 source document' },
              },
            },
          ],
          [
            'post',
            '/api/records/{module}/{id}/document/discard',
            'Discard a revision: the draft becomes the version in force again',
          ],
          [
            'post',
            '/api/records/{module}/{id}/document/retire',
            'Retire an approved document: its version is withdrawn and running acknowledgement campaigns are closed',
            { required: ['reason'], properties: { reason: { type: 'string' } } },
          ],
          [
            'post',
            '/api/records/{module}/{id}/document/confirm',
            'Confirm at its review that the version in force still holds: a sealed confirmation and the next review date',
            { properties: { nextReview: { type: 'string', format: 'date' }, note: { type: 'string' } } },
          ],
          ['get', '/api/records/{module}/{id}/document/versions/{vid}', 'The full text of one published version'],
          [
            'get',
            '/api/exceptions/{id}/approval',
            'What an exception exempts, its sealed decisions with seal check, and whether the current user may decide',
          ],
          [
            'post',
            '/api/exceptions/{id}/decision',
            'Approve or reject a requested exception (permission exceptions.approve; not the requester or owner unless the settings allow it). Writes a sealed decision',
            {
              required: ['outcome'],
              properties: {
                outcome: { enum: ['approved', 'rejected'] },
                reason: { type: 'string', description: 'Required when rejecting' },
              },
            },
          ],
          [
            'get',
            '/api/vulnerabilities/summary',
            'Vulnerability figures: open by severity, past the deadline, known exploited, fixed in time over 90 days, hosts not in the asset register',
          ],
          [
            'get',
            '/api/vulnerabilities/{id}/findings',
            'The hosts of a vulnerability record, with the asset each is matched to',
          ],
          [
            'post',
            '/api/vulnerabilities/{id}/findings',
            'Add a host to a vulnerability record (by hand, for example from a test)',
            {
              properties: {
                host: { type: 'string' },
                ip: { type: 'string' },
                port: { type: 'string' },
                protocol: { type: 'string' },
                output: { type: 'string' },
                first_seen: { type: 'string', format: 'date' },
              },
            },
          ],
          [
            'patch',
            '/api/vulnerability-findings/{id}',
            'Mark a host entered by hand fixed or open again',
            { required: ['state'], properties: { state: { enum: ['fixed', 'open'] } } },
          ],
          ['delete', '/api/vulnerability-findings/{id}', 'Remove a host entered by hand'],
          ['get', '/api/vulnerabilities/{id}/intel', 'What the NVD, CISA KEV and EPSS say about the CVEs of a record'],
          [
            'get',
            '/api/assets/{id}/vulnerabilities',
            'The vulnerability records that affect an asset, and its open findings by severity',
          ],
          [
            'post',
            '/api/vulnerabilities/import',
            'Import findings from CSV (for example a penetration test): one line per finding and host. With dryRun true (the default) only a preview',
            {
              required: ['csv'],
              properties: {
                csv: { type: 'string' },
                source: { enum: ['pentest', 'manual', 'supplier', 'cert'] },
                dryRun: { type: 'boolean' },
              },
            },
          ],
          ['get', '/api/vulnerabilities/hosts', 'Hosts with open findings that match no asset'],
          [
            'post',
            '/api/vulnerabilities/hosts/asset',
            'Create an asset for a host that is not in the register',
            {
              properties: {
                host: { type: 'string' },
                ip: { type: 'string' },
                type: { enum: ['hardware', 'infrastructure', 'application', 'service'] },
                title: { type: 'string' },
              },
            },
          ],
          [
            'get',
            '/api/cve/search',
            'Search the NVD by CVE ID or words (only when the source is switched on)',
            undefined,
            { parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }] },
          ],
          [
            'get',
            '/api/cve/{id}',
            'One CVE from the catalogue, looked up in the NVD when switched on and older than 7 days',
          ],
          [
            'get',
            '/api/admin/vulnerability-feeds',
            'Which public sources of CVE data are on, and when each was last reached',
          ],
          [
            'post',
            '/api/admin/vulnerability-feeds/refresh',
            'Fetch CISA KEV and EPSS now and look up CVEs of open records in the NVD',
          ],
          [
            'get',
            '/api/campaigns',
            'Training campaigns (also phishing simulations, permission campaigns.read) and access reviews (permission access_reviews.read), with their figures. Without a kind: the kinds the caller may read',
            undefined,
            {
              parameters: [
                { name: 'kind', in: 'query', schema: { enum: ['training', 'access_review'] } },
                { name: 'recordId', in: 'query', schema: { type: 'string' } },
              ],
            },
          ],
          [
            'post',
            '/api/campaigns',
            'Start a campaign as a draft: a training for an audience, or an access review of an asset (or of several, by manager). With send true it is sent at once',
            {
              required: ['kind'],
              properties: {
                kind: { enum: ['training', 'access_review'] },
                recordId: { type: 'string', description: 'The training, or the asset under review' },
                title: { type: 'string' },
                message: { type: 'string' },
                dueDate: { type: 'string', format: 'date' },
                reminderDays: { type: 'integer', minimum: 0, maximum: 90 },
                followGroups: { type: 'boolean' },
                groups: { type: 'array', items: { type: 'string' } },
                users: { type: 'array', items: { type: 'string' } },
                externals: {
                  type: 'array',
                  items: { type: 'object', properties: { name: { type: 'string' }, email: { type: 'string' } } },
                },
                send: { type: 'boolean' },
                options: {
                  type: 'object',
                  description:
                    'Training: selfDeclare. Access review: byManager, assets, reviewerEmail, externalReviewers, privileged',
                },
              },
            },
          ],
          [
            'get',
            '/api/campaigns/mine',
            'The trainings assigned to the current user and the access reviews they review',
          ],
          [
            'get',
            '/api/me/trainings',
            'The training record of the current user: what they completed, when it runs out, what is open',
          ],
          ['get', '/api/campaigns/mine/{iid}', 'One training assigned to the current user'],
          [
            'post',
            '/api/campaigns/mine/{iid}/complete',
            'Declare a training completed (sealed)',
            {
              required: ['confirm'],
              properties: { confirm: { const: true }, completedOn: { type: 'string', format: 'date' } },
            },
          ],
          [
            'get',
            '/api/campaigns/defender/simulations',
            'Attack simulations in Microsoft Defender (Microsoft 365 connection, permission AttackSimulation.Read.All)',
          ],
          [
            'get',
            '/api/campaigns/{id}',
            'A campaign with its items. Needs the permission of its kind. Per-person phishing results only for campaigns.manage',
          ],
          [
            'patch',
            '/api/campaigns/{id}',
            'Change the title, message, due date, reminders or options',
            {
              properties: {
                title: { type: 'string' },
                message: { type: 'string' },
                dueDate: { type: 'string', format: 'date' },
                reminderDays: { type: 'integer' },
                followGroups: { type: 'boolean' },
                options: { type: 'object' },
              },
            },
          ],
          ['delete', '/api/campaigns/{id}', 'Delete a draft'],
          ['get', '/api/campaigns/{id}/export.csv', 'The items of a campaign as CSV'],
          [
            'post',
            '/api/campaigns/{id}/send',
            'Send a draft: mails with personal links; an access review freezes its accounts and assigns reviewers',
          ],
          [
            'post',
            '/api/campaigns/{id}/remind',
            'Remind one open person or reviewer, or all',
            { properties: { targetId: { type: 'string' } } },
          ],
          [
            'post',
            '/api/campaigns/{id}/close',
            'Close a campaign: evidence for the linked controls, the next cycle. With open work only with force',
            { properties: { force: { type: 'boolean' } } },
          ],
          [
            'post',
            '/api/campaigns/{id}/people',
            'Add groups, users or external people to a training campaign',
            {
              properties: {
                groups: { type: 'array', items: { type: 'string' } },
                users: { type: 'array', items: { type: 'string' } },
                externals: { type: 'array', items: { type: 'object' } },
              },
            },
          ],
          [
            'delete',
            '/api/campaigns/{id}/items/{iid}',
            'Take a person off a training, or an account off a draft review',
          ],
          [
            'post',
            '/api/campaigns/{id}/items/complete',
            "Record completions: a trainer's list, or a learning platform that pushes them. With dryRun only says what would change",
            {
              required: ['items'],
              properties: {
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['email'],
                    properties: {
                      email: { type: 'string' },
                      completed_on: { type: 'string', format: 'date' },
                      score: { type: 'number' },
                      passed: { type: 'boolean' },
                      status: { enum: ['completed', 'failed', 'exempt'] },
                    },
                  },
                },
                source: { enum: ['trainer', 'lms', 'api'] },
                addMissing: { type: 'boolean' },
                dryRun: { type: 'boolean' },
              },
            },
          ],
          [
            'post',
            '/api/campaigns/{id}/import',
            'Import a CSV: training completions (dryRun true by default shows what would change), phishing results, or the accounts of a draft access review',
            {
              required: ['csv'],
              properties: { csv: { type: 'string' }, dryRun: { type: 'boolean' }, addMissing: { type: 'boolean' } },
            },
          ],
          [
            'post',
            '/api/campaigns/{id}/defender',
            'Import the results of a Microsoft Defender attack simulation into a phishing campaign',
            { required: ['simulationId'], properties: { simulationId: { type: 'string' } } },
          ],
          [
            'post',
            '/api/campaigns/{id}/follow-up',
            'Assign a training to everyone who clicked in a phishing simulation (needs per-person results)',
            {
              required: ['trainingId'],
              properties: { trainingId: { type: 'string' }, dueDate: { type: 'string', format: 'date' } },
            },
          ],
          [
            'post',
            '/api/campaigns/{id}/load',
            "Load the accounts of a draft access review: from the asset's source, an Entra ID group or application, an HTTP connection, or a copy of the last review",
            {
              properties: {
                source: { enum: ['entra_group', 'entra_app', 'http', 'copy', 'csv'] },
                ref: { type: 'string' },
                csv: { type: 'string' },
                request: { type: 'object' },
                itemsPath: { type: 'string' },
                nextPath: { type: 'string' },
                map: {
                  type: 'object',
                  description: 'Paths in each item: account, display_name, entitlement, privileged, last_sign_in',
                },
              },
            },
          ],
          ['get', '/api/campaigns/{id}/review', 'The accounts the current user reviews in an access review'],
          [
            'post',
            '/api/campaigns/{id}/review',
            'Decide accounts: keep, remove, change (with a note) or not_sure (goes to the campaign owner). Sealed; removals become tasks',
            {
              required: ['decisions'],
              properties: {
                decisions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['id', 'decision'],
                    properties: {
                      id: { type: 'string' },
                      decision: { enum: ['keep', 'remove', 'change', 'not_sure'] },
                      note: { type: 'string' },
                    },
                  },
                },
              },
            },
          ],
          [
            'post',
            '/api/campaigns/{id}/review/keep-remaining',
            'Keep every account the current user has not decided yet',
          ],
          [
            'get',
            '/api/bia/{id}/readiness',
            'Recovery readiness of a process: target RTO and RPO, covering plans with their designed capability, the last exercise that measured the recovery, and the verdict',
          ],
          ['get', '/api/bc_plans/{id}/exercises', 'The exercises that test a continuity plan, the newest first'],
          [
            'post',
            '/api/bc_plans/{id}/exercises',
            'Plan or record an exercise of a continuity plan: creates it and links it with "tests"',
            {
              properties: {
                title: { type: 'string' },
                status: { enum: ['planned', 'held'] },
                data: { type: 'object' },
              },
            },
          ],
          [
            'get',
            '/api/dpias/{id}/sign-off',
            'A DPIA: the processing activities and risks it covers, its sealed sign-offs, the fields changed since the last sign-off, what is missing for one, and whether the current user may sign off',
          ],
          [
            'post',
            '/api/dpias/{id}/sign-off',
            'Sign off a DPIA (permission dpias.sign_off): a sealed decision over its text, activities and risks. With a high residual risk and no answer of the FDPIC it goes to consultation',
            { properties: { reason: { type: 'string' } } },
          ],
          [
            'get',
            '/api/processing_activities/{id}/dpia',
            'Whether a processing activity needs a DPIA, by which rule, and the DPIAs linked to it with their sign-off',
          ],
          [
            'get',
            '/api/assets/{id}/protection',
            'Protection needs of an asset per goal: the value set, the derived value and the records it comes from',
          ],
          [
            'post',
            '/api/exceptions/{id}/renew',
            'A new request with the same content and links, for an approved or expired exception that is still needed',
          ],
          [
            'get',
            '/api/records/{module}/{id}/exceptions',
            'The exceptions that exempt a policy or control, those in force first',
          ],
          [
            'get',
            '/api/obligations/{id}/coverage',
            'For an obligation that names a framework: how far its requirements are rated and covered',
          ],
          [
            'get',
            '/api/obligations/starter',
            'The starter list of Swiss and EU obligations, with the day it was last checked',
          ],
          ['post', '/api/obligations/starter', 'Add the obligations of the starter list that are not there yet'],
          ['get', '/api/incidents/{id}/deadlines', 'Reporting deadlines of an incident and their state'],
          [
            'put',
            '/api/incidents/{id}/deadlines/{rule}',
            'Note that a report was made, or take the note back',
            {
              properties: {
                done: { type: 'boolean', default: true },
                at: { type: 'string', format: 'date-time', description: 'When the report was made. Default: now.' },
              },
            },
          ],
          [
            'post',
            '/api/me/totp/setup',
            'Start setting up a second factor: returns the secret for the authenticator app (browser session only)',
            { required: ['password'], properties: { password: { type: 'string', format: 'password' } } },
          ],
          [
            'post',
            '/api/me/totp/enable',
            'Confirm the setup with a code; returns the recovery codes once',
            { required: ['code'], properties: { code: { type: 'string' } } },
          ],
          [
            'post',
            '/api/me/totp/disable',
            'Remove the second factor',
            {
              required: ['password', 'code'],
              properties: {
                password: { type: 'string', format: 'password' },
                code: { type: 'string', description: 'A code from the app or a recovery code' },
              },
            },
          ],
          [
            'delete',
            '/api/admin/users/{id}/totp',
            'Remove the second factor of a user who lost it, and end their sessions',
          ],
          ['get', '/api/records/{module}/{id}/check', 'Gaps of one record'],
          [
            'post',
            '/api/ai/review',
            'AI review of one record',
            { required: ['module', 'id'], properties: { module: { type: 'string' }, id: { type: 'string' } } },
          ],
          [
            'post',
            '/api/ai/ask',
            'Ask a question across the whole ISMS. With allowChanges the answer can carry proposals, applied one by one with /api/ai/apply',
            {
              required: ['question'],
              properties: {
                question: { type: 'string' },
                allowChanges: { type: 'boolean' },
                history: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { role: { enum: ['user', 'assistant'] }, text: { type: 'string' } },
                  },
                },
              },
            },
          ],
          ['get', '/api/admin/registers', 'Registers with their additional fields'],
          [
            'post',
            '/api/admin/registers',
            'Create a register',
            {
              required: ['labelPlural', 'label', 'prefix'],
              properties: {
                label: { type: 'object' },
                labelPlural: { type: 'object' },
                prefix: { type: 'string' },
                area: { type: 'string', description: 'Section of the navigation, see areas in /api/meta' },
                statuses: { type: 'array', items: { type: 'object' } },
                fields: { type: 'array', items: { type: 'object' } },
              },
            },
          ],
          [
            'patch',
            '/api/admin/registers/{key}',
            'Change a register or the additional fields of a built-in one',
            { properties: { fields: { type: 'array', items: { type: 'object' } } } },
          ],
          ['delete', '/api/admin/registers/{key}', 'Delete an own register that holds no records'],
          ['get', '/api/frameworks/requirements', 'Every requirement of every framework, for pickers'],
          ['delete', '/api/frameworks/{id}', 'Delete an own framework'],
          ['get', '/api/policies/{id}/versions/{vid}', 'One approved version of a policy with its text'],
          ['get', '/api/acknowledgements/mine/{rid}', 'The policy text the current user is asked to confirm'],
          [
            'delete',
            '/api/acknowledgements/{id}/recipients/{rid}',
            'Take a recipient who has not confirmed out of a campaign',
          ],
          ['get', '/api/kpis/sources', 'Sources and fields a computed KPI can use'],
          ['get', '/api/kpis/sources/topdesk-templates', 'Ready-made TOPdesk measures'],
          ['delete', '/api/kpis/{id}', 'Delete a KPI with its values'],
          ['delete', '/api/kpis/{id}/values/{vid}', 'Delete one recorded value'],
          [
            'post',
            '/api/ai/apply',
            'Apply one change the assistant proposed in /api/ai/ask',
            { required: ['id'], properties: { id: { type: 'string' } } },
          ],
          [
            'post',
            '/api/ai/discard',
            'Drop a proposed change',
            { required: ['id'], properties: { id: { type: 'string' } } },
          ],
          [
            'get',
            '/api/overview',
            'Dashboard tiles for assurance, frameworks, KPIs, acknowledgements and gaps, each only for people who may see it',
          ],
          [
            'get',
            '/api/reports/previous',
            'The report of the same type before a date, to copy texts from',
            undefined,
            {
              parameters: [
                { name: 'type', in: 'query', required: true, schema: { type: 'string' } },
                { name: 'before', in: 'query', schema: { type: 'string', format: 'date' } },
              ],
            },
          ],
          ['get', '/api/workflows/meta', 'Triggers, step types and condition operators the workflow editor offers'],
          ['get', '/api/forms/meta', 'Question types a form can have'],
          ['get', '/api/directory', 'Active users and groups, for pickers'],
          [
            'get',
            '/api/people/search',
            'People for a field that names people (parameter q): users, and people of the Microsoft 365 tenant when that connection is on',
          ],
          [
            'post',
            '/api/admin/settings/test-mail',
            'Send a test mail with the saved mail settings',
            { properties: { to: { type: 'string', format: 'email' } } },
          ],
          ['post', '/api/admin/settings/test-ai', 'Check the connection to the AI provider'],
          [
            'post',
            '/api/admin/settings/test-integration',
            'Check the connection to d.3, TOPdesk, Microsoft 365 or Tenable',
            { required: ['source'], properties: { source: { enum: ['d3', 'topdesk', 'm365', 'tenable'] } } },
          ],
          ['get', '/api/admin/outbox', 'The last 100 mails with their delivery state'],
          ['get', '/api/admin/scim-tokens', 'Secret tokens for SCIM provisioning (never the token itself)'],
          [
            'post',
            '/api/admin/scim-tokens',
            'Create a SCIM token; the answer shows it once',
            { required: ['name'], properties: { name: { type: 'string' } } },
          ],
          ['delete', '/api/admin/scim-tokens/{id}', 'Revoke a SCIM token'],
          ['get', '/api/admin/certificates', 'Trusted certificates of own certificate authorities'],
          [
            'post',
            '/api/admin/certificates',
            'Add trusted certificates',
            {
              required: ['content'],
              properties: {
                content: { type: 'string', description: 'One or more certificates in PEM form' },
                name: { type: 'string' },
              },
            },
          ],
          ['delete', '/api/admin/certificates/{id}', 'Remove a trusted certificate'],
          [
            'post',
            '/api/admin/certificates/check',
            'Connect to a server and say whether its certificate is trusted',
            { required: ['target'], properties: { target: { type: 'string', description: 'Host, host:port or URL' } } },
          ],
          [
            'get',
            '/api/admin/server-certificate',
            'The certificate the server presents, and a pending signing request',
          ],
          ['get', '/api/admin/server-certificate/pem', 'Download the certificate the server presents'],
          [
            'post',
            '/api/admin/server-certificate/csr',
            'Make a key and a certificate signing request for your certificate authority',
            {
              required: ['commonName'],
              properties: {
                commonName: { type: 'string' },
                altNames: { type: 'array', items: { type: 'string' } },
                organization: { type: 'string' },
                unit: { type: 'string' },
                locality: { type: 'string' },
                state: { type: 'string' },
                country: { type: 'string', description: 'Two letters' },
              },
            },
          ],
          ['delete', '/api/admin/server-certificate/csr', 'Drop the pending signing request'],
          [
            'post',
            '/api/admin/server-certificate',
            'Install the certificate your certificate authority issued, or a certificate with its key',
            {
              properties: {
                certificate: { type: 'string', description: 'PEM, with the chain' },
                key: { type: 'string', description: 'PEM. Leave out to use the key of the pending signing request' },
              },
            },
          ],
          ['post', '/api/admin/server-certificate/self-signed', 'Go back to a self-signed certificate'],
          [
            'get',
            '/api/admin/access',
            'How this request arrived (address, proxy), whether the access rules are enforced, and the last refused requests',
          ],
          [
            'post',
            '/api/admin/access/test',
            'Try an address against the access rules, saved or not: the result for every area',
            {
              required: ['ip'],
              properties: {
                ip: { type: 'string', examples: ['203.0.113.7'] },
                via: { type: 'string', description: 'Id of a proxy. Left out: connected directly' },
                access: ref('Access'),
              },
            },
          ],
          [
            'get',
            '/api/auth/config',
            'What the sign-in page needs: name, branding, language and the sign-in methods',
            undefined,
            open,
          ],
          [
            'post',
            '/api/auth/discover',
            'How someone with this address signs in: password or single sign-on',
            { required: ['email'], properties: { email: { type: 'string', format: 'email' } } },
            open,
          ],
          [
            'post',
            '/api/auth/login',
            'Sign in with email and password; sets the session cookie',
            {
              required: ['email', 'password'],
              properties: {
                email: { type: 'string', format: 'email' },
                password: { type: 'string', format: 'password' },
                code: {
                  type: 'string',
                  description:
                    'Code from the authenticator app or a recovery code, for accounts with a second factor. Without it the answer is 401 with `details.totp`.',
                },
              },
            },
            open,
          ],
          ['post', '/api/auth/logout', 'End the browser session'],
          [
            'get',
            '/api/auth/oidc/login',
            'Start single sign-on: redirects to the identity provider',
            undefined,
            {
              ...open,
              parameters: [{ name: 'login_hint', in: 'query', schema: { type: 'string', format: 'email' } }],
              responses: { 302: { description: 'Redirect' } },
            },
          ],
          [
            'get',
            '/api/auth/oidc/callback',
            'Where the identity provider sends the browser back to',
            undefined,
            {
              ...open,
              responses: { 302: { description: 'Redirect into the app, or to the sign-in page with an error' } },
            },
          ],
          [
            'post',
            '/api/me/password',
            'Change the own password (browser session only)',
            {
              required: ['newPassword'],
              properties: {
                currentPassword: { type: 'string', format: 'password' },
                newPassword: { type: 'string', format: 'password', minLength: 10 },
              },
            },
          ],
          ['delete', '/api/me/tokens/{id}', 'Revoke a personal API token'],
          ['get', '/api/public/forms/{token}', 'A sent form as its recipient sees it', undefined, open],
          [
            'put',
            '/api/public/forms/{token}',
            'Save the answers as a draft',
            { properties: { answers: { type: 'object' } } },
            open,
          ],
          [
            'post',
            '/api/public/forms/{token}/submit',
            'Submit the answers, with the signature if the form asks for one',
            {
              properties: {
                answers: { type: 'object' },
                signature: {
                  type: 'object',
                  properties: {
                    name: { type: 'string', description: 'Full name of the person who signs' },
                    image: { type: 'string', description: 'The drawn signature, a PNG as a data URL' },
                  },
                },
              },
            },
            open,
          ],
          ['get', '/api/public/acknowledgements/{token}', 'A policy as an external recipient sees it', undefined, open],
          [
            'post',
            '/api/public/acknowledgements/{token}/confirm',
            'Confirm a policy through the personal link',
            {
              required: ['confirm', 'name'],
              properties: {
                confirm: { const: true },
                name: { type: 'string', description: 'Full name of the person who confirms' },
              },
            },
            open,
          ],
          [
            'get',
            '/api/public/campaigns/{token}',
            'A training or an access review as its recipient sees it through the personal link',
            undefined,
            open,
          ],
          [
            'post',
            '/api/public/campaigns/{token}/complete',
            'Declare a training completed through the personal link (sealed)',
            {
              required: ['confirm', 'name'],
              properties: {
                confirm: { const: true },
                name: { type: 'string' },
                completedOn: { type: 'string', format: 'date' },
              },
            },
            open,
          ],
          [
            'post',
            '/api/public/campaigns/{token}/decide',
            'Decide accounts through the personal link of a reviewer outside the organisation (sealed with the name given)',
            {
              required: ['name'],
              properties: {
                name: { type: 'string' },
                decisions: { type: 'array', items: { type: 'object' } },
                keepRemaining: { type: 'boolean' },
              },
            },
            open,
          ],
          ['get', '/api/openapi.json', 'This description, with the registers as they are now', undefined, open],
        ] as [string, string, string, object?, object?][]
      ).reduce(
        (acc, [method, path, summary, body, extra]) => {
          const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({
            name: m[1],
            in: 'path',
            required: true,
            schema: { type: 'string' },
          }));
          (acc[path] ??= params.length ? { parameters: params } : {})[method] = {
            tags: [tagOf(path)],
            summary,
            ...(body ? { requestBody: json({ type: 'object', ...body }) } : {}),
            responses: path.endsWith('.csv')
              ? { 200: { description: 'CSV file', content: { 'text/csv': {} } } }
              : ok('Result'),
            ...extra,
          };
          return acc;
        },
        {} as Record<string, any>,
      ),
      '/api/links': {
        post: {
          tags: ['Links'],
          summary: 'Link two records',
          requestBody: json({
            type: 'object',
            required: ['a', 'b'],
            properties: {
              a: { type: 'string', description: 'Record id or reference' },
              b: { type: 'string' },
              relation: { type: 'string', enum: RELATIONS, default: 'related' },
            },
          }),
          responses: { 201: { description: 'Created' } },
        },
      },
      '/api/links/{id}': {
        parameters: [idParam],
        delete: { tags: ['Links'], summary: 'Remove a link', responses: ok('Deleted') },
      },
      ...crud('Forms', '/api/forms', 'form', {
        get: { tags: ['Forms'], summary: 'Get a form', responses: ok('Form') },
        put: {
          tags: ['Forms'],
          summary: 'Update a form',
          requestBody: json({ type: 'object' }),
          responses: ok('Form'),
        },
        delete: {
          tags: ['Forms'],
          summary: 'Archive a form that was sent, or delete it (with ?withRequests=true also every sent copy)',
          parameters: [{ name: 'withRequests', in: 'query', schema: { type: 'boolean' } }],
          responses: ok('Deleted'),
        },
      }),
      '/api/form-requests': {
        get: {
          tags: ['Forms'],
          summary: 'List form requests',
          parameters: ['formId', 'recordId', 'status'].map((n) => ({
            name: n,
            in: 'query',
            schema: { type: 'string' },
          })),
          responses: ok('Requests', { type: 'array', items: { type: 'object' } }),
        },
        post: {
          tags: ['Forms'],
          summary: 'Send a form to a supplier or another person',
          requestBody: json({
            type: 'object',
            required: ['formId'],
            properties: {
              formId: { type: 'string' },
              recordId: { type: 'string', description: 'Record the answers belong to, usually a supplier' },
              recipientName: { type: 'string' },
              recipientEmail: { type: 'string' },
              dueDate: { type: 'string', format: 'date' },
              message: { type: 'string' },
              notify: { type: 'boolean', default: true },
            },
          }),
          responses: { 201: { description: 'Created. Contains the personal link.' } },
        },
      },
      '/api/form-requests/{id}': {
        parameters: [idParam],
        get: {
          tags: ['Forms'],
          summary: 'Get a request with answers, signature and seal check',
          responses: ok('Request'),
        },
        delete: { tags: ['Forms'], summary: 'Delete a sent copy; its link stops working', responses: ok('Deleted') },
      },
      '/api/form-requests/{id}/revoke': {
        parameters: [idParam],
        post: { tags: ['Forms'], summary: 'Withdraw a request that was not submitted yet', responses: ok('Revoked') },
      },
      ...crud('Workflows', '/api/workflows', 'workflow', {
        get: { tags: ['Workflows'], summary: 'Get a workflow', responses: ok('Workflow') },
        put: {
          tags: ['Workflows'],
          summary: 'Update a workflow',
          requestBody: json(ref('WorkflowInput')),
          responses: ok('Workflow'),
        },
        delete: { tags: ['Workflows'], summary: 'Delete a workflow', responses: ok('Deleted') },
      }),
      '/api/workflows/{id}/runs': {
        parameters: [idParam],
        get: {
          tags: ['Workflows'],
          summary: 'Runs of a workflow with their log',
          responses: ok('Runs', { type: 'array', items: { type: 'object' } }),
        },
      },
      '/api/workflows/{id}/versions': {
        parameters: [idParam],
        get: {
          tags: ['Workflows'],
          summary: 'Every saved state of a workflow, newest first',
          responses: ok('Versions', { type: 'array', items: { type: 'object' } }),
        },
      },
      '/api/workflows/{id}/versions/{version}/restore': {
        parameters: [idParam, { name: 'version', in: 'path', required: true, schema: { type: 'integer' } }],
        post: {
          tags: ['Workflows'],
          summary: 'Make an earlier version the current one',
          description:
            'The restored state becomes a new version. Runs that are under way keep the version they started with.',
          responses: ok('Workflow'),
        },
      },
      '/api/workflow-runs/{id}/retry': {
        parameters: [idParam],
        post: {
          tags: ['Workflows'],
          summary: 'Run a failed run again from the step that failed',
          description:
            'Uses the definition and the data the run started with. Steps before the failed one are not repeated.',
          responses: ok('Run'),
        },
      },
      '/api/workflows/{id}/run': {
        parameters: [idParam],
        post: {
          tags: ['Workflows'],
          summary: 'Start a workflow by hand',
          requestBody: json({ type: 'object', properties: { recordId: { type: 'string' } } }),
          responses: ok('Run'),
        },
      },
      '/api/approvals': {
        get: {
          tags: ['Workflows'],
          summary: 'List approvals',
          parameters: [
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['pending', 'approved', 'rejected'] } },
          ],
          responses: ok('Approvals', { type: 'array', items: { type: 'object' } }),
        },
      },
      '/api/approvals/{id}/decide': {
        parameters: [idParam],
        post: {
          tags: ['Workflows'],
          summary: 'Approve or reject',
          requestBody: json({
            type: 'object',
            required: ['decision'],
            properties: { decision: { type: 'string', enum: ['approved', 'rejected'] }, comment: { type: 'string' } },
          }),
          responses: ok('Decided'),
        },
      },
      ...crud('Administration', '/api/admin/users', 'user', {
        patch: {
          tags: ['Administration'],
          summary: 'Update a user',
          requestBody: json({ type: 'object' }),
          responses: ok('User'),
        },
        delete: { tags: ['Administration'], summary: 'Delete a user', responses: ok('Deleted') },
      }),
      ...crud('Administration', '/api/admin/groups', 'group', {
        patch: {
          tags: ['Administration'],
          summary: 'Update a group, its members and roles',
          requestBody: json({ type: 'object' }),
          responses: ok('Group'),
        },
        delete: { tags: ['Administration'], summary: 'Delete a group', responses: ok('Deleted') },
      }),
      ...crud('Administration', '/api/admin/roles', 'role', {
        patch: {
          tags: ['Administration'],
          summary: 'Update a role',
          requestBody: json({ type: 'object' }),
          responses: ok('Role'),
        },
        delete: { tags: ['Administration'], summary: 'Delete a role', responses: ok('Deleted') },
      }),
      '/api/admin/risk-method': {
        get: {
          tags: ['Administration'],
          summary: 'Read the risk method (scales, impact dimensions, bands) and how many ratings use each value',
          responses: ok('Risk method'),
        },
        put: {
          tags: ['Administration'],
          summary:
            'Save the risk method. When a scale gets another number of levels and records are rated on it, mapping.<scale> gives the new value of each old one',
          requestBody: json({
            type: 'object',
            properties: {
              method: { type: 'object' },
              protection: { type: 'array' },
              mapping: { type: 'object' },
              appetite: { type: 'integer' },
            },
          }),
          responses: ok('Risk method'),
        },
      },
      '/api/admin/settings': {
        get: { tags: ['Administration'], summary: 'Read settings (secrets masked)', responses: ok('Settings') },
        put: {
          tags: ['Administration'],
          summary: 'Change settings',
          requestBody: json({ type: 'object' }),
          responses: ok('Settings'),
        },
      },
      '/api/admin/audit': {
        get: { tags: ['Administration'], summary: 'Read the audit log', responses: ok('Entries') },
      },
      '/api/admin/audit/verify': {
        get: { tags: ['Administration'], summary: 'Verify the hash chain of the audit log', responses: ok('Result') },
      },
      '/api/admin/backup': {
        get: {
          tags: ['Administration'],
          summary:
            'Download a copy of the database alone (the archives under /api/admin/backups are the complete backup)',
          responses: { 200: { description: 'SQLite database file' } },
        },
      },
      '/api/admin/http-connections': {
        get: {
          tags: ['Administration'],
          summary: 'HTTP connections for KPIs and workflow steps (secrets never returned)',
          responses: ok('Connections'),
        },
        post: {
          tags: ['Administration'],
          summary: 'Add an HTTP connection',
          requestBody: json({
            type: 'object',
            required: ['name', 'baseUrl'],
            properties: {
              name: { type: 'string' },
              baseUrl: { type: 'string' },
              authType: { enum: ['none', 'bearer', 'basic', 'header'] },
              token: { type: 'string' },
              username: { type: 'string' },
              password: { type: 'string' },
              headerName: { type: 'string' },
              headerValue: { type: 'string' },
              headers: { type: 'array', items: { type: 'object' } },
            },
          }),
          responses: { 201: { description: 'Connection' } },
        },
      },
      '/api/admin/http-connections/{id}': {
        parameters: [idParam],
        put: {
          tags: ['Administration'],
          summary: 'Change an HTTP connection; empty secrets keep the stored ones',
          requestBody: json({ type: 'object' }),
          responses: ok('Connection'),
        },
        delete: { tags: ['Administration'], summary: 'Delete an HTTP connection', responses: ok('Deleted') },
      },
      '/api/http-connections': {
        get: {
          tags: ['Workflows'],
          summary: 'Names and addresses of the HTTP connections, for KPI and workflow editors',
          responses: ok('Connections', { type: 'array', items: { type: 'object' } }),
        },
      },
      '/api/http/test': {
        post: {
          tags: ['Workflows'],
          summary: 'Send a request as a test and return the answer; recordId fills the placeholders',
          requestBody: json({
            type: 'object',
            required: ['request'],
            properties: {
              request: {
                type: 'object',
                required: ['method'],
                properties: {
                  connection: { type: 'string', description: 'ID of an HTTP connection' },
                  method: { enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
                  url: { type: 'string', description: 'Path below the connection, or a full URL without one' },
                  headers: {
                    type: 'array',
                    items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'string' } } },
                  },
                  bodyType: { enum: ['json', 'form', 'text', 'none'] },
                  body: { type: 'string' },
                },
              },
              recordId: { type: 'string' },
            },
          }),
          responses: ok('Answer'),
        },
      },
      '/api/admin/backups': {
        get: { tags: ['Backup'], summary: 'Backup folder, backups and schedules', responses: ok('Backups') },
        post: { tags: ['Backup'], summary: 'Make a backup now', responses: { 201: { description: 'The new backup' } } },
      },
      '/api/admin/backups/upload': {
        post: {
          tags: ['Backup'],
          summary: 'Upload a backup archive (multipart, field file)',
          responses: { 201: { description: 'The stored backup' } },
        },
      },
      '/api/admin/backups/{name}/download': {
        parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
        get: { tags: ['Backup'], summary: 'Download a backup archive', responses: { 200: { description: 'Archive' } } },
      },
      '/api/admin/backups/{name}': {
        parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
        delete: { tags: ['Backup'], summary: 'Delete a backup', responses: ok('Deleted') },
      },
      '/api/admin/backups/{name}/restore': {
        parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
        post: {
          tags: ['Backup'],
          summary: 'Check a backup, back up the current state and restore it at a restart',
          requestBody: json({
            type: 'object',
            required: ['confirm'],
            properties: { confirm: { type: 'boolean', enum: [true] }, password: { type: 'string' } },
          }),
          responses: ok('Staged'),
        },
      },
      '/api/admin/backup-schedules': {
        post: {
          tags: ['Backup'],
          summary: 'Add a backup schedule',
          requestBody: json({
            type: 'object',
            required: ['name', 'frequency'],
            properties: {
              name: { type: 'string' },
              frequency: { type: 'string', enum: ['hourly', 'daily', 'weekly', 'monthly'] },
              time: { type: 'string', example: '02:00' },
              weekday: { type: 'integer', minimum: 0, maximum: 6 },
              dayOfMonth: { type: 'integer', minimum: 1, maximum: 28 },
              keep: { type: 'integer' },
              enabled: { type: 'boolean' },
            },
          }),
          responses: { 201: { description: 'Schedule' } },
        },
      },
      '/api/admin/backup-schedules/{id}': {
        parameters: [idParam],
        patch: {
          tags: ['Backup'],
          summary: 'Change a backup schedule',
          requestBody: json({ type: 'object' }),
          responses: ok('Schedule'),
        },
        delete: { tags: ['Backup'], summary: 'Delete a backup schedule', responses: ok('Deleted') },
      },
      '/api/admin/backup-schedules/{id}/run': {
        parameters: [idParam],
        post: { tags: ['Backup'], summary: 'Run a backup schedule now', responses: ok('Schedule') },
      },
      '/api/me': {
        get: { tags: ['Account'], summary: 'Current user and permissions', responses: ok('User') },
        patch: {
          tags: ['Account'],
          summary: 'Change name, language and whether assignments are mailed',
          requestBody: json({
            type: 'object',
            properties: {
              name: { type: 'string' },
              locale: { enum: ['en', 'de', null] },
              notifyAssigned: { type: 'boolean' },
              notifyDue: { type: 'boolean', description: 'Reminders and the weekly summary' },
            },
          }),
          responses: ok('User'),
        },
      },
      '/api/me/tokens': {
        get: {
          tags: ['Account'],
          summary: 'List personal API tokens',
          responses: ok('Tokens', { type: 'array', items: { type: 'object' } }),
        },
        post: {
          tags: ['Account'],
          summary: 'Create a personal API token (browser session only); the answer shows it once',
          requestBody: json({
            type: 'object',
            required: ['name'],
            properties: {
              name: { type: 'string' },
              expiresInDays: { type: 'integer', description: '0 or left out: never expires' },
            },
          }),
          responses: ok('Token', { type: 'object', properties: { id: { type: 'string' }, token: { type: 'string' } } }),
        },
      },
    },
    components: {
      securitySchemes: {
        bearer: {
          type: 'http',
          scheme: 'bearer',
          description: 'Personal API token, created under Profile → API tokens',
        },
        session: {
          type: 'apiKey',
          in: 'cookie',
          name: 'sw_session',
          description: 'Browser session of the web app. Writes also need the header `X-Requested-With`.',
        },
      },
      schemas: {
        Record: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            module: { type: 'string' },
            ref: { type: 'string', examples: ['RSK-0001'] },
            title: { type: 'string' },
            status: { type: 'string' },
            owner_id: { type: ['string', 'null'] },
            owner: { type: ['object', 'null'], properties: { id: { type: 'string' }, name: { type: 'string' } } },
            data: { description: 'Module specific fields', anyOf: modules.map((m) => ref(`${m.key}_data`)) },
            created_by: { type: ['string', 'null'] },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
        },
        ExternalReference: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            source: { type: 'string', enum: ['d3', 'topdesk', 'tenable'] },
            kind: { type: 'string', enum: ['document', 'asset', 'incident', 'vulnerability'] },
            external_id: { type: 'string' },
            title: { type: 'string' },
            url: { type: 'string' },
            meta: { type: 'object', additionalProperties: { type: 'string' } },
            role: {
              type: ['string', 'null'],
              enum: ['source', null],
              description: '`source`: the d.3 document a policy is kept in',
            },
            seen_at: { type: ['string', 'null'], description: 'When the object was last found in the other system' },
            gone_at: {
              type: ['string', 'null'],
              description:
                'Since when the object is missing in the other system. Title and details are then the copy kept here.',
            },
          },
        },
        Access: {
          type: 'object',
          description:
            'Trusted reverse proxies and the access rules. The first enabled rule that matches a request decides.',
          properties: {
            enabled: { type: 'boolean' },
            defaultAction: { enum: ['allow', 'deny'], description: 'For requests no rule matches' },
            proxies: {
              type: 'array',
              items: {
                type: 'object',
                required: ['name', 'addresses'],
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  addresses: { type: 'array', items: { type: 'string', examples: ['10.0.0.5', '172.16.0.0/24'] } },
                },
              },
            },
            networks: {
              type: 'array',
              items: {
                type: 'object',
                required: ['name', 'ranges'],
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  ranges: { type: 'array', items: { type: 'string', examples: ['10.0.0.0/8', '2001:db8::/32'] } },
                },
              },
            },
            rules: {
              type: 'array',
              items: {
                type: 'object',
                required: ['name'],
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  enabled: { type: 'boolean', default: true },
                  action: { enum: ['allow', 'deny'] },
                  via: {
                    type: 'array',
                    description: '`direct` or proxy ids. Empty: any way',
                    items: { type: 'string' },
                  },
                  from: { type: 'array', description: 'Network ids. Empty: any address', items: { type: 'string' } },
                  areas: { type: 'array', description: 'Empty: all areas', items: { enum: [...AREAS] } },
                },
              },
            },
          },
        },
        RecordInput: {
          type: 'object',
          properties: {
            base_version: { type: 'integer', description: 'Only for updates: the version the edit started from' },
            title: { type: 'string' },
            status: { type: 'string' },
            owner_id: { type: ['string', 'null'] },
            restricted_to: {
              type: ['array', 'null'],
              items: { type: 'string' },
              description:
                'Group ids. Only their members, the owner, the creator and administrators see the record. Null: everyone who may read the register.',
            },
            data: { type: 'object', description: 'See the `<module>_data` schemas' },
          },
        },
        WorkflowInput: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
            enabled: { type: 'boolean' },
            definition: {
              type: 'object',
              properties: {
                trigger: { type: 'object' },
                conditions: { type: 'array', items: { type: 'object' } },
                steps: { type: 'array', items: { type: 'object' } },
              },
            },
          },
        },
        ...dataSchemas,
      },
    },
  };
  describeFromSchemas(spec.paths, routes);
  return spec;
}
