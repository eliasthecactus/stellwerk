import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { one } from '../src/db.js';

// Report types, reports and their schedules say in their schema what they take. A value of the wrong kind is refused
// before anything is saved, copied, scheduled or published. What a field, a block and a period need, the services go
// on saying in their own words, and they go on bringing a layout into shape: numbers into their range, texts cut.
describe('schemas of reports', () => {
  let app: FastifyInstance;
  let admin: Client;
  let reader: Client;
  let session: Record<string, string>;
  let builtin: { id: string; key: string; name: string };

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
  const bare = async (method: 'POST' | 'PATCH', url: string) => {
    const res = await app.inject({ method, url, headers: session });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  const count = (table: 'report_types' | 'reports' | 'report_schedules') =>
    one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n;

  const DEF = {
    format: 'slide',
    fields: [
      { key: 'note', type: 'longtext', label: 'Note' },
      { key: 'n', type: 'number' },
      { key: 'picked', type: 'records', module: 'risks' },
      { key: 'sure', type: 'boolean' },
      { key: 'rows', type: 'list', columns: [{ key: 'what' }, { key: 'much', type: 'number' }] },
    ],
    pages: [
      {
        id: 'p1',
        title: 'One',
        blocks: [{ id: 'b1', type: 'field', x: 0, y: 0, w: 6, h: 2, options: { field: 'note' } }],
      },
    ],
  };
  const COUNT = { name: 'a', source: 'records', module: 'risks', aggregate: 'count', filter: { all: [] } };
  const Q3 = { start: '2026-07-01', end: '2026-09-30' };
  const KEY = 'A field needs a key of lower-case letters, digits and underscores, starting with a letter';
  const DAYS = 'A report needs a start and an end date (YYYY-MM-DD)';
  const CADENCE = 'cadence must be one of monthly, quarterly, half_yearly, yearly';
  const OBJECT = 'The body of the request must be a JSON object';

  /** A new report type with this layout. */
  const type = (definition: unknown, more: object = {}) =>
    admin.post('/api/report-types', { name: 'Schema type', definition, ...more });
  const withField = (field: unknown) => type({ fields: [field] });
  const withBlock = (block: unknown) => type({ pages: [{ id: 'p', blocks: [block] }] });
  const report = (more: object = {}) => admin.post('/api/reports', { title: 'Q3', period: Q3, ...more });
  const stored = async (id: string) => (await made(admin.get(`/api/reports/${id}`), 200)) as any;

  beforeAll(async () => {
    ({ app, admin } = await setup());
    reader = (await userWithRole(app, admin, 'Auditor', 'reports.reader@test.example')).client;
    const signIn = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    session = { cookie: `sw_session=${signIn.cookies[0].value}`, 'x-requested-with': 'test' };
    builtin = (await made(admin.get('/api/report-types'), 200)).find((t: { builtin: boolean }) => t.builtin);
  });
  afterAll(async () => {
    await shutdown(app);
  });

  it('refuses a new report type whose values are of the wrong kind, and makes none', async () => {
    const before = count('report_types');
    await each(
      (body) => admin.post('/api/report-types', body),
      [
        [[], OBJECT],
        [{}, 'name is required'],
        [{ name: 5 }, 'name must be text'],
        [{ name: null }, 'name must be text'],
        [{ name: ['Board'] }, 'name must be text'],
        [{ name: 'T', description: 5 }, 'description must be text'],
        [{ name: 'T', format: ['a4p'] }, 'format must be text'],
        [{ name: 'T', definition: [] }, 'definition must be an object'],
        [{ name: 'T', definition: 'x' }, 'definition must be an object'],
      ],
    );
    await each(type, [
      [{ format: 5 }, 'definition.format must be text'],
      [{ header: 'x' }, 'definition.header must be an object'],
      [{ header: { logo: 'no' } }, 'definition.header.logo must be true or false'],
      [{ footer: [] }, 'definition.footer must be an object'],
      [{ footer: { text: 5 } }, 'definition.footer.text must be text or an object'],
      [{ footer: { text: { en: 5 } } }, 'definition.footer.text.en must be text'],
      [{ footer: { period: 0 } }, 'definition.footer.period must be true or false'],
      [{ fields: 'x' }, 'definition.fields must be a list'],
      [{ pages: {} }, 'definition.pages must be a list'],
      [{ pages: [null] }, 'definition.pages[0] must be an object'],
      [{ pages: [{ id: 5 }] }, 'definition.pages[0].id must be text'],
      [{ pages: [{ title: ['x'] }] }, 'definition.pages[0].title must be text or an object'],
      [{ pages: [{ hideIfEmpty: 'no' }] }, 'definition.pages[0].hideIfEmpty must be true or false'],
      [{ pages: [{ blocks: 'x' }] }, 'definition.pages[0].blocks must be a list'],
    ]);
    const field = 'definition.fields[0]';
    await each(withField, [
      [null, `${field} must be an object`],
      [{ key: 5, type: 'text' }, `${field}.key must be text`],
      [{ key: 'a', type: 5 }, `${field}.type must be text`],
      [{ key: 'a', type: 'text', label: 5 }, `${field}.label must be text or an object`],
      [{ key: 'a', type: 'text', label: { de: 5 } }, `${field}.label.de must be text`],
      [{ key: 'a', type: 'text', help: true }, `${field}.help must be text or an object`],
      [{ key: 'c', type: 'choice', options: 'a,b' }, `${field}.options must be a list`],
      [{ key: 'c', type: 'choice', options: [1, 2] }, `${field}.options[0] must be text`],
      [{ key: 'l', type: 'list', columns: 'x' }, `${field}.columns must be a list`],
      [{ key: 'l', type: 'list', columns: [null] }, `${field}.columns[0] must be an object`],
      [{ key: 'l', type: 'list', columns: [{ key: 'c', type: ['number'] }] }, `${field}.columns[0].type must be text`],
      [
        { key: 'l', type: 'list', columns: [{ key: 'c', type: 'choice', options: [{ a: 1 }] }] },
        `${field}.columns[0].options[0] must be text`,
      ],
      [{ key: 'r', type: 'records', module: ['risks'] }, `${field}.module must be text`],
      [{ key: 'r', type: 'records', module: 'risks', filter: 'x' }, `${field}.filter must be an object`],
      [{ key: 'r', type: 'records', module: 'risks', limit: '5' }, `${field}.limit must be a number`],
      [{ key: 'r', type: 'records', module: 'risks', limit: null }, `${field}.limit must be a number`],
      [{ key: 'k', type: 'calc', measures: 'x' }, `${field}.measures must be a list`],
      [{ key: 'k', type: 'calc', measures: [5] }, `${field}.measures[0] must be an object`],
      [{ key: 'k', type: 'calc', measures: [COUNT], formula: 5 }, `${field}.formula must be text`],
      [{ key: 'n', type: 'number', unit: 5 }, `${field}.unit must be text`],
      [{ key: 'n', type: 'number', decimals: '2' }, `${field}.decimals must be a number`],
    ]);
    const block = 'definition.pages[0].blocks[0]';
    await each(withBlock, [
      [null, `${block} must be an object`],
      [{}, `${block}.type is required`],
      [{ type: ['text'] }, `${block}.type must be text`],
      [{ id: 5, type: 'divider' }, `${block}.id must be text`],
      [{ type: 'divider', x: '3' }, `${block}.x must be a number`],
      [{ type: 'divider', y: null }, `${block}.y must be a number`],
      [{ type: 'divider', w: true }, `${block}.w must be a number`],
      [{ type: 'divider', h: [3] }, `${block}.h must be a number`],
      [{ type: 'text', title: 5 }, `${block}.title must be text or an object`],
      [{ type: 'stat', options: 'x' }, `${block}.options must be an object`],
      [{ type: 'stat', options: [1] }, `${block}.options must be an object`],
    ]);
    expect(count('report_types')).toBe(before);
  });

  it('goes on saying in the words of the service what a layout lacks, and bringing it into shape', async () => {
    const before = count('report_types');
    await each(withField, [
      [{ type: 'text' }, KEY],
      [{ key: 'Bad Key', type: 'text' }, KEY],
      [{ key: 'a' }, 'Field "a" has an unknown type'],
      [{ key: 'a', type: 'nope' }, 'Field "a" has an unknown type'],
      [{ key: 'l', type: 'list' }, 'The list "l" needs at least one column'],
      [{ key: 'l', type: 'list', columns: [] }, 'The list "l" needs at least one column'],
      [{ key: 'l', type: 'list', columns: [{ key: 'Bad Key' }] }, 'A column of the list "l" needs a valid key'],
      [{ key: 'k', type: 'calc' }, 'A computed KPI needs at least one measure'],
      [{ key: 'k', type: 'calc', measures: [] }, 'A computed KPI needs at least one measure'],
      [
        { key: 'k', type: 'calc', measures: [{ ...COUNT, source: 'nope' }] },
        'a: source must be one of topdesk_assets, topdesk_incidents, graph, records, http',
      ],
    ]);
    await refused(
      type({
        fields: [
          { key: 'a', type: 'text' },
          { key: 'a', type: 'number' },
        ],
      }),
      'Two fields have the same key',
      'twice',
    );
    await refused(withBlock({ type: 'nope' }), 'Unknown block "nope"', 'block');
    await refused(
      withBlock({ type: 'image', options: { src: 'x' } }),
      'An image must be a PNG, JPEG, WebP or SVG file below 400 KB',
      'image',
    );
    await refused(admin.post('/api/report-types', { name: '   ' }), 'name is required', 'blank');
    expect(count('report_types')).toBe(before);

    const t = await made(
      type(
        {
          format: 'poster',
          header: null,
          footer: { text: { en: 'Internal', de: null } },
          fields: [
            { key: 'r', type: 'records', module: 'risks', limit: 500, filter: { field: 'x', op: 'nope' } },
            { key: 'n', type: 'number', decimals: 9, unit: 'a unit that is far too long', label: null },
            { key: 'c', type: 'choice', options: [' a ', '', 'b'], label: { en: 'Choice', de: 'Auswahl' } },
            { key: 'l', type: 'list', columns: [{ key: 'c', type: 'nope', label: 'C' }] },
          ],
          pages: [{ blocks: [{ type: 'divider', x: 2.6, y: 99, w: 4, h: 0 }] }],
        },
        { name: ` ${'n'.repeat(130)} `, description: null },
      ),
    );
    expect(t.name).toBe('n'.repeat(120));
    expect(t.description).toBe('');
    expect(t.definition.format).toBe('slide');
    expect(t.definition.header).toEqual({ logo: true, title: true });
    expect(t.definition.footer).toEqual({ text: { en: 'Internal', de: '' }, pageNumbers: true, period: true });
    expect(t.definition.fields).toEqual([
      { key: 'r', label: 'r', type: 'records', module: 'risks', limit: 100 },
      { key: 'n', label: 'n', type: 'number', unit: 'a unit that ', decimals: 4 },
      { key: 'c', label: { en: 'Choice', de: 'Auswahl' }, type: 'choice', options: ['a', 'b'] },
      { key: 'l', label: 'l', type: 'list', columns: [{ key: 'c', label: 'C', type: 'text' }] },
    ]);
    expect(t.definition.pages).toHaveLength(1);
    expect(t.definition.pages[0]).toMatchObject({ title: '', hideIfEmpty: false });
    expect(t.definition.pages[0].blocks).toEqual([
      { id: expect.any(String), type: 'divider', x: 3, y: 7, w: 4, h: 1, title: '', options: {} },
    ]);

    // Nothing said, or null where a part may be left out: an empty layout in the format named next to it.
    for (const body of [{ name: 'Empty' }, { name: 'Empty', definition: null }, { name: 'Empty', format: 'a4p' }]) {
      const empty = await made(admin.post('/api/report-types', body));
      expect(empty.definition, JSON.stringify(body)).toEqual({
        format: 'format' in body ? 'a4p' : 'slide',
        fields: [],
        pages: [{ id: expect.any(String), title: '', blocks: [] }],
        header: { logo: true, title: true },
        footer: { text: '', pageNumbers: true, period: true },
      });
    }
    const nothing = await made(type({ fields: null, pages: null, header: null, footer: null }));
    expect(nothing.definition.fields).toEqual([]);
    expect(nothing.definition.pages).toHaveLength(1);
  });

  it('gives a layout the format slide when the format named is none', async () => {
    // The first three are properties every object has, and were saved as the format of a type.
    for (const format of ['toString', '__proto__', 'constructor', 'poster', '']) {
      expect((await made(type({ format }))).definition.format, format).toBe('slide');
      expect((await made(admin.post('/api/report-types', { name: 'By format', format }))).format, format).toBe('slide');
    }
    // A page of the format a4p has twelve rows, the others eight.
    for (const [format, rows] of [
      ['slide', 8],
      ['a4l', 8],
      ['a4p', 12],
    ] as const) {
      const t = await made(type({ format, pages: [{ blocks: [{ type: 'divider', h: 40 }] }] }));
      expect(t.definition.format).toBe(format);
      expect(t.definition.pages[0].blocks[0].h).toBe(rows);
    }
  });

  it('takes the layouts the pages send, and keeps the options of a block as they come', async () => {
    // The editor saves a built-in type as a new one, with the layout it was given.
    const types = (await made(admin.get('/api/report-types'), 200)) as { key: string; builtin: boolean }[];
    const builtins = types.filter((t) => t.builtin);
    expect(builtins.length).toBeGreaterThan(2);
    for (const { key } of builtins) {
      const original = await made(admin.get(`/api/report-types/${key}`), 200);
      const copy = await made(
        admin.post('/api/report-types', {
          name: `${original.name} of ours`,
          description: original.description,
          definition: original.definition,
        }),
      );
      expect(copy.definition, key).toEqual(original.definition);
      // And saves it again with what it got back.
      const again = await made(
        admin.patch(`/api/report-types/${copy.id}`, {
          name: copy.name,
          description: copy.description,
          definition: copy.definition,
        }),
        200,
      );
      expect(again.definition, key).toEqual(original.definition);
    }
    // The dialog for a new type.
    const fresh = await made(
      admin.post('/api/report-types', {
        name: 'From the dialog',
        description: '',
        definition: {
          format: 'a4l',
          header: { logo: true, title: true },
          footer: { text: '{{org}}', pageNumbers: true, period: true },
          fields: [],
          pages: [{ id: 'p1', title: '', blocks: [] }],
        },
      }),
    );
    expect(fresh.definition).toEqual({
      format: 'a4l',
      fields: [],
      pages: [{ id: 'p1', title: '', hideIfEmpty: false, blocks: [] }],
      header: { logo: true, title: true },
      footer: { text: '{{org}}', pageNumbers: true, period: true },
    });
    // Which options a block has depends on its type: none of them is dropped, whatever it is called and holds.
    const options = {
      field: 'note',
      size: 'xl',
      columns: ['ref', 'title'],
      nested: { deep: [1, 'a', null, true, { more: 'x' }] },
      nobodyKnows: 0,
    };
    const kept = await made(withBlock({ id: 'b', type: 'field', title: { en: 'Note', de: 'Notiz' }, options }));
    expect(kept.definition.pages[0].blocks[0]).toEqual({
      id: 'b',
      type: 'field',
      x: 0,
      y: 0,
      w: 6,
      h: 2,
      title: { en: 'Note', de: 'Notiz' },
      options,
    });
    // A filter that cannot be read is dropped, and the block is saved without it.
    const loose = await made(withBlock({ type: 'records', options: { module: 'risks', filter: { field: 'x' } } }));
    expect(loose.definition.pages[0].blocks[0].options).toEqual({ module: 'risks' });
  });

  it('changes and copies a report type only with values of the right kind', async () => {
    const t = await made(type(DEF, { description: 'As it was' }));
    const url = `/api/report-types/${t.id}`;
    const now = async () => {
      const { name, description, definition } = await made(admin.get(url), 200);
      return { name, description, definition };
    };
    const was = await now();
    await each(
      (body) => admin.patch(url, body),
      [
        [[], OBJECT],
        // These two were saved as the text "null".
        [{ name: null }, 'name must be text'],
        [{ description: null }, 'description must be text'],
        [{ name: 5 }, 'name must be text'],
        [{ description: ['a'] }, 'description must be text'],
        [{ definition: [] }, 'definition must be an object'],
        [{ definition: null }, 'definition must be an object'],
        [{ definition: { ...DEF, pages: 'x' } }, 'definition.pages must be a list'],
        [{ definition: { ...DEF, fields: [{ key: 'Bad Key', type: 'text' }] } }, KEY],
        [{ name: '  ' }, 'name is required'],
      ],
    );
    expect(await now()).toEqual(was);
    // Nothing sent, and nothing in what is sent: the type stays as it is.
    expect((await bare('PATCH', url)).status).toBe(200);
    await made(admin.patch(url, {}), 200);
    await made(admin.patch(url, { format: 'a4p', builtin: true, key: 'mine' }), 200);
    expect(await now()).toEqual(was);

    const changed = await made(admin.patch(url, { name: ' Renamed ', description: '' }), 200);
    expect(changed).toMatchObject({ name: 'Renamed', description: '', builtin: false, key: null });
    expect(changed.definition).toEqual(was.definition);
    const emptied = await made(admin.patch(url, { definition: {} }), 200);
    expect(emptied.definition.fields).toEqual([]);
    expect(emptied.definition.pages).toHaveLength(1);

    // A built-in type is told what is wrong with a request first, and then that it cannot be changed.
    await refused(admin.patch(`/api/report-types/${builtin.key}`, { name: 5 }), 'name must be text', 'built-in');
    const fixed = await admin.patch(`/api/report-types/${builtin.key}`, { name: 'Mine' });
    expect(fixed.status).toBe(409);
    expect(fixed.body.error).toBe('A built-in report type cannot be changed. Duplicate it and change the copy.');
    expect((await admin.patch('/api/report-types/none-such', { name: 'x' })).status).toBe(404);

    const n = count('report_types');
    await each(
      (body) => admin.post(`${url}/duplicate`, body),
      [
        [[], OBJECT],
        [{ name: 5 }, 'name must be text'],
        [{ name: ['Copy'] }, 'name must be text'],
        [{ name: true }, 'name must be text'],
      ],
    );
    expect(count('report_types')).toBe(n);
    expect((await made(bare('POST', `${url}/duplicate`))).name).toBe('Renamed (copy)');
    expect((await made(admin.post(`${url}/duplicate`, { name: null }))).name).toBe('Renamed (copy)');
    expect((await made(admin.post(`${url}/duplicate`, { name: '  ' }))).name).toBe('Renamed (copy)');
    expect((await made(admin.post(`${url}/duplicate`, { name: ' Mine ' }))).name).toBe('Mine');
    const ofBuiltin = await made(admin.post(`/api/report-types/${builtin.key}/duplicate`, {}));
    expect(ofBuiltin).toMatchObject({ name: `${builtin.name} (copy)`, builtin: false });
    expect((await admin.post('/api/report-types/none-such/duplicate', {})).status).toBe(404);
  });

  it('fills an unsaved layout only for a period of days there are', async () => {
    const preview = (body: unknown) => admin.post('/api/report-types/preview', body);
    const before = count('report_types');
    await each(preview, [
      [[], OBJECT],
      [{}, 'definition is required'],
      [{ definition: DEF }, 'period is required'],
      [{ definition: [], period: Q3 }, 'definition must be an object'],
      [{ definition: { ...DEF, format: 5 }, period: Q3 }, 'definition.format must be text'],
      [{ definition: DEF, period: null }, 'period must be an object'],
      [{ definition: DEF, period: 'Q3' }, 'period must be an object'],
      [{ definition: DEF, period: { ...Q3, start: 5 } }, 'period.start must be text'],
      // The 30th of February was taken, and the report covered days there are not.
      [{ definition: DEF, period: { ...Q3, start: '2026-02-30' } }, 'period.start must be a date (YYYY-MM-DD)'],
      [
        { definition: DEF, period: { start: '2026-02-01', end: '2026-02-31' } },
        'period.end must be a date (YYYY-MM-DD)',
      ],
      [{ definition: DEF, period: { ...Q3, end: '30.09.2026' } }, 'period.end must be a date (YYYY-MM-DD)'],
      [{ definition: DEF, period: { ...Q3, compare: 5 } }, 'period.compare must be text'],
      // These gave the comparison with the span before, without a word.
      [
        { definition: DEF, period: { ...Q3, compareStart: 'abc', compareEnd: '2025-09-30' } },
        'period.compareStart must be a date (YYYY-MM-DD)',
      ],
      [
        { definition: DEF, period: { ...Q3, compareStart: '2025-07-01', compareEnd: '2025-02-30' } },
        'period.compareEnd must be a date (YYYY-MM-DD)',
      ],
      [
        { definition: DEF, period: { ...Q3, compareStart: '2025-07-01', compareEnd: 5 } },
        'period.compareEnd must be text',
      ],
      [{ definition: DEF, period: Q3, values: [] }, 'values must be an object'],
      [{ definition: DEF, period: Q3, values: 'x' }, 'values must be an object'],
      [{ definition: DEF, period: Q3, language: ['de'] }, 'language must be text'],
      [{ definition: DEF, period: Q3, title: 5 }, 'title must be text'],
    ]);
    // What a period needs, the service says.
    await refused(preview({ definition: DEF, period: {} }), DAYS, 'no days');
    await refused(preview({ definition: DEF, period: { start: '2026-07-01' } }), DAYS, 'no end');
    await refused(preview({ definition: DEF, period: { start: null, end: null } }), DAYS, 'null');
    await refused(
      preview({ definition: DEF, period: { start: '2026-09-30', end: '2026-07-01' } }),
      'The end date is before the start date',
      'reversed',
    );
    await refused(preview({ definition: { fields: [{ key: 'Bad Key', type: 'text' }] }, period: Q3 }), KEY, 'field');

    // As the editor sends it: the period it offers carries a name, and the comparison may be empty.
    const shown = await made(
      preview({
        definition: DEF,
        period: { ...Q3, key: 'last_quarter', label: 'Last quarter', compareStart: '', compareEnd: null },
        values: {},
        language: 'de',
        title: 'Preview',
      }),
      200,
    );
    expect(Object.keys(shown)).toEqual(['definition', 'data']);
    expect(shown.definition.fields.map((f: { key: string }) => f.key)).toEqual(['note', 'n', 'picked', 'sure', 'rows']);
    expect(shown.data).toMatchObject({
      title: 'Preview',
      language: 'de',
      period: { ...Q3, compareStart: '2026-03-31', compareEnd: '2026-06-30' },
    });
    const period = async (more: object) =>
      (await made(preview({ definition: {}, period: { ...Q3, ...more } }), 200)).data.period;
    expect(await period({ compare: 'none' })).toEqual({ ...Q3, compareStart: null, compareEnd: null });
    expect(await period({ compare: 'bogus' })).toMatchObject({ compareStart: '2026-03-31' });
    expect(await period({ compareStart: '2025-07-01', compareEnd: '2025-09-30' })).toEqual({
      ...Q3,
      compareStart: '2025-07-01',
      compareEnd: '2025-09-30',
    });
    // One day of two, or the last before the first: the span before the period.
    expect(await period({ compareStart: '2025-07-01' })).toMatchObject({ compareStart: '2026-03-31' });
    expect(await period({ compareStart: '2025-09-30', compareEnd: '2025-07-01' })).toMatchObject({
      compareStart: '2026-03-31',
      compareEnd: '2026-06-30',
    });
    // A language there is none of: the one of the caller. Values that fit no field are left out.
    const other = await made(
      preview({ definition: DEF, period: Q3, language: 'fr', values: { note: 'Typed', n: '7', nope: 1 }, title: null }),
      200,
    );
    expect(other.data).toMatchObject({ language: 'en', title: '' });
    expect(other.data.fields.note.value).toBe('Typed');
    expect(other.data.fields.n.value).toBe(7);
    expect(count('report_types')).toBe(before);
  });

  it('schedules reports only with a cadence there is and switches that are true or false', async () => {
    const t = await made(type(DEF));
    const add = (more: object) =>
      admin.post('/api/report-schedules', { typeId: t.id, title: 'Board', cadence: 'quarterly', ...more });
    const schedules = count('report_schedules');
    const reports = count('reports');
    await each(
      (body) => admin.post('/api/report-schedules', body),
      [
        [[], OBJECT],
        [{}, 'typeId is required'],
        [{ typeId: t.id }, 'title is required'],
        [{ typeId: t.id, title: 'Board' }, 'cadence is required'],
      ],
    );
    await each(add, [
      // A list with one id in it was taken for the id.
      [{ typeId: [t.id] }, 'typeId must be text'],
      [{ typeId: null }, 'typeId must be text'],
      [{ typeId: '' }, 'typeId is required'],
      // These were saved as the title "null" and "5".
      [{ title: null }, 'title must be text'],
      [{ title: 5 }, 'title must be text'],
      [{ cadence: 'weekly' }, CADENCE],
      [{ cadence: ['monthly'] }, CADENCE],
      [{ cadence: 5 }, CADENCE],
      [{ cadence: null }, CADENCE],
      [{ language: 5 }, 'language must be text'],
      // "no" and "false" counted as yes.
      [{ copyPrevious: 'no' }, 'copyPrevious must be true or false'],
      [{ copyPrevious: null }, 'copyPrevious must be true or false'],
      [{ enabled: 'false' }, 'enabled must be true or false'],
      [{ enabled: 0 }, 'enabled must be true or false'],
      // And these made a draft at once.
      [{ startNow: 'no' }, 'startNow must be true or false'],
      [{ startNow: 1 }, 'startNow must be true or false'],
      // What the service goes on saying.
      [{ typeId: 'none-such' }, 'typeId must be a report type'],
      [{ typeId: builtin.key }, 'typeId must be a report type'],
      [{ title: '   ' }, 'title is required'],
    ]);
    expect(count('report_schedules')).toBe(schedules);
    expect(count('reports')).toBe(reports);

    const s = await made(add({}));
    expect(s).toMatchObject({
      typeId: t.id,
      title: 'Board',
      cadence: 'quarterly',
      language: 'en',
      copyPrevious: true,
      enabled: true,
      lastReportId: null,
    });
    expect(count('reports')).toBe(reports);
    // As the page sends it, with every switch said.
    const full = await made(
      add({
        title: ' Monthly ',
        language: 'de',
        cadence: 'monthly',
        copyPrevious: false,
        enabled: false,
        startNow: true,
      }),
    );
    expect(full).toMatchObject({ title: 'Monthly', language: 'de', cadence: 'monthly', copyPrevious: false });
    expect(full.enabled).toBe(false);
    expect(count('reports')).toBe(reports);
    const started = await made(add({ title: 'At once', startNow: true, language: 'fr' }));
    expect(started.language).toBe('en');
    expect(count('reports')).toBe(reports + 1);
    expect(started.lastReportId).toEqual(expect.any(String));

    const url = `/api/report-schedules/${s.id}`;
    const now = async () =>
      (await made(admin.get('/api/report-schedules'), 200)).find((x: { id: string }) => x.id === s.id);
    const was = await now();
    await each(
      (body) => admin.patch(url, body),
      [
        [[], OBJECT],
        [{ typeId: [t.id] }, 'typeId must be text'],
        [{ title: null }, 'title must be text'],
        [{ title: ['a'] }, 'title must be text'],
        [{ cadence: ['monthly'] }, CADENCE],
        [{ cadence: 'weekly' }, CADENCE],
        [{ language: 5 }, 'language must be text'],
        // Null switched a schedule off, and "no" on.
        [{ enabled: null }, 'enabled must be true or false'],
        [{ enabled: 'no' }, 'enabled must be true or false'],
        [{ copyPrevious: 0 }, 'copyPrevious must be true or false'],
        [{ typeId: 'none-such' }, 'typeId must be a report type'],
        [{ title: '' }, 'title is required'],
      ],
    );
    expect(await now()).toEqual(was);
    expect((await bare('PATCH', url)).status).toBe(200);
    await made(admin.patch(url, { cadence: null, language: null, startNow: true, lastPeriodEnd: '2020-01-01' }), 200);
    expect(await now()).toEqual(was);
    expect(count('reports')).toBe(reports + 1);
    // The page sends the whole entry back.
    const changed = await made(
      admin.patch(url, { ...was, title: 'Renamed', cadence: 'yearly', enabled: false, language: 'de' }),
      200,
    );
    expect(changed).toMatchObject({
      title: 'Renamed',
      cadence: 'yearly',
      enabled: false,
      language: 'de',
      typeId: t.id,
    });
    expect((await made(admin.patch(url, { language: 'fr' }), 200)).language).toBe('en');
    expect((await admin.patch('/api/report-schedules/none-such', { title: 'x' })).status).toBe(404);
    await refused(admin.patch('/api/report-schedules/none-such', { title: 5 }), 'title must be text', 'unknown');
  });

  it('makes a report only for a type named as text and a period of days there are', async () => {
    const t = await made(type(DEF));
    const add = (more: object) => report({ typeId: t.id, ...more });
    const before = count('reports');
    await each(
      (body) => admin.post('/api/reports', body),
      [
        [[], OBJECT],
        // Without a type the answer was 404: Report type not found.
        [{}, 'typeId is required'],
        [{ title: 'Q3', period: Q3 }, 'typeId is required'],
        [{ typeId: '', title: 'Q3', period: Q3 }, 'typeId is required'],
        [{ typeId: null, title: 'Q3', period: Q3 }, 'typeId must be text'],
        // A list with one id in it was taken for the id.
        [{ typeId: [t.id], title: 'Q3', period: Q3 }, 'typeId must be text'],
        [{ typeId: t.id, period: Q3 }, 'title is required'],
      ],
    );
    await each(add, [
      [{ title: 5 }, 'title must be text'],
      [{ title: null }, 'title must be text'],
      [{ title: ['Q3'] }, 'title must be text'],
      [{ language: ['de'] }, 'language must be text'],
      [{ period: 'Q3' }, 'period must be an object'],
      [{ period: [] }, 'period must be an object'],
      [{ period: { ...Q3, start: 5 } }, 'period.start must be text'],
      [{ period: { start: '2026-02-30', end: '2026-03-31' } }, 'period.start must be a date (YYYY-MM-DD)'],
      [
        { period: { ...Q3, compareStart: 'abc', compareEnd: 'def' } },
        'period.compareStart must be a date (YYYY-MM-DD)',
      ],
      [{ period: undefined, start: 5, end: '2026-09-30' }, 'start must be text'],
      [{ period: undefined, start: '2026-07-01', end: '2026-06-31' }, 'end must be a date (YYYY-MM-DD)'],
      // 0 and false counted as none, and a list with one id in it as the id.
      [{ copyFrom: 0 }, 'copyFrom must be text'],
      [{ copyFrom: false }, 'copyFrom must be text'],
      [{ copyFrom: ['x'] }, 'copyFrom must be text'],
      // What the service goes on saying.
      [{ title: '   ' }, 'title is required'],
      [{ period: undefined }, DAYS],
      [{ period: null }, DAYS],
      [{ period: {} }, DAYS],
      [{ period: { start: '2026-09-30', end: '2026-07-01' } }, 'The end date is before the start date'],
    ]);
    for (const [more, error] of [
      [{ typeId: 'none-such' }, 'Report type not found'],
      [{ copyFrom: 'none-such' }, 'Report not found'],
    ] as const) {
      const res = await add(more);
      expect(res.body, JSON.stringify(more)).toEqual({ error });
      expect(res.status).toBe(404);
    }
    expect(count('reports')).toBe(before);

    // As the page sends it, with and without a comparison.
    const first = await made(add({ language: 'de', period: { ...Q3, compare: 'none' } }));
    expect(await stored(first.id)).toMatchObject({
      typeId: t.id,
      title: 'Q3',
      language: 'de',
      status: 'draft',
      period: { ...Q3, compareStart: null, compareEnd: null },
      values: {},
    });
    const compared = await made(
      add({ title: ` ${'q'.repeat(210)} `, period: { ...Q3, compareStart: '2025-07-01', compareEnd: '2025-09-30' } }),
    );
    expect(await stored(compared.id)).toMatchObject({
      title: 'q'.repeat(200),
      language: 'en',
      period: { ...Q3, compareStart: '2025-07-01', compareEnd: '2025-09-30' },
    });
    // The days next to the rest, a type by its key, a language there is none of, and what nobody asked for.
    const flat = await made(
      admin.post('/api/reports', {
        typeId: builtin.key,
        title: 'Flat',
        start: '2026-01-01',
        end: '2026-03-31',
        language: 'fr',
        copyFrom: '',
        status: 'published',
        values: { note: 'Not yet' },
      }),
    );
    expect(await stored(flat.id)).toMatchObject({
      typeId: builtin.id,
      language: 'en',
      status: 'draft',
      period: { start: '2026-01-01', end: '2026-03-31', compareStart: '2025-10-03', compareEnd: '2025-12-31' },
      values: {},
    });
    // The texts and lists of another report are taken, the selection of records is not.
    await made(
      admin.patch(`/api/reports/${first.id}`, { values: { note: 'Carried over', n: 4, sure: true, picked: ['x'] } }),
      200,
    );
    const next = await made(
      add({ title: 'Q4', period: { start: '2026-10-01', end: '2026-12-31' }, copyFrom: first.id }),
    );
    expect((await stored(next.id)).values).toEqual({ note: 'Carried over', n: 4, sure: true });

    const previous = (query: string) => admin.get(`/api/reports/previous${query}`);
    await refused(previous(''), 'type is required', 'no type');
    await refused(previous('?type='), 'type is required', 'empty type');
    await refused(previous('?before=2026-09-30'), 'type is required', 'only before');
    await refused(previous(`?type=${t.id}&before=abc`), 'before must be a date (YYYY-MM-DD)', 'no date');
    await refused(previous(`?type=${t.id}&before=2026-02-30`), 'before must be a date (YYYY-MM-DD)', 'no day');
    expect((await made(previous(`?type=${t.id}`), 200)).previous).toMatchObject({
      id: next.id,
      period_end: '2026-12-31',
    });
    expect((await made(previous(`?type=${t.id}&before=`), 200)).previous).toMatchObject({ id: next.id });
    expect((await made(previous(`?type=${t.id}&before=2026-09-30`), 200)).previous.period_end).toBe('2026-09-30');
    expect((await made(previous(`?type=${t.id}&before=2026-01-01`), 200)).previous).toBeNull();
    expect((await made(previous('?type=none-such'), 200)).previous).toBeNull();
  });

  it('changes, drafts, publishes and reopens a report only with values of the right kind', async () => {
    const t = await made(type(DEF));
    const { id } = await made(report({ typeId: t.id }));
    const url = `/api/reports/${id}`;
    await made(admin.patch(url, { values: { note: 'Typed', n: 4, sure: true, picked: ['x'] } }), 200);
    const now = async () => {
      const { title, language, period, values, status } = await stored(id);
      return { title, language, period, values, status };
    };
    const was = await now();
    expect(was.values).toEqual({ note: 'Typed', n: 4, sure: true, picked: ['x'] });
    await each(
      (body) => admin.patch(url, body),
      [
        [[], OBJECT],
        // These were saved as the title "null" and "5".
        [{ title: null }, 'title must be text'],
        [{ title: 5 }, 'title must be text'],
        [{ language: ['en'] }, 'language must be text'],
        [{ period: 'x' }, 'period must be an object'],
        [{ period: [] }, 'period must be an object'],
        [{ period: { ...Q3, start: '2026-02-30' } }, 'period.start must be a date (YYYY-MM-DD)'],
        [{ period: { ...Q3, compareStart: 'abc' } }, 'period.compareStart must be a date (YYYY-MM-DD)'],
        // These were passed over without a word.
        [{ values: 'x' }, 'values must be an object'],
        [{ values: [] }, 'values must be an object'],
        [{ values: 5 }, 'values must be an object'],
        // What the service goes on saying.
        [{ title: '  ' }, 'title is required'],
        [{ period: {} }, DAYS],
        [{ period: { start: '2026-09-30', end: '2026-07-01' } }, 'The end date is before the start date'],
      ],
    );
    expect(await now()).toEqual(was);
    // Nothing sent, null where a part may be left out, and what nobody asked for: the report stays as it is.
    expect((await bare('PATCH', url)).status).toBe(200);
    await made(admin.patch(url, { period: null, values: null, language: null }), 200);
    await made(admin.patch(url, { language: 'fr', typeId: 'other', status: 'published', start: '2020-01-01' }), 200);
    await made(admin.patch(url, { values: { nope: 'x' } }), 200);
    expect(await now()).toEqual(was);

    // The page saves a field by itself, and the dialog the title, the language and the period.
    await made(admin.patch(url, { values: { note: 'Saved by itself' } }), 200);
    await made(admin.patch(url, { title: ' Q3 again ', language: 'de', period: { ...Q3, compare: 'none' } }), 200);
    expect(await now()).toEqual({
      title: 'Q3 again',
      language: 'de',
      period: { ...Q3, compareStart: null, compareEnd: null },
      values: { ...was.values, note: 'Saved by itself' },
      status: 'draft',
    });
    // A value that does not fit its field is saved as empty, as before: what a field holds, its type says.
    await made(admin.patch(url, { values: { note: 5, n: 'abc', sure: 'yes', picked: 'x', rows: 'x' } }), 200);
    expect((await now()).values).toEqual({ note: '', n: null, sure: false, picked: null, rows: [] });
    await made(admin.patch(url, { values: { n: '7', rows: [{ what: 'A', much: '3' }, null] } }), 200);
    expect((await now()).values).toMatchObject({
      n: 7,
      rows: [
        { what: 'A', much: 3 },
        { what: '', much: null },
      ],
    });
    // Null empties a field, and gives a selection of records back to the server.
    await made(admin.patch(url, { values: { note: null, picked: null } }), 200);
    expect(Object.keys((await now()).values).sort()).toEqual(['n', 'rows', 'sure']);

    const draft = (body: unknown) => admin.post(`${url}/draft`, body);
    await each(draft, [
      [[], OBJECT],
      [{}, 'field is required'],
      [{ field: 5 }, 'field must be text'],
      [{ field: null }, 'field must be text'],
      [{ field: ['note'] }, 'field must be text'],
    ]);
    await refused(bare('POST', `${url}/draft`), 'field is required', 'no body');
    const none = await draft({ field: 'note' });
    expect(none.body).toEqual({ error: 'No AI connection is set up' });
    expect(none.status).toBe(409);

    // Publishing and reopening take nothing: a call without a body does as well as one with.
    expect(await bare('POST', `${url}/publish`)).toEqual({ status: 200, body: { id } });
    expect((await now()).status).toBe('published');
    const again = await admin.post(`${url}/publish`, { anything: 1 });
    expect(again.body).toEqual({ error: 'This report is already published' });
    expect(again.status).toBe(409);
    // A published report says what is wrong with a request first, and then that it cannot be changed.
    await refused(admin.patch(url, { title: 5 }), 'title must be text', 'published');
    const closed = await admin.patch(url, { title: 'Later' });
    expect(closed.body).toEqual({ error: 'A published report cannot be changed. Reopen it first.' });
    expect(closed.status).toBe(409);
    expect(await bare('POST', `${url}/reopen`)).toEqual({ status: 200, body: { id } });
    expect((await now()).status).toBe('draft');
    expect((await admin.post(`${url}/reopen`, {})).status).toBe(409);

    await refused(admin.patch('/api/reports/none-such', { title: 5 }), 'title must be text', 'unknown');
    expect((await admin.patch('/api/reports/none-such', { title: 'x' })).status).toBe(404);
    expect((await admin.post('/api/reports/none-such/publish', {})).status).toBe(404);
    expect((await admin.del(url)).body).toEqual({ ok: true });
    expect((await admin.get(url)).status).toBe(404);
  });

  it('asks who is calling before it says what is wrong with a request', async () => {
    const t = await made(type(DEF));
    const r = await made(report({ typeId: t.id }));
    const s = await made(admin.post('/api/report-schedules', { typeId: t.id, title: 'Board', cadence: 'yearly' }));
    const nobody = client(app);
    for (const [method, url, body] of [
      ['post', '/api/report-types', { name: 5 }],
      ['patch', `/api/report-types/${t.id}`, { name: 5 }],
      ['post', `/api/report-types/${t.id}/duplicate`, { name: 5 }],
      ['post', '/api/report-types/preview', {}],
      ['post', '/api/report-schedules', { cadence: 'weekly' }],
      ['patch', `/api/report-schedules/${s.id}`, { enabled: 'no' }],
      ['post', '/api/reports', {}],
      ['patch', `/api/reports/${r.id}`, { values: 'x' }],
      ['post', `/api/reports/${r.id}/draft`, {}],
      ['post', `/api/reports/${r.id}/publish`, {}],
      ['post', `/api/reports/${r.id}/reopen`, {}],
      ['get', '/api/reports/previous', undefined],
      ['get', '/api/reports', undefined],
      ['get', `/api/reports/${r.id}`, undefined],
      ['get', '/api/report-types', undefined],
      ['get', `/api/report-types/${t.id}`, undefined],
      ['get', '/api/report-sources', undefined],
      ['get', '/api/report-schedules', undefined],
    ] as const) {
      const res = method === 'get' ? await nobody.get(url) : await nobody[method](url, body);
      expect(res.body, url).toEqual({ error: 'Authentication required' });
      expect(res.status).toBe(401);
    }
    // Somebody who may read reports and not change them is told what is wrong first, and then that they may not.
    await refused(reader.post('/api/report-types', { name: 5 }), 'name must be text', 'reader');
    await refused(reader.post('/api/report-types/preview', { definition: DEF }), 'period is required', 'reader');
    await refused(
      reader.post('/api/report-schedules', { typeId: t.id, title: 5, cadence: 'yearly' }),
      'title must be text',
      'reader',
    );
    await refused(reader.post('/api/reports', { title: 'Q3', period: Q3 }), 'typeId is required', 'reader');
    await refused(reader.patch(`/api/reports/${r.id}`, { values: [] }), 'values must be an object', 'reader');
    await refused(reader.post(`/api/reports/${r.id}/draft`, {}), 'field is required', 'reader');
    for (const res of [
      await reader.post('/api/report-types', { name: 'No' }),
      await reader.patch(`/api/report-types/${t.id}`, { name: 'No' }),
      await reader.post(`/api/report-types/${t.id}/duplicate`, {}),
      await reader.post('/api/report-types/preview', { definition: DEF, period: Q3 }),
      await reader.get('/api/report-sources'),
      await reader.post('/api/report-schedules', { typeId: t.id, title: 'No', cadence: 'yearly' }),
      await reader.patch(`/api/report-schedules/${s.id}`, { enabled: false }),
      await reader.del(`/api/report-schedules/${s.id}`),
      await reader.post('/api/reports', { typeId: t.id, title: 'Q3', period: Q3 }),
      await reader.patch(`/api/reports/${r.id}`, { title: 'No' }),
      await reader.post(`/api/reports/${r.id}/draft`, { field: 'note' }),
      await reader.post(`/api/reports/${r.id}/publish`, {}),
      await reader.del(`/api/reports/${r.id}`),
      await reader.del(`/api/report-types/${t.id}`),
    ])
      expect(res.status, JSON.stringify(res.body)).toBe(403);
    // What they may: read.
    expect((await made(reader.get('/api/reports'), 200)).can).toEqual({ write: false, design: false });
    expect((await made(reader.get(`/api/reports/${r.id}`), 200)).can).toEqual({ write: false });
    expect((await made(reader.get(`/api/reports/previous?type=${t.id}`), 200)).previous.id).toBe(r.id);
    expect((await reader.get(`/api/report-types/${t.id}`)).status).toBe(200);
    expect((await reader.get('/api/report-schedules')).status).toBe(200);
  });

  it('describes the report routes in the API reference from their schemas', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const at = (path: string, method = 'post') => spec.paths[path][method];
    const body = (path: string, method = 'post') => at(path, method).requestBody.content['application/json'].schema;

    const start = body('/api/report-types');
    expect(start.required).toEqual(['name']);
    expect(Object.keys(start.properties)).toEqual(['name', 'description', 'definition', 'format']);
    const definition = start.properties.definition.anyOf[0];
    expect(definition.required).toBeUndefined();
    expect(Object.keys(definition.properties)).toEqual(['format', 'header', 'footer', 'fields', 'pages']);
    expect(definition.properties.format.description).toMatch(/^slide, a4l, a4p: /);
    const field = definition.properties.fields.anyOf[0].items;
    expect(Object.keys(field.properties)).toEqual([
      'key',
      'type',
      'label',
      'help',
      'options',
      'columns',
      'module',
      'filter',
      'limit',
      'measures',
      'formula',
      'unit',
      'decimals',
    ]);
    expect(field.properties.type.description).toBe(
      'What the field holds: text, longtext, number, date, choice, boolean, list, records, calc',
    );
    expect(field.properties.label.anyOf.map((x: { type: string }) => x.type)).toEqual(['string', 'object', 'null']);
    expect(Object.keys(field.properties.columns.anyOf[0].items.properties)).toEqual([
      'key',
      'label',
      'type',
      'options',
    ]);
    const page = definition.properties.pages.anyOf[0].items;
    expect(Object.keys(page.properties)).toEqual(['id', 'title', 'hideIfEmpty', 'blocks']);
    const block = page.properties.blocks.anyOf[0].items;
    expect(block.required).toEqual(['type']);
    expect(Object.keys(block.properties)).toEqual(['id', 'type', 'x', 'y', 'w', 'h', 'title', 'options']);
    expect(block.properties.type.description).toMatch(/^What the block shows: heading, text, callout, image, /);
    expect(at('/api/report-types').responses[201].description).toBe('The report type, with its layout');

    const change = body('/api/report-types/{id}', 'patch');
    expect(change.required).toBeUndefined();
    expect(Object.keys(change.properties)).toEqual(['name', 'description', 'definition']);
    expect(Object.keys(change.properties.definition.properties)).toEqual(Object.keys(definition.properties));
    expect(Object.keys(body('/api/report-types/{id}/duplicate').properties)).toEqual(['name']);
    expect(at('/api/report-types/{id}', 'get').parameters[0].description).toBe(
      'The id of the report type, or the key of a built-in one',
    );

    const preview = body('/api/report-types/preview');
    expect(preview.required).toEqual(['definition', 'period']);
    expect(Object.keys(preview.properties)).toEqual(['definition', 'period', 'values', 'language', 'title']);
    const days = ['start', 'end', 'compare', 'compareStart', 'compareEnd'];
    expect(Object.keys(preview.properties.period.properties)).toEqual(days);
    expect(preview.properties.period.properties.start.anyOf[0]).toEqual({ type: 'string', format: 'date' });

    const schedule = body('/api/report-schedules');
    expect(schedule.required).toEqual(['typeId', 'title', 'cadence']);
    expect(Object.keys(schedule.properties)).toEqual([
      'typeId',
      'title',
      'cadence',
      'language',
      'copyPrevious',
      'enabled',
      'startNow',
    ]);
    expect(schedule.properties.cadence.anyOf.map((x: { const: string }) => x.const)).toEqual([
      'monthly',
      'quarterly',
      'half_yearly',
      'yearly',
    ]);
    expect(schedule.properties.enabled).toEqual({
      type: 'boolean',
      description: 'Whether drafts are made. Left out: true',
    });
    const rescheduled = body('/api/report-schedules/{id}', 'patch');
    expect(rescheduled.required).toBeUndefined();
    expect(Object.keys(rescheduled.properties)).toEqual([
      'typeId',
      'title',
      'cadence',
      'language',
      'copyPrevious',
      'enabled',
    ]);
    expect(rescheduled.properties.enabled.description).toBe('Whether drafts are made. Left out: as it is');

    const made = body('/api/reports');
    expect(made.required).toEqual(['typeId', 'title']);
    expect(Object.keys(made.properties)).toEqual(['typeId', 'title', 'language', 'period', ...days, 'copyFrom']);
    expect(Object.keys(made.properties.period.anyOf[0].properties)).toEqual(days);
    expect(at('/api/reports').responses[201].description).toBe('The id of the report');
    const changed = body('/api/reports/{id}', 'patch');
    expect(changed.required).toBeUndefined();
    expect(Object.keys(changed.properties)).toEqual(['title', 'language', 'period', 'values']);
    expect(body('/api/reports/{id}/draft').required).toEqual(['field']);
    expect(at('/api/reports/{id}/publish').requestBody).toBeUndefined();
    expect(at('/api/reports/{id}/reopen').requestBody).toBeUndefined();

    const previous = at('/api/reports/previous', 'get');
    expect(previous.parameters.map((p: { name: string; required: boolean }) => [p.name, p.required])).toEqual([
      ['type', true],
      ['before', false],
    ]);

    // Every route keeps the line it had in the reference, under Reports.
    for (const [method, path, summary] of [
      ['get', '/api/report-types', 'Report types'],
      ['post', '/api/report-types', 'Create a report type'],
      ['get', '/api/report-types/{id}', 'A report type with its layout'],
      ['patch', '/api/report-types/{id}', 'Change a report type'],
      ['delete', '/api/report-types/{id}', 'Delete a report type'],
      ['post', '/api/report-types/{id}/duplicate', 'Copy a report type'],
      ['post', '/api/report-types/preview', 'Fill an unsaved layout with the data of a period'],
      [
        'get',
        '/api/report-sources',
        'Registers, fields, KPIs, frameworks and ready-made figures a report type can use',
      ],
      ['get', '/api/report-schedules', 'Schedules that create a draft report when a calendar period has ended'],
      ['post', '/api/report-schedules', 'Create a report schedule'],
      ['patch', '/api/report-schedules/{id}', 'Change a report schedule'],
      ['delete', '/api/report-schedules/{id}', 'Delete a report schedule. Reports it created stay.'],
      ['get', '/api/reports', 'Reports'],
      ['post', '/api/reports', 'Create a draft report for a period'],
      ['get', '/api/reports/previous', 'The report of the same type before a date, to copy texts from'],
      [
        'get',
        '/api/reports/{id}',
        'A report with its layout and data: current data for a draft, frozen data once published',
      ],
      ['patch', '/api/reports/{id}', 'Fill in fields of a draft or change its title or period'],
      ['post', '/api/reports/{id}/publish', 'Freeze layout and data'],
      ['post', '/api/reports/{id}/reopen', 'Turn a published report back into a draft'],
      ['post', '/api/reports/{id}/draft', 'AI draft for a text field from the data of the report'],
      ['delete', '/api/reports/{id}', 'Delete a report'],
    ] as const) {
      expect(at(path, method).summary, `${method} ${path}`).toBe(summary);
      expect(at(path, method).tags, `${method} ${path}`).toEqual(['Reports']);
    }
  });
});
