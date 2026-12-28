import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { areaOf } from '../src/access.js';
import { clientAddress, decide, normalizeAccess, parseRange, viaOf } from '../src/services/acl.js';

describe('access rules, on their own', () => {
  const access = normalizeAccess({
    enabled: true,
    defaultAction: 'deny',
    proxies: [
      { id: 'dmz', name: 'DMZ proxy', addresses: ['192.0.2.10'] },
      { id: 'inner', name: 'Internal proxy', addresses: '10.0.0.5, 10.0.0.6' },
    ],
    networks: [{ id: 'office', name: 'Office', ranges: ['10.0.0.0/8', '2001:db8::/32'] }],
    rules: [
      { id: 'r1', name: 'No MCP through the DMZ', action: 'deny', via: ['dmz'], areas: ['mcp'] },
      { id: 'r2', name: 'Office', action: 'allow', via: ['direct', 'inner'], from: ['office'] },
      { id: 'r3', name: 'Links for everyone', action: 'allow', areas: ['public'] },
      { id: 'r4', name: 'Switched off', enabled: false, action: 'allow' },
    ],
  });

  it('reads addresses and ranges', () => {
    expect(parseRange('10.1.2.3').text).toBe('10.1.2.3');
    expect(parseRange(' 10.0.0.0/8 ').text).toBe('10.0.0.0/8');
    expect(parseRange('::ffff:10.1.2.3').text).toBe('10.1.2.3');
    expect(parseRange('2001:DB8::/32').text).toBe('2001:db8::/32');
    for (const wrong of ['10.0.0.0/33', 'office', '10.0.0.1/8/9', '', '10.0.0.0/x'])
      expect(() => parseRange(wrong)).toThrow();
  });

  it('believes forwarding headers only from known proxies', () => {
    expect(clientAddress(access, '192.0.2.10', '203.0.113.7')).toBe('203.0.113.7');
    expect(clientAddress(access, '192.0.2.10', '1.1.1.1, 203.0.113.7, 10.0.0.5')).toBe('203.0.113.7');
    expect(clientAddress(access, '203.0.113.7', '10.1.1.1')).toBe('203.0.113.7');
    expect(clientAddress(access, '::ffff:192.0.2.10', undefined)).toBe('192.0.2.10');
    const none = normalizeAccess({});
    expect(clientAddress(none, '203.0.113.7', '10.1.1.1')).toBe('203.0.113.7');
    expect(clientAddress(none, '203.0.113.7', '10.1.1.1, 10.2.2.2', true)).toBe('10.1.1.1');
    expect(viaOf(access, '10.0.0.6')).toBe('inner');
    expect(viaOf(access, '10.0.0.7')).toBe('direct');
  });

  it('lets the first matching rule decide', () => {
    expect(decide(access, { ip: '10.9.9.9', via: 'direct', area: 'portal' })).toEqual({
      action: 'allow',
      rule: { id: 'r2', name: 'Office' },
    });
    expect(decide(access, { ip: '2001:db8::1', via: 'inner', area: 'mcp' }).action).toBe('allow');
    expect(decide(access, { ip: '10.9.9.9', via: 'dmz', area: 'portal' })).toEqual({ action: 'deny', rule: null });
    expect(decide(access, { ip: '203.0.113.7', via: 'dmz', area: 'public' }).rule?.id).toBe('r3');
    expect(decide(access, { ip: '203.0.113.7', via: 'dmz', area: 'mcp' }).rule?.id).toBe('r1');
  });

  it('refuses rules that do not hold together', () => {
    expect(() => normalizeAccess({ rules: [{ name: 'x', from: ['nowhere'] }] })).toThrow(/network that does not exist/);
    expect(() => normalizeAccess({ rules: [{ name: 'x', via: ['nobody'] }] })).toThrow(/proxy that does not exist/);
    expect(() => normalizeAccess({ rules: [{ name: 'x', areas: ['everything'] }] })).toThrow(/unknown area/);
    expect(() =>
      normalizeAccess({
        networks: [
          { name: 'a', ranges: ['10.0.0.0/8'] },
          { name: 'A', ranges: ['10.0.0.0/8'] },
        ],
      }),
    ).toThrow(/named/);
    expect(() => normalizeAccess({ networks: [{ name: 'a', ranges: [] }] })).toThrow(/at least one/);
  });

  it('refuses an action, a switch or a list of a rule that it cannot read', () => {
    const rule = (more: object) => ({ rules: [{ name: 'R', ...more }] });
    const said = (v: unknown) => JSON.stringify(v);
    // Each of these was read as "allow" before.
    for (const action of ['DENY', 'Deny', 'deny ', 'block', 'refuse', '', 0, 1, true, false, ['deny'], {}]) {
      expect(() => normalizeAccess(rule({ action })), said(action)).toThrow(
        `The rule "R" has an unknown action: ${said(action)} (allow or deny)`,
      );
      expect(() => normalizeAccess({ defaultAction: action }), said(action)).toThrow(
        `The default action is unknown: ${said(action)} (allow or deny)`,
      );
    }
    // Each of these switched a rule on before, and left the rules as a whole off.
    for (const enabled of ['no', 'off', 'false', 'true', '', 0, 1, [], {}]) {
      expect(() => normalizeAccess(rule({ enabled })), said(enabled)).toThrow(
        `The rule "R" needs true or false for enabled, not ${said(enabled)}`,
      );
      expect(() => normalizeAccess({ enabled }), said(enabled)).toThrow(
        `The access rules need true or false for enabled, not ${said(enabled)}`,
      );
    }
    // Each of these made the rule one for every way in, every address or every area before.
    for (const key of ['via', 'from', 'areas'])
      for (const value of [5, 0, true, false, {}, { id: 'office' }])
        expect(() => normalizeAccess(rule({ [key]: value })), `${key} ${said(value)}`).toThrow(
          `The rule "R" needs a list for ${key}, not ${said(value)}`,
        );
    // Each of these was read as an empty list before: no proxies, no networks, no rules.
    for (const key of ['proxies', 'networks', 'rules'])
      for (const value of [5, 0, true, false, {}, { name: 'R', action: 'deny' }])
        expect(() => normalizeAccess({ [key]: value }), `${key} ${said(value)}`).toThrow(
          `The access rules need a list for ${key}, not ${said(value)}`,
        );
    // A long value is not repeated in full.
    expect(() => normalizeAccess(rule({ action: 'x'.repeat(500) }))).toThrow(
      /unknown action: "x{39}… \(allow or deny\)$/,
    );
  });

  it('reads an action and a switch that are left out, or null, as it always did', () => {
    const read = normalizeAccess({
      networks: [{ id: 'office', name: 'Office', ranges: '10.0.0.0/8' }],
      rules: [
        { name: 'Nothing said' },
        { name: 'Null', action: null, enabled: null, via: null, from: null, areas: null },
        { name: 'Said', action: 'deny', enabled: false, via: [], from: [], areas: [] },
        { name: 'Allowed', action: 'allow', enabled: true },
        { name: 'Lists as text', via: 'direct', from: 'office', areas: 'portal, mcp' },
      ],
    });
    expect(read).toMatchObject({ enabled: false, defaultAction: 'allow' });
    expect(read.rules.map((r) => [r.enabled, r.action, r.via, r.from, r.areas])).toEqual([
      [true, 'allow', [], [], []],
      [true, 'allow', [], [], []],
      [false, 'deny', [], [], []],
      [true, 'allow', [], [], []],
      [true, 'allow', ['direct'], ['office'], ['portal', 'mcp']],
    ]);
    expect(normalizeAccess({ enabled: null, defaultAction: null })).toMatchObject({
      enabled: false,
      defaultAction: 'allow',
    });
    for (const none of [{}, { proxies: null, networks: null, rules: null }, { proxies: [], networks: [], rules: [] }])
      expect(normalizeAccess(none)).toEqual({
        enabled: false,
        defaultAction: 'allow',
        proxies: [],
        networks: [],
        rules: [],
      });
    expect(normalizeAccess({ enabled: true, defaultAction: 'deny' })).toMatchObject({
      enabled: true,
      defaultAction: 'deny',
    });
    expect(normalizeAccess({ enabled: false, defaultAction: 'allow' })).toMatchObject({
      enabled: false,
      defaultAction: 'allow',
    });
    // What it wrote itself, it reads again as it is: saving any other setting passes the stored rules through it.
    expect(normalizeAccess(access)).toEqual(access);
  });

  it('sorts requests into areas', () => {
    expect(areaOf('/')).toBe('portal');
    expect(areaOf('/m/risks?x=1')).toBe('portal');
    expect(areaOf('/api/me')).toBe('portal');
    expect(areaOf('/api/me', 'Bearer swk_x')).toBe('api');
    expect(areaOf('/mcp', 'Bearer swk_x')).toBe('mcp');
    expect(areaOf('/scim/v2/Users')).toBe('scim');
    expect(areaOf('/api/docs/static/index.html')).toBe('docs');
    expect(areaOf('/api/openapi.json')).toBe('docs');
    expect(areaOf('/f/abc')).toBe('public');
    expect(areaOf('/api/public/acknowledgements/abc/confirm')).toBe('public');
    expect(areaOf('/assets/index.js')).toBe('shared');
    expect(areaOf('/api/auth/config')).toBe('shared');
    expect(areaOf('/readyz')).toBe('health');
  });
});

describe('access rules, on requests', () => {
  let app: FastifyInstance;
  let admin: Client;
  const rules = {
    enabled: true,
    defaultAction: 'deny',
    proxies: [{ id: 'dmz', name: 'DMZ proxy', addresses: ['192.0.2.10'] }],
    networks: [
      { id: 'local', name: 'This host', ranges: ['127.0.0.0/8', '::1'] },
      { id: 'office', name: 'Office', ranges: ['10.0.0.0/8'] },
    ],
    rules: [
      { id: 'a', name: 'This host', action: 'allow', via: ['direct'], from: ['local'] },
      {
        id: 'b',
        name: 'Office uses the portal',
        action: 'allow',
        via: ['direct'],
        from: ['office'],
        areas: ['portal'],
      },
      { id: 'c', name: 'Links through the DMZ', action: 'allow', via: ['dmz'], areas: ['public'] },
    ],
  };
  const from = (
    remoteAddress: string,
    url: string,
    headers: Record<string, string> = {},
    method: 'GET' | 'POST' = 'GET',
  ) => app.inject({ method, url, remoteAddress, headers, ...(method === 'POST' ? { payload: {} } : {}) });

  beforeAll(async () => {
    ({ app, admin } = await setup());
  });
  afterAll(async () => {
    await shutdown(app);
  });

  it('is off until switched on', async () => {
    expect((await from('203.0.113.7', '/api/auth/config')).statusCode).toBe(200);
    const info = (await admin.get('/api/admin/access')).body;
    expect(info.connection).toMatchObject({ ip: '127.0.0.1', via: null });
    expect(info.enforced).toBe(true);
  });

  it('refuses rules that would lock the administrator out', async () => {
    const res = await admin.put('/api/admin/settings', {
      access: { enabled: true, defaultAction: 'deny', proxies: [], networks: [], rules: [] },
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/lock you out: 127\.0\.0\.1/);
    expect((await admin.get('/api/admin/settings')).body.settings.access.enabled).toBe(false);
  });

  it('tries rules before they are saved', async () => {
    const res = await admin.post('/api/admin/access/test', { access: rules, ip: '203.0.113.7', via: 'dmz' });
    expect(res.status).toBe(200);
    const by = Object.fromEntries(res.body.results.map((r: any) => [r.area, r.action]));
    expect(by).toMatchObject({ portal: 'deny', api: 'deny', mcp: 'deny', public: 'allow' });
    expect((await admin.post('/api/admin/access/test', { ip: '10.0.0.0/8' })).status).toBe(400);
  });

  it('opens each area only to the networks named', async () => {
    expect((await admin.put('/api/admin/settings', { access: rules })).status).toBe(200);
    // The office reaches the portal and what the portal needs, nothing else.
    expect((await from('10.1.1.1', '/api/me')).statusCode).toBe(401);
    expect((await from('10.1.1.1', '/api/auth/config')).statusCode).toBe(200);
    expect((await from('10.1.1.1', '/api/me', { authorization: 'Bearer swk_nothing' })).statusCode).toBe(403);
    expect((await from('10.1.1.1', '/mcp', {}, 'POST')).statusCode).toBe(403);
    expect((await from('10.1.1.1', '/api/openapi.json')).statusCode).toBe(403);
    expect((await from('10.1.1.1', '/scim/v2/Users')).statusCode).toBe(403);
    // Through the DMZ proxy only the personal links work, whatever the address.
    const viaDmz = { 'x-forwarded-for': '203.0.113.7' };
    expect((await from('192.0.2.10', '/api/public/forms/nothing', viaDmz)).statusCode).toBe(404);
    expect((await from('192.0.2.10', '/api/auth/config', viaDmz)).statusCode).toBe(200);
    expect((await from('192.0.2.10', '/api/me', viaDmz)).statusCode).toBe(403);
    expect((await from('192.0.2.10', '/api/me', { 'x-forwarded-for': '10.1.1.1' })).statusCode).toBe(403);
    // A forged header from an unknown address counts for nothing.
    expect((await from('203.0.113.7', '/api/me', { 'x-forwarded-for': '10.1.1.1' })).statusCode).toBe(403);
    expect((await from('203.0.113.7', '/api/public/forms/nothing')).statusCode).toBe(403);
  });

  it('answers browsers with a page and keeps the health check of the container', async () => {
    const page = await from('203.0.113.7', '/', { accept: 'text/html' });
    expect(page.statusCode).toBe(403);
    expect(page.headers['content-type']).toMatch(/text\/html/);
    expect(page.body).toMatch(/Not available from this network/);
    expect((await from('203.0.113.7', '/healthz')).statusCode).toBe(403);
    expect((await from('127.0.0.1', '/healthz')).statusCode).toBe(200);
  });

  it('shows what was refused, without the tokens of personal links', async () => {
    await from('203.0.113.7', '/f/secret-token-of-a-supplier');
    const info = (await admin.get('/api/admin/access')).body;
    expect(info.blocked[0]).toMatchObject({ ip: '203.0.113.7', area: 'public', path: '/f/…', via: null });
    expect(JSON.stringify(info.blocked)).not.toMatch(/secret-token/);
  });

  it('records changes in the audit log and can be switched off again', async () => {
    const log = (await admin.get('/api/admin/audit')).body;
    expect(JSON.stringify(log)).toMatch(/access\.updated/);
    expect((await admin.put('/api/admin/settings', { access: { enabled: false } })).status).toBe(200);
    expect((await from('203.0.113.7', '/api/auth/config')).statusCode).toBe(200);
    expect((await admin.get('/api/admin/settings')).body.settings.access.rules).toHaveLength(3);
  });

  // Values a script may write by mistake. Each was taken with 200 when saving before: an action was stored as "allow",
  // the switch of a rule as switched on, the lists of a rule as "any". The values of the rules as a whole were passed
  // over, their lists included: one rule sent without the brackets of its list was not saved, and nothing said so.
  const R = (more: object) => ({ rules: [{ name: 'R', ...more }] });
  const unreadable: [object, string][] = [
    [{ defaultAction: 'Deny' }, 'The default action is unknown: "Deny" (allow or deny)'],
    [{ defaultAction: 'block' }, 'The default action is unknown: "block" (allow or deny)'],
    [{ defaultAction: '' }, 'The default action is unknown: "" (allow or deny)'],
    [{ defaultAction: 0 }, 'The default action is unknown: 0 (allow or deny)'],
    [{ defaultAction: false }, 'The default action is unknown: false (allow or deny)'],
    [R({ action: 'DENY' }), 'The rule "R" has an unknown action: "DENY" (allow or deny)'],
    [R({ action: 'block' }), 'The rule "R" has an unknown action: "block" (allow or deny)'],
    [R({ action: 'deny ' }), 'The rule "R" has an unknown action: "deny " (allow or deny)'],
    [R({ action: false }), 'The rule "R" has an unknown action: false (allow or deny)'],
    [R({ enabled: 'no' }), 'The rule "R" needs true or false for enabled, not "no"'],
    [R({ enabled: 'false' }), 'The rule "R" needs true or false for enabled, not "false"'],
    [R({ enabled: 0 }), 'The rule "R" needs true or false for enabled, not 0'],
    [{ enabled: 'yes' }, 'The access rules need true or false for enabled, not "yes"'],
    [{ enabled: 'true' }, 'The access rules need true or false for enabled, not "true"'],
    [{ enabled: 1 }, 'The access rules need true or false for enabled, not 1'],
    [R({ via: 5 }), 'The rule "R" needs a list for via, not 5'],
    [R({ from: { id: 'office' } }), 'The rule "R" needs a list for from, not {"id":"office"}'],
    [R({ areas: true }), 'The rule "R" needs a list for areas, not true'],
    [
      { rules: { name: 'R', action: 'deny' } },
      'The access rules need a list for rules, not {"name":"R","action":"deny"}',
    ],
    [{ rules: 5 }, 'The access rules need a list for rules, not 5'],
    [{ proxies: true }, 'The access rules need a list for proxies, not true'],
    [{ networks: 0 }, 'The access rules need a list for networks, not 0'],
    // Text is read as a list, as it is for addresses. Its entries are no proxies, networks or rules.
    [{ rules: 'R1, R2' }, 'Every rule needs a name'],
    [{ proxies: 'dmz' }, 'Every proxy needs a name'],
    [{ networks: '10.0.0.0/8' }, 'Every network needs a name'],
  ];
  /** The request that showed it: stored as "allow", with a rule that allows and is switched on. */
  const shown = {
    enabled: false,
    defaultAction: 'Deny',
    proxies: [],
    networks: [],
    rules: [{ name: 'R', action: 'DENY', enabled: 'no' }],
  };
  const stored = async () => (await admin.get('/api/admin/settings')).body.settings.access;
  const OUTSIDE = '203.0.113.7';

  it('saves no rules with an action, a switch or a list it cannot read', async () => {
    const before = await stored();
    expect(before).toMatchObject({ enabled: false, defaultAction: 'deny' });
    expect(before.rules).toHaveLength(3);
    const save = async (access: object, error: string) => {
      const res = await admin.put('/api/admin/settings', { access });
      expect(res.body, JSON.stringify(access)).toEqual({ error });
      expect(res.status).toBe(400);
    };
    for (const [access, error] of unreadable) await save(access, error);
    // One mistake after the other, as somebody would mend them.
    await save(shown, 'The default action is unknown: "Deny" (allow or deny)');
    await save({ ...shown, defaultAction: 'deny' }, 'The rule "R" has an unknown action: "DENY" (allow or deny)');
    await save(
      { ...shown, defaultAction: 'deny', rules: [{ ...shown.rules[0], action: 'deny' }] },
      'The rule "R" needs true or false for enabled, not "no"',
    );
    expect(await stored()).toEqual(before);

    // Null says the same as leaving a value out: what is stored stays.
    const nothing = { enabled: null, defaultAction: null, proxies: null, networks: null, rules: null };
    expect((await admin.put('/api/admin/settings', { access: nothing })).status).toBe(200);
    expect(await stored()).toEqual(before);
    // Any other setting is saved with the stored rules passing through the same reading, and so is everything at once,
    // the way the settings page sends it back.
    expect((await admin.put('/api/admin/settings', { general: { locale: 'en' } })).status).toBe(200);
    const all = (await admin.get('/api/admin/settings')).body.settings;
    expect((await admin.put('/api/admin/settings', all)).status).toBe(200);
    expect(await stored()).toEqual(before);
  });

  it('tries no rules with an action, a switch or a list it cannot read', async () => {
    const before = await stored();
    const trial = (access: object) => admin.post('/api/admin/access/test', { access, ip: OUTSIDE });
    for (const [more, error] of [...unreadable, [shown, unreadable[0][1]] as [object, string]]) {
      // On their own and among the rules of the page.
      for (const access of [more, { ...rules, ...more }]) {
        const res = await trial(access);
        expect(res.body, JSON.stringify(more)).toEqual({ error });
        expect(res.status).toBe(400);
      }
    }
    // Left out or null, an action allows and a rule is switched on, as before.
    const res = await trial({
      defaultAction: 'deny',
      rules: [
        { name: 'Nothing said', areas: ['portal'] },
        { name: 'Null', action: null, enabled: null, via: null, from: null, areas: ['mcp'] },
        { name: 'Switched off', enabled: false, areas: ['scim'] },
        { name: 'Refused', action: 'deny', areas: ['docs'] },
      ],
    });
    expect(res.status).toBe(200);
    const by = Object.fromEntries(res.body.results.map((r: any) => [r.area, [r.action, r.rule?.name ?? null]]));
    expect(by).toMatchObject({
      portal: ['allow', 'Nothing said'],
      mcp: ['allow', 'Null'],
      scim: ['deny', null],
      docs: ['deny', 'Refused'],
      api: ['deny', null],
    });
    expect((await trial({ defaultAction: null })).body.results.every((r: any) => r.action === 'allow')).toBe(true);
    expect(await stored()).toEqual(before);
  });
});
