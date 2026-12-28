import { config } from './config.js';
import { productName } from './services/settings.js';
import { modules, type Field } from './modules.js';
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
  /** Properties named by a pattern, such as the filters `f.<field>` of a list. `title` stands in for the name. */
  patternProperties?: Record<string, { title?: string; description?: string }>;
  required?: string[];
};
type Operation = { parameters?: object[] } & Record<string, unknown>;
/** What a route that takes a file is sent: the file, as the part `file` of a form. */
const FILE = { type: 'object', properties: { file: { type: 'string', format: 'binary' } } };
const DESCRIBED = ['get', 'post', 'put', 'patch', 'delete'];

type Property = { description?: string; anyOf?: { type?: string }[] };

/**
 * The body of a route, with the parts that are shaped as something described once pointing there: what the route
 * names under `shapes`. A part that may be null stays one that may be null.
 */
function withShapes(body: unknown, shapes: Record<string, string> | undefined, route: string): object {
  const b = body as { properties?: Record<string, Property> };
  if (!shapes) return b;
  const properties: Record<string, object> = { ...b.properties };
  for (const [name, shape] of Object.entries(shapes)) {
    const p = b.properties?.[name];
    if (!p) throw new Error(`${route} names a shape for "${name}", which its body does not have`);
    properties[name] = {
      ...(p.description ? { description: p.description } : {}),
      ...(p.anyOf?.some((x) => x.type === 'null') ? { anyOf: [ref(shape), { type: 'null' }] } : ref(shape)),
    };
  }
  return { ...b, properties };
}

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
        // `{module}` is the key of a register everywhere. Which registers there are is known only while the server
        // runs, so the schema of a route cannot list them: the reference does.
        const schema = name === 'module' ? { ...rest, enum: modules.map((m) => m.key) } : rest;
        return { name, in: 'path', required: true, ...(description ? { description } : {}), schema };
      }),
      ...Object.entries(query?.properties ?? {}).map(([name, { description, ...rest }]) => ({
        name,
        in: 'query',
        required: !!query?.required?.includes(name),
        ...(description ? { description } : {}),
        schema: rest,
      })),
      ...Object.values(query?.patternProperties ?? {})
        .filter((p) => p.title)
        .map(({ title, description, ...rest }) => ({
          name: title,
          in: 'query',
          required: false,
          ...(description ? { description } : {}),
          schema: rest,
        })),
    ];
    const operation: Operation = {
      tags: schema.tags ?? [tagOf(path)],
      summary: schema.summary,
      ...(schema.description ? { description: schema.description } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(schema.body
        ? { requestBody: json(withShapes(schema.body, schema.shapes, `${method} ${url}`)) }
        : schema.consumes?.includes('multipart/form-data')
          ? { requestBody: { content: { 'multipart/form-data': { schema: FILE } } } }
          : {}),
      responses: schema.answers
        ? Object.fromEntries(
            Object.entries(schema.answers).map(([status, a]) => [
              status,
              typeof a === 'string' ? { description: a } : ok(a.description, a.schema)[200],
            ]),
          )
        : schema.produces?.includes('text/csv')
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
      ...(
        [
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
          ['get', '/api/forms/meta', 'Question types a form can have'],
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
        ...dataSchemas,
      },
    },
  };
  describeFromSchemas(spec.paths, routes);
  return spec;
}
