import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { one } from '../src/db.js';
import { setTestSender } from '../src/services/mail.js';

// Workflows, their runs, approvals and the test of a request say in their schema what they take. A value of the wrong
// kind is refused before anything is saved, started, decided or sent. What a trigger and a step need, and what a
// request to another system may be, the services go on saying in their own words.
describe('schemas of workflows', () => {
  let app: FastifyInstance;
  let admin: Client;
  let reader: Client;
  let other: Client;
  let me: { id: string };
  let task: { id: string; ref: string };
  let session: Record<string, string>;
  let api: http.Server;
  let base = '';
  const seen: { method: string; url: string; body: string; header: string | null }[] = [];

  type Answer = Promise<{ status: number; body: any }>;
  const refused = async (answer: Answer, error: string, note: unknown) => {
    const res = await answer;
    expect(res.body, JSON.stringify(note)).toEqual({ error });
    expect(res.status).toBe(400);
  };
  const each = async (send: (body: any) => Answer, cases: [unknown, string][]) => {
    for (const [body, error] of cases) await refused(send(body), error, body);
  };
  const made = async (answer: Answer, status = 201) => {
    const res = await answer;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return res.body;
  };
  /** A call that sends no body at all, which the helpers never do. */
  const bare = async (method: 'POST' | 'PUT', url: string) => {
    const res = await app.inject({ method, url, headers: session });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  const COMMENT = { type: 'add_comment', body: 'Seen {{record.ref}}' };
  const MANUAL = { trigger: { type: 'manual' }, steps: [COMMENT] };
  const add = (body: unknown) => admin.post('/api/workflows', body);
  /** A new workflow that starts by hand and has this one step. */
  const withStep = (step: unknown) =>
    add({ name: 'Schema step', definition: { trigger: { type: 'manual' }, steps: [step] } });
  const withTrigger = (trigger: unknown) => add({ name: 'Schema trigger', definition: { trigger, steps: [COMMENT] } });
  const withConditions = (conditions: unknown) =>
    add({ name: 'Schema conditions', definition: { ...MANUAL, conditions } });
  const count = (table = 'workflows') => one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n;
  const TRIGGERS = 'record.created, record.updated, status_changed, form.submitted, date_reached, manual';
  const STEPS = 'create_task, send_mail, set_field, approval, send_form, add_comment, webhook, http_request';

  beforeAll(async () => {
    ({ app, admin } = await setup());
    setTestSender(async () => {});
    reader = (await userWithRole(app, admin, 'Auditor', 'workflows.reader@test.example')).client;
    other = (await userWithRole(app, admin, 'Contributor', 'workflows.other@test.example')).client;
    me = await made(admin.get('/api/me'), 200);
    task = await made(admin.post('/api/records/tasks', { title: 'Schema task', owner_id: me.id }));
    const signIn = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    session = { cookie: `sw_session=${signIn.cookies[0].value}`, 'x-requested-with': 'test' };
    api = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        seen.push({ method: req.method!, url: req.url!, body, header: (req.headers['x-probe'] as string) ?? null });
        res.setHeader('connection', 'close');
        res.setHeader('content-type', 'application/json');
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    api.close();
    await shutdown(app);
  });

  it('refuses a new workflow whose values are of the wrong kind, and makes none', async () => {
    const before = count();
    await each(add, [
      [{}, 'name is required'],
      [{ definition: MANUAL }, 'name is required'],
      [{ name: '   ', definition: MANUAL }, 'name is required'],
      [{ name: 5, definition: MANUAL }, 'name must be text'],
      [{ name: null, definition: MANUAL }, 'name must be text'],
      [{ name: 'n'.repeat(201), definition: MANUAL }, 'name is too long'],
      [{ name: 'W', description: 5, definition: MANUAL }, 'description must be text'],
      [{ name: 'W', description: 'd'.repeat(2001), definition: MANUAL }, 'description is too long'],
      // Anything but `false` switched a new workflow on, "no" and 0 too.
      [{ name: 'W', enabled: 'no', definition: MANUAL }, 'enabled must be true or false'],
      [{ name: 'W', enabled: 0, definition: MANUAL }, 'enabled must be true or false'],
      [{ name: 'W', enabled: null, definition: MANUAL }, 'enabled must be true or false'],
      [{ name: 'W' }, 'definition is required'],
      [{ name: 'W', definition: null }, 'definition must be an object'],
      [{ name: 'W', definition: 'x' }, 'definition must be an object'],
      [{ name: 'W', definition: [] }, 'definition must be an object'],
      [{ name: 'W', definition: {} }, 'definition.trigger is required'],
      [{ name: 'W', definition: { trigger: { type: 'manual' } } }, 'definition.steps is required'],
      [{ name: 'W', definition: { trigger: { type: 'manual' }, steps: null } }, 'definition.steps must be a list'],
      [{ name: 'W', definition: { trigger: { type: 'manual' }, steps: {} } }, 'definition.steps must be a list'],
    ]);
    await each(withTrigger, [
      [null, 'definition.trigger must be an object'],
      ['manual', 'definition.trigger must be an object'],
      [{}, 'definition.trigger.type is required'],
      [{ type: 5 }, 'definition.trigger.type must be text'],
      [{ type: ['manual'] }, 'definition.trigger.type must be text'],
      [{ type: 'record.created', module: ['tasks'] }, 'definition.trigger.module must be text'],
      [{ type: 'status_changed', module: 'tasks', toStatus: 5 }, 'definition.trigger.toStatus must be text'],
      // Was saved as the text "5", "true" or "[object Object]", a form there is none of.
      [{ type: 'form.submitted', formId: 5 }, 'definition.trigger.formId must be text'],
      [{ type: 'form.submitted', formId: { id: 'f1' } }, 'definition.trigger.formId must be text'],
      [{ type: 'date_reached', module: 'risks', field: 5 }, 'definition.trigger.field must be text'],
      // Was read as the number it stands for, and what stands for none counted as 0.
      [
        { type: 'date_reached', module: 'risks', field: 'review_date', daysBefore: '14' },
        'definition.trigger.daysBefore must be a number',
      ],
      [
        { type: 'date_reached', module: 'risks', field: 'review_date', daysBefore: true },
        'definition.trigger.daysBefore must be a number',
      ],
    ]);
    await each(withConditions, [
      // Anything that was no list counted as no condition, so the workflow ran for every record.
      ['x', 'definition.conditions must be a list'],
      [{ field: 'title', op: 'eq', value: 'a' }, 'definition.conditions must be a list'],
      [[null], 'definition.conditions[0] must be an object'],
      [['x'], 'definition.conditions[0] must be an object'],
      [[{}], 'definition.conditions[0].field is required'],
      [[{ field: 5, op: 'eq' }], 'definition.conditions[0].field must be text'],
      [[{ field: 'title' }], 'definition.conditions[0].op is required'],
      [[{ field: 'title', op: ['eq'] }], 'definition.conditions[0].op must be text'],
      [
        [
          { field: 'title', op: 'eq', value: 'a' },
          { field: 'status', op: 5 },
        ],
        'definition.conditions[1].op must be text',
      ],
    ]);
    await each(withStep, [
      [null, 'definition.steps[0] must be an object'],
      ['add_comment', 'definition.steps[0] must be an object'],
      [{}, 'definition.steps[0].type is required'],
      [{ type: 5 }, 'definition.steps[0].type must be text'],
      [{ type: ['add_comment'], body: 'x' }, 'definition.steps[0].type must be text'],
    ]);
    await refused(add([]), 'The body of the request must be a JSON object', 'a list');
    expect(count()).toBe(before);
  });

  it('goes on saying in the words of the service what a trigger and a step need', async () => {
    await each(withTrigger, [
      [{ type: 'bogus' }, `trigger.type must be one of ${TRIGGERS}`],
      [{ type: 'Manual' }, `trigger.type must be one of ${TRIGGERS}`],
      [{ type: 'record.created' }, 'trigger.module is not a known module'],
      [{ type: 'record.created', module: 'nope' }, 'trigger.module is not a known module'],
      [
        { type: 'status_changed', module: 'tasks', toStatus: 'nope' },
        'trigger.toStatus is not a status of this module',
      ],
      [{ type: 'date_reached', module: 'risks' }, 'trigger.field must be a date field of the module'],
      [{ type: 'date_reached', module: 'risks', field: 'title' }, 'trigger.field must be a date field of the module'],
    ]);
    await refused(
      withConditions([{ field: 'title', op: 'bogus' }]),
      'conditions[0].op must be one of eq, ne, gt, gte, lt, lte, contains, empty, not_empty',
      'op',
    );
    await refused(withConditions([{ field: '', op: 'eq' }]), 'conditions[0].field is required', 'field');
    const steps = (s: unknown) => add({ name: 'W', definition: { trigger: { type: 'manual' }, steps: s } });
    await refused(steps([]), 'A workflow needs at least one step', 'none');
    await refused(steps(Array.from({ length: 31 }, () => COMMENT)), 'A workflow can have at most 30 steps', 31);
    await each(withStep, [
      [{ type: 'bogus' }, `steps[0].type must be one of ${STEPS}`],
      [{ type: 'add_comment' }, 'steps[0].body is required'],
      [{ type: 'add_comment', body: '   ' }, 'steps[0].body is required'],
      [{ type: 'add_comment', body: null }, 'steps[0].body is required'],
      [{ type: 'create_task' }, 'steps[0].title is required'],
      [{ type: 'send_mail', to: 'owner', subject: 'S' }, 'steps[0].body is required'],
      [{ type: 'set_field', value: 'done' }, 'steps[0].field is required'],
      [{ type: 'send_form' }, 'steps[0].formId is required'],
      [{ type: 'webhook', url: 'ftp://files.example.invalid' }, 'steps[0].url must be an http(s) URL'],
      [{ type: 'http_request' }, 'steps[0]: the request is missing'],
      [{ type: 'http_request', request: null }, 'steps[0]: the request is missing'],
      [{ type: 'http_request', request: {} }, 'steps[0]: enter a URL'],
      [
        { type: 'http_request', request: { method: 'TRACE', url: base } },
        'steps[0]: method must be one of GET, POST, PUT, PATCH, DELETE',
      ],
      [
        { type: 'http_request', request: { url: base, headers: [{ name: 'Host', value: 'x' }] } },
        'steps[0]: the header Host is set by the server',
      ],
      [
        { type: 'http_request', request: { url: base }, save: [{ path: 'a', field: 'bad field!' }] },
        'steps[0]: "bad field!" is not a field',
      ],
    ]);

    // What was taken so far, apart from values of the wrong kind, still is.
    const w = await made(
      add({
        name: '  Kept as before  ',
        description: null,
        id: 'not mine to choose',
        definition: {
          trigger: { type: 'date_reached', module: 'risks', field: 'review_date', daysBefore: 999, toStatus: null },
          conditions: [
            { field: 'title', op: 'eq', value: ['a', 1] },
            { field: 'status', op: 'empty' },
          ],
          steps: [
            { type: 'create_task', title: 'T', description: null, assignee: '', dueInDays: null, priority: null },
            { type: 'set_field', field: 'likelihood', value: 3 },
            { type: 'set_field', field: 'accepted', value: true, title: 'not of this type' },
            { type: 'set_field', field: 'notes' },
            { type: 'approval', title: 'A', approver: null, onRejectStatus: '' },
            { type: 'send_form', formId: 'f1', message: null },
            {
              type: 'http_request',
              request: { method: 'get', url: `  ${base}/kept  `, headers: null, bodyType: 'bogus', more: 1 },
              save: [{ path: 'a.b', field: 'description' }, { path: 'left out' }, { field: 'notes' }],
            },
          ],
          more: 1,
        },
      }),
    );
    expect(w).toMatchObject({ name: 'Kept as before', description: '', enabled: true });
    expect(w.definition).toEqual({
      trigger: { type: 'date_reached', module: 'risks', field: 'review_date', daysBefore: 365 },
      conditions: [
        { field: 'title', op: 'eq', value: ['a', 1] },
        { field: 'status', op: 'empty', value: null },
      ],
      steps: [
        { type: 'create_task', title: 'T', description: '', assignee: 'owner', dueInDays: 0, priority: 'medium' },
        { type: 'set_field', field: 'likelihood', value: 3 },
        { type: 'set_field', field: 'accepted', value: true },
        { type: 'set_field', field: 'notes', value: null },
        { type: 'approval', title: 'A', description: '', approver: 'owner', onRejectStatus: '' },
        { type: 'send_form', formId: 'f1', dueInDays: 0, message: '' },
        {
          type: 'http_request',
          request: { method: 'GET', url: `${base}/kept`, headers: [], bodyType: 'none' },
          save: [
            { path: 'a.b', field: 'description' },
            { path: '', field: 'notes' },
          ],
          failOnError: true,
        },
      ],
    });
    // What was saved can be sent back as it is: the editor does so on every save.
    const again = await made(
      admin.put(`/api/workflows/${w.id}`, await made(admin.get(`/api/workflows/${w.id}`), 200)),
      200,
    );
    expect(again.definition).toEqual(w.definition);
    expect((await made(admin.get(`/api/workflows/${w.id}/versions`), 200)).length).toBe(1);
    for (const conditions of [undefined, null, []])
      expect((await made(withConditions(conditions))).definition.conditions).toEqual([]);
    expect(
      (await made(withTrigger({ type: 'manual', module: '', toStatus: 'done', formId: 'f', field: 'x' }))).definition
        .trigger,
    ).toEqual({ type: 'manual' });
  });

  it('saves no step that would fail every time it runs', async () => {
    const before = count();
    const request = { method: 'POST', url: `${base}/tickets` };
    await each(withStep, [
      // Each of these was saved as it came. The run then ended with "template.replace is not a function" or
      // "expr.startsWith is not a function", or made a task the register refuses.
      [{ type: 'create_task', title: 'T', description: 5 }, 'definition.steps[0].description must be text'],
      [{ type: 'create_task', title: 'T', description: { a: 1 } }, 'definition.steps[0].description must be text'],
      [{ type: 'create_task', title: 'T', assignee: 5 }, 'definition.steps[0].assignee must be text'],
      [{ type: 'create_task', title: 'T', assignee: { id: me.id } }, 'definition.steps[0].assignee must be text'],
      [{ type: 'create_task', title: 'T', priority: 5 }, 'definition.steps[0].priority must be text'],
      [{ type: 'create_task', title: 'T', priority: ['high'] }, 'definition.steps[0].priority must be text'],
      [{ type: 'approval', title: 'A', description: 5 }, 'definition.steps[0].description must be text'],
      [{ type: 'approval', title: 'A', approver: 5 }, 'definition.steps[0].approver must be text'],
      [{ type: 'approval', title: 'A', onRejectStatus: ['open'] }, 'definition.steps[0].onRejectStatus must be text'],
      [{ type: 'send_form', formId: 'f1', message: 5 }, 'definition.steps[0].message must be text'],
      // Was saved as the body "[object Object]", which is no JSON.
      [
        { type: 'http_request', request: { ...request, body: { summary: 'x' } } },
        'definition.steps[0].request.body must be text',
      ],
      // Was read as the header "5".
      [
        { type: 'http_request', request: { ...request, headers: [{ name: 5, value: 'x' }] } },
        'definition.steps[0].request.headers[0].name must be text',
      ],
      [
        { type: 'http_request', request: { ...request, headers: [{ name: 'X-A', value: 5 }] } },
        'definition.steps[0].request.headers[0].value must be text',
      ],
      [
        { type: 'http_request', request: { ...request, headers: ['X-A: 1'] } },
        'definition.steps[0].request.headers[0] must be an object',
      ],
      // A list with one entry was read as that entry.
      [{ type: 'http_request', request: { url: [base] } }, 'definition.steps[0].request.url must be text'],
      [
        { type: 'http_request', request: { method: ['GET'], url: base } },
        'definition.steps[0].request.method must be text',
      ],
      // Anything but `false` meant true: "no" and 0 let the workflow stop where it was told to go on.
      [{ type: 'http_request', request, failOnError: 'no' }, 'definition.steps[0].failOnError must be true or false'],
      [{ type: 'http_request', request, failOnError: 0 }, 'definition.steps[0].failOnError must be true or false'],
      // What was no list counted as nothing to keep, and so did an entry that was no object.
      [{ type: 'http_request', request, save: 'ticket.key' }, 'definition.steps[0].save must be a list'],
      [{ type: 'http_request', request, save: ['ticket.key'] }, 'definition.steps[0].save[0] must be an object'],
      [
        { type: 'http_request', request, save: [{ path: 5, field: 'notes' }] },
        'definition.steps[0].save[0].path must be text',
      ],
      [
        { type: 'http_request', request, save: [{ path: 'a', field: true }] },
        'definition.steps[0].save[0].field must be text',
      ],
      // Was read as the number it stands for.
      [{ type: 'create_task', title: 'T', dueInDays: '7' }, 'definition.steps[0].dueInDays must be a number'],
      [{ type: 'send_form', formId: 'f1', dueInDays: [14] }, 'definition.steps[0].dueInDays must be a number'],
      [{ type: 'add_comment', body: 5 }, 'definition.steps[0].body must be text'],
      [{ type: 'webhook', url: 5 }, 'definition.steps[0].url must be text'],
    ]);
    await refused(
      add({
        name: 'W',
        definition: { trigger: { type: 'manual' }, steps: [COMMENT, { type: 'create_task', title: 5 }] },
      }),
      'definition.steps[1].title must be text',
      'second step',
    );
    expect(count()).toBe(before);

    // The same step with text where text belongs is saved and runs.
    const w = await made(
      withStep({ type: 'create_task', title: 'Follow up {{record.ref}}', description: 'Because', priority: 'high' }),
    );
    const ran = await made(admin.post(`/api/workflows/${w.id}/run`, { recordId: task.ref }), 200);
    expect(ran.status).toBe('completed');
    expect(ran.log[0].note).toMatch(/^Created task TSK-/);
  });

  it('changes a workflow only with values of the right kind', async () => {
    const w = await made(add({ name: 'To change', description: 'As it was', definition: MANUAL }));
    const put = (body: unknown) => admin.put(`/api/workflows/${w.id}`, body);
    const now = async () => {
      const { name, description, enabled, version } = await made(admin.get(`/api/workflows/${w.id}`), 200);
      return { name, description, enabled, version };
    };
    await each(put, [
      [{ name: 5 }, 'name must be text'],
      [{ name: null }, 'name must be text'],
      [{ name: '' }, 'name is required'],
      [{ name: 'n'.repeat(201) }, 'name is too long'],
      [{ description: ['a'] }, 'description must be text'],
      // `null`, 0 and empty text switched a workflow off, and "false" switched it on.
      [{ enabled: null }, 'enabled must be true or false'],
      [{ enabled: 0 }, 'enabled must be true or false'],
      [{ enabled: 'false' }, 'enabled must be true or false'],
      [{ definition: null }, 'definition must be an object'],
      [{ definition: {} }, 'definition.trigger is required'],
      [{ definition: { ...MANUAL, conditions: 'none' } }, 'definition.conditions must be a list'],
      [
        { definition: { trigger: { type: 'manual' }, steps: [{ type: 'approval', title: 'A', approver: 5 }] } },
        'definition.steps[0].approver must be text',
      ],
      [[], 'The body of the request must be a JSON object'],
    ]);
    await refused(
      put({ definition: { trigger: { type: 'manual' }, steps: [] } }),
      'A workflow needs at least one step',
      0,
    );
    expect(await now()).toEqual({ name: 'To change', description: 'As it was', enabled: true, version: 1 });

    // A change that says nothing changes nothing, with an empty body and with none at all.
    await made(put({}), 200);
    await made(bare('PUT', `/api/workflows/${w.id}`), 200);
    expect(await now()).toEqual({ name: 'To change', description: 'As it was', enabled: true, version: 1 });
    // The page sends the workflow back as it got it, with everything the answer held.
    const whole = await made(admin.get(`/api/workflows/${w.id}`), 200);
    expect((await made(put({ ...whole, name: '  Renamed  ', description: null, enabled: false }), 200)).name).toBe(
      'Renamed',
    );
    expect(await now()).toEqual({ name: 'Renamed', description: '', enabled: false, version: 2 });

    // A request of the wrong kind is told so before the workflow or the permission is looked at.
    await refused(admin.put('/api/workflows/none-such', { name: 5 }), 'name must be text', 'unknown');
    await refused(reader.put(`/api/workflows/${w.id}`, { name: 5 }), 'name must be text', 'reader');
    expect((await admin.put('/api/workflows/none-such', { name: 'x' })).status).toBe(404);
    expect((await reader.put(`/api/workflows/${w.id}`, { name: 'x' })).status).toBe(403);
  });

  it('restores a version only by its number, and lists runs only for a page said in whole numbers', async () => {
    const w = await made(add({ name: 'Versions and runs', definition: MANUAL }));
    await made(
      admin.put(`/api/workflows/${w.id}`, { definition: { ...MANUAL, steps: [{ type: 'add_comment', body: 'Two' }] } }),
      200,
    );
    const restore = (version: string) => admin.post(`/api/workflows/${w.id}/versions/${version}/restore`, {});
    for (const version of ['abc', '1.5', '1abc', 'true'])
      await refused(restore(version), 'version must be a whole number', version);
    expect((await restore('99')).body).toEqual({ error: 'This workflow has no such version' });
    expect((await restore('0')).status).toBe(404);
    const back = await made(bare('POST', `/api/workflows/${w.id}/versions/1/restore`), 200);
    expect(back.definition.steps).toEqual([COMMENT]);
    expect((await made(admin.get(`/api/workflows/${w.id}/versions`), 200)).map((v: any) => v.version)).toEqual([
      3, 2, 1,
    ]);

    for (let i = 0; i < 3; i++) await made(admin.post(`/api/workflows/${w.id}/run`, {}), 200);
    const runs = (q: string) => admin.get(`/api/workflows/${w.id}/runs${q}`);
    // The two with a fraction ended in an error of the server.
    await each(runs, [
      ['?limit=2.5', 'limit must be a whole number'],
      ['?offset=1.5', 'offset must be a whole number'],
      ['?limit=abc', 'limit must be a whole number'],
      ['?offset=abc', 'offset must be a whole number'],
    ]);
    for (const [q, n] of [
      ['', 3],
      ['?limit=2', 2],
      ['?limit=0', 3],
      ['?limit=', 3],
      ['?limit=-1', 1],
      ['?limit=9999', 3],
      ['?offset=1', 2],
      ['?offset=', 3],
      ['?offset=-1', 3],
      ['?limit=1&offset=2', 1],
      ['?page=2', 3],
    ] as const)
      expect((await made(runs(q), 200)).length, q).toBe(n);
    expect((await made(admin.get('/api/workflows/none-such/runs'), 200)).length).toBe(0);
  });

  it('starts a workflow for a record only when the record is named as text', async () => {
    const w = await made(add({ name: 'By hand', definition: MANUAL }));
    const start = (body: unknown) => admin.post(`/api/workflows/${w.id}/run`, body);
    const runs = () => one<{ n: number }>('SELECT COUNT(*) AS n FROM workflow_runs WHERE workflow_id = ?', w.id)!.n;
    await each(start, [
      // 0 and `false` started the workflow without a record, and a list with one entry for that record.
      [{ recordId: 0 }, 'recordId must be text'],
      [{ recordId: false }, 'recordId must be text'],
      [{ recordId: [task.ref] }, 'recordId must be text'],
      [{ recordId: { id: task.id } }, 'recordId must be text'],
      [[], 'The body of the request must be a JSON object'],
    ]);
    expect(runs()).toBe(0);
    expect((await start({ recordId: 'TSK-9999' })).body).toEqual({ error: 'Record not found' });
    expect(runs()).toBe(0);

    for (const body of [{ recordId: task.ref }, { recordId: task.id }, { recordId: task.ref.toLowerCase() }])
      expect((await made(start(body), 200)).log[0].note, JSON.stringify(body)).toBe('Added comment');
    for (const body of [{}, { recordId: '' }, { recordId: null }])
      expect((await made(start(body), 200)).log[0].note, JSON.stringify(body)).toBe('No record in context, skipped');
    expect((await made(bare('POST', `/api/workflows/${w.id}/run`), 200)).status).toBe('completed');
    expect(runs()).toBe(7);
    await refused(admin.post('/api/workflows/none-such/run', { recordId: 5 }), 'recordId must be text', 'unknown');
    expect((await admin.post('/api/workflows/none-such/run', {})).status).toBe(404);
  });

  it('sends a request as a test only when its parts are of the right kind', async () => {
    const tryOut = (body: unknown) => admin.post('/api/http/test', body);
    const sent = seen.length;
    const R = { method: 'GET', url: `${base}/try` };
    await each(tryOut, [
      [{}, 'request is required'],
      [{ request: null }, 'request must be an object'],
      [{ request: 'GET /' }, 'request must be an object'],
      [{ request: [] }, 'request must be an object'],
      // Each of these was sent: a list with one entry as that entry, a number as the text it makes.
      [{ request: { ...R, method: ['GET'] } }, 'request.method must be text'],
      [{ request: { ...R, url: [`${base}/list`] } }, 'request.url must be text'],
      [{ request: { ...R, headers: [{ name: 'X-Probe', value: 5 }] } }, 'request.headers[0].value must be text'],
      [{ request: { ...R, headers: [{ name: 5, value: 'x' }] } }, 'request.headers[0].name must be text'],
      [{ request: { ...R, headers: [null] } }, 'request.headers[0] must be an object'],
      [{ request: { method: 'POST', url: `${base}/try`, body: 5 } }, 'request.body must be text'],
      [{ request: { method: 'POST', url: `${base}/try`, body: { a: 1 } } }, 'request.body must be text'],
      [{ request: { method: 'POST', url: `${base}/try`, bodyType: 5, body: '{}' } }, 'request.bodyType must be text'],
      [{ request: { ...R, connection: 0 } }, 'request.connection must be text'],
      // 0 and `false` sent the request with its placeholders empty.
      [{ request: R, recordId: 0 }, 'recordId must be text'],
      [{ request: R, recordId: false }, 'recordId must be text'],
      [{ request: R, recordId: [task.ref] }, 'recordId must be text'],
    ]);
    expect(seen.length).toBe(sent);
    // In the words of the service, as before, and nothing is sent either.
    expect((await tryOut({ request: {} })).body).toEqual({ error: 'Request: enter a URL' });
    expect((await tryOut({ request: { method: 'TRACE', url: base } })).body).toEqual({
      error: 'Request: method must be one of GET, POST, PUT, PATCH, DELETE',
    });
    expect((await tryOut({ request: { ...R, connection: 'none-such' } })).body).toEqual({
      error: 'Request: the HTTP connection no longer exists',
    });
    expect((await tryOut({ request: R, recordId: 'TSK-9999' })).status).toBe(404);
    expect(seen.length).toBe(sent);

    await made(tryOut({ request: { url: `${base}/no-method`, headers: null, connection: '', more: 1 } }), 200);
    await made(tryOut({ request: { method: 'get', url: `  ${base}/lower  `, bodyType: 'bogus' } }), 200);
    await made(
      tryOut({
        request: {
          method: 'POST',
          url: `${base}/for?ref={{record.ref}}`,
          headers: [{ name: 'X-Probe', value: '{{record.ref}}' }, { value: 'no name' }],
          body: '{"title": "{{record.title}}"}',
        },
        recordId: task.ref,
      }),
      200,
    );
    await made(tryOut({ request: { ...R, url: `${base}/empty?ref={{record.ref}}` }, recordId: null }), 200);
    expect(seen.slice(sent)).toEqual([
      { method: 'GET', url: '/no-method', body: '', header: null },
      { method: 'GET', url: '/lower', body: '', header: null },
      { method: 'POST', url: `/for?ref=${task.ref}`, body: '{"title": "Schema task"}', header: task.ref },
      { method: 'GET', url: '/empty?ref=', body: '', header: null },
    ]);
  });

  it('takes a decision only when it is one, with a comment that is text', async () => {
    const asking = await made(withStep({ type: 'approval', title: 'Decide {{record.ref}}', approver: 'owner' }));
    /** A new approval that waits for the administrator. */
    const waiting = async () => {
      const t = await made(admin.post('/api/records/tasks', { title: 'To decide', owner_id: me.id }));
      await made(admin.post(`/api/workflows/${asking.id}/run`, { recordId: t.ref }), 200);
      return (await made(admin.get('/api/approvals'), 200)).find((a: any) => a.record_id === t.id).id as string;
    };
    const state = (id: string) =>
      one<{ status: string; comment: string | null }>('SELECT status, comment FROM approvals WHERE id = ?', id);
    const first = await waiting();
    const decide = (body: unknown) => admin.post(`/api/approvals/${first}/decide`, body);
    await each(decide, [
      [{}, 'decision is required'],
      [{ comment: 'Fine' }, 'decision is required'],
      [{ decision: 'bogus' }, 'decision must be one of approved, rejected'],
      [{ decision: 'Approved' }, 'decision must be one of approved, rejected'],
      [{ decision: ['approved'] }, 'decision must be one of approved, rejected'],
      [{ decision: null }, 'decision must be one of approved, rejected'],
      // Was decided, and the comment was dropped without a word.
      [{ decision: 'approved', comment: 5 }, 'comment must be text'],
      [{ decision: 'rejected', comment: ['Not', 'yet'] }, 'comment must be text'],
      [{ decision: 'approved', comment: { text: 'Fine' } }, 'comment must be text'],
      [[], 'The body of the request must be a JSON object'],
    ]);
    await refused(bare('POST', `/api/approvals/${first}/decide`), 'decision is required', 'no body');
    expect(state(first)).toEqual({ status: 'pending', comment: null });
    // Wrong before it is somebody else's or unknown, as the decision itself was already.
    await refused(
      other.post(`/api/approvals/${first}/decide`, { decision: 'approved', comment: 5 }),
      'comment must be text',
      'other',
    );
    await refused(
      admin.post('/api/approvals/none-such/decide', { decision: 'approved', comment: 5 }),
      'comment must be text',
      'unknown',
    );
    expect((await other.post(`/api/approvals/${first}/decide`, { decision: 'approved' })).status).toBe(403);
    expect((await admin.post('/api/approvals/none-such/decide', { decision: 'approved' })).status).toBe(404);

    await made(decide({ decision: 'approved', comment: 'Looks good', more: 1 }), 200);
    expect(state(first)).toEqual({ status: 'approved', comment: 'Looks good' });
    expect((await decide({ decision: 'approved' })).body).toEqual({ error: 'This approval has already been decided' });
    for (const [body, comment] of [
      [{ decision: 'rejected' }, ''],
      [{ decision: 'rejected', comment: null }, ''],
      [{ decision: 'rejected', comment: 'c'.repeat(5001) }, 'c'.repeat(5000)],
    ] as const) {
      const id = await waiting();
      await made(admin.post(`/api/approvals/${id}/decide`, body), 200);
      expect(state(id)).toEqual({ status: 'rejected', comment });
    }

    const open = await waiting();
    const listed = async (q: string) => (await made(admin.get(`/api/approvals${q}`), 200)).map((a: any) => a.id);
    for (const q of ['', '?status=pending', '?status=', '?more=1']) expect(await listed(q), q).toContain(open);
    expect(await listed('?status=approved')).toEqual(expect.arrayContaining([first]));
    expect(await listed('?status=approved')).not.toContain(open);
    expect(await listed('?status=bogus')).toEqual([]);
  });

  it('asks who is calling before it says what is wrong with a request', async () => {
    const w = await made(add({ name: 'For nobody', definition: MANUAL }));
    const nobody = client(app);
    for (const [method, url, body] of [
      ['post', '/api/workflows', { name: 5 }],
      ['put', `/api/workflows/${w.id}`, { enabled: 'no' }],
      ['post', `/api/workflows/${w.id}/run`, { recordId: 5 }],
      ['post', `/api/workflows/${w.id}/versions/abc/restore`, {}],
      ['get', `/api/workflows/${w.id}/runs?limit=abc`, undefined],
      ['get', `/api/workflows/${w.id}`, undefined],
      ['get', `/api/workflows/${w.id}/versions`, undefined],
      ['post', '/api/workflow-runs/none-such/retry', {}],
      ['post', '/api/http/test', { request: 5 }],
      ['get', '/api/approvals?status=pending', undefined],
      ['post', '/api/approvals/none-such/decide', { decision: 5 }],
      ['get', '/api/workflows', undefined],
      ['get', '/api/workflows/meta', undefined],
      ['get', '/api/http-connections', undefined],
    ] as const) {
      const res = method === 'get' ? await nobody.get(url) : await nobody[method](url, body);
      expect(res.body, url).toEqual({ error: 'Authentication required' });
      expect(res.status).toBe(401);
    }
    // Somebody who may read workflows and not change them is told what is wrong first, and then that they may not.
    await refused(reader.post('/api/workflows', { name: 5, definition: MANUAL }), 'name must be text', 'reader');
    await refused(reader.post(`/api/workflows/${w.id}/run`, { recordId: 5 }), 'recordId must be text', 'reader');
    await refused(reader.post('/api/http/test', { request: 5 }), 'request must be an object', 'reader');
    for (const res of [
      await reader.post('/api/workflows', { name: 'No', definition: MANUAL }),
      await reader.post(`/api/workflows/${w.id}/run`, {}),
      await reader.post(`/api/workflows/${w.id}/versions/1/restore`, {}),
      await reader.post('/api/http/test', { request: { url: base } }),
      await reader.del(`/api/workflows/${w.id}`),
    ])
      expect(res.status, JSON.stringify(res.body)).toBe(403);
  });

  it('describes the workflow routes in the API reference from their schemas', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const body = (path: string, method = 'post') =>
      spec.paths[path][method].requestBody.content['application/json'].schema;
    const start = body('/api/workflows');
    expect(start.required).toEqual(['name', 'definition']);
    expect(Object.keys(start.properties)).toEqual(['name', 'description', 'enabled', 'definition']);
    const definition = start.properties.definition;
    expect(definition.required).toEqual(['trigger', 'steps']);
    expect(Object.keys(definition.properties.trigger.properties)).toEqual([
      'type',
      'module',
      'toStatus',
      'formId',
      'field',
      'daysBefore',
    ]);
    expect(definition.properties.trigger.properties.type.description).toBe(`What starts the workflow: ${TRIGGERS}`);
    expect(definition.properties.conditions.anyOf[0].items.required).toEqual(['field', 'op']);
    const step = definition.properties.steps.items;
    expect(step.required).toEqual(['type']);
    expect(step.properties.type.description).toBe(`What the step does: ${STEPS}`);
    expect(Object.keys(step.properties)).toEqual([
      'type',
      'title',
      'description',
      'assignee',
      'dueInDays',
      'priority',
      'to',
      'subject',
      'body',
      'field',
      'value',
      'approver',
      'onRejectStatus',
      'formId',
      'message',
      'url',
      'request',
      'save',
      'failOnError',
    ]);
    const request = ['connection', 'method', 'url', 'headers', 'bodyType', 'body'];
    expect(Object.keys(step.properties.request.anyOf[0].properties)).toEqual(request);
    expect(spec.paths['/api/workflows'].post.responses[201].description).toBe('The workflow');

    const change = body('/api/workflows/{id}', 'put');
    expect(change.required).toBeUndefined();
    expect(Object.keys(change.properties)).toEqual(['name', 'description', 'enabled', 'definition']);
    expect(spec.components.schemas.WorkflowInput).toBeUndefined();

    const tried = body('/api/http/test');
    expect(tried.required).toEqual(['request']);
    expect(Object.keys(tried.properties.request.properties)).toEqual(request);
    expect(body('/api/workflows/{id}/run').properties.recordId.description).toMatch(/by id or by reference/);
    expect(body('/api/approvals/{id}/decide').required).toEqual(['decision']);
    expect(body('/api/approvals/{id}/decide').properties.decision.anyOf).toEqual([
      { type: 'string', const: 'approved' },
      { type: 'string', const: 'rejected' },
    ]);
    expect(spec.paths['/api/workflows/{id}/versions/{version}/restore'].post.parameters).toEqual([
      {
        name: 'id',
        in: 'path',
        required: true,
        description: 'The id of the workflow',
        schema: { type: 'string', minLength: 1, maxLength: 100 },
      },
      {
        name: 'version',
        in: 'path',
        required: true,
        description: 'The number of the version, as the list of versions gives it',
        schema: { type: 'integer' },
      },
    ]);
    expect(spec.paths['/api/workflows/{id}/runs'].get.parameters.map((p: { name: string }) => p.name)).toEqual([
      'id',
      'limit',
      'offset',
    ]);
    expect(spec.paths['/api/approvals'].get.parameters.map((p: { name: string }) => p.name)).toEqual(['status']);
    // A call that only says "do it" has no body to describe.
    for (const path of ['/api/workflow-runs/{id}/retry', '/api/workflows/{id}/versions/{version}/restore'])
      expect(spec.paths[path].post.requestBody).toBeUndefined();
    // All of them are listed together, also those whose address does not start like a workflow's.
    for (const [path, method] of [
      ['/api/workflows/meta', 'get'],
      ['/api/workflows', 'get'],
      ['/api/workflows/{id}', 'delete'],
      ['/api/workflow-runs/{id}/retry', 'post'],
      ['/api/approvals', 'get'],
      ['/api/approvals/{id}/decide', 'post'],
      ['/api/http-connections', 'get'],
      ['/api/http/test', 'post'],
    ])
      expect(spec.paths[path][method].tags, path).toEqual(['Workflows']);
  });
});
