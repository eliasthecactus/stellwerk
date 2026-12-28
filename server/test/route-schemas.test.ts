import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Type } from 'typebox';
import { client, setup, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { Email, Emptyable, IsoDate, Nullable, Paging, Password } from '../src/schemas.js';
import { asksForNothing, problemWith, schemaError, validatorCompiler } from '../src/validation.js';

// What a route with a schema does with a request that does not fit, shown on the saved list views: the first routes
// that say in their schema what they take.
describe('a route with a schema', () => {
  let app: FastifyInstance;
  let admin: Client;
  beforeAll(async () => {
    ({ app, admin } = await setup());
  });
  afterAll(async () => {
    await shutdown(app);
  });

  const view = (over: object) => admin.post('/api/views', { module: 'assets', name: 'Mine', ...over });

  it('refuses a wrong type in the words the checks by hand used', async () => {
    const cases: [object, string][] = [
      [{ name: undefined }, 'name is required'],
      [{ name: '' }, 'name is required'],
      [{ name: '   ' }, 'name is required'],
      [{ name: 5 }, 'name must be text'],
      [{ name: 'x'.repeat(81) }, 'name is too long'],
      [{ module: undefined }, 'module is required'],
      [{ shared: 'yes' }, 'shared must be true or false'],
      [{ query: 'open' }, 'query must be an object'],
      [{ query: { order: 'up' } }, 'query.order must be one of asc, desc'],
      [{ query: { filters: { location: 7 } } }, 'query.filters.location must be text'],
    ];
    for (const [over, error] of cases) {
      const res = await view(over);
      expect(res.body, JSON.stringify(over)).toEqual({ error });
      expect(res.status).toBe(400);
    }
  });

  it('asks a request without a body for what it lacks first', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/views',
      headers: { ...(await signedIn()), 'x-requested-with': 'test' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'module is required' });
  });
  it('reads a request without a body as an empty one, where the route asks for nothing', async () => {
    const headers = { ...(await signedIn()), 'x-requested-with': 'test' };
    // A snapshot may carry a label and needs none: a call without any body freezes one, as before the schemas.
    const frozen = await app.inject({ method: 'POST', url: '/api/frameworks/iso27001/snapshots', headers });
    expect(frozen.statusCode).toBe(201);
    expect(frozen.json().snapshots).toHaveLength(1);
    // A body that is there and is no object is still refused, and nothing is frozen.
    for (const payload of [[], ['Q4'], 'Q4', 5, null]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/frameworks/iso27001/snapshots',
        headers: { ...headers, 'content-type': 'application/json' },
        payload: JSON.stringify(payload),
      });
      expect(res.json(), JSON.stringify(payload)).toEqual({ error: 'The body of the request must be a JSON object' });
      expect(res.statusCode).toBe(400);
    }
    expect((await admin.get('/api/frameworks/iso27001')).body.snapshots).toHaveLength(1);
    // Somebody who is not signed in learns that first, with a body or without.
    const stranger = await app.inject({
      method: 'POST',
      url: '/api/frameworks/iso27001/snapshots',
      headers: { 'x-requested-with': 'test' },
    });
    expect(stranger.statusCode).toBe(401);
  });
  // The cookie of a fresh session, for a call the client of the tests cannot make: one without any body.
  async function signedIn() {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    return { cookie: `sw_session=${res.cookies.find((c) => c.name === 'sw_session')!.value}` };
  }

  it('takes a body as it was sent: a number is not turned into text', async () => {
    expect((await view({ name: 2026 })).body.error).toBe('name must be text');
    expect((await view({ shared: 1 })).body.error).toBe('shared must be true or false');
  });

  it('drops what the schema does not name, and does not refuse it', async () => {
    const res = await view({ name: ' Planned ', owner: 'somebody else', query: { status: 'planned', junk: 1 } });
    expect(res.status).toBe(201);
    // The name is cut by the handler, which a schema cannot do.
    expect(res.body).toMatchObject({ name: 'Planned', query: { status: 'planned' }, mine: true });
    expect(res.body.query).not.toHaveProperty('junk');
  });

  it('checks the query and the address of a request too', async () => {
    const missing = await admin.get('/api/views');
    expect(missing.status).toBe(400);
    expect(missing.body).toEqual({ error: 'module is required' });
    expect((await admin.get('/api/views?module=assets')).status).toBe(200);
    // An id in an address is typed by its schema. It cannot be too long for it: the router ends at 100 characters.
    expect((await admin.del(`/api/views/${'x'.repeat(101)}`)).status).toBe(414);
    expect((await admin.del('/api/views/nothing-here')).body).toEqual({ error: 'View not found' });
  });

  it('tells somebody who is not signed in that first, whatever they sent', async () => {
    const stranger = client(app);
    for (const res of [
      await stranger.post('/api/views', { name: 5 }),
      await stranger.post('/api/views', {}),
      await stranger.get('/api/views'),
      await stranger.del('/api/views/1'),
    ]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Authentication required' });
    }
  });

  it('leaves a route without a schema, and the pages of other parts, as they were', async () => {
    const stranger = client(app);
    expect((await stranger.get('/api/auth/config')).status).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/docs/' })).statusCode).toBe(200);
    expect((await stranger.post('/api/auth/discover', { email: 'nobody@test.example' })).status).toBe(200);
  });
});

describe('the check of a request against a schema', () => {
  const route = { method: 'POST', url: '/' };
  const check = (schema: object, httpPart: string, data: unknown) => {
    const validate = validatorCompiler({ schema, httpPart, ...route });
    const fits = validate(data) as boolean;
    const errors = (validate as unknown as { errors?: unknown[] }).errors;
    return { fits, data, error: fits ? null : schemaError(errors!, httpPart).message };
  };

  it('reads a number in a query or an address, where everything arrives as text', () => {
    const page = check(Paging, 'querystring', { limit: '20', offset: '40', more: 'x' });
    expect(page).toMatchObject({ fits: true, data: { limit: 20, offset: 40 } });
    expect(page.data).not.toHaveProperty('more');
    expect(check(Paging, 'querystring', { limit: 'many' }).error).toBe('limit must be a whole number');
    expect(check(Paging, 'querystring', { limit: '0' }).error).toBe('limit must be at least 1');
    expect(check(Paging, 'body', { limit: '20' }).error).toBe('limit must be a whole number');
  });

  it('names what is wrong in plain words', () => {
    const S = Type.Object({
      email: Type.Optional(Email),
      day: Type.Optional(IsoDate),
      at: Type.Optional(Type.String({ format: 'date-time' })),
      level: Type.Optional(Type.Integer({ minimum: 1, maximum: 5 })),
      tags: Type.Optional(Type.Array(Type.String(), { minItems: 1, maxItems: 3 })),
      steps: Type.Optional(Type.Array(Type.Object({ title: Type.String({ minLength: 1 }) }))),
      owner: Type.Optional(Type.Union([Type.String(), Type.Null()])),
      code: Type.Optional(Type.String({ pattern: '^[A-Z]{3}$' })),
    });
    const cases: [object, string][] = [
      [{ email: 'somebody' }, 'email must be an email address'],
      [{ email: 5 }, 'email must be text'],
      [{ day: '27.12.2026' }, 'day must be a date (YYYY-MM-DD)'],
      [{ day: '2026-13-45' }, 'day must be a date (YYYY-MM-DD)'],
      [{ at: 'yesterday' }, 'at must be a date and time'],
      [{ level: 9 }, 'level must be at most 5'],
      [{ level: 1.5 }, 'level must be a whole number'],
      [{ tags: [] }, 'tags must not be empty'],
      [{ tags: ['a', 'b', 'c', 'd'] }, 'tags has too many entries'],
      [{ tags: ['a', 2] }, 'tags[1] must be text'],
      [{ steps: [{ title: 'one' }, {}] }, 'steps[1].title is required'],
      [{ owner: 3 }, 'owner must be text'],
      [{ code: 'abc' }, 'code is not valid'],
    ];
    for (const [data, error] of cases) expect(check(S, 'body', data).error, JSON.stringify(data)).toBe(error);
    expect(check(S, 'body', { email: 'a@b.example', day: '2026-12-27', owner: null, code: 'ABC' }).fits).toBe(true);
    expect(check(S, 'body', 'text').error).toBe('The body of the request must be a JSON object');
  });

  it('says the most telling thing about a value that may also be left empty', () => {
    const S = Type.Object({
      day: Type.Optional(Nullable(IsoDate)),
      until: Type.Optional(Emptyable(IsoDate)),
      email: Type.Optional(Nullable(Email)),
      locale: Type.Optional(Type.Union([Type.Literal('en'), Type.Literal('de'), Type.Null()])),
      mark: Type.Optional(Nullable(Type.Literal('source'))),
      days: Type.Optional(Nullable(Type.Integer({ minimum: 0 }))),
      owner: Type.Optional(Nullable(Type.Object({ id: Type.String() }))),
      ownership: Type.Optional(Type.String()),
    });
    const cases: [object, string][] = [
      // Text, as one branch takes it, but not a date: that says more than "must be text".
      [{ day: '27.12.2026' }, 'day must be a date (YYYY-MM-DD)'],
      [{ day: 5 }, 'day must be text'],
      [{ until: 'soon' }, 'until must be a date (YYYY-MM-DD)'],
      [{ until: false }, 'until must be text'],
      [{ email: 'somebody' }, 'email must be an email address'],
      [{ locale: 'fr' }, 'locale must be one of en, de'],
      [{ locale: 7 }, 'locale must be one of en, de'],
      // One value and nothing: "one of source" would read as if a word were missing.
      [{ mark: 'other' }, 'mark must be source or null'],
      [{ mark: 7 }, 'mark must be source or null'],
      [{ days: -1 }, 'days must be at least 0'],
      [{ days: 'many' }, 'days must be a whole number'],
      [{ owner: {} }, 'owner.id is required'],
      [{ owner: { id: 5 } }, 'owner.id must be text'],
      [{ owner: 'me' }, 'owner must be an object'],
      [{ ownership: 5, owner: null }, 'ownership must be text'],
    ];
    for (const [data, error] of cases) expect(check(S, 'body', data).error, JSON.stringify(data)).toBe(error);
    const empty = { day: null, until: '', email: null, locale: null, mark: null, days: null, owner: null };
    expect(check(S, 'body', empty)).toMatchObject({ fits: true, data: empty });
  });

  it('takes any text as a password: the format is for the API reference', () => {
    const S = Type.Object({ password: Password() });
    expect(check(S, 'body', { password: ' pass word, 1234! ' }).fits).toBe(true);
    expect(check(S, 'body', { password: '   ' }).error).toBe('password is required');
    expect(check(S, 'body', { password: 'x'.repeat(1001) }).error).toBe('password is too long');
  });

  it('does not start with a choice between two objects, which would lose what they hold', () => {
    const mail = Type.Object({ kind: Type.Literal('mail'), to: Type.Optional(Type.String()) });
    const wait = Type.Object({ kind: Type.Literal('wait'), days: Type.Optional(Type.Integer()) });
    const steps = Type.Object({ steps: Type.Array(Type.Union([mail, wait])) });
    expect(() => check(steps, 'body', {})).toThrow(/POST \/ offers a choice between objects/);
    expect(() => check(Type.Union([mail, wait]), 'querystring', {})).toThrow(/choice between objects/);
    // The same holds one level in, for an object next to a free-form one, and whatever else the schema says.
    const lost = /choice between objects/;
    const free = Type.Record(Type.String(), Type.Unknown());
    expect(() => check(Type.Object({ step: Type.Union([mail, free]) }), 'body', {})).toThrow(lost);
    expect(() => check(Type.Object({ steps: Type.Union([Type.Array(mail), Type.Array(wait)]) }), 'body', {})).toThrow(
      lost,
    );
    const open = { type: 'object', properties: { kind: { const: 'mail' } }, additionalProperties: true };
    expect(() => check({ anyOf: [open, open] }, 'body', {})).toThrow(lost);
    // An object or nothing is no such choice, nor is a list of objects or one text.
    expect(check(Type.Object({ step: Nullable(wait) }), 'body', { step: { kind: 'wait', days: 3 } }).data).toEqual({
      step: { kind: 'wait', days: 3 },
    });
    const either = Type.Object({ steps: Type.Union([Type.Array(wait), Type.String(), Type.Null()]) });
    expect(check(either, 'body', { steps: [{ kind: 'wait', days: 3, more: 1 }] }).data).toEqual({
      steps: [{ kind: 'wait', days: 3 }],
    });
    expect(check(either, 'body', { steps: 'none' }).fits).toBe(true);
  });

  it('does not start with objects put together, which would lose what each does not name', () => {
    const search = Type.Object({ search: Type.Optional(Type.String()) });
    // Checked without the guard, such a schema fits everything and hands on nothing: each part drops the other's.
    expect(() => check(Type.Intersect([Paging, search]), 'querystring', {})).toThrow(/POST \/ puts objects together/);
    expect(() => check(Type.Object({ page: Type.Intersect([Paging, search]) }), 'body', {})).toThrow(
      /puts objects together/,
    );
    // Said as one object, both are there.
    const one = Type.Object({ ...Paging.properties, ...search.properties });
    expect(check(one, 'querystring', { limit: '20', search: 'open', more: '1' }).data).toEqual({
      limit: 20,
      search: 'open',
    });
  });

  it('takes a day only if the calendar has it', () => {
    const S = Type.Object({
      day: Type.Optional(IsoDate),
      until: Type.Optional(Emptyable(IsoDate)),
      at: Type.Optional(Type.String({ format: 'date-time' })),
    });
    for (const day of ['2027-02-30', '2027-04-31', '2027-02-29', '2027-00-10', '2027-06-00'])
      expect(check(S, 'body', { day }).error, day).toBe('day must be a date (YYYY-MM-DD)');
    expect(check(S, 'body', { until: '2027-02-30' }).error).toBe('until must be a date (YYYY-MM-DD)');
    expect(check(S, 'body', { at: '2027-02-30T10:00:00Z' }).error).toBe('at must be a date and time');
    for (const day of ['2028-02-29', '2027-12-31', '2027-01-01'])
      expect(check(S, 'body', { day }).fits, day).toBe(true);
    expect(check(S, 'body', { at: '2028-02-29T23:59:59+01:00' }).fits).toBe(true);
    expect(check(S, 'body', { at: '2027-06-30T08:15' }).fits).toBe(true);
  });

  it('lets a choice further in say all it takes, not its first branch alone', () => {
    const member = Type.Union([Type.String(), Type.Object({ value: Type.Optional(Nullable(Type.String())) })]);
    const S = Type.Object({
      members: Type.Optional(Nullable(Type.Array(member))),
      manager: Type.Optional(Type.Union([Type.String(), Type.Object({ value: Nullable(Type.String()) }), Type.Null()])),
      until: Type.Optional(Nullable(Emptyable(IsoDate))),
    });
    // An entry of a list that may be text or an object: "must be text" would say that an object is wrong too.
    expect(check(S, 'body', { members: [5] }).error).toBe('members[0] must be text or an object');
    expect(check(S, 'body', { members: [{ value: 'a' }, null] }).error).toBe('members[1] must be text or an object');
    expect(check(S, 'body', { members: 5 }).error).toBe('members must be a list');
    // Where the value is of the kind one branch takes and fails inside it, that is still what says the most.
    expect(check(S, 'body', { members: [{ value: 5 }] }).error).toBe('members[0].value must be text');
    expect(check(S, 'body', { manager: { value: 5 } }).error).toBe('manager.value must be text');
    expect(check(S, 'body', { manager: {} }).error).toBe('manager.value is required');
    expect(check(S, 'body', { manager: 5 }).error).toBe('manager must be text or an object');
    expect(check(S, 'body', { until: '2027-02-30' }).error).toBe('until must be a date (YYYY-MM-DD)');
    expect(check(S, 'body', { members: ['a', { value: 'b', more: 1 }], manager: null, until: '' }).data).toEqual({
      members: ['a', { value: 'b' }],
      manager: null,
      until: '',
    });
  });

  it('checks a value by hand with the same rules and the same words', () => {
    // For a value whose kind the schema of its route cannot say, as it depends on what stands next to it.
    const Group = Type.Object({
      displayName: Type.Optional(Nullable(Type.String({ maxLength: 10 }))),
      members: Type.Optional(Type.Array(Type.Object({ value: Type.String() }))),
    });
    expect(problemWith(Group, { displayName: 5 })).toBe('displayName must be text');
    expect(problemWith(Group, { displayName: 'x'.repeat(11) })).toBe('displayName is too long');
    expect(problemWith(Group, { members: [{}] })).toBe('members[0].value is required');
    expect(problemWith(Group, { members: 'all' })).toBe('members must be a list');
    expect(problemWith(Group, 'no object')).toBe('The request is not valid');
    // Nothing is turned into another kind, and what the schema does not name is dropped from the value.
    expect(problemWith(Group, { displayName: undefined })).toBeUndefined();
    const value = { displayName: 'Mine', members: [{ value: 'a', display: 'A' }], more: true };
    expect(problemWith(Group, value)).toBeUndefined();
    expect(value).toEqual({ displayName: 'Mine', members: [{ value: 'a' }] });
    // A schema that would lose what it is given is refused here as at the start of the server.
    const lossy = Type.Union([Type.Object({ a: Type.String() }), Type.Object({ b: Type.String() })]);
    expect(() => problemWith(lossy, { b: 'x' })).toThrow(/choice between objects/);
  });

  it('knows a body that asks for nothing from one that asks for something', () => {
    expect(asksForNothing(Type.Object({ label: Type.Optional(Type.String()) }))).toBe(true);
    expect(asksForNothing(Type.Object({}))).toBe(true);
    expect(asksForNothing({ type: 'object', required: [] })).toBe(true);
    expect(asksForNothing(Type.Object({ name: Type.String() }))).toBe(false);
    expect(asksForNothing(Type.Object({ name: Type.String(), label: Type.Optional(Type.String()) }))).toBe(false);
    // What is no object cannot be an empty one.
    expect(asksForNothing(Type.Array(Type.String()))).toBe(false);
    expect(asksForNothing(Type.Union([Type.String(), Type.Null()]))).toBe(false);
    expect(asksForNothing(undefined)).toBe(false);
    expect(asksForNothing(null)).toBe(false);
  });

  it('keeps the headers a schema does not name', () => {
    const headers = { 'x-one': '1', cookie: 'kept' };
    expect(check(Type.Object({ 'x-one': Type.String() }), 'headers', headers).data).toEqual(headers);
  });

  it('does not start with a format nobody defined', () => {
    expect(() => check(Type.String({ format: 'postcode' }), 'body', '3860')).toThrow(/unknown format "postcode"/);
  });
});
