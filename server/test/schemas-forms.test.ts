import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { one } from '../src/db.js';
import { settle } from '../src/services/events.js';

// Building a form and sending it say in their schema what they take. A number or a list where text belongs made
// the server fail (500) when a form was sent, "false" as text for `notify` mailed the link all the same, and a flag
// of a form that was text counted as switched on. Now each is refused, with a message that names it. What only the
// code behind a route can tell, it goes on saying in its own words.
describe('schemas of the form routes', () => {
  let app: FastifyInstance;
  let admin: Client;
  let reader: Client;
  let stranger: Client;
  let session: Record<string, string>;

  type Res = { status: number; body: any };
  type Answer = Promise<Res>;
  const refused = async (answer: Answer, error: string, note: unknown) => {
    const res = await answer;
    expect(res.body, JSON.stringify(note)).toEqual({ error });
    expect(res.status).toBe(400);
  };
  const each = async (send: (body: any) => Answer, cases: [unknown, string][]) => {
    for (const [body, error] of cases) await refused(send(body), error, body);
  };
  const done = async (answer: Answer, status = 200) => {
    const res = await answer;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return res.body;
  };
  const says = async (answer: Answer, status: number, error: string) => {
    const res = await answer;
    expect(res.body).toEqual({ error });
    expect(res.status).toBe(status);
  };
  /** A call as the administrator with the body as it is given: text as it stands, or none at all. */
  const send = async (method: 'POST' | 'PUT', url: string, body?: unknown): Answer => {
    const res = await app.inject({
      method,
      url,
      headers: { ...session, ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
      ...(body === undefined ? {} : { payload: body as object }),
    });
    await settle();
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  const OBJECT = 'The body of the request must be a JSON object';
  const NO = 'You do not have permission to do this';
  const TYPES = 'text, textarea, select, radio, checkbox, yesno, date, number, email, section, info';
  /** Kinds a property that is text does not take. */
  const NOT_TEXT = [5, true, [], { a: 1 }];
  /** Kinds a flag does not take: the words for yes and no among them. */
  const NOT_A_FLAG = ['false', 'true', 'no', 0, 1, '', [], {}];
  const kinds = (property: string, message: string, values: unknown[], more: object = {}): [unknown, string][] =>
    values.map((value) => [{ ...more, [property]: value }, message]);
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const mails = () => one<{ n: number }>('SELECT COUNT(*) AS n FROM outbox')!.n;
  const QUESTIONS = [
    { key: 'company', type: 'text', label: 'Company', required: true },
    { type: 'radio', label: 'Size', options: ['Small', 'Large'], help: 'Roughly' },
  ];
  const question = { type: 'text', label: 'L' };
  /** What does not hold in one question, with the answer to it. */
  const inQuestion = (more: object, error: string): [unknown, string] => [
    { fields: [{ ...question, ...more }] },
    error,
  ];

  beforeAll(async () => {
    ({ app, admin } = await setup());
    reader = (await userWithRole(app, admin, 'Auditor', 'forms.reader@test.example')).client;
    stranger = (await userWithRole(app, admin, 'Employee', 'forms.stranger@test.example')).client;
    const signIn = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    session = { cookie: `sw_session=${signIn.cookies[0].value}`, 'x-requested-with': 'test' };
  });
  afterAll(async () => {
    await shutdown(app);
  });

  describe('a new form', () => {
    const make = (body: unknown) => admin.post('/api/forms', body);
    const count = async () => (await admin.get('/api/forms')).body.length as number;

    it('makes no form from a request of the wrong kind', async () => {
      const before = await count();
      const named = (more: object): object => ({ name: 'N', ...more });
      const withName = (cases: [unknown, string][]): [unknown, string][] =>
        cases.map(([body, error]) => [named(body as object), error]);
      await each(make, [
        ...kinds('name', 'name must be text', [...NOT_TEXT, null]),
        [{}, 'name is required'],
        [{ description: 'x' }, 'name is required'],
        ...withName(kinds('description', 'description must be text', NOT_TEXT)),
        ...withName(kinds('intro', 'intro must be text', NOT_TEXT)),
        // Everything but `false` asked for a signature: "false" as text and 0 too.
        ...withName(kinds('require_signature', 'require_signature must be true or false', NOT_A_FLAG)),
        ...withName(kinds('fields', 'fields must be a list', [5, true, 'x', {}, { a: 1 }])),
        ...withName(kinds('fields', 'fields[0] must be an object', [[5], ['text'], [null], [[]]])),
        ...withName([
          [{ fields: [question, 5] }, 'fields[1] must be an object'],
          [{ fields: [{ type: 'text' }] }, 'fields[0].label is required'],
          [{ fields: [{ label: 'L' }] }, 'fields[0].type is required'],
          [{ fields: [{}] }, 'fields[0].label is required'],
          inQuestion({ label: 5 }, 'fields[0].label must be text'),
          inQuestion({ label: ['L'] }, 'fields[0].label must be text'),
          inQuestion({ type: 'nope' }, `fields[0].type must be one of ${TYPES}`),
          inQuestion({ type: 'TEXT' }, `fields[0].type must be one of ${TYPES}`),
          inQuestion({ type: 5 }, `fields[0].type must be one of ${TYPES}`),
          // Passed over before: the question was kept without what stood there.
          inQuestion({ key: 5 }, 'fields[0].key must be text'),
          inQuestion({ help: 5 }, 'fields[0].help must be text'),
          inQuestion({ help: ['h'] }, 'fields[0].help must be text'),
          // Everything but `true` left the question optional: "true" as text and 1 too.
          inQuestion({ required: 'true' }, 'fields[0].required must be true or false'),
          inQuestion({ required: 1 }, 'fields[0].required must be true or false'),
          inQuestion({ required: 'false' }, 'fields[0].required must be true or false'),
          inQuestion({ required: [] }, 'fields[0].required must be true or false'),
          inQuestion({ type: 'select', options: 'a' }, 'fields[0].options must be a list'),
          inQuestion({ type: 'select', options: {} }, 'fields[0].options must be a list'),
          inQuestion({ options: 5 }, 'fields[0].options must be a list'),
          // A choice that was no text was left out without a word.
          inQuestion({ type: 'select', options: [5, 'a'] }, 'fields[0].options[0] must be text'),
          inQuestion({ type: 'select', options: ['a', null] }, 'fields[0].options[1] must be text'),
          // What only the form can tell, it goes on saying.
          inQuestion({ label: '' }, 'fields[0].label is required'),
          inQuestion({ label: '   ' }, 'fields[0].label is required'),
          inQuestion({ type: 'select' }, 'fields[0] needs at least one option'),
          inQuestion({ type: 'radio', options: null }, 'fields[0] needs at least one option'),
          inQuestion({ type: 'checkbox', options: ['', '  '] }, 'fields[0] needs at least one option'),
          [{ fields: Array(201).fill(question) }, 'A form can have at most 200 fields'],
          [{ description: 'x'.repeat(2001) }, 'description is too long'],
          [{ intro: 'x'.repeat(10_001) }, 'intro is too long'],
        ]),
        [{ name: '' }, 'name is required'],
        [{ name: '   ' }, 'name is required'],
        [{ name: 'x'.repeat(201) }, 'name is too long'],
      ]);
      await refused(send('POST', '/api/forms'), 'name is required', 'no body');
      await refused(send('POST', '/api/forms', 'null'), 'name is required', 'null');
      for (const raw of ['[]', '"x"', '5']) await refused(send('POST', '/api/forms', raw), OBJECT, raw);
      expect(await count()).toBe(before);
    });

    it('takes what the page sends, and null or nothing where a part may be left out', async () => {
      // The editor of the page: everything in it, the questions without a key.
      const page = {
        name: ' NDA ',
        description: '',
        intro: '',
        require_signature: true,
        active: true,
        fields: [{ label: 'First', type: 'text', required: true }],
      };
      const made = await done(make(page), 201);
      expect(Object.keys(made).sort()).toEqual(
        'active,created_at,created_by,description,fields,id,intro,name,require_signature,updated_at'.split(','),
      );
      expect(made).toMatchObject({ name: 'NDA', description: '', intro: '', require_signature: true, active: true });
      expect(made.fields).toEqual([{ key: 'q1', label: 'First', type: 'text', required: true }]);

      const full = await done(
        make({ name: 'Full', description: ' About ', intro: ' First ', fields: QUESTIONS, require_signature: false }),
        201,
      );
      expect(full).toMatchObject({ description: 'About', intro: 'First', require_signature: false });
      expect(full.fields).toEqual([
        { key: 'company', label: 'Company', type: 'text', required: true },
        { key: 'q2', label: 'Size', type: 'radio', help: 'Roughly', options: ['Small', 'Large'] },
      ]);
      // Nothing but a name, and null where a part may be left out: no questions yet, and the recipient signs.
      for (const more of [{}, { description: null, intro: null, fields: null, require_signature: null }])
        expect(await done(make({ name: 'Bare', ...more }), 201)).toMatchObject({
          description: '',
          intro: '',
          fields: [],
          require_signature: true,
          active: true,
        });
      // A new form is active, and what a form does not have is passed over.
      const more = await done(make({ name: 'More', active: false, id: 'mine', created_by: 'x', more: 1 }), 201);
      expect(more.active).toBe(true);
      expect(more.id).not.toBe('mine');
      expect(more.created_by).not.toBe('x');
      // How a question is read stays as it was: a key that is none gets one, a second of the same too, a label and
      // a hint lose the spaces around them, choices that are empty or repeated are left out, and a heading is never
      // required.
      const read = await done(
        make({
          name: 'Read',
          fields: [
            { type: 'text', label: ' L ', key: 'Not A Key', help: ' H ', required: false },
            { type: 'text', label: 'K', key: 'k', help: null, required: null, options: null },
            { type: 'text', label: 'K2', key: 'k', help: '  ', options: ['passed over'] },
            { type: 'select', label: 'S', key: null, options: ['', ' a ', 'a', 'b', ''] },
            { type: 'section', label: 'Heading', required: true, more: 1 },
          ],
        }),
        201,
      );
      expect(read.fields).toEqual([
        { key: 'q1', label: 'L', type: 'text', help: 'H' },
        { key: 'k', label: 'K', type: 'text' },
        { key: 'k_', label: 'K2', type: 'text' },
        { key: 'q4', label: 'S', type: 'select', options: ['a', 'b'] },
        { key: 'q5', label: 'Heading', type: 'section' },
      ]);
      expect((await done(make({ name: 'Many', fields: Array(200).fill(question) }), 201)).fields).toHaveLength(200);
      expect((await done(make({ name: 'x'.repeat(200), description: 'x'.repeat(2000) }), 201)).name).toHaveLength(200);
    });
  });

  describe('a change to a form', () => {
    let url: string;
    let GOOD: object;
    const change = (body: unknown) => admin.put(url, body);
    const now = async () => {
      const f = (await admin.get(url)).body;
      return `${f.name}|${f.description}|${f.intro}|${f.require_signature}|${f.active}|${f.fields.map((q: any) => q.key)}`;
    };
    const UNCHANGED = 'Base|About|First|true|true|company,q2';
    beforeAll(async () => {
      const made = await done(
        admin.post('/api/forms', { name: 'Base', description: 'About', intro: 'First', fields: QUESTIONS }),
        201,
      );
      url = `/api/forms/${made.id}`;
      GOOD = {
        name: 'Base',
        description: 'About',
        intro: 'First',
        fields: made.fields,
        require_signature: true,
        active: true,
      };
    });

    it('changes nothing from a request of the wrong kind', async () => {
      await each(change, [
        ...kinds('name', 'name must be text', [...NOT_TEXT, null]),
        ...kinds('description', 'description must be text', NOT_TEXT),
        ...kinds('intro', 'intro must be text', NOT_TEXT),
        // "false" as text left the signature on and the form active. 0, empty text and null switched them off.
        ...kinds('require_signature', 'require_signature must be true or false', [...NOT_A_FLAG, null]),
        ...kinds('active', 'active must be true or false', [...NOT_A_FLAG, null]),
        ...kinds('fields', 'fields must be a list', [5, true, 'x', {}, null]),
        [{ fields: [5] }, 'fields[0] must be an object'],
        inQuestion({ required: 'true' }, 'fields[0].required must be true or false'),
        inQuestion({ type: 'nope' }, `fields[0].type must be one of ${TYPES}`),
        // One part that does not hold, and the part next to it is not changed either.
        [{ name: 5, description: 'Changed' }, 'name must be text'],
        [{ description: 'Changed', active: 'false' }, 'active must be true or false'],
        // What only the form can tell, it goes on saying.
        [{ name: '' }, 'name is required'],
        [{ name: '   ' }, 'name is required'],
        [{ name: 'x'.repeat(201) }, 'name is too long'],
        [{ description: 'x'.repeat(2001) }, 'description is too long'],
        [{ intro: 'x'.repeat(10_001) }, 'intro is too long'],
        inQuestion({ label: ' ' }, 'fields[0].label is required'),
        inQuestion({ type: 'select' }, 'fields[0] needs at least one option'),
        [{ fields: Array(201).fill(question) }, 'A form can have at most 200 fields'],
      ]);
      // A body that was a list, text or a number answered 200 and changed nothing.
      for (const raw of ['[]', '"x"', '5', 'null']) await refused(send('PUT', url, raw), OBJECT, raw);
      expect(await now()).toBe(UNCHANGED);
    });

    it('takes what the page sends, and leaves alone what is left out', async () => {
      // The page sends the form back as it read it, with what the server keeps about it.
      const read = (await admin.get(url)).body;
      expect(Object.keys(await done(change(read))).sort()).toEqual(Object.keys(read).sort());
      expect(await now()).toBe(UNCHANGED);
      // Nothing at all, also no body: nothing changes.
      await done(change({}));
      await done(send('PUT', url));
      await done(change({ id: 'mine', created_by: 'x', created_at: 'y', updated_at: 'z', more: 1 }));
      expect(await now()).toBe(UNCHANGED);

      // One part at a time.
      await done(change({ name: ' Renamed ' }));
      expect(await now()).toBe('Renamed|About|First|true|true|company,q2');
      await done(change({ description: ' Other ', intro: ' Read ' }));
      expect(await now()).toBe('Renamed|Other|Read|true|true|company,q2');
      // Null and empty text empty a text, as the page does it.
      await done(change({ description: null, intro: '' }));
      expect(await now()).toBe('Renamed|||true|true|company,q2');
      await done(change({ require_signature: false }));
      await done(change({ active: false }));
      expect(await now()).toBe('Renamed|||false|false|company,q2');
      await done(change({ require_signature: true, active: true }));
      // The questions are replaced as a whole, and a list without any takes them all away.
      await done(change({ fields: [{ type: 'text', label: 'Only' }] }));
      expect(await now()).toBe('Renamed|||true|true|q1');
      await done(change({ fields: [] }));
      expect(await now()).toBe('Renamed|||true|true|');
      await done(change(GOOD));
      expect(await now()).toBe(UNCHANGED);
    });
  });

  describe('sending a form', () => {
    const Q = '/api/form-requests';
    let formId: string;
    let supplier: { id: string; ref: string };
    const sendForm = (body: unknown) => admin.post(Q, body);
    const count = async () => (await admin.get(Q)).body.length as number;
    /** A copy that was sent: whom it went to, and how many mails it queued. */
    const sent = async (body: object) => {
      const before = mails();
      const res = await done(sendForm(body), 201);
      const d = (await admin.get(`${Q}/${res.id}`)).body;
      return {
        keys: Object.keys(res).sort().join(),
        to: `${d.recipientName}|${d.recipientEmail}`,
        due: d.dueDate,
        message: d.message,
        record: d.record?.ref ?? null,
        mails: mails() - before,
      };
    };
    beforeAll(async () => {
      formId = (await done(admin.post('/api/forms', { name: 'To send', fields: QUESTIONS }), 201)).id;
      supplier = await done(
        admin.post('/api/records/suppliers', {
          title: 'Acme',
          data: { contact_name: 'Ada', contact_email: 'ada@acme.example' },
        }),
        201,
      );
    });

    it('sends nothing from a request of the wrong kind', async () => {
      const copies = await count();
      const queued = mails();
      const to = { formId, recipientEmail: 'sam@signer.example' };
      await each(sendForm, [
        ...kinds('formId', 'formId must be text', [...NOT_TEXT, null]),
        [{}, 'formId is required'],
        [{ recipientEmail: 'sam@signer.example' }, 'formId is required'],
        // A number or a list here made the server fail: it answered 500.
        ...kinds('recordId', 'recordId must be text', [...NOT_TEXT, 0, false], { formId }),
        ...kinds('recipientName', 'recipientName must be text', [...NOT_TEXT, 0, false], { formId }),
        ...kinds('recipientEmail', 'recipientEmail must be text', [...NOT_TEXT, 0, false], { formId }),
        ...kinds('message', 'message must be text', [...NOT_TEXT, 0, false], to),
        // "false" as text, 0 and "no" mailed the link all the same.
        ...kinds('notify', 'notify must be true or false', NOT_A_FLAG, to),
        ...kinds('dueDate', 'dueDate must be text', [5, true, 0, false, [], {}], { formId }),
        ...kinds('dueDate', 'dueDate must be a date (YYYY-MM-DD)', ['tomorrow', '   ', '2030-01-01T10:00:00Z'], {
          formId,
        }),
        // A day no calendar has was kept as the day the answers are due.
        [{ formId, dueDate: '2030-13-45' }, 'dueDate must be a date (YYYY-MM-DD)'],
        [{ formId, dueDate: '2030-02-30' }, 'dueDate must be a date (YYYY-MM-DD)'],
        // What only the form can tell, it goes on saying.
        [{ formId: '' }, 'formId is required'],
        [{ formId: '   ' }, 'formId is required'],
        [{ formId, recipientEmail: 'no address' }, 'recipientEmail must be an email address'],
        [{ formId, recipientEmail: 'a@b' }, 'recipientEmail must be an email address'],
      ]);
      await refused(send('POST', Q), 'formId is required', 'no body');
      await refused(send('POST', Q, 'null'), 'formId is required', 'null');
      for (const raw of ['[]', '"x"', '5']) await refused(send('POST', Q, raw), OBJECT, raw);
      await says(sendForm({ formId: 'nope' }), 404, 'Form not found');
      await says(sendForm({ formId, recordId: 'nope' }), 404, 'Record not found');
      const archived = (await admin.post('/api/forms', { name: 'Archived' })).body.id;
      await done(admin.put(`/api/forms/${archived}`, { active: false }));
      await says(sendForm({ formId: archived }), 400, 'This form is archived');
      expect(await count()).toBe(copies);
      expect(mails()).toBe(queued);
    });

    it('takes what the page sends, and null or nothing where a part may be left out', async () => {
      // The dialog of the page with nothing filled in, and for a supplier.
      const empty = {
        formId,
        recordId: null,
        recipientName: '',
        recipientEmail: '',
        dueDate: null,
        message: '',
        notify: true,
      };
      expect(await sent(empty)).toEqual({ keys: 'id,url', to: '|', due: null, message: '', record: null, mails: 0 });
      const forSupplier = {
        formId,
        recordId: supplier.id,
        recipientName: ' Sam ',
        recipientEmail: ' sam@signer.example ',
        dueDate: day(14),
        message: 'By Friday please',
        notify: true,
      };
      expect(await sent(forSupplier)).toEqual({
        keys: 'id,url',
        to: 'Sam|sam@signer.example',
        due: day(14),
        message: 'By Friday please',
        record: supplier.ref,
        mails: 1,
      });
      // Nothing but the form, and null where a part may be left out: a link to pass on, and no mail.
      for (const more of [
        {},
        { recordId: null, recipientName: null, recipientEmail: null, dueDate: null, message: null, notify: null },
        { recordId: '', dueDate: '', token: 'x', status: 'submitted', more: 1 },
      ])
        expect(await sent({ formId, ...more })).toMatchObject({ to: '|', due: null, record: null, mails: 0 });
      // The recipient is the contact of the record where none is named, and the record may be named by its reference.
      for (const recordId of [supplier.id, supplier.ref])
        expect(await sent({ formId, recordId })).toMatchObject({
          to: 'Ada|ada@acme.example',
          record: supplier.ref,
          mails: 1,
        });
      // The mail goes out unless `notify` is false: left out, null and true all send it.
      for (const notify of [undefined, null, true])
        expect((await sent({ formId, recipientEmail: 'n@x.example', notify })).mails, String(notify)).toBe(1);
      expect((await sent({ formId, recipientEmail: 'n@x.example', notify: false })).mails).toBe(0);
      // A day that is over is a day, and a long message is cut.
      expect((await sent({ formId, dueDate: '2020-01-01' })).due).toBe('2020-01-01');
      expect((await sent({ formId, message: 'x'.repeat(5001) })).message).toHaveLength(5000);
      // The link is personal and is given once.
      const res = await done(sendForm({ formId, notify: false }), 201);
      expect(res.url).toMatch(/^http:\/\/[^/]+\/f\/[\w-]{20,}$/);
      expect(JSON.stringify((await admin.get(`${Q}/${res.id}`)).body)).not.toContain(res.url.split('/f/')[1]);
    });

    it('lists the copies, by form, record and status', async () => {
      const all = await done(admin.get(Q));
      expect(Object.keys(all[0]).sort()).toEqual(
        'created_at,due_date,form_id,form_name,id,recipient_email,recipient_name,record_id,record_module,record_ref,record_title,status,submitted_at'.split(
          ',',
        ),
      );
      const n = async (query: string) => (await done(admin.get(`${Q}${query}`))).length as number;
      expect(await n(`?formId=${formId}`)).toBe(all.filter((r: any) => r.form_id === formId).length);
      expect(await n(`?recordId=${supplier.id}`)).toBe(all.filter((r: any) => r.record_id === supplier.id).length);
      expect(await n(`?recordId=${supplier.id}&formId=${formId}&status=sent`)).toBe(3);
      expect(await n('?status=sent')).toBe(all.length);
      // Empty text in the address is no filter, and neither is what the list does not know.
      expect(await n('?formId=&recordId=&status=')).toBe(all.length);
      expect(await n('?more=1&limit=1')).toBe(all.length);
      // What matches nothing answers an empty list: a form or a status nobody has, a record by its reference.
      for (const query of ['?formId=nope', '?status=nope', `?recordId=${supplier.ref}`, `?formId=${'x'.repeat(300)}`])
        expect(await n(query), query).toBe(0);
    });

    it('withdraws and deletes a copy, whatever stands in the body', async () => {
      const copy = async () => (await done(sendForm({ formId, notify: false }), 201)).id as string;
      const status = async (id: string) => (await admin.get(`${Q}/${id}`)).body.status;
      // Withdrawing takes nothing: no body, an empty one and one nobody asked for all do it.
      for (const body of [undefined, {}, { reason: 'x' }, '[]', '5', 'null']) {
        const id = await copy();
        expect(await done(send('POST', `${Q}/${id}/revoke`, body)), String(body)).toEqual({ ok: true });
        expect(await status(id)).toBe('revoked');
      }
      const id = await copy();
      const detail = await done(admin.get(`${Q}/${id}?more=1`));
      expect(Object.keys(detail).sort()).toEqual(
        'answers,createdAt,dueDate,form,formId,formName,id,message,openedAt,recipientEmail,recipientName,record,seal,sealValid,signature,status,submittedAt'.split(
          ',',
        ),
      );
      expect(await done(admin.del(`${Q}/${id}`))).toEqual({ ok: true });
      for (const res of [admin.get(`${Q}/${id}`), admin.post(`${Q}/${id}/revoke`), admin.del(`${Q}/${id}`)])
        await says(res, 404, 'Form request not found');
    });
  });

  describe('deleting a form', () => {
    /** A form of its own with one copy sent, the call, and what is left of the form after it. */
    const remove = async (query: string, who: Client = admin, sent = true) => {
      const id = (await done(admin.post('/api/forms', { name: 'To delete' }), 201)).id as string;
      if (sent) await done(admin.post('/api/form-requests', { formId: id, notify: false }), 201);
      const res = await who.del(`/api/forms/${id}${query}`);
      const after = await admin.get(`/api/forms/${id}`);
      const left = after.status === 200 ? (after.body.active ? 'active' : 'archived') : 'gone';
      return { status: res.status, body: res.body, left };
    };

    it('deletes the copies with it only when it is told so in so many words', async () => {
      // A flag that was not exactly "true" archived the form, also where it said TRUE or 1.
      for (const flag of ['1', '0', 'TRUE', 'True', 'yes', 'x'])
        expect(await remove(`?withRequests=${flag}`), flag).toEqual({
          status: 400,
          body: { error: 'withRequests must be true or false' },
          left: 'active',
        });
      const archived = { ok: true, archived: true, requests: 1, submitted: 0 };
      // Left out, false, and with nothing after it: a form that was sent is kept, switched off.
      for (const query of ['', '?withRequests=false', '?withRequests=', '?withRequests', '?more=1'])
        expect(await remove(query), query).toEqual({ status: 200, body: archived, left: 'archived' });
      expect(await remove('?withRequests=true')).toEqual({
        status: 200,
        body: { ok: true, archived: false, requests: 1, submitted: 0 },
        left: 'gone',
      });
      // A form that was never sent is deleted either way.
      for (const query of ['', '?withRequests=true', '?withRequests=false'])
        expect(await remove(query, admin, false), query).toEqual({
          status: 200,
          body: { ok: true, archived: false, requests: 0, submitted: 0 },
          left: 'gone',
        });
    });

    it('asks who is calling first, then what is wrong, then whether they may', async () => {
      const nobody = client(app);
      const form = (await done(admin.post('/api/forms', { name: 'Order', fields: QUESTIONS }), 201)).id as string;
      const copy = (await done(admin.post('/api/form-requests', { formId: form, notify: false }), 201)).id as string;
      /** Each route that takes something: its address, a request of the wrong kind with its answer, a proper one. */
      const routes: ['post' | 'put', string, object, string, object][] = [
        ['post', '/api/forms', { name: 5 }, 'name must be text', { name: 'N' }],
        ['put', `/api/forms/${form}`, { active: 'no' }, 'active must be true or false', { name: 'Order' }],
        ['post', '/api/form-requests', { formId: 5 }, 'formId must be text', { formId: form, notify: false }],
      ];
      for (const [method, url, wrong, message, right] of routes) {
        const signedOut = await nobody[method](url, wrong);
        expect(signedOut.body, url).toEqual({ error: 'Authentication required' });
        expect(signedOut.status).toBe(401);
        // Somebody who reads the forms and may not change them is told what is wrong first, then that they may not.
        await refused(reader[method](url, wrong), message, url);
        await says(reader[method](url, right), 403, NO);
        await says(stranger[method](url, right), 403, NO);
      }
      // A form that does not exist: the same order.
      await refused(admin.put('/api/forms/nope', { name: 5 }), 'name must be text', 'unknown');
      await says(admin.put('/api/forms/nope', { name: 'N' }), 404, 'Form not found');
      await refused(admin.del('/api/forms/nope?withRequests=x'), 'withRequests must be true or false', 'unknown');
      await says(admin.del('/api/forms/nope'), 404, 'Form not found');
      await refused(reader.del(`/api/forms/${form}?withRequests=x`), 'withRequests must be true or false', 'reader');
      await says(reader.del(`/api/forms/${form}?withRequests=true`), 403, NO);
      await says(reader.post(`/api/form-requests/${copy}/revoke`), 403, NO);
      await says(reader.del(`/api/form-requests/${copy}`), 403, NO);
      // Reading is for those who may read forms, and for nobody else.
      for (const url of [
        '/api/forms',
        '/api/forms/meta',
        `/api/forms/${form}`,
        '/api/form-requests',
        `/api/form-requests/${copy}`,
      ]) {
        expect((await reader.get(`${url}?more=1`)).status, url).toBe(200);
        await says(stranger.get(url), 403, NO);
        await says(nobody.get(url), 401, 'Authentication required');
      }
      expect((await done(admin.get('/api/forms/meta'))).fieldTypes.join(', ')).toBe(TYPES);
      const listed = (await done(admin.get('/api/forms'))).find((f: any) => f.id === form);
      expect(listed).toMatchObject({ name: 'Order', active: true, require_signature: true, requests: 1, submitted: 0 });
      expect(listed.fields).toHaveLength(2);
      await says(admin.get('/api/forms/nope'), 404, 'Form not found');
      await says(admin.get('/api/form-requests/nope'), 404, 'Form request not found');
      expect((await admin.get(`/api/forms/${'x'.repeat(101)}`)).status).toBe(414);
    });
  });

  it('describes these routes in the API reference from their schemas', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const op = (method: string, path: string) => spec.paths[path][method];
    const bodyOf = (method: string, path: string) => op(method, path).requestBody.content['application/json'].schema;
    const params = (method: string, path: string, where: string) =>
      (op(method, path).parameters ?? []).filter((p: any) => p.in === where);
    const described: [string, string, string][] = [
      ['get', '/api/forms', 'List forms'],
      ['get', '/api/forms/meta', 'Question types a form can have'],
      ['post', '/api/forms', 'Create a form'],
      ['get', '/api/forms/{id}', 'Get a form'],
      ['put', '/api/forms/{id}', 'Update a form'],
      ['delete', '/api/forms/{id}', 'Archive a form that was sent, or delete it'],
      ['get', '/api/form-requests', 'List form requests'],
      ['post', '/api/form-requests', 'Send a form to a supplier or another person'],
      ['get', '/api/form-requests/{id}', 'Get a request with answers, signature and seal check'],
      ['post', '/api/form-requests/{id}/revoke', 'Withdraw a request that was not submitted yet'],
      ['delete', '/api/form-requests/{id}', 'Delete a sent copy; its link stops working'],
    ];
    for (const [method, path, summary] of described) {
      expect(op(method, path).tags, path).toEqual(['Forms']);
      expect(op(method, path).summary, path).toContain(summary);
      if (path.includes('{id}'))
        expect(params(method, path, 'path'), path).toMatchObject([{ name: 'id', required: true }]);
    }
    expect(params('get', '/api/forms/{id}', 'path')[0].description).toBe('The id of the form');
    expect(params('delete', '/api/form-requests/{id}', 'path')[0].description).toBe('The id of the sent copy');

    const made = bodyOf('post', '/api/forms');
    expect(made.required).toEqual(['name']);
    expect(Object.keys(made.properties)).toEqual(['name', 'description', 'intro', 'fields', 'require_signature']);
    const question = made.properties.fields.anyOf[0].items;
    expect(question.required).toEqual(['label', 'type']);
    expect(Object.keys(question.properties)).toEqual(['key', 'label', 'type', 'help', 'required', 'options']);
    expect(question.properties.type.anyOf.map((t: any) => t.const).join(', ')).toBe(TYPES);
    const changed = bodyOf('put', '/api/forms/{id}');
    expect(changed.required).toBeUndefined();
    expect(Object.keys(changed.properties)).toEqual([
      'name',
      'description',
      'intro',
      'fields',
      'require_signature',
      'active',
    ]);
    expect(changed.properties.active.type).toBe('boolean');
    expect(changed.properties.fields.items.required).toEqual(['label', 'type']);
    expect(params('delete', '/api/forms/{id}', 'query')).toMatchObject([{ name: 'withRequests', required: false }]);
    expect(
      Object.keys(op('delete', '/api/forms/{id}').responses[200].content['application/json'].schema.properties),
    ).toEqual(['ok', 'archived', 'requests', 'submitted']);
    expect(params('get', '/api/form-requests', 'query').map((p: any) => p.name)).toEqual([
      'formId',
      'recordId',
      'status',
    ]);
    const sending = bodyOf('post', '/api/form-requests');
    expect(sending.required).toEqual(['formId']);
    expect(Object.keys(sending.properties)).toEqual([
      'formId',
      'recordId',
      'recipientName',
      'recipientEmail',
      'dueDate',
      'message',
      'notify',
    ]);
    expect(sending.properties.dueDate.anyOf[0]).toEqual({ type: 'string', format: 'date' });
    expect(sending.properties.notify.description).toMatch(/^false: no mail is sent/);
    // What is made answers 201, and the reference says so.
    expect(Object.keys(op('post', '/api/forms').responses)).toEqual(['201']);
    expect(Object.keys(op('post', '/api/form-requests').responses)).toEqual(['201']);
    expect(
      Object.keys(op('post', '/api/form-requests').responses[201].content['application/json'].schema.properties),
    ).toEqual(['id', 'url']);
    // Withdrawing takes no body, and the reference shows none.
    expect(op('post', '/api/form-requests/{id}/revoke').requestBody).toBeUndefined();
    // The description itself is one of the routes it describes, open to everybody.
    expect(op('get', '/api/openapi.json')).toMatchObject({ tags: ['Sign-in'], security: [] });
  });
});
