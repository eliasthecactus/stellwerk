import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { SIGNATURE, client, setup, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';

// The personal links, for somebody without an account: a form to fill in, a policy to confirm, a training to declare
// completed, accounts to decide. Their routes say in a schema what they take. The pages behind the links keep the
// words they had for a name left empty or a signature that is missing.
describe('schemas of the personal links', () => {
  let app: FastifyInstance;
  let admin: Client;
  let anon: Client;
  beforeAll(async () => {
    ({ app, admin } = await setup());
    anon = client(app);
  });
  afterAll(async () => {
    await shutdown(app);
  });

  const refused = async (answer: Promise<{ status: number; body: unknown }>, error: string, note: unknown) => {
    const res = await answer;
    expect(res.body, JSON.stringify(note)).toEqual({ error });
    expect(res.status).toBe(400);
  };

  it('answers somebody who is not signed in, and tells a link that is none apart from a request that is none', async () => {
    for (const url of [
      '/api/public/forms/nothing',
      '/api/public/acknowledgements/nothing',
      '/api/public/campaigns/nothing',
    ])
      expect((await anon.get(url)).status).toBe(404);
    // A proper request to a link that does not exist: the link is what is wrong.
    expect((await anon.put('/api/public/forms/nothing', { answers: {} })).status).toBe(404);
    expect((await anon.post('/api/public/forms/nothing/submit', { answers: {} })).status).toBe(404);
    const named = { name: 'Mara Keller', confirm: true };
    expect((await anon.post('/api/public/acknowledgements/nothing/confirm', named)).status).toBe(404);
    expect((await anon.post('/api/public/campaigns/nothing/complete', named)).status).toBe(404);
    expect((await anon.post('/api/public/campaigns/nothing/decide', { ...named, keepRemaining: true })).status).toBe(
      404,
    );
    // A link is never longer than the router reads.
    expect((await anon.get(`/api/public/forms/${'x'.repeat(101)}`)).status).toBe(414);
  });

  it('refuses answers and a signature of the wrong kind', async () => {
    const draft = (body: object) => anon.put('/api/public/forms/nothing', body);
    const submit = (body: object) => anon.post('/api/public/forms/nothing/submit', body);
    await refused(draft({ answers: 'yes' }), 'answers must be an object', 'draft');
    await refused(draft({ answers: ['yes'] }), 'answers must be an object', 'draft');
    await refused(submit({ answers: 5 }), 'answers must be an object', 'submit');
    await refused(submit({ signature: 'Sam Signer' }), 'signature must be an object', 'submit');
    await refused(submit({ signature: { name: 5 } }), 'signature.name must be text', 'submit');
    await refused(submit({ signature: { name: 'Sam', image: {} } }), 'signature.image must be text', 'submit');
    const list = await app.inject({ method: 'PUT', url: '/api/public/forms/nothing', payload: [] });
    expect(list.json()).toEqual({ error: 'The body of the request must be a JSON object' });
    // No body at all is an empty one, to a route that asks for nothing in it: the route goes on to the link.
    const nothing = await app.inject({ method: 'PUT', url: '/api/public/forms/nothing' });
    expect(nothing.statusCode).toBe(404);
  });

  it('refuses a confirmation, a completion and decisions of the wrong kind', async () => {
    const confirm = (body: object) => anon.post('/api/public/acknowledgements/nothing/confirm', body);
    const complete = (body: object) => anon.post('/api/public/campaigns/nothing/complete', body);
    const decide = (body: object) => anon.post('/api/public/campaigns/nothing/decide', body);
    const cases: [(body: object) => Promise<{ status: number; body: unknown }>, object, string][] = [
      [confirm, {}, 'name is required'],
      [confirm, { name: 5, confirm: true }, 'name must be text'],
      [confirm, { name: 'Mara Keller' }, 'confirm is required'],
      [confirm, { name: 'Mara Keller', confirm: 'yes' }, 'confirm must be true or false'],
      [complete, {}, 'confirm is required'],
      [complete, { confirm: true }, 'name is required'],
      [complete, { confirm: 1, name: 'Mara Keller' }, 'confirm must be true or false'],
      [
        complete,
        { confirm: true, name: 'Mara Keller', completedOn: '31.12.2025' },
        'completedOn must be a date (YYYY-MM-DD)',
      ],
      [
        complete,
        { confirm: true, name: 'Mara Keller', completedOn: '2025-13-45' },
        'completedOn must be a date (YYYY-MM-DD)',
      ],
      [complete, { confirm: true, name: 'Mara Keller', completedOn: 20251231 }, 'completedOn must be text'],
      [decide, {}, 'name is required'],
      [decide, { name: 'Ida Partner', keepRemaining: 'yes' }, 'keepRemaining must be true or false'],
      [decide, { name: 'Ida Partner', decisions: 'all' }, 'decisions must be a list'],
      [decide, { name: 'Ida Partner', decisions: [{ id: 'a' }] }, 'decisions[0].decision is required'],
      [decide, { name: 'Ida Partner', decisions: [{ id: 5, decision: 'keep' }] }, 'decisions[0].id must be text'],
      [
        decide,
        { name: 'Ida Partner', decisions: [{ id: 'a', decision: 'keep', note: 5 }] },
        'decisions[0].note must be text',
      ],
    ];
    for (const [send, body, error] of cases) await refused(send(body), error, body);
  });

  it('keeps the words of the form page, and takes answers as the form defines them', async () => {
    const form = await admin.post('/api/forms', {
      name: 'Signed statement',
      require_signature: true,
      fields: [
        { key: 'company', type: 'text', label: 'Company', required: true },
        { key: 'sites', type: 'checkbox', label: 'Sites', options: ['Bern', 'Chur'] },
      ],
    });
    const me = (await admin.get('/api/me')).body;
    const supplier = (await admin.post('/api/records/suppliers', { title: 'Schema Ltd', owner_id: me.id })).body;
    const sent = await admin.post('/api/form-requests', {
      formId: form.body.id,
      recordId: supplier.id,
      recipientName: 'Sam Signer',
      recipientEmail: 'sam@schema.example',
    });
    expect(sent.status).toBe(201);
    const url = `/api/public/forms/${sent.body.url.split('/f/')[1]}`;

    // A draft holds what the form asks for, whatever kind of value that is. The rest is not kept.
    const answers = { company: 'Schema Ltd', sites: ['Bern'], shoe_size: 42 };
    expect((await anon.put(url, { answers, sentBy: 'somebody' })).status).toBe(200);
    expect((await anon.get(url)).body.answers).toEqual({ company: 'Schema Ltd', sites: ['Bern'] });

    const submit = (body: object) => anon.post(`${url}/submit`, body);
    await refused(submit({ answers }), 'Please enter your full name to sign', 'no signature');
    await refused(submit({ answers, signature: { name: '  ', image: '' } }), 'Please enter your full name to sign', '');
    await refused(submit({ answers, signature: { name: 'Sam Signer', image: '' } }), 'Please draw your signature', '');
    const incomplete = await submit({ answers: {}, signature: { name: 'Sam Signer', image: SIGNATURE } });
    expect(incomplete.status).toBe(400);
    expect(incomplete.body.error).toBe('Please check your answers');
    expect(JSON.stringify(incomplete.body.details)).toContain('Company');
    const done = await submit({ answers, signature: { name: ' Sam Signer ', image: SIGNATURE, pen: 'blue' } });
    expect(done.status).toBe(200);
    expect(done.body.seal).toMatch(/^[0-9a-f]{64}$/);
    expect((await anon.get(url)).body.signature.name).toBe('Sam Signer');
  });
});
