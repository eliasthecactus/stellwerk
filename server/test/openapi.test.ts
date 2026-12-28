import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { buildOpenApi } from '../src/openapi.js';

describe('API description', () => {
  let app: FastifyInstance;
  let admin: Client;
  beforeAll(async () => {
    ({ app, admin } = await setup());
  });
  afterAll(async () => {
    await shutdown(app);
  });

  const braces = (url: string) => url.replace(/:(\w+)/g, '{$1}');
  const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

  it('describes every route of the REST API, and nothing that does not exist', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    expect(spec.openapi).toBe('3.1.0');
    const routes = app.routeList.filter(
      (r) => r.url.startsWith('/api/') && !r.url.startsWith('/api/docs') && METHODS.includes(r.method.toLowerCase()),
    );
    const missing = routes
      .filter((r) => !spec.paths[braces(r.url)]?.[r.method.toLowerCase()])
      .map((r) => `${r.method} ${r.url}`);
    expect(missing).toEqual([]);
    const known = new Set(routes.map((r) => `${r.method.toLowerCase()} ${braces(r.url)}`));
    const extra = Object.entries<any>(spec.paths).flatMap(([path, item]) =>
      Object.keys(item)
        .filter((m) => METHODS.includes(m) && !known.has(`${m} ${path}`))
        .map((m) => `${m} ${path}`),
    );
    expect(extra).toEqual([]);
  });

  it('is well formed: tags exist, path parameters are declared, public calls need no token', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const tags = new Set(spec.tags.map((t: any) => t.name));
    for (const [path, item] of Object.entries<any>(spec.paths)) {
      const declared = new Set((item.parameters ?? []).map((p: any) => p.name));
      for (const m of METHODS.filter((x) => item[x])) {
        const op = item[m];
        expect(op.summary, `${m} ${path}`).toBeTruthy();
        for (const t of op.tags) expect(tags.has(t), `${m} ${path}: tag ${t}`).toBe(true);
        const own = new Set([
          ...declared,
          ...(op.parameters ?? []).filter((p: any) => p.in === 'path').map((p: any) => p.name),
        ]);
        for (const [, name] of path.matchAll(/\{(\w+)\}/g))
          expect(own.has(name), `${m} ${path}: parameter ${name}`).toBe(true);
        if (path.startsWith('/api/public/')) expect(op.security).toEqual([]);
      }
    }
    expect(Object.keys(spec.components.securitySchemes)).toEqual(['bearer', 'session']);
  });

  const operations = (spec: any) =>
    Object.entries<any>(spec.paths).flatMap(([path, item]) =>
      METHODS.filter((m) => item[m]).map((m) => ({ key: `${m} ${path}`, op: item[m] })),
    );

  it('describes no route by hand', () => {
    // Without the routes the description holds no operation: what a route is and what it takes is said in its
    // schema alone, which is also what the server checks a request against.
    expect(operations(buildOpenApi([])).map((o) => o.key)).toEqual([]);
    // So a route of the API without a `summary` in its schema would be missing from the description.
    const unnamed = app.routeList
      .filter((r) => r.url.startsWith('/api/') && !r.url.startsWith('/api/docs'))
      .filter((r) => METHODS.includes(r.method.toLowerCase()) && !r.schema?.summary)
      .map((r) => `${r.method} ${r.url}`);
    expect(unnamed).toEqual([]);
  });

  it('writes the description of a route from its schema', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const list = spec.paths['/api/views'].get;
    expect(list).toMatchObject({ tags: ['Records'], summary: expect.stringContaining('Saved list views') });
    expect(list.parameters).toEqual([
      {
        name: 'module',
        in: 'query',
        required: true,
        description: 'The key of the register',
        schema: { type: 'string' },
      },
    ]);
    const body = spec.paths['/api/views'].post.requestBody.content['application/json'].schema;
    expect(body.required).toEqual(['module', 'name']);
    expect(body.properties.name).toMatchObject({ type: 'string', minLength: 1, maxLength: 80 });
    expect(body.properties.query.properties.order).toEqual({
      anyOf: [
        { type: 'string', const: 'asc' },
        { type: 'string', const: 'desc' },
      ],
    });
    expect(spec.paths['/api/views/{id}'].delete.parameters).toEqual([
      { name: 'id', in: 'path', required: true, schema: { type: 'string', minLength: 1, maxLength: 100 } },
    ]);
    // What a route answers with is said for the reader alone; without it the answer is a plain result.
    expect(spec.paths['/api/auth/oidc/login'].get).toMatchObject({
      security: [],
      responses: { 302: { description: 'Redirect' } },
    });
    expect(spec.paths['/api/auth/oidc/login'].get.parameters.map((p: { name: string }) => p.name)).toEqual([
      'login_hint',
      'next',
    ]);
    expect(spec.paths['/api/me/tokens'].post.responses[200]).toEqual({
      description: 'Token',
      content: {
        'application/json': {
          schema: { type: 'object', properties: { id: { type: 'string' }, token: { type: 'string' } } },
        },
      },
    });
    expect(spec.paths['/api/me/password'].post.responses[200].description).toBe('Result');
    // The interactive reference shows the same.
    const live = JSON.parse((await app.inject({ method: 'GET', url: '/api/docs/json' })).body);
    expect(live.paths['/api/views']).toEqual(spec.paths['/api/views']);
  });

  it('points a part of a body that the check takes as any object at the shape it has', () => {
    // The code behind a route reads such a part in its own way. The reader of the reference sees the shape.
    const body = {
      type: 'object',
      required: ['one'],
      properties: {
        one: { type: 'object', description: 'Must be there' },
        other: { anyOf: [{ type: 'object' }, { type: 'null' }], description: 'May be null' },
        plain: { type: 'string' },
      },
    };
    const route = (shapes: Record<string, string>) =>
      buildOpenApi([{ method: 'POST', url: '/api/made-up', schema: { summary: 'Made up', body, shapes } }]) as any;
    const shown = route({ one: 'Access', other: 'Record' }).paths['/api/made-up'].post.requestBody.content[
      'application/json'
    ].schema;
    expect(shown.required).toEqual(['one']);
    expect(shown.properties).toEqual({
      one: { description: 'Must be there', $ref: '#/components/schemas/Access' },
      other: {
        description: 'May be null',
        anyOf: [{ $ref: '#/components/schemas/Record' }, { type: 'null' }],
      },
      plain: { type: 'string' },
    });
    // The schema the server checks with is left as it was.
    expect(body.properties.one).toEqual({ type: 'object', description: 'Must be there' });
    // A name that the body does not have is a slip of the pen, and is not passed over.
    expect(() => route({ another: 'Access' })).toThrow('POST /api/made-up names a shape for "another"');
  });

  it('has no route left with a body that no schema checks', async () => {
    // This was a counter: of the routes that took a body and were described by hand, because nothing checked what
    // they were sent. It fell with every file of routes that got schemas, and ended here. A route that changes
    // something says what it takes, or it takes nothing: a file is named with `consumes`, which a schema cannot
    // check.
    const spec = (await admin.get('/api/openapi.json')).body;
    const takesSomething = (r: (typeof app.routeList)[number]) =>
      !!r.schema?.body || !!r.schema?.consumes?.includes('multipart/form-data');
    const described = operations(spec)
      .filter((o) => o.op.requestBody)
      .map((o) => o.key);
    const checked = app.routeList
      .filter((r) => r.url.startsWith('/api/') && takesSomething(r))
      .map((r) => `${r.method.toLowerCase()} ${braces(r.url)}`);
    expect(described.sort()).toEqual(checked.sort());
  });

  it('serves the interactive reference, with registers added later', async () => {
    const page = await app.inject({ method: 'GET', url: '/api/docs/' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toMatch(/swagger-ui/);
    const made = await admin.post('/api/admin/registers', {
      label: { en: 'Waiver', de: 'Verzicht' },
      labelPlural: { en: 'Waivers', de: 'Verzichte' },
      prefix: 'WVR',
    });
    expect(made.status).toBe(201);
    const live = JSON.parse((await app.inject({ method: 'GET', url: '/api/docs/json' })).body);
    // The route says its parameters itself now, so they are listed with the operation and no longer with the path.
    expect(live.paths['/api/records/{module}'].get.parameters[0].schema.enum).toContain(made.body.key);
    expect(live.paths['/api/records/{module}/{id}'].patch.parameters[0].schema.enum).toContain(made.body.key);
  });
});
