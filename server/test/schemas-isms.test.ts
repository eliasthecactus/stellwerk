import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, publish, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { slug } from '../src/services/customize.js';
import { day } from './day.js';
import { noonOf } from '../src/day.js';

// Registers, evidence, frameworks, acknowledgements, KPIs and the assistant say in their schema what they take. A
// value of the wrong kind is refused before anything is read or changed. What a service behind a route says in its
// own words, it goes on saying.
describe('schemas of registers, evidence, frameworks, acknowledgements and KPIs', () => {
  let app: FastifyInstance;
  let admin: Client;
  let staff: { id: string; client: Client };
  let control: { id: string };
  let iso: { id: string; requirements: { id: string; code: string }[] };
  beforeAll(async () => {
    ({ app, admin } = await setup());
    staff = await userWithRole(app, admin, 'Contributor', 'isms.staff@test.example');
    control = (await admin.get('/api/records/controls?pageSize=1')).body.items[0];
    iso = (await admin.get('/api/frameworks/iso27001')).body;
  });
  afterAll(async () => {
    await shutdown(app);
  });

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

  it('asks who it is before it looks at a request, and checks the request before the permission', async () => {
    const nobody = client(app);
    expect((await nobody.post('/api/kpis', { name: 5 })).status).toBe(401);
    expect((await nobody.put(`/api/frameworks/iso27001/requirements/${iso.requirements[0].id}`, {})).status).toBe(401);
    expect((await nobody.get('/api/frameworks/iso27001')).status).toBe(401);
    expect((await nobody.get('/api/kpis')).status).toBe(401);
    // Somebody without the permission learns from a request that is not well formed what the API reference says.
    expect((await staff.client.post('/api/kpis', { name: 5 })).status).toBe(400);
    expect((await staff.client.post('/api/kpis', { name: 'Not mine to make' })).status).toBe(403);
    expect(
      (await staff.client.post('/api/admin/registers', { labelPlural: 'A', label: 'A', prefix: 'AAA' })).status,
    ).toBe(403);
    expect((await admin.get('/api/kpis')).body.map((k: { name: string }) => k.name)).not.toContain('Not mine to make');
  });

  describe('registers and fields', () => {
    const register = (extra: object) => ({ labelPlural: 'Probes', label: 'Probe', prefix: 'PRB', ...extra });
    const create = (body: object) => admin.post('/api/admin/registers', body);
    const keys = async () =>
      (await admin.get('/api/admin/registers')).body.registers.map((r: { key: string }) => r.key);

    it('refuses a register of the wrong kind, and makes none', async () => {
      const before = await keys();
      await each(create, [
        [{}, 'labelPlural is required'],
        [{ labelPlural: 'Probes' }, 'label is required'],
        [{ labelPlural: 'Probes', label: 'Probe' }, 'prefix is required'],
        [register({ labelPlural: 5 }), 'labelPlural must be text or an object'],
        [register({ labelPlural: { en: 'Probes', de: 5 } }), 'labelPlural.de must be text'],
        [register({ label: ['Probe'] }), 'label must be text or an object'],
        [register({ prefix: 5 }), 'prefix must be text'],
        [register({ key: 5 }), 'key must be text'],
        [register({ description: 5 }), 'description must be text or an object'],
        [register({ icon: 5 }), 'icon must be text'],
        [register({ area: ['more'] }), 'area must be text'],
        [register({ statuses: 'Open, Closed' }), 'statuses must be a list'],
        [register({ statuses: null }), 'statuses must be a list'],
        [register({ statuses: [5] }), 'statuses[0] must be text or an object'],
        [register({ statuses: [{ color: 'blue' }] }), 'statuses[0].label is required'],
        [register({ statuses: [{ label: 'Open', closed: 'no' }] }), 'statuses[0].closed must be true or false'],
        [register({ statuses: ['Open', { label: 'Done', value: 5 }] }), 'statuses[1].value must be text'],
        [register({ fields: 'Name' }), 'fields must be a list'],
        [register({ fields: ['Name'] }), 'fields[0] must be an object'],
        [register({ fields: [{ type: 'text' }] }), 'fields[0].label is required'],
        [register({ fields: [{ label: 'Name' }] }), 'fields[0].type is required'],
        [register({ fields: [{ label: 'Name', type: 5 }] }), 'fields[0].type must be text'],
        [
          register({ fields: [{ label: 'Name', type: 'text', required: 'yes' }] }),
          'fields[0].required must be true or false',
        ],
        [register({ fields: [{ label: 'Name', type: 'text', list: 1 }] }), 'fields[0].list must be true or false'],
        [register({ fields: [{ label: 'Name', type: 'text', help: 5 }] }), 'fields[0].help must be text or an object'],
        [
          register({ fields: [{ label: 'Kind', type: 'select', options: 'a, b' }] }),
          'fields[0].options must be a list',
        ],
        [
          register({ fields: [{ label: 'Kind', type: 'select', options: [5] }] }),
          'fields[0].options[0] must be text or an object',
        ],
        [register({ roles: 'everybody' }), 'roles must be an object'],
        [register({ roles: { full: 'everybody' } }), 'roles.full must be a list'],
        [register({ roles: { read: [5] } }), 'roles.read[0] must be text'],
      ]);
      expect(await keys()).toEqual(before);
    });

    it('takes a name as one text or in both languages, and an option as its label or as an object', async () => {
      const reg = await made(
        create({
          labelPlural: 'Waivers',
          label: { en: 'Waiver', de: 'Verzicht' },
          prefix: 'wvr',
          description: null,
          statuses: [
            'Asked',
            { label: { en: 'Granted', de: 'Erteilt' }, color: 'green' },
            { label: 'Over', closed: true },
          ],
          fields: [
            { label: 'Reason', type: 'textarea', required: true, help: 'Why it is needed', section: null },
            {
              label: { en: 'Kind', de: 'Art' },
              type: 'select',
              list: true,
              options: ['Once', { label: 'Standing', value: 'always' }],
            },
          ],
          roles: null,
          // What the page sends along and the route does not read.
          full: [],
          read: [],
        }),
      );
      expect(reg).toMatchObject({
        key: 'waivers',
        prefix: 'WVR',
        label: { en: 'Waiver', de: 'Verzicht' },
        labelPlural: { en: 'Waivers', de: 'Waivers' },
        closedStatuses: ['over'],
      });
      expect(reg.statuses.map((s: any) => [s.value, s.label.de, s.color])).toEqual([
        ['asked', 'Asked', undefined],
        ['granted', 'Erteilt', 'green'],
        ['over', 'Over', undefined],
      ]);
      const [reason, kind] = reg.fields.filter((f: any) => f.custom);
      expect(reason).toMatchObject({
        key: 'reason',
        type: 'textarea',
        required: true,
        help: { en: 'Why it is needed' },
      });
      expect(kind).toMatchObject({ key: 'kind', list: true, label: { en: 'Kind', de: 'Art' } });
      expect(kind.options.map((o: any) => o.value)).toEqual(['once', 'always']);
      // Fields may be null where a register is made, and are then none.
      const bare = await made(create({ labelPlural: 'Bare things', label: 'Bare thing', prefix: 'BAR', fields: null }));
      expect(bare.fields.filter((f: any) => f.custom)).toEqual([]);
    });

    it('goes on saying in the words of the service what a schema cannot say', async () => {
      await each(create, [
        [register({ labelPlural: { en: '', de: '  ' } }), 'Name (plural) is required'],
        [register({ label: '' }), 'Name (singular) is required'],
        [register({ prefix: 'P' }), 'The prefix for references must be 2 to 5 letters'],
        [register({ statuses: [{ label: 'Done', closed: true }] }), 'At least one status must count as open'],
        [register({ statuses: [{ label: { en: '' } }] }), 'Statuses: option label is required'],
        [
          register({ fields: [{ label: 'Name', type: 'colour' }] }),
          expect.stringMatching(/^Name: type must be one of text, /) as any,
        ],
        [register({ fields: [{ label: 'Kind', type: 'select', options: [] }] }), 'Kind needs at least one option'],
        [register({ roles: { full: ['no-such-role'] } }), 'roles contains an unknown role'],
      ]);
      const builtin = (body: object) => admin.patch('/api/admin/registers/risks', body);
      await refused(
        builtin({ label: 'Dangers' }),
        'Only the additional fields of a built-in register can be changed',
        '',
      );
      expect((await admin.patch('/api/admin/registers/nothing', {})).status).toBe(404);
      expect((await admin.del('/api/admin/registers/nothing')).status).toBe(404);
    });

    it('keeps the statuses of a register when a change names them as something that is no list', async () => {
      const reg = await made(
        create({
          labelPlural: 'Stages',
          label: 'Stage',
          prefix: 'STG',
          statuses: ['New', 'Doing', { label: 'Done', closed: true }],
        }),
      );
      const change = (body: object) => admin.patch(`/api/admin/registers/${reg.key}`, body);
      // Before, each of these put Open and Closed in the place of the three.
      await each(change, [
        [{ statuses: 'New, Doing, Done' }, 'statuses must be a list'],
        [{ statuses: null }, 'statuses must be a list'],
        [{ statuses: { 0: 'New' } }, 'statuses must be a list'],
        [{ fields: null }, 'fields must be a list'],
        [{ label: null }, 'label must be text or an object'],
        [{ icon: 5 }, 'icon must be text'],
      ]);
      const now = (await admin.get('/api/admin/registers')).body.registers.find((r: any) => r.key === reg.key);
      expect(now.statuses.map((s: any) => s.value)).toEqual(['new', 'doing', 'done']);
      const renamed = await made(
        change({ labelPlural: { en: 'Steps', de: 'Schritte' }, description: 'Where it stands' }),
        200,
      );
      expect(renamed).toMatchObject({
        labelPlural: { en: 'Steps', de: 'Schritte' },
        description: { en: 'Where it stands' },
      });
    });
  });

  it('makes the key of a register or a field from its name, whatever stands around the name', () => {
    const cases: [string, string, number?][] = [
      ['Waivers', 'waivers'],
      ['  Waivers & Exceptions!  ', 'waivers_exceptions'],
      ['__Waivers__', 'waivers'],
      ['Ausnahmen für Gäste (Straße)', 'ausnahmen_fur_gaste_strasse'],
      ['---', ''],
      ['', ''],
      // Cut at the length, and no underscore left at the cut.
      ['Risk of data loss', 'risk_of', 8],
      ['a b', 'a', 2],
      [`${'_'.repeat(50_000)}Long${' _'.repeat(50_000)}`, 'long'],
    ];
    for (const [name, key, max] of cases) expect(slug(name, max), JSON.stringify(name.slice(0, 40))).toBe(key);
  });

  describe('registers, as the page sends them back', () => {
    it('takes every register as the server gave it out, and changes nothing by that', async () => {
      const list = async () => (await admin.get('/api/admin/registers')).body.registers;
      // A field of every kind a register can have, so that all of them make the way there and back.
      const own = await made(
        admin.post('/api/admin/registers', {
          labelPlural: { en: 'Dispensations', de: 'Dispense' },
          label: { en: 'Dispensation', de: 'Dispens' },
          prefix: 'DSP',
          description: { en: 'What was let through', de: 'Was durchgelassen wurde' },
          statuses: [
            { label: 'Asked', color: 'amber' },
            { label: 'Over', color: 'gray', closed: true },
          ],
          fields: [
            { label: 'Reason', type: 'markdown', required: true, help: { en: 'Why', de: 'Warum' }, section: 'Details' },
            { label: 'Kind', type: 'select', list: true, options: ['Once', { label: 'Standing', color: 'red' }] },
            { label: 'Until', type: 'date' },
            { label: 'Cost', type: 'number' },
            { label: 'Asked at', type: 'datetime' },
            { label: 'Urgent', type: 'boolean' },
            { label: 'Asked by', type: 'email' },
            { label: 'Where', type: 'url' },
            { label: 'Weight', type: 'rating' },
            { label: 'Note', type: 'textarea' },
          ],
        }),
      );
      // A built-in register gets a field too: the page sends its additional fields back, and nothing else.
      await made(admin.patch('/api/admin/registers/assets', { fields: [{ label: 'Rack', type: 'text' }] }), 200);
      const before = await list();
      expect(before.map((r: any) => r.key)).toEqual(expect.arrayContaining(['assets', 'risks', own.key]));
      for (const r of before) {
        const body = r.custom
          ? {
              label: r.label,
              labelPlural: r.labelPlural,
              description: r.description,
              icon: r.icon,
              area: r.area,
              statuses: r.statuses,
              fields: r.fields,
            }
          : { fields: r.fields };
        const res = await admin.patch(`/api/admin/registers/${r.key}`, body);
        expect(res.status, `${r.key}: ${JSON.stringify(res.body)}`).toBe(200);
      }
      expect(await list()).toEqual(before);
    });
  });

  describe('evidence of a control', () => {
    const record = (body: object) => admin.post(`/api/controls/${control.id}/evidence`, body);
    const count = async () => (await admin.get(`/api/controls/${control.id}/evidence`)).body.evidence.length;

    it('refuses a result of the wrong kind, and records nothing', async () => {
      const before = await count();
      await each(record, [
        [{}, 'result is required'],
        [{ result: 5 }, 'result must be text'],
        [{ result: 'pass', method: 5 }, 'method must be text'],
        [{ result: 'pass', collected_on: 20261224 }, 'collected_on must be text'],
        [{ result: 'pass', collected_on: 'yesterday' }, 'collected_on must be a date (YYYY-MM-DD)'],
        [{ result: 'pass', collected_on: '2026-02-30' }, 'collected_on must be a date (YYYY-MM-DD)'],
        [{ result: 'pass', valid_until: 5 }, 'valid_until must be text'],
        [{ result: 'pass', valid_until: '2027-02-30' }, 'valid_until must be a date (YYYY-MM-DD)'],
        [{ result: 'pass', title: 5 }, 'title must be text'],
        [{ result: 'pass', description: ['Fine'] }, 'description must be text'],
        // Before, a reference that was no object was left away without a word.
        [{ result: 'pass', reference: 'D000000456' }, 'reference must be an object'],
        [{ result: 'pass', reference: {} }, 'reference.source is required'],
        [{ result: 'pass', reference: { source: 'd3' } }, 'reference.kind is required'],
        [{ result: 'pass', reference: { source: 'd3', kind: 'document', lookup: 5 } }, 'reference.lookup must be text'],
        // What the source and the day have to be, the service says.
        [
          { result: 'pass', reference: { source: 'paper', kind: 'document' } },
          'source must be one of d3, topdesk, tenable',
        ],
        [{ result: 'pass', collected_on: '2999-01-01' }, 'collected_on cannot be in the future'],
      ]);
      // What a result and a method can be is said by the register, as for every record.
      const maybe = await record({ result: 'maybe' });
      expect(maybe.status).toBe(400);
      expect(maybe.body.details).toEqual(expect.arrayContaining(['result: must be one of pass, partial, fail']));
      expect(await count()).toBe(before);
      expect((await admin.post('/api/controls/nothing/evidence', { result: 'pass' })).status).toBe(404);
    });

    it('takes empty text and null for a day that is left open', async () => {
      const today = day(0);
      for (const open of ['', null]) {
        const ev = await made(
          record({ result: 'pass', collected_on: open, valid_until: open, title: open, reference: null }),
        );
        expect(ev.data.collected_on, JSON.stringify(open)).toBe(today);
        expect(ev.data.valid_until > today).toBe(true);
        expect(ev.title).toContain(today);
      }
      const named = await made(
        record({ result: 'partial', method: 'sample', title: 'Ten accounts looked at', collected_on: today }),
      );
      expect(named).toMatchObject({ title: 'Ten accounts looked at', data: { result: 'partial', method: 'sample' } });
    });

    it('refuses requirements of the wrong kind for a control', async () => {
      const map = (body: object) => admin.put(`/api/controls/${control.id}/requirements`, body);
      await each(map, [
        [{}, 'requirements is required'],
        [{ requirements: iso.requirements[0].id }, 'requirements must be a list'],
        [{ requirements: [5] }, 'requirements[0] must be text'],
        [{ requirements: ['nothing'] }, 'requirements contains an unknown requirement'],
      ]);
      const mapped = await made(map({ requirements: [iso.requirements[0].id, iso.requirements[0].id] }), 200);
      expect(mapped).toHaveLength(1);
      expect(await made(map({ requirements: [] }), 200)).toEqual([]);
    });
  });

  describe('frameworks', () => {
    const one = [{ code: 'C.1', title: 'Keep a list' }];
    const create = (body: object) => admin.post('/api/frameworks', body);
    const count = async () => (await admin.get('/api/frameworks')).body.length;

    it('refuses a framework of the wrong kind, and makes none', async () => {
      const before = await count();
      await each(create, [
        [{}, 'name is required'],
        [{ name: 'Customer' }, 'requirements is required'],
        [{ name: 5, requirements: one }, 'name must be text'],
        [{ name: 'Customer', version: 2026, requirements: one }, 'version must be text'],
        [{ name: 'Customer', description: { en: 'Theirs' }, requirements: one }, 'description must be text'],
        [{ name: 'Customer', requirements: 'C.1 Keep a list' }, 'requirements must be a list'],
        [{ name: 'Customer', requirements: ['C.1 Keep a list'] }, 'requirements[0] must be an object'],
        [{ name: 'Customer', requirements: [{ code: 'C.1' }] }, 'requirements[0].title is required'],
        // A number is not read as a code: 5.10 would arrive as 5.1.
        [
          { name: 'Customer', requirements: [{ code: 5.1, title: 'Keep a list' }] },
          'requirements[0].code must be text',
        ],
        [
          { name: 'Customer', requirements: [{ code: 'C.1', title: { en: 'Keep a list' } }] },
          'requirements[0].title must be text',
        ],
        [
          { name: 'Customer', requirements: [{ code: 'C.1', title: 'Keep a list', group: 5 }] },
          'requirements[0].group must be text',
        ],
        [{ name: 'Customer', scale: 'no, yes', requirements: one }, 'scale must be a list'],
        [{ name: 'Customer', scale: [0, 1], requirements: one }, 'scale[0] must be text or an object'],
        [{ name: 'Customer', scale: ['No', null], requirements: one }, 'scale[1] must be text or an object'],
        [{ name: 'Customer', scale: [{ de: 'Nein' }, 'Yes'], requirements: one }, 'scale[0].en is required'],
        // What the service says in its own words.
        [{ name: '  ', requirements: one }, 'name is required'],
        [{ name: 'Customer', requirements: [] }, 'requirements needs at least one entry'],
        [
          { name: 'Customer', requirements: [{ code: ' ', title: 'Keep a list' }] },
          'Requirement 1 needs a code and a title',
        ],
        [{ name: 'Customer', requirements: [...one, ...one] }, 'The code "C.1" appears twice'],
      ]);
      expect(await count()).toBe(before);
    });

    it('takes a scale as text or in both languages, and what may be left open as null', async () => {
      const f = await made(
        create({
          name: 'Customer requirements',
          version: null,
          description: null,
          scale: ['No', { en: 'Partly', de: 'Teilweise' }, { en: 'Yes', de: null }],
          requirements: [
            { code: 'C.1', title: 'Keep a list', group: null },
            { code: 'C.2', title: 'Check it', group: 'Checks' },
          ],
        }),
      );
      expect(f.scale.map((s: any) => [s.value, s.label.en, s.label.de])).toEqual([
        [0, 'No', 'No'],
        [1, 'Partly', 'Teilweise'],
        [2, 'Yes', 'Yes'],
      ]);
      expect(f.requirements.map((r: any) => [r.code, r.group])).toEqual([
        ['C.1', ''],
        ['C.2', 'Checks'],
      ]);

      const change = (body: object) => admin.patch(`/api/frameworks/${f.id}`, body);
      await each(change, [
        [{ defaultTarget: '2' }, 'defaultTarget must be a number'],
        [{ defaultTarget: 9 }, 'defaultTarget must be a number between 0 and 2 or null'],
        // Before, a name that was no text was left as it was, without a word.
        [{ name: 5 }, 'name must be text'],
        [{ version: 2 }, 'version must be text'],
      ]);
      expect(
        await made(change({ defaultTarget: 2, name: 'Customer requirements 2027', version: '2027' }), 200),
      ).toMatchObject({
        name: 'Customer requirements 2027',
        version: '2027',
      });
      expect((await made(change({ defaultTarget: null, name: null }), 200)).name).toBe('Customer requirements 2027');

      const rate = (body: object) => admin.put(`/api/frameworks/${f.id}/requirements/C.1`, body);
      await each(rate, [
        [{ maturity: '1' }, 'maturity must be a number'],
        [{ maturity: 1.5 }, 'maturity must be one of 0, 1, 2 or null'],
        [{ target: 'high' }, 'target must be a number'],
        [{ target: 9 }, 'target must be a number between 0 and 2 or null'],
        // Before, "no" counted as applicable and null as not.
        [{ applicable: 'no' }, 'applicable must be true or false'],
        [{ applicable: null }, 'applicable must be true or false'],
        [{ note: { text: 'Later' } }, 'note must be text'],
      ]);
      expect(await made(rate({ maturity: 1, target: 2, applicable: false, note: 'Not ours' }), 200)).toMatchObject({
        maturity: 1,
        target: 2,
        applicable: false,
        note: 'Not ours',
      });
      expect(await made(rate({ maturity: null, target: null, applicable: true, note: null }), 200)).toMatchObject({
        maturity: null,
        target: null,
        applicable: true,
        note: '',
      });

      const cover = (body: object) => admin.put(`/api/frameworks/${f.id}/requirements/C.1/controls`, body);
      await each(cover, [
        [{}, 'controls is required'],
        [{ controls: control.id }, 'controls must be a list'],
        [{ controls: [5] }, 'controls[0] must be text'],
        [{ controls: ['nothing'] }, 'controls contains an unknown control'],
      ]);
      expect((await made(cover({ controls: [control.id] }), 200)).controls).toHaveLength(1);

      const freeze = (body: object) => admin.post(`/api/frameworks/${f.id}/snapshots`, body);
      await each(freeze, [
        [{ label: 4 }, 'label must be text'],
        [{ label: { en: 'Q4' } }, 'label must be text'],
      ]);
      await made(freeze({ label: 'Q4' }));
      const frozen = await made(freeze({ label: null }));
      expect(frozen.snapshots.map((s: any) => s.label)).toEqual(['Q4', '']);

      const carry = (body: object) => admin.post(`/api/frameworks/${f.id}/carry-over`, body);
      await each(carry, [
        [{}, 'from is required'],
        [{ from: 5 }, 'from must be text'],
        [{ from: '  ' }, 'from is required'],
      ]);
      expect((await carry({ from: 'nothing' })).status).toBe(404);
      expect((await admin.get(`/api/frameworks/${f.id}/compare/nothing`)).status).toBe(404);
    });
  });

  describe('acknowledgements', () => {
    let policy: { id: string };
    let campaign: { id: string; recipients: { id: string; reminders: number }[] };
    const create = (body: object) => admin.post('/api/acknowledgements', body);
    const count = async () => (await admin.get('/api/acknowledgements')).body.length;
    const ask = (extra: object) => ({ policyId: policy.id, users: [staff.id], ...extra });
    beforeAll(async () => {
      policy = await made(
        admin.post('/api/records/policies', {
          title: 'Clean desk policy',
          data: { version: '1.0', content: 'Leave nothing lying around.', summary: 'Desks.' },
        }),
      );
      await publish(admin, 'policies', policy.id);
    });

    it('refuses a campaign of the wrong kind, and asks nobody', async () => {
      const before = await count();
      await each(create, [
        [{}, 'policyId is required'],
        [{ policyId: 5 }, 'policyId must be text'],
        [ask({ dueDate: 20270301 }), 'dueDate must be text'],
        [ask({ dueDate: 'soon' }), 'dueDate must be a date (YYYY-MM-DD)'],
        // Before, a day the calendar does not have became the day to confirm by.
        [ask({ dueDate: '2027-02-30' }), 'dueDate must be a date (YYYY-MM-DD)'],
        [ask({ reminderDays: '7' }), 'reminderDays must be a whole number'],
        [ask({ reminderDays: 1.5 }), 'reminderDays must be a whole number'],
        // Before, null meant never to remind, and true every day.
        [ask({ reminderDays: null }), 'reminderDays must be a whole number'],
        [ask({ reminderDays: true }), 'reminderDays must be a whole number'],
        // Before, only false switched this off: 0 and "no" left it on.
        [ask({ followGroups: 0 }), 'followGroups must be true or false'],
        [ask({ followGroups: 'no' }), 'followGroups must be true or false'],
        [ask({ groups: 'everybody' }), 'groups must be a list'],
        [ask({ groups: [5] }), 'groups[0] must be text'],
        // Before, what was no id was left away, and the others were asked.
        [ask({ users: [5, staff.id] }), 'users[0] must be text'],
        [ask({ externals: 'out@side.example' }), 'externals must be a list'],
        // Before, an address given as text was left away without a word, and the campaign went out without it.
        [ask({ externals: ['out@side.example'] }), 'externals[0] must be an object'],
        [ask({ externals: [{ email: 5 }] }), 'externals[0].email must be text'],
        [ask({ externals: [{ email: 'out@side.example', name: 5 }] }), 'externals[0].name must be text'],
        [ask({ message: { text: 'Please' } }), 'message must be text'],
        // What the service says in its own words.
        [ask({ reminderDays: 91 }), 'reminderDays must be a whole number between 0 and 90'],
        [ask({ externals: [{ email: 'no address' }] }), '"no address" is not an email address'],
        [
          { policyId: policy.id },
          'Nobody would receive this request. Choose a group with members, a user or add an external address.',
        ],
      ]);
      expect(await count()).toBe(before);
      expect((await create({ policyId: 'nothing', users: [staff.id] })).status).toBe(404);
    });

    it('takes what the page sends: a day left open as null, and a line without an address', async () => {
      for (const open of ['', null]) {
        const c = await made(create(ask({ dueDate: open, message: null, groups: null })));
        expect(c).toMatchObject({ due_date: null, reminder_days: 7, follow_groups: true, message: '', total: 1 });
      }
      campaign = await made(
        create(
          ask({
            dueDate: '2027-03-01',
            reminderDays: 0,
            followGroups: false,
            message: 'Please read it.',
            externals: [
              { name: 'Out Sider', email: 'Out@Side.example' },
              { name: 'Only a name', email: '' },
            ],
          }),
        ),
      );
      expect(campaign).toMatchObject({ due_date: '2027-03-01', reminder_days: 0, follow_groups: false, total: 2 });
      expect((campaign as any).audience.externals).toEqual([{ name: 'Out Sider', email: 'out@side.example' }]);
    });

    it('reminds one recipient or all, and nobody for an id of the wrong kind', async () => {
      const remind = (body?: object) => admin.post(`/api/acknowledgements/${campaign.id}/remind`, body);
      const reminders = async () =>
        (await admin.get(`/api/acknowledgements/${campaign.id}`)).body.recipients.map((r: any) => r.reminders);
      // Before, each of these reminded everybody.
      await each(remind, [
        [{ recipientId: 5 }, 'recipientId must be text'],
        [{ recipientId: [campaign.recipients[0].id] }, 'recipientId must be text'],
        [{ recipientId: { id: campaign.recipients[0].id } }, 'recipientId must be text'],
      ]);
      expect(await reminders()).toEqual([0, 0]);
      expect(await made(remind({ recipientId: campaign.recipients[0].id }), 200)).toEqual({ sent: 1 });
      for (const all of [{}, { recipientId: null }, { recipientId: '' }])
        expect(await made(remind(all), 200), JSON.stringify(all)).toEqual({ sent: 2 });
      expect((await reminders()).reduce((a: number, b: number) => a + b)).toBe(7);

      const extend = (body: object) => admin.post(`/api/acknowledgements/${campaign.id}/recipients`, body);
      await each(extend, [
        [{ users: staff.id }, 'users must be a list'],
        [{ groups: {} }, 'groups must be a list'],
        [{ externals: ['more@side.example'] }, 'externals[0] must be an object'],
        [{ externals: [{ email: 'no address' }] }, '"no address" is not an email address'],
      ]);
      expect((await made(extend({ externals: [{ name: 'More', email: 'more@side.example' }] }), 200)).total).toBe(3);
    });

    it('takes a confirmation of the signed-in user as true or false, and says the rest in the words of the page', async () => {
      const mine = (await staff.client.get('/api/acknowledgements/mine')).body.find((m: any) => m.status === 'pending');
      const confirm = (body: object) => staff.client.post(`/api/acknowledgements/mine/${mine.id}/confirm`, body);
      await each(confirm, [
        [{}, 'confirm is required'],
        [{ confirm: 'yes' }, 'confirm must be true or false'],
        [{ confirm: 1 }, 'confirm must be true or false'],
        [{ confirm: false }, 'Please confirm that you have read and understood the document'],
      ]);
      expect(await made(confirm({ confirm: true }), 200)).toHaveProperty('seal');
      const after = (await staff.client.get('/api/acknowledgements/mine')).body.find((m: any) => m.id === mine.id);
      expect(after.status).toBe('acknowledged');
      expect((await staff.client.post('/api/acknowledgements/mine/nothing/confirm', { confirm: true })).status).toBe(
        404,
      );
      expect((await admin.get(`/api/policies/${policy.id}/versions/nothing`)).status).toBe(404);
    });
  });

  describe('KPIs', () => {
    const create = (body: object) => admin.post('/api/kpis', body);
    const kpi = (extra: object) => ({ name: 'Open risks', ...extra });
    const count = async () => (await admin.get('/api/kpis')).body.length;
    const computed = {
      type: 'computed',
      measures: [
        {
          name: 'open',
          source: 'records',
          module: 'risks',
          filter: { all: [{ field: 'status', op: 'ne', value: 'closed' }] },
        },
        { name: 'all', source: 'records', module: 'risks' },
      ],
      formula: 'all - open',
    };

    it('refuses a KPI of the wrong kind, and makes none', async () => {
      const before = await count();
      await each(create, [
        [{}, 'name is required'],
        // Before, each of these became the name: as "5", as "Open risks", as "[object Object]".
        [{ name: 5 }, 'name must be text'],
        [{ name: ['Open risks'] }, 'name must be text'],
        [{ name: { en: 'Open risks' } }, 'name must be text'],
        [kpi({ description: 5 }), 'description must be text'],
        [kpi({ unit: 5 }), 'unit must be text'],
        [kpi({ decimals: '2' }), 'decimals must be a whole number'],
        [kpi({ decimals: 1.5 }), 'decimals must be a whole number'],
        [kpi({ decimals: true }), 'decimals must be a whole number'],
        // Before, anything but "down" counted as up.
        [kpi({ direction: 'sideways' }), 'direction must be one of up, down'],
        [kpi({ frequency: 'yearly' }), 'frequency must be one of manual, hourly, daily, weekly, monthly'],
        [kpi({ frequency: 5 }), 'frequency must be one of manual, hourly, daily, weekly, monthly'],
        // Before, true counted as 1.
        [kpi({ target: true }), 'target must be a number or text'],
        [kpi({ warn: [5] }), 'warn must be a number or text'],
        [kpi({ owner_id: 5 }), 'owner_id must be text'],
        [kpi({ pinned: 'yes' }), 'pinned must be true or false'],
        [kpi({ enabled: 0 }), 'enabled must be true or false'],
        // Before, a definition that was no object made a KPI recorded by hand, without a word.
        [kpi({ definition: 'computed' }), 'definition must be an object'],
        [kpi({ definition: [] }), 'definition must be an object'],
        [kpi({ definition: { type: 5 } }), 'definition.type must be text'],
        [kpi({ definition: { type: 'computed', measures: 'open' } }), 'definition.measures must be a list'],
        [kpi({ definition: { type: 'computed', measures: ['open'] } }), 'definition.measures[0] must be an object'],
        [kpi({ definition: { ...computed, formula: 5 } }), 'definition.formula must be text'],
        // What the service says in its own words.
        [kpi({ name: '   ' }), 'name is required'],
        [kpi({ decimals: 9 }), 'decimals must be between 0 and 4'],
        [kpi({ target: 'many' }), 'target must be a number'],
        [kpi({ owner_id: 'nobody' }), 'owner_id: unknown user'],
        [kpi({ definition: { type: 'computed', measures: [] } }), 'A computed KPI needs at least one measure'],
        [
          kpi({ definition: { type: 'computed', measures: [{ source: 'paper' }] } }),
          'a: source must be one of topdesk_assets, topdesk_incidents, graph, records, http',
        ],
        [kpi({ definition: { ...computed, formula: 'open +' } }), 'The formula cannot be read. Example: 100 * a / b'],
      ]);
      expect(await count()).toBe(before);
    });

    it('takes a number as it was typed, and a definition with all it holds', async () => {
      const typed = await made(
        create(kpi({ target: '95.5', warn: '', owner_id: '', definition: null, direction: 'down' })),
      );
      expect(typed).toMatchObject({ target: 95.5, warn: null, owner_id: null, direction: 'down', frequency: 'manual' });
      expect(typed.definition).toEqual({ type: 'manual' });

      // Nothing of a measure is lost on the way: the filter arrives as it was sent.
      const made2 = await made(
        create(kpi({ name: 'Share of open risks', unit: '%', decimals: 1, frequency: 'daily', definition: computed })),
      );
      expect(made2.frequency).toBe('daily');
      expect(made2.definition).toEqual({
        type: 'computed',
        measures: [
          {
            name: 'open',
            source: 'records',
            aggregate: 'count',
            module: 'risks',
            filter: { all: [{ field: 'status', op: 'ne', value: 'closed' }] },
          },
          { name: 'all', source: 'records', aggregate: 'count', module: 'risks' },
        ],
        formula: 'all - open',
      });
      // As the page sends a KPI back: what it got, changed.
      const change = (body: object) => admin.put(`/api/kpis/${made2.id}`, body);
      const again = await made(change({ ...made2, name: 'Open risks, in percent', pinned: true }), 200);
      expect(again).toMatchObject({ name: 'Open risks, in percent', pinned: true, definition: made2.definition });
      await each(change, [
        [{ name: null }, 'name must be text'],
        [{ name: '' }, 'name is required'],
        [{ pinned: null }, 'pinned must be true or false'],
      ]);
      expect((await made(change({}), 200)).name).toBe('Open risks, in percent');
      expect((await made(change({ definition: null }), 200)).definition).toEqual({ type: 'manual' });

      const tried = (body: object) => admin.post('/api/kpis/test', body);
      await each(tried, [
        [{}, 'definition is required'],
        [{ definition: null }, 'definition must be an object'],
        [{ definition: { type: 'manual' } }, 'This KPI is recorded by hand'],
      ]);
      expect(await made(tried({ definition: computed }), 200)).toHaveProperty('value');
    });

    it('records a value of a day the calendar has, and of none it does not have', async () => {
      const k = await made(create({ name: 'Trained people' }));
      const record = (body: object) => admin.post(`/api/kpis/${k.id}/values`, body);
      await each(record, [
        [{}, 'value is required'],
        [{ value: true }, 'value must be a number or text'],
        [{ value: 5, date: 20260203 }, 'date must be text'],
        [{ value: 5, note: 5 }, 'note must be text'],
        // What the service says in its own words: also for what the page could not read as a number.
        [{ value: 5, date: 'last week' }, 'date must be a date (YYYY-MM-DD)'],
        // Before, the 30th of February was written down as the day of the value, or read as the 2nd of March.
        [{ value: 5, date: '2026-02-30' }, 'date must be a date (YYYY-MM-DD)'],
        [{ value: 5, date: '2026-02-30T08:00:00Z' }, 'date must be a date (YYYY-MM-DD)'],
        [{ value: null }, 'value must be a number'],
        [{ value: 'many' }, 'value must be a number'],
        [{ value: 5, date: '2999-01-01' }, 'date cannot be in the future'],
      ]);
      await made(record({ value: 5, date: '2026-02-03', note: null }));
      await made(record({ value: '5.5', date: '2026-02-04T08:00:00Z' }));
      // A day and a time as a script writes them, with a space in between, are read as before.
      await made(record({ value: 7, date: '2026-02-05 08:00:00Z' }));
      const last = await made(record({ value: 6, date: '' }));
      // The newest first: the one without a day is of now.
      expect(last.values).toHaveLength(4);
      expect(last.values.map((v: any) => [v.value, v.ts.slice(0, 16)]).slice(1)).toEqual([
        [7, '2026-02-05T08:00'],
        [5.5, '2026-02-04T08:00'],
        [5, noonOf('2026-02-03').slice(0, 16)],
      ]);
      expect((await admin.del(`/api/kpis/${k.id}/values/nothing`)).status).toBe(404);
      expect((await admin.post('/api/kpis/nothing/run')).status).toBe(404);
    });
  });

  describe('gaps and the assistant', () => {
    it('refuses a question, a review and a proposal of the wrong kind', async () => {
      await each(
        (body) => admin.post('/api/ai/review', body),
        [
          [{}, 'module is required'],
          [{ module: 'risks' }, 'id is required'],
          [{ module: 5, id: 'RSK-0001' }, 'module must be text'],
          [{ module: 'risks', id: 5 }, 'id must be text'],
        ],
      );
      expect((await admin.post('/api/ai/review', { module: 'nothing', id: 'x' })).status).toBe(404);
      // The question is looked at before whether an assistant is set up at all.
      await each(
        (body) => admin.post('/api/ai/ask', body),
        [
          [{}, 'question is required'],
          [{ question: 5 }, 'question must be text'],
          [{ question: 'Where do we stand?', allowChanges: 'yes' }, 'allowChanges must be true or false'],
          [{ question: 'Where do we stand?', history: 'Hello' }, 'history must be a list'],
          [{ question: 'Where do we stand?', history: ['Hello'] }, 'history[0] must be an object'],
          [{ question: 'Where do we stand?', history: [{ role: 'user', text: 5 }] }, 'history[0].text must be text'],
        ],
      );
      const asked = await admin.post('/api/ai/ask', {
        question: 'Where do we stand?',
        history: [{ role: 'user', text: 'Hello' }],
      });
      expect(asked).toMatchObject({ status: 409, body: { error: 'No AI connection is set up' } });
      for (const route of ['/api/ai/apply', '/api/ai/discard'])
        await each(
          (body) => admin.post(route, body),
          [
            [{}, 'id is required'],
            [{ id: 5 }, 'id must be text'],
          ],
        );
      expect((await admin.post('/api/ai/apply', { id: 'nothing' })).status).toBe(404);
      expect((await admin.post('/api/ai/discard', { id: 'nothing' })).body).toEqual({ ok: true });
      expect((await admin.get('/api/records/nothing/x/check')).status).toBe(404);
    });
  });

  it('describes what it takes in the API reference', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const body = (path: string, verb: string) => spec.paths[path][verb].requestBody.content['application/json'].schema;
    expect(body('/api/kpis', 'post').required).toEqual(['name']);
    expect(Object.keys(body('/api/kpis/{id}', 'put').properties)).toEqual(
      expect.arrayContaining(['definition', 'target']),
    );
    expect(body('/api/acknowledgements', 'post').properties.externals.description).toContain(
      'outside the organisation',
    );
    expect(body('/api/admin/registers', 'post').required).toEqual(['labelPlural', 'label', 'prefix']);
    expect(spec.paths['/api/kpis'].post.responses).toEqual({ 201: { description: 'Created' } });
    expect(spec.paths['/api/frameworks/{id}/export.csv'].get.responses[200].content).toEqual({ 'text/csv': {} });
    expect(spec.paths['/api/frameworks/{id}/requirements/{rid}'].put.parameters.map((p: any) => p.name)).toEqual([
      'id',
      'rid',
    ]);
    expect(spec.paths['/api/overview'].get.tags).toEqual(['Assurance']);
    expect(spec.paths['/api/ai/ask'].post.tags).toEqual(['Integrations']);
  });
});
