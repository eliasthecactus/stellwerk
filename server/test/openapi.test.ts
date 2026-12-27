import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';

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
    expect(live.paths['/api/records/{module}'].parameters[0].schema.enum).toContain(made.body.key);
  });
});
