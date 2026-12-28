import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, type Client } from './helpers.js';
import { loadUser } from '../src/auth.js';
import { one, run } from '../src/db.js';
import { chatOpenAiCompatibleWith } from '../src/services/ai.js';
import { sendNow, setGraphMailEndpoints } from '../src/services/mail.js';
import { Ctx, chartData } from '../src/services/reportData.js';
import { forgetTenableLists } from '../src/services/tenable.js';

/** What the types showed when the services were typed (pull request #35), each with what went wrong. */
let app: FastifyInstance;
let admin: Client;
let adminId: string;
let stub: http.Server;
let base = '';
/** What the stand-in for the Microsoft sign-in answers next, and what reached Graph. */
const signIn: { answers: object[]; asked: number } = { answers: [], asked: 0 };
const graphSaw: string[] = [];
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const create = async (module: string, title: string, data: object = {}, extra: object = {}) => {
  const r = await admin.post(`/api/records/${module}`, { title, data, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
};

const PLUGIN = { plugin_id: 201194, plugin_name: 'OpenSSH < 9.8 RCE (regreSSHion)', severity: 4, vpr_score: 8.4 };
const HOST = { id: '11111111-1111-4111-8111-111111111111', fqdn: ['web01.corp.example'], ipv4: ['10.0.0.10'] };

/** One local server plays the Microsoft sign-in, Microsoft Graph, Tenable and an API that a KPI reads. */
function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  const path = new URL(req.url!, base).pathname;
  const json = (status: number, data: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  req.resume();
  req.on('end', () => {
    if (path.startsWith('/login/')) {
      signIn.asked++;
      return json(200, signIn.answers.shift() ?? {});
    }
    if (path.startsWith('/graph/')) {
      graphSaw.push(String(req.headers.authorization));
      return json(202, {});
    }
    // Tenable Vulnerability Management with an empty row in each of its lists.
    if (path === '/tenable/workbenches/vulnerabilities') return json(200, { vulnerabilities: [null, PLUGIN] });
    if (path === '/tenable/workbenches/assets') return json(200, { assets: [null, HOST] });
    if (path === '/tenable/filters/workbenches/vulnerabilities')
      return json(200, { filters: [null, { name: 'plugin.attributes.cve.raw', operators: ['eq'] }] });
    // An API whose list holds plain texts, and one that mixes them with other things.
    if (path === '/texts') return json(200, { data: ['alpha', 'beta', 'gamma'] });
    if (path === '/mixed')
      return json(200, { data: ['alpha', 7, null, ['x', 'y'], { name: 'pc1', os: { family: 'linux' } }] });
    json(404, {});
  });
}

beforeAll(async () => {
  ({ app, admin } = await setup());
  adminId = (await admin.get('/api/me')).body.id;
  stub = http.createServer(handler);
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
  setGraphMailEndpoints(`${base}/graph`, `${base}/login`);
});
afterAll(async () => {
  setGraphMailEndpoints(null, null);
  await app.close();
  await new Promise((r) => stub.close(r));
});

describe('reports', () => {
  it('counts an incident nobody dated in the month it was recorded', async () => {
    const thisMonth = () =>
      chartData(
        new Ctx(
          { start: day(-1), end: day(0), compareStart: null, compareEnd: null },
          'en',
          loadUser(adminId, 'session')!,
        ),
        { source: 'records_time', module: 'incidents', dateField: 'occurred_at' },
        {},
      ).series[0].values.at(-1);
    const before = thisMonth();
    await create('incidents', 'Undated incident', { type: 'other', severity: 'low', description: 'x' });
    expect(thisMonth()).toBe(Number(before) + 1);
  });

  it('shows a number field in a figure with the unit and the decimals of the field', async () => {
    const type = await admin.post('/api/report-types', {
      name: 'Budget',
      definition: {
        format: 'slide',
        fields: [{ key: 'budget', label: 'Budget', type: 'number', unit: 'CHF', decimals: 2 }],
        pages: [
          {
            title: 'One',
            blocks: [
              { id: 'tile', type: 'stat', x: 0, y: 0, w: 3, h: 1, options: { source: 'field', field: 'budget' } },
            ],
          },
        ],
      },
    });
    expect(type.status, JSON.stringify(type.body)).toBe(201);
    expect(type.body.definition.fields[0]).toMatchObject({ unit: 'CHF', decimals: 2 });
    const report = await admin.post('/api/reports', {
      typeId: type.body.id,
      title: 'Budget',
      language: 'en',
      period: { start: day(-30), end: day(0) },
    });
    expect(report.status, JSON.stringify(report.body)).toBe(201);
    expect((await admin.patch(`/api/reports/${report.body.id}`, { values: { budget: 1250.5 } })).status).toBe(200);
    const data = (await admin.get(`/api/reports/${report.body.id}`)).body.data;
    expect(data.blocks.tile).toMatchObject({ value: 1250.5, unit: 'CHF', decimals: 2, label: 'Budget' });
    // A block that shows the field itself gets them too.
    expect(data.fields.budget).toEqual({ type: 'number', label: 'Budget', value: 1250.5, unit: 'CHF', decimals: 2 });
  });
});

describe('mail through Microsoft Graph', () => {
  const mail = { to: 'somebody@test.example', subject: 'Hello', text: 'Hello', html: '<p>Hello</p>' };
  const connect = async (clientId: string) =>
    expect(
      (
        await admin.put('/api/admin/settings', {
          mail: {
            transport: 'graph',
            from: 'isms@test.example',
            graph: { tenantId: 'tenant', clientId, clientSecret: 'secret', sender: '' },
          },
        })
      ).status,
    ).toBe(200);

  it('says that the sign-in gave no token, and sends nothing to Graph', async () => {
    await connect('no-token');
    signIn.answers = [{ token_type: 'Bearer', expires_in: 3600 }];
    graphSaw.length = 0;
    await expect(sendNow(mail)).rejects.toThrow('Microsoft sign-in answered without an access token');
    expect(graphSaw).toEqual([]);
  });

  it('asks for a new token after a while when the sign-in does not say how long its token lasts', async () => {
    await connect('no-lifetime');
    signIn.answers = [{ access_token: 'first' }, { access_token: 'second', expires_in: 3600 }];
    signIn.asked = 0;
    graphSaw.length = 0;
    await sendNow(mail);
    await sendNow(mail);
    expect(graphSaw).toEqual(['Bearer first', 'Bearer first']);
    expect(signIn.asked).toBe(1);
    // An hour later the token of an app registration has run out.
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_000);
    try {
      await sendNow(mail);
    } finally {
      later.mockRestore();
    }
    expect(graphSaw.at(-1)).toBe('Bearer second');
    expect(signIn.asked).toBe(2);
  });
});

describe('a workflow run that waits for an approval', () => {
  const definition = (status: string) => ({
    trigger: { type: 'manual', module: 'findings' },
    conditions: [],
    steps: [
      { type: 'add_comment', body: 'A check was asked for' },
      { type: 'approval', title: 'Verify {{record.ref}}', approver: 'owner', onRejectStatus: 'in_progress' },
      { type: 'set_field', field: 'status', value: status },
    ],
  });
  /** A resolved finding whose run waits for its owner. After the approval the workflow sets it to verified. */
  const waiting = async (name: string) => {
    const wf = await admin.post('/api/workflows', { name, enabled: true, definition: definition('verified') });
    expect(wf.status, JSON.stringify(wf.body)).toBe(201);
    const finding = await create('findings', name, { type: 'minor' }, { owner_id: adminId, status: 'resolved' });
    const started = await admin.post(`/api/workflows/${wf.body.id}/run`, { recordId: finding.id });
    expect(started.body.status, JSON.stringify(started.body)).toBe('waiting');
    const runId = started.body.runId as string;
    const approval = one<{ id: string }>("SELECT id FROM approvals WHERE run_id = ? AND status = 'pending'", runId)!;
    return { workflow: wf.body.id as string, finding: finding.id as string, run: runId, approval: approval.id };
  };
  const runOf = (id: string) => {
    const r = one<{ status: string; log: string }>('SELECT status, log FROM workflow_runs WHERE id = ?', id)!;
    return { status: r.status, log: JSON.parse(r.log) as { ok: boolean; note: string }[] };
  };
  const statusOf = async (id: string) => (await admin.get(`/api/records/findings/${id}`)).body.status;
  const approve = async (id: string) =>
    expect((await admin.post(`/api/approvals/${id}/decide`, { decision: 'approved' })).status).toBe(200);
  /** A run from before version 0.9.3 has no steps of its own. Meanwhile the workflow closes the finding instead. */
  const fromBeforeRunsKeptTheirSteps = async (w: { run: string; workflow: string }) => {
    run('UPDATE workflow_runs SET definition = NULL WHERE id = ?', w.run);
    expect((await admin.put(`/api/workflows/${w.workflow}`, { definition: definition('closed') })).status).toBe(200);
  };

  it('goes on with the steps the workflow had when an old run started, not with what it was changed to', async () => {
    const w = await waiting('Changed while an old run waited');
    await fromBeforeRunsKeptTheirSteps(w);
    await approve(w.approval);
    expect(await statusOf(w.finding)).toBe('verified');
    expect(runOf(w.run).status).toBe('completed');
  });

  it('stops an old run with the reason when nobody knows the steps it started with', async () => {
    const w = await waiting('Changed before versions were kept');
    await fromBeforeRunsKeptTheirSteps(w);
    // The history starts after the run: the workflow was changed before Stellwerk kept its versions.
    run('DELETE FROM workflow_versions WHERE workflow_id = ? AND version = 1', w.workflow);
    await approve(w.approval);
    expect(await statusOf(w.finding)).toBe('resolved');
    expect(runOf(w.run).status).toBe('failed');
    expect(runOf(w.run).log.at(-1)).toMatchObject({ ok: false, note: expect.stringContaining('are not known') });
    // Trying it again does not run the changed steps either.
    expect((await admin.post(`/api/workflow-runs/${w.run}/retry`)).status).toBe(200);
    expect(await statusOf(w.finding)).toBe('resolved');
    expect(runOf(w.run).status).toBe('failed');
  });

  it('stops when its approval does not say which step asked for it, instead of going on at the second step', async () => {
    const w = await waiting('Approval without a step');
    run('UPDATE approvals SET step_index = NULL WHERE id = ?', w.approval);
    await approve(w.approval);
    expect(runOf(w.run).status).toBe('failed');
    expect(runOf(w.run).log.at(-1)).toMatchObject({ ok: false, note: expect.stringContaining('which step') });
    expect(await statusOf(w.finding)).toBe('resolved');
    // Nobody is asked a second time.
    expect(one<{ n: number }>('SELECT COUNT(*) AS n FROM approvals WHERE run_id = ?', w.run)!.n).toBe(1);
  });
});

describe('a vulnerability', () => {
  // The deadline rules fall back to the days for "medium" when they do not know the severity. The register keeps such
  // a vulnerability out, so the fallback is never met by something a person or an import stored.
  it('is refused without a severity, or with one the deadline rules do not know', async () => {
    const without = await admin.post('/api/records/vulnerabilities', { title: 'No severity', data: {} });
    expect(without.status).toBe(400);
    expect(JSON.stringify(without.body)).toContain('severity: is required');
    // "kevDays" is a key of the rules, but not a severity.
    for (const severity of ['urgent', 'kevDays', 4]) {
      const unknown = await admin.post('/api/records/vulnerabilities', { title: 'Unknown', data: { severity } });
      expect(unknown.status).toBe(400);
      expect(JSON.stringify(unknown.body)).toContain('severity: must be one of low, medium, high, critical');
    }
    const known = await create('vulnerabilities', 'Known severity', { severity: 'high' });
    for (const severity of [null, '', 'urgent'])
      expect((await admin.patch(`/api/records/vulnerabilities/${known.id}`, { data: { severity } })).status).toBe(400);
    expect((await admin.get(`/api/records/vulnerabilities/${known.id}`)).body.data).toMatchObject({
      severity: 'high',
      due_date: day(30),
    });
  });
});

describe('an incident', () => {
  it('is refused without a severity or a type', async () => {
    for (const data of [
      { type: 'security', description: 'x' },
      { severity: 'high', description: 'x' },
      { type: 'security', severity: 'urgent', description: 'x' },
    ]) {
      const r = await admin.post('/api/records/incidents', { title: 'Incomplete', data });
      expect(r.status).toBe(400);
      expect(JSON.stringify(r.body)).toMatch(/(severity|type): (is required|must be one of)/);
    }
  });

  it('is not severe when it has no severity: the rules for high and critical ones leave it out', async () => {
    const settings = (await admin.get('/api/admin/settings')).body.settings;
    const deadlines = settings.incidents.deadlines.map((d: any) => ({ ...d, enabled: true }));
    expect(deadlines.map((d: any) => d.applies).sort()).toEqual([
      'personal_data',
      'security_severe',
      'severe',
      'severe',
    ]);
    expect((await admin.put('/api/admin/settings', { incidents: { deadlines } })).status).toBe(200);
    const rules = async (id: string) =>
      (await admin.get(`/api/incidents/${id}/deadlines`)).body.map((d: any) => d.rule).sort();
    const codes = async (id: string) =>
      (await admin.get(`/api/records/incidents/${id}/check`)).body.map((f: any) => f.code);

    const inc = await create('incidents', 'Intrusion', { type: 'security', severity: 'critical', description: 'x' });
    expect(await rules(inc.id)).toEqual(['ch-isg', 'nis2-early', 'nis2-notification']);
    expect(await codes(inc.id)).toContain('incident.no_owner');

    // Only something that writes past the register leaves an incident without them, here the database itself.
    run("UPDATE records SET data = json_remove(data, '$.severity', '$.type') WHERE id = ?", inc.id);
    expect(await rules(inc.id)).toEqual([]);
    expect(await codes(inc.id)).not.toContain('incident.no_owner');
    run(
      "UPDATE records SET data = json_set(data, '$.severity', NULL, '$.personal_data', json('true')) WHERE id = ?",
      inc.id,
    );
    expect(await rules(inc.id)).toEqual(['gdpr-breach']);
    expect(await codes(inc.id)).not.toContain('incident.no_owner');
  });
});

describe('the preview of a KPI', () => {
  const preview = async (url: string) => {
    const r = await admin.post('/api/kpis/test', {
      definition: {
        type: 'computed',
        formula: 'a',
        measures: [
          { name: 'a', source: 'http', request: { method: 'GET', url }, itemsPath: 'data', aggregate: 'count' },
        ],
      },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body;
  };

  it('shows a list of plain texts as the texts, and offers no fields for them', async () => {
    const texts = await preview(`${base}/texts`);
    expect(texts.value).toBe(3);
    expect(texts.measures.a).toEqual({
      value: 3,
      matched: 3,
      total: 3,
      sample: ['alpha', 'beta', 'gamma'],
      fields: [],
    });
  });

  it('takes the fields from the items that have any', async () => {
    const mixed = await preview(`${base}/mixed`);
    expect(mixed.measures.a.fields).toEqual(['name', 'os.family']);
    expect(mixed.measures.a.sample).toEqual(['alpha', 7, null, ['x', 'y'], { name: 'pc1', os: '{"family":"linux"}' }]);
  });
});

describe('something stored that cannot be read any more', () => {
  it('says so when an own register is changed, instead of failing', async () => {
    const made = await admin.post('/api/admin/registers', {
      label: { en: 'Waiver', de: 'Verzicht' },
      labelPlural: { en: 'Waivers', de: 'Verzichte' },
      prefix: 'WVR',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const key = made.body.key as string;
    // Cut off, and readable but not a definition.
    for (const stored of ['{"key": "waivers", "label": ', 'null', '"waivers"']) {
      run('UPDATE custom_registers SET definition = ? WHERE key = ?', stored, key);
      const r = await admin.patch(`/api/admin/registers/${key}`, { label: { en: 'Waiver', de: 'Ausnahme' } });
      expect(r.status, JSON.stringify(r.body)).toBe(409);
      expect(r.body.error).toBe(
        'The stored definition of the register "waivers" cannot be read, so it cannot be changed.',
      );
      // What is there is left as it is.
      expect(
        one<{ definition: string }>('SELECT definition FROM custom_registers WHERE key = ?', key)!.definition,
      ).toBe(stored);
    }
  });

  it('says so to somebody who opens, fills in or sends a form whose copy cannot be read', async () => {
    const form = await admin.post('/api/forms', {
      name: 'Short questionnaire',
      fields: [{ key: 'company', type: 'text', label: 'Company', required: true }],
    });
    expect(form.status, JSON.stringify(form.body)).toBe(201);
    const req = await admin.post('/api/form-requests', {
      formId: form.body.id,
      recipientName: 'Sam Signer',
      recipientEmail: 'sam@signer.example',
    });
    expect(req.status, JSON.stringify(req.body)).toBe(201);
    const token = req.body.url.split('/f/')[1];
    const pub = client(app);
    expect((await pub.put(`/api/public/forms/${token}`, { answers: { company: 'Signer Ltd' } })).status).toBe(200);

    for (const stored of ['{"name": "Short questionnaire", "fields": [', 'null', '{"name": "Short questionnaire"}']) {
      run('UPDATE form_requests SET snapshot = ? WHERE id = ?', stored, req.body.id);
      for (const r of [
        await pub.get(`/api/public/forms/${token}`),
        await pub.put(`/api/public/forms/${token}`, { answers: { company: 'Other Ltd' } }),
        await pub.post(`/api/public/forms/${token}/submit`, { answers: { company: 'Other Ltd' } }),
      ]) {
        expect(r.status, JSON.stringify(r.body)).toBe(409);
        expect(r.body.error).toBe('This form cannot be read any more. Please ask the sender for a new link.');
      }
    }
    // Neither the answers nor the state changed: the form does not count as opened.
    expect(
      one<{ status: string; answers: string }>('SELECT status, answers FROM form_requests WHERE id = ?', req.body.id),
    ).toEqual({ status: 'sent', answers: '{"company":"Signer Ltd"}' });
  });

  it('shows a workflow whose definition cannot be read as one that starts by hand and has no steps', async () => {
    const made = await admin.post('/api/workflows', {
      name: 'Cut off',
      definition: { trigger: { type: 'manual' }, steps: [{ type: 'add_comment', body: 'Seen {{record.ref}}' }] },
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.id as string;
    const stored = '{"trigger": {"type": "manual"}, "steps": [';
    run('UPDATE workflows SET definition = ? WHERE id = ?', stored, id);
    // The list and the editor read the trigger and the steps of every workflow: with nothing there the page failed.
    const empty = { trigger: { type: 'manual' }, conditions: [], steps: [] };
    const list = await admin.get('/api/workflows');
    expect(list.body.find((w: { id: string }) => w.id === id).definition).toEqual(empty);
    expect((await admin.get(`/api/workflows/${id}`)).body.definition).toEqual(empty);
    // Looking at it changes nothing: what is stored stays until somebody saves the workflow or deletes it.
    expect(one<{ definition: string }>('SELECT definition FROM workflows WHERE id = ?', id)!.definition).toBe(stored);
    expect((await admin.del(`/api/workflows/${id}`)).status).toBe(200);
  });
});

describe('an answer of another system with an empty entry in it', () => {
  it('leaves an empty row of Tenable out of a search and of a lookup', async () => {
    forgetTenableLists();
    const tenable = { enabled: true, product: 'vm', baseUrl: `${base}/tenable`, accessKey: 'ak', secretKey: 'sk' };
    expect((await admin.put('/api/admin/settings', { integrations: { tenable } })).status).toBe(200);
    const search = async (kind: string, q: string) => {
      const r = await admin.get(`/api/integrations/tenable/search?kind=${kind}&q=${encodeURIComponent(q)}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.items.map((i: any) => i.external_id);
    };
    expect(await search('vulnerability', 'openssh')).toEqual(['201194']);
    expect(await search('vulnerability', 'CVE-2024-6387')).toEqual(['201194']);
    expect(await search('asset', 'web01')).toEqual([HOST.id]);
    // By its name an asset is looked up in the same list.
    const asset = await create('assets', 'Web server', { type: 'hardware' });
    const linked = await admin.post(`/api/records/assets/${asset.id}/references`, {
      source: 'tenable',
      kind: 'asset',
      lookup: 'web01.corp.example',
    });
    expect(linked.status, JSON.stringify(linked.body)).toBe(201);
    expect(linked.body.external_id).toBe(HOST.id);
  });

  it('leaves an empty tool call of an AI provider out, and keeps the others', async () => {
    const send = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: 'Looking it up.',
                tool_calls: [null, { id: 'c1', function: { name: 'list_modules', arguments: '{}' } }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as typeof fetch;
    const reply = await chatOpenAiCompatibleWith(
      send,
      'system',
      [{ role: 'user', text: 'Which registers are there?' }],
      [{ name: 'list_modules', description: 'Lists registers', inputSchema: { type: 'object', properties: {} } }],
      { provider: 'litellm', model: 'plain', apiKey: 'k', baseUrl: 'https://proxy.example/v1' } as any,
    );
    expect(reply.calls).toEqual([{ id: 'c1', name: 'list_modules', args: {} }]);
    expect(reply.text).toBe('Looking it up.');
    // What the provider gets back on the next turn has no empty call either.
    expect(reply.raw).toEqual({
      role: 'assistant',
      content: 'Looking it up.',
      tool_calls: [{ id: 'c1', function: { name: 'list_modules', arguments: '{}' } }],
    });
  });
});
