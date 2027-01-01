import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { publish, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { one, run } from '../src/db.js';
import { modules } from '../src/modules.js';
import { TEMPLATE_KEYS } from '../src/services/template-key.js';
import { setTemplateSource } from '../src/services/templates.js';

// The library is public and signed. Nothing of it is fetched or changed unless somebody asks for it: these tests count
// the requests that reach the place where it is published.

const bundled = JSON.parse(fs.readFileSync(new URL('../templates.json', import.meta.url), 'utf8'));
const TOTAL = bundled.templates.length + bundled.sets.length;
const pair = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const der = publicKey.export({ type: 'spki', format: 'der' });
  return {
    pem: publicKey.export({ type: 'spki', format: 'pem' }) as string,
    id: crypto.createHash('sha256').update(der).digest('hex').slice(0, 16),
    privateKey,
  };
};
const ours = pair();
const theirs = pair();
const seal = (library: unknown, key = ours) => {
  const catalogue = JSON.stringify(library);
  return {
    format: 1,
    key: key.id,
    signature: crypto.sign(null, Buffer.from(catalogue), key.privateKey).toString('base64'),
    catalogue,
  };
};

/** A small template of our own, so that a change to the real ones breaks no test. */
const plan = (version: number, steps: string, more: Record<string, unknown> = {}) => ({
  id: 'playbook-test',
  register: 'bc_plans',
  version,
  updated: '2027-02-01',
  topic: 'incidents',
  controls: ['A.5.26', 'A.8.5'],
  keywords: { en: ['hacked'], de: ['geknackt'] },
  data: { kind: 'playbook', exercise_frequency: 'yearly' },
  texts: {
    en: {
      title: 'Test playbook',
      description: 'For the tests.',
      data: { activation: 'When it happens at {{org}}.', roles: '- **Lead:** [[name, phone]]', steps },
    },
    de: {
      title: 'Test-Playbook',
      description: 'Für die Tests.',
      data: { activation: 'Wenn es bei {{org}} passiert.', roles: '- **Leitung:** [[Name, Telefon]]', steps },
    },
  },
  ...(version > 1 ? { changes: { en: `Change ${version}`, de: `Änderung ${version}` } } : {}),
  ...more,
});
const STEPS = '1. Lock the account\n2. Call the person\n3. Write it down';
const library = (day: string, ...templates: unknown[]) => ({
  ...bundled,
  published: `${day}T00:00:00.000Z`,
  templates: [...bundled.templates, ...templates],
});

describe('template library', () => {
  let app: FastifyInstance;
  let admin: Client;
  let server: http.Server;
  let online: unknown;
  let asked: http.IncomingMessage[] = [];

  beforeAll(async () => {
    ({ app, admin } = await setup());
    server = http.createServer((req, res) => {
      asked.push(req);
      if (online === 302) return void res.writeHead(302, { location: 'http://127.0.0.1:1/' }).end();
      if (online === 404) return void res.writeHead(404).end('no');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(typeof online === 'string' ? online : JSON.stringify(online));
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    setTemplateSource({
      address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/catalogue.json`,
      keys: [ours.pem],
    });
    await admin.put('/api/admin/settings', { general: { orgName: 'Muster AG' } });
  });
  afterEach(() => {
    asked = [];
    run('DELETE FROM template_library');
  });
  afterAll(async () => {
    setTemplateSource(null);
    await new Promise((ok) => server.close(ok));
    await shutdown(app);
  });

  const look = (body: unknown = {}) => admin.post('/api/templates/library', body);
  const load = async (lib: { published: string }) => {
    online = seal(lib);
    const res = await look({ load: true, published: lib.published });
    expect(res.body, JSON.stringify(res.body)).toMatchObject({ loaded: true });
    return res.body;
  };
  const find = async (q: string) =>
    (await admin.get(`/api/templates?q=${encodeURIComponent(q)}`)).body.templates.map((t: any) => t.id);
  const made = async (id = 'playbook-test', body: unknown = { language: 'en' }, as = admin) => {
    const res = await as.post(`/api/templates/${id}/import`, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { record: any; linked: number };
  };
  const at = (rec: { module: string; id: string }, rest = '') => `/api/records/${rec.module}/${rec.id}/template${rest}`;

  describe('of the release', () => {
    it('has every template in a form this version can hold, in both languages', async () => {
      const { body } = await admin.get('/api/templates');
      expect(body).toMatchObject({ source: 'release', loadedAt: null, leftOut: 0, total: TOTAL });
      expect(body.templates).toHaveLength(TOTAL);
      expect(asked).toEqual([]);
      for (const t of bundled.templates)
        for (const language of ['en', 'de'])
          expect((await admin.post(`/api/templates/${t.id}/import`, { language })).status, `${t.id} ${language}`).toBe(
            201,
          );
      // Every control a template names is one of Annex A, which each installation has.
      const known = new Set(
        (await admin.get('/api/records/controls?limit=200')).body.items.map((c: any) => c.data.control_id),
      );
      expect(bundled.templates.flatMap((t: any) => t.controls).filter((c: string) => !known.has(c))).toEqual([]);
    });

    it('is found by words in German and English, without regard to case, accents and order', async () => {
      expect((await find('ransomware'))[0]).toBe('playbook-ransomware');
      expect((await find('Lösegeld'))[0]).toBe('playbook-ransomware');
      expect((await find('loesegeld'))[0]).toBe('playbook-ransomware');
      expect((await find('leaked account'))[0]).toBe('playbook-compromised-account');
      expect((await find('KONTO kompromittiertes'))[0]).toBe('playbook-compromised-account');
      const about = bundled.templates.filter((t: any) => t.controls.includes('A.5.34')).map((t: any) => t.id);
      expect(about).toContain('playbook-data-breach');
      expect(await find('5.34')).toEqual(expect.arrayContaining(about));
      expect((await find('A.5.34')).slice(0, about.length).sort()).toEqual(about.sort());
      expect(await find('ransomware zebra')).toEqual([]);
      // Short words are not looked for inside of others: "Risiken", "Standard".
      expect((await find('KI'))[0]).toBe('policy-ai');
      expect(await find('NDA')).toEqual(['policy-confidentiality-agreement']);
      expect((await find('homeoff'))[0]).toBe('policy-remote-work');
      const { body } = await admin.get('/api/templates?q=backup&register=policies&topic=operations');
      expect(body.templates[0].id).toBe('policy-backup');
      expect(new Set(body.templates.map((t: any) => `${t.register} ${t.topic}`))).toEqual(
        new Set(['policies operations']),
      );
      expect(body.total).toBe(TOTAL);
    });
  });

  describe('a newer one', () => {
    it('is fetched only on request, shown first, and loaded only as it was shown', async () => {
      const next = library('2027-03-01', plan(1, STEPS));
      online = seal(next);
      const seen = await look();
      expect(seen.status).toBe(200);
      expect(seen.body).toMatchObject({
        newer: true,
        loaded: false,
        published: next.published,
        added: [{ id: 'playbook-test', title: { en: 'Test playbook' }, version: 1 }],
        changed: [],
        removed: [],
      });
      expect((await admin.get('/api/templates')).body.source).toBe('release');

      // Another one was published between looking and loading.
      online = seal(library('2027-03-02', plan(1, STEPS)));
      expect((await look({ load: true, published: next.published })).status).toBe(409);
      expect((await look({ load: true })).status).toBe(409);
      expect((await admin.get('/api/templates')).body.source).toBe('release');

      await load(next);
      expect((await admin.get('/api/templates')).body).toMatchObject({ source: 'online', published: next.published });
      expect(await find('geknackt')).toEqual(['playbook-test']);
      expect(one("SELECT summary FROM audit_log WHERE action = 'template-library.loaded'")).toEqual({
        summary: 'Template library of 2027-03-01 loaded from GitHub',
      });

      // The same one again is nothing new.
      expect((await look()).body).toMatchObject({ newer: false, added: [], changed: [], removed: [] });
      expect((await look({ load: true, published: next.published })).body.loaded).toBe(false);
    });

    it('sends nothing about the organisation', async () => {
      online = seal(library('2027-03-01'));
      await look();
      expect(asked).toHaveLength(1);
      expect(asked[0].method).toBe('GET');
      expect(asked[0].url).toBe('/v1/catalogue.json');
      const said = JSON.stringify(asked[0].headers);
      for (const word of ['Muster', 'admin', 'cookie', 'referer', 'tellwerk']) expect(said).not.toContain(word);
    });

    it('names what is changed and what is gone', async () => {
      await load(library('2027-03-01', plan(1, STEPS), plan(1, STEPS, { id: 'playbook-gone' })));
      online = seal(library('2027-04-01', plan(3, `${STEPS}\n4. New`)));
      expect((await look()).body).toMatchObject({
        added: [],
        changed: [{ id: 'playbook-test', from: 1, version: 3, changes: { en: 'Change 3', de: 'Änderung 3' } }],
        removed: [{ id: 'playbook-gone' }],
      });
    });

    it('comes from a file too, where there is no internet', async () => {
      const next = library('2027-03-01', plan(1, STEPS));
      const file = JSON.stringify(seal(next));
      expect((await look({ file })).body).toMatchObject({ newer: true, loaded: false });
      expect((await look({ file, load: true, published: next.published })).body.loaded).toBe(true);
      expect((await admin.get('/api/templates')).body.source).toBe('file');
      expect(asked).toEqual([]);
      const old = JSON.stringify(seal(library('2027-02-01')));
      expect(await look({ file: old })).toMatchObject({ status: 409, body: { error: /older/ } });
    });

    it('gives way to the one of a later release', async () => {
      await load(library('2027-03-01', plan(1, STEPS)));
      run("UPDATE template_library SET published = '2020-01-01T00:00:00.000Z'");
      expect((await admin.get('/api/templates')).body.source).toBe('release');
    });

    it('is refused unless a known key signed it exactly as it is', async () => {
      const next = library('2027-03-01');
      const good = seal(next);
      const refused = async (sealed: unknown, error: RegExp, status = 400) => {
        online = sealed;
        for (const body of [{}, { load: true, published: next.published }])
          expect(await look(body)).toMatchObject({ status, body: { error: expect.stringMatching(error) } });
        expect(one('SELECT 1 FROM template_library')).toBeUndefined();
      };
      await refused(seal(next, theirs), /does not know/);
      await refused({ ...seal(next, theirs), key: ours.id }, /signature/);
      await refused({ ...good, catalogue: good.catalogue.replace('Ransomware', 'Ransomwares') }, /signature/);
      await refused({ ...good, signature: '' }, /signature/);
      await refused(next, /not a signed/);
      await refused('<html>', /not a template library/);
      await refused('null', /not a signed/);
      await refused({ ...good, format: 2 }, /newer version/);
      await refused(seal({ ...next, format: 2 }), /newer version/);
      await refused(seal({ ...next, templates: [{ id: 'x' }] }), /damaged/);
      await refused(404, /error \(404\)/, 502);
      await refused(302, /redirect/, 502);
    });

    it('has a public key of the right kind built in', () => {
      const built = TEMPLATE_KEYS.map((pem) => crypto.createPublicKey(pem));
      expect(built.length).toBeGreaterThan(0);
      for (const k of built) expect(k).toMatchObject({ type: 'public', asymmetricKeyType: 'ed25519' });
    });

    it('cannot be loaded while this version knows no key', async () => {
      const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/catalogue.json`;
      setTemplateSource({ address, keys: [] });
      expect((await admin.get('/api/templates')).body.renewable).toBe(false);
      expect((await look()).status).toBe(409);
      setTemplateSource({ address, keys: [ours.pem] });
      expect(asked).toEqual([]);
    });

    it('leaves out what this version cannot hold', async () => {
      await load(
        library(
          '2027-03-01',
          plan(1, STEPS),
          plan(1, STEPS, { id: 'other-register', register: 'runbooks' }),
          plan(1, STEPS, { id: 'not-controlled', register: 'risks' }),
          plan(1, STEPS, { id: 'other-kind', data: { kind: 'runbook' } }),
          plan(1, STEPS, { id: 'other-field', data: { kind: 'playbook', colour: 'red' } }),
          plan(1, STEPS, { id: 'computed-field', data: { kind: 'playbook', next_exercise: '2027-01-01' } }),
        ),
      );
      const { body } = await admin.get('/api/templates');
      expect(body).toMatchObject({ leftOut: 5, total: TOTAL + 1 });
      expect((await admin.get('/api/templates/other-kind')).status).toBe(404);
      expect((await admin.post('/api/templates/other-kind/import', { language: 'en' })).status).toBe(404);
    });
  });

  describe('a record from a template', () => {
    it('is a draft of the person, with the name of the organisation and links to the controls', async () => {
      await load(library('2027-03-01', plan(1, STEPS)));
      const { record, linked } = await made('playbook-test', { language: 'de', title: '  Mein Playbook ' });
      expect(record).toMatchObject({ module: 'bc_plans', title: 'Mein Playbook', status: 'draft' });
      expect(record.owner.name).toBeTruthy();
      expect(record.data).toMatchObject({
        kind: 'playbook',
        exercise_frequency: 'yearly',
        activation: 'Wenn es bei Muster AG passiert.',
        steps: STEPS,
      });
      expect(linked).toBe(2);
      const { links } = (await admin.get(`/api/records/bc_plans/${record.id}`)).body;
      expect(links.map((l: any) => l.record.module)).toEqual(['controls', 'controls']);
      expect((await admin.get(at(record))).body).toMatchObject({
        id: 'playbook-test',
        title: 'Test-Playbook',
        version: 1,
        language: 'de',
        open: ['Name, Telefon'],
        newer: null,
      });
      const t = (await admin.get('/api/templates?q=geknackt')).body.templates[0];
      expect(t.records).toEqual([{ id: record.id, ref: record.ref, title: 'Mein Playbook', version: 1 }]);
      const detail = (await admin.get('/api/templates/playbook-test')).body;
      expect(detail.texts.en.activation).toBe('When it happens at Muster AG.');
    });

    it('asks for the name while the settings have none', async () => {
      await admin.put('/api/admin/settings', { general: { orgName: '' } });
      await load(library('2027-03-01', plan(1, STEPS)));
      const { record } = await made();
      await admin.put('/api/admin/settings', { general: { orgName: 'Muster AG' } });
      expect(record.data.activation).toBe('When it happens at [[name of the organisation]].');
    });

    it('goes to review only when everything is filled in', async () => {
      await load(library('2027-03-01', plan(1, STEPS)));
      const { record } = await made();
      const submit = () => admin.post(`/api/records/bc_plans/${record.id}/document/submit`, {});
      expect(await submit()).toMatchObject({ status: 409, body: { error: expect.stringContaining('name, phone') } });
      await admin.patch(`/api/records/bc_plans/${record.id}`, { data: { roles: '- **Lead:** Anna' } });
      expect((await submit()).status).toBe(200);
      // Double brackets in any other document are its own business.
      const other = await admin.post('/api/records/bc_plans', { title: 'x', data: { kind: 'bcp', steps: '[[y]]' } });
      expect((await admin.get(at(other.body))).body).toBeNull();
      expect((await admin.post(`/api/records/bc_plans/${other.body.id}/document/submit`, {})).status).toBe(200);
    });
  });

  describe('a newer version of a template', () => {
    const v2 = '1. Lock the account\n2. End all sessions\n3. Call the person\n4. Write it down';
    const both = async () => {
      await load(library('2027-03-01', plan(1, STEPS)));
      const { record } = await made();
      return record;
    };

    it('changes nothing in a record until somebody takes it over, and then only what they chose', async () => {
      const record = await both();
      const mine = {
        roles: '- **Lead:** Anna, 079 000 00 00',
        steps: STEPS.replace('Write it down', 'Write it down in Stellwerk'),
      };
      await admin.patch(`/api/records/bc_plans/${record.id}`, { data: mine });
      await load(
        library(
          '2027-04-01',
          plan(2, v2, {
            texts: {
              ...plan(2, v2).texts,
              en: {
                title: 'Test playbook',
                description: '',
                data: {
                  activation: 'On a suspicion at {{org}} already.',
                  roles: '- **Lead, IT on call:** [[name, phone]]',
                  steps: v2,
                },
              },
            },
          }),
        ),
      );
      const before = (await admin.get(`/api/records/bc_plans/${record.id}`)).body;
      expect(before.data).toMatchObject(mine);
      expect(before.data.activation).toBe('When it happens at Muster AG.');
      expect((await admin.get(at(record))).body.newer).toEqual({
        version: 2,
        updated: '2027-02-01',
        changes: 'Change 2',
        skipped: false,
      });

      const update = (await admin.get(at(record, '/update'))).body;
      expect(update).toMatchObject({ from: 1, to: 2, changes: 'Change 2' });
      const by = Object.fromEntries(update.fields.map((f: any) => [f.key, f]));
      expect(Object.keys(by)).toEqual(['activation', 'roles', 'steps']);
      expect(by.activation).toMatchObject({
        theirs: 'On a suspicion at Muster AG already.',
        merged: null,
        suggestion: 'theirs',
      });
      expect(by.roles).toMatchObject({ merged: null, suggestion: 'mine', conflicts: [{ mine: mine.roles }] });
      expect(by.steps).toMatchObject({
        merged: v2.replace('Write it down', 'Write it down in Stellwerk'),
        suggestion: 'merged',
        conflicts: [],
      });

      const take = { activation: 'mine', steps: 'merged' };
      const res = await admin.post(at(record, '/update'), {
        version: 2,
        recordVersion: update.recordVersion,
        take,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data).toMatchObject({
        activation: 'When it happens at Muster AG.',
        roles: mine.roles,
        steps: v2.replace('Write it down', 'Write it down in Stellwerk'),
      });
      expect((await admin.get(at(record))).body).toMatchObject({ version: 2, newer: null });
      // Everything was decided: the same version is not offered again.
      expect((await admin.get(at(record, '/update'))).status).toBe(409);
    });

    it('is refused when the record or the template is no longer what was compared', async () => {
      const record = await both();
      await load(library('2027-04-01', plan(2, v2)));
      const { recordVersion } = (await admin.get(at(record, '/update'))).body;
      const send = (body: unknown) => admin.post(at(record, '/update'), body);
      expect((await send({ version: 3, recordVersion })).status).toBe(409);
      expect((await send({ version: 2, recordVersion, take: { steps: 'merged' } })).status).toBe(400);
      expect((await send({ version: 2, recordVersion, take: { steps: 'all' } })).status).toBe(400);
      await admin.patch(`/api/records/bc_plans/${record.id}`, { data: { scope: 'Everything' } });
      expect((await send({ version: 2, recordVersion })).status).toBe(409);
      expect((await admin.get(at(record))).body.version).toBe(1);
    });

    it('can be skipped, and the one after it is offered again', async () => {
      const record = await both();
      await load(library('2027-04-01', plan(2, v2)));
      const skip = (version: number | null) => admin.post(at(record, '/skip'), { version });
      expect((await skip(5)).status).toBe(409);
      expect((await skip(2)).body).toMatchObject({ version: 1, newer: { version: 2, skipped: true } });
      expect((await skip(null)).body.newer.skipped).toBe(false);
      await skip(2);
      await load(library('2027-05-01', plan(3, `${v2}\n5. Learn from it`)));
      expect((await admin.get(at(record))).body.newer).toMatchObject({ version: 3, skipped: false });
      expect((await admin.get(at(record, '/update'))).body).toMatchObject({ from: 1, to: 3 });
    });

    it('needs a revision once the document is approved, and a discarded revision takes it back', async () => {
      const record = await both();
      await admin.patch(`/api/records/bc_plans/${record.id}`, { data: { roles: '- **Lead:** Anna' } });
      await publish(admin, 'bc_plans', record.id, { version: '1.0' });
      await load(library('2027-04-01', plan(2, v2)));
      const compare = async () => (await admin.get(at(record, '/update'))).body;
      const take = async () =>
        admin.post(at(record, '/update'), { version: 2, recordVersion: (await compare()).recordVersion });
      expect(await take()).toMatchObject({ status: 409, body: { error: /revision/ } });

      await admin.post(`/api/records/bc_plans/${record.id}/document/revise`, {});
      expect((await take()).body.data.steps).toBe(v2);
      expect((await admin.get(at(record))).body.version).toBe(2);
      await admin.post(`/api/records/bc_plans/${record.id}/document/discard`, {});
      expect((await admin.get(`/api/records/bc_plans/${record.id}`)).body.data.steps).toBe(STEPS);
      expect((await admin.get(at(record))).body).toMatchObject({ version: 1, newer: { version: 2 } });

      // Approved with it, a later revision that is discarded goes back to this state and no further.
      await admin.post(`/api/records/bc_plans/${record.id}/document/revise`, {});
      await take();
      await publish(admin, 'bc_plans', record.id, { version: '2.0' });
      await admin.post(`/api/records/bc_plans/${record.id}/document/revise`, {});
      await admin.post(`/api/records/bc_plans/${record.id}/document/discard`, {});
      expect((await admin.get(at(record))).body).toMatchObject({ version: 2, newer: null });
    });

    it('does not call every line changed when the organisation got another name', async () => {
      const record = await both();
      await admin.put('/api/admin/settings', { general: { orgName: 'Neue AG' } });
      await load(library('2027-04-01', plan(2, `${v2}\n5. Inform {{org}}`)));
      const { fields } = (await admin.get(at(record, '/update'))).body;
      await admin.put('/api/admin/settings', { general: { orgName: 'Muster AG' } });
      expect(fields.map((f: any) => f.key)).toEqual(['steps']);
      expect(fields[0].theirs).toContain('5. Inform Neue AG');
    });

    it('is no longer there when the template was taken out of the library', async () => {
      const record = await both();
      await load(library('2027-04-01'));
      expect((await admin.get(at(record))).body).toMatchObject({ id: 'playbook-test', title: null, newer: null });
    });
  });

  describe('a set of entries', () => {
    const threats = bundled.sets.find((s: any) => s.id === 'set-elementary-threats');
    const inRegister = async (c = admin) => (await c.get('/api/records/threats?limit=500')).body.items as any[];
    const add = (body: object, id = threats.id, c = admin) => c.post(`/api/templates/${id}/entries`, body);

    it('of the release fits its register in both languages, and adds only what is missing', async () => {
      expect(await inRegister()).toEqual([]);
      for (const s of bundled.sets)
        for (const language of ['en', 'de']) {
          // The second time everything is there, in the other language.
          const expected =
            language === 'en' ? { created: s.entries.length, skipped: 0 } : { created: 0, skipped: s.entries.length };
          expect((await add({ language }, s.id)).body, `${s.id} ${language}`).toEqual(expected);
        }
      expect(await inRegister()).toHaveLength(
        bundled.sets.filter((s: any) => s.register === 'threats').flatMap((s: any) => s.entries).length,
      );
      const summary = (await admin.get('/api/templates?register=threats')).body.templates;
      expect(summary.map((s: any) => s.entries.total === s.entries.there)).toEqual([true, true]);
      await admin.post('/api/records/threats/bulk', { ids: (await inRegister()).map((r) => r.id), delete: true });
      expect(await inRegister()).toEqual([]);
    });

    it('adds the chosen entries in the chosen language, with what is the same in both', async () => {
      const before = (await admin.get(`/api/templates/${threats.id}`)).body;
      expect(before).toMatchObject({ entries: { total: threats.entries.length, there: 0 }, register: 'threats' });
      expect((await add({ language: 'de', entries: ['G 0.1', 'G 0.39'] })).body).toEqual({ created: 2, skipped: 0 });
      const [fire, malware] = (await inRegister()).sort((a, b) => a.data.code.localeCompare(b.data.code));
      expect(fire).toMatchObject({ title: 'Feuer', status: 'active', owner_id: null });
      expect(fire.data).toMatchObject({
        kind: 'threat',
        source: 'bsi',
        affects_a: true,
        typical_controls: '7.5, 7.8, 7.11, 8.13, 8.14',
      });
      expect(malware.data.code).toBe('G 0.39');
      const after = (await admin.get(`/api/templates/${threats.id}`)).body;
      expect(after.entries.there).toBe(2);
      expect(after.list.find((e: any) => e.key === 'G 0.1').there).toEqual({ id: fire.id, ref: fire.ref });

      // One that was renamed is known by its code, and one without a code by its title.
      await admin.patch(`/api/records/threats/${fire.id}`, { title: 'Brand im Serverraum' });
      expect((await add({ language: 'en', entries: ['G 0.1'] })).body).toEqual({ created: 0, skipped: 1 });
      await admin.post('/api/records/interested_parties', { title: 'kundinnen und Kunden', data: {} });
      const parties = (await admin.get('/api/templates/set-interested-parties')).body;
      expect(parties.list.filter((e: any) => e.there).map((e: any) => e.key)).toContain('customers');
    });

    it('refuses what is not in it, and adds nothing then', async () => {
      const count = (await inRegister()).length;
      expect((await add({ language: 'en', entries: ['G 0.2', 'G 9'] })).body.error).toMatch(/G 9 is not in this set/);
      expect((await add({ language: 'en', entries: [] })).status).toBe(400);
      expect((await add({ language: 'fr' })).status).toBe(400);
      expect((await add({ language: 'en' }, 'playbook-ransomware')).status).toBe(404);
      expect((await admin.post(`/api/templates/${threats.id}/import`, { language: 'en' })).status).toBe(404);
      expect(await inRegister()).toHaveLength(count);
    });

    it('needs the permission to add to the register, and says nothing about records one may not see', async () => {
      await admin.post('/api/admin/roles', { name: 'Threat reader', permissions: ['threats.read'] });
      await admin.post('/api/admin/roles', { name: 'Threat adder', permissions: ['threats.create'] });
      const reader = (await userWithRole(app, admin, 'Threat reader')).client;
      const adder = (await userWithRole(app, admin, 'Threat adder')).client;
      const seen = (await reader.get('/api/templates')).body;
      expect(new Set(seen.templates.map((t: any) => t.register))).toEqual(new Set(['threats']));
      expect((await add({ language: 'en', entries: ['G 0.2'] }, threats.id, reader)).status).toBe(403);
      expect((await reader.get('/api/templates/set-objectives')).status).toBe(404);
      expect((await reader.get(`/api/templates/${threats.id}`)).body.entries.there).toBeGreaterThan(0);
      expect((await adder.get(`/api/templates/${threats.id}`)).body.entries.there).toBe(0);
    });

    it('is found by its words, named when a newer library changes it, and left out when it does not fit', async () => {
      expect((await find('Gefährdungen'))[0]).toBe(threats.id);
      expect(await find('Feuer BSI')).toContain(threats.id);
      const sets = bundled.sets
        .filter((s: any) => s.id !== 'set-objectives')
        .map((s: any) =>
          s.id === threats.id ? { ...s, version: 2, changes: { en: 'One more', de: 'Eine mehr' } } : s,
        );
      const entry = { key: 'x', data: {}, texts: { en: { title: 'X', data: {} }, de: { title: 'X', data: {} } } };
      const one = (id: string, register: string, more = {}) => ({
        ...threats,
        id,
        register,
        entries: [{ ...entry, ...more }],
      });
      const change = await load({
        ...library('2027-05-01'),
        sets: [
          ...sets,
          one('set-of-documents', 'policies'),
          one('set-of-another-field', 'threats', { data: { kind: 'threat', colour: 'red' } }),
          one('set-of-another-kind', 'threats', { data: { kind: 'hazard' } }),
        ],
      });
      expect(change.changed).toMatchObject([{ id: threats.id, from: 1, version: 2 }]);
      expect(change.removed.map((x: any) => x.id)).toEqual(['set-objectives']);
      expect((await admin.get('/api/templates')).body).toMatchObject({ leftOut: 3, total: TOTAL - 1 });
    });
  });

  it('follows the permissions of the registers', async () => {
    await load(library('2027-03-01', plan(1, STEPS)));
    const { record } = await made();
    await load(library('2027-04-01', plan(2, `${STEPS}\n4. New`)));
    const roles = (await admin.get('/api/admin/roles')).body as any[];
    const role = async (name: string, permissions: string[]) => {
      if (!roles.some((r) => r.name === name)) await admin.post('/api/admin/roles', { name, permissions });
      return (await userWithRole(app, admin, name)).client;
    };
    const reader = await role('Plan reader', ['bc_plans.read']);
    const list = (await reader.get('/api/templates')).body;
    expect(new Set(list.templates.map((t: any) => t.register))).toEqual(new Set(['bc_plans']));
    expect((await reader.get('/api/templates/policy-backup')).status).toBe(404);
    expect((await reader.post('/api/templates/playbook-test/import', { language: 'en' })).status).toBe(403);
    expect((await reader.post('/api/templates/library', {})).status).toBe(403);
    const { recordVersion } = (await reader.get(at(record, '/update'))).body;
    expect((await reader.post(at(record, '/update'), { version: 2, recordVersion })).status).toBe(403);
    expect((await reader.post(at(record, '/skip'), { version: 2 })).status).toBe(403);

    // Somebody who may create but not change or read controls gets the record without the links.
    const writer = await role('Plan writer', ['bc_plans.read', 'bc_plans.create']);
    const own = await made('playbook-test', { language: 'en' }, writer);
    expect(own.linked).toBe(0);

    // Who may only add records finds the templates, and of the records only their own.
    const adder = await role('Plan adder', ['bc_plans.create']);
    const added = await made('playbook-test', { language: 'en' }, adder);
    const mine = (await adder.get('/api/templates?q=geknackt')).body.templates[0].records;
    expect(mine.map((r: any) => r.id)).toEqual([added.record.id]);
    expect((await adder.get(at(added.record))).body.id).toBe('playbook-test');
    expect((await adder.get(at(record))).status).toBe(404);

    // A restricted record is not named to somebody who may not see it.
    const groups = await admin.post('/api/admin/groups', { name: 'Crisis team' });
    await admin.patch(`/api/records/bc_plans/${record.id}`, { restricted_to: [groups.body.id] });
    const seen = (await reader.get('/api/templates?q=geknackt')).body.templates[0];
    expect(seen.records.map((r: any) => r.id)).not.toContain(record.id);
    expect((await reader.get(at(record))).status).toBe(404);

    const nobody = await role('Nothing to do with it', ['risks.read']);
    expect((await nobody.get('/api/templates')).body).toMatchObject({ templates: [], total: 0 });
  });

  it('stays usable when an administrator adds a mandatory field to the register', async () => {
    const mod = modules.find((m) => m.key === 'bc_plans')!;
    mod.fields.push({ key: 'cost_centre', label: { en: 'x', de: 'x' }, type: 'text', required: true });
    try {
      expect((await admin.get('/api/templates')).body.leftOut).toBe(0);
    } finally {
      mod.fields.pop();
    }
  });
});
