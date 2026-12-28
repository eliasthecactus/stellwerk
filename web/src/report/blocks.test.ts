import { describe, expect, it } from 'vitest';
import { isEmpty, tableOf } from './layout';
import type { Block, BlockDataOf, BlockOptions, BlockType } from './model';

// What a block shows is decided by its type and by the data the server filled it with. These hold the two readers
// of that pair to what they answer for each type of block, with data shaped as `server/src/shared.ts` describes it.
const block = (type: BlockType, options: BlockOptions = {}): Block => ({
  id: 'b',
  type,
  x: 0,
  y: 0,
  w: 6,
  h: 2,
  options,
});

const risks: BlockDataOf['riskTable'] = {
  basis: 'residual',
  rows: [
    {
      id: '1',
      ref: 'RSK-0001',
      n: 1,
      title: 'Ransomware',
      likelihood: 3,
      impact: 4,
      score: 12,
      previous: 16,
      movement: 'better',
      treatment: 'Reduce',
      plan: 'Offline backups',
      owner: 'Ada',
      description: 'Encrypts the file server',
      status: 'open',
      category: 'IT',
      threats: 'G 0.39',
    },
    {
      id: '2',
      ref: 'RSK-0002',
      n: 2,
      title: 'Not rated yet',
      likelihood: null,
      impact: null,
      score: null,
      previous: null,
      movement: 'new',
      treatment: '',
      plan: '',
      owner: '',
      description: '',
      status: 'open',
      category: '',
      threats: '',
    },
  ],
};
const kpis: BlockDataOf['kpis'] = {
  rows: [
    {
      id: 'k1',
      name: 'Patched in time',
      description: '',
      unit: '%',
      decimals: 1,
      direction: 'up',
      target: 95,
      value: 91.25,
      previous: null,
      status: 'warn',
      series: [{ date: '2026-12-01', value: 91.25 }],
    },
  ],
};
const records: BlockDataOf['records'] = {
  module: 'incidents',
  total: 1,
  columns: [
    { key: 'ref', long: false, label: 'Reference' },
    { key: 'title', long: true, label: 'Title' },
  ],
  rows: [{ id: 'r1', ref: 'INC-0001', cells: ['INC-0001', 'Phishing'] }],
};

describe('the table of a block', () => {
  it('is none without data, and none for data that says why it is missing', () => {
    expect(tableOf(block('records'), undefined, 'en')).toBeNull();
    expect(tableOf(block('records'), { error: 'This block could not be filled.' }, 'en')).toBeNull();
    for (const type of ['heading', 'text', 'stat', 'chart', 'riskMatrix', 'maturity'] as const)
      expect(tableOf(block(type), {} as BlockDataOf[typeof type], 'en'), type).toBeNull();
  });

  it('lists records, of a block and of a field that holds chosen ones', () => {
    const expected = {
      columns: [
        { key: 'ref', label: 'Reference', weight: 0.9 },
        { key: 'title', label: 'Title', weight: 3 },
      ],
      rows: [['INC-0001', 'Phishing']],
    };
    expect(tableOf(block('records'), records, 'en')).toEqual(expected);
    const field: BlockDataOf['field'] = {
      type: 'records',
      label: 'Incidents',
      chosen: true,
      ids: ['r1'],
      table: records,
    };
    expect(tableOf(block('field'), field, 'en')).toEqual(expected);
  });

  it('shows a list field by the type of each column', () => {
    const list: BlockDataOf['field'] = {
      type: 'list',
      label: 'Projects',
      columns: [
        { key: 'name', label: 'Project', type: 'text' },
        { key: 'progress', label: 'Progress', type: 'number' },
        { key: 'state', label: 'State', type: 'choice' },
        { key: 'note', label: 'Note', type: 'longtext' },
      ],
      rows: [
        { name: 'ISO audit', progress: 40, state: 'On track', note: null },
        { name: 'SOC', progress: null, state: '', note: 'Waits' },
      ],
    };
    const table = tableOf(block('field'), list, 'en')!;
    expect(table.columns.map((c) => [c.key, c.weight, c.align, c.kind])).toEqual([
      ['name', 1.8, undefined, undefined],
      ['progress', 0.8, 'right', 'progress'],
      ['state', 1, undefined, 'status'],
      ['note', 3, undefined, undefined],
    ]);
    expect(table.rows).toEqual([
      ['ISO audit', '40', 'On track', ''],
      ['SOC', '', '', 'Waits'],
    ]);
  });

  it('shows the columns of a risk table that are switched on', () => {
    const plain = tableOf(block('riskTable'), risks, 'en')!;
    expect(plain.columns.map((c) => c.key)).toEqual(['n', 'title', 'score', 'movement']);
    expect(plain.rows).toEqual([
      ['1', 'Ransomware', '12', 'better'],
      ['2', 'Not rated yet', '–', 'new'],
    ]);
    const all = { threats: true, treatment: true, plan: true, owner: true, description: true };
    const full = tableOf(block('riskTable', { show: { ...all, movement: false } }), risks, 'de')!;
    expect(full.columns.map((c) => c.label)).toEqual([
      '#',
      'Risiko',
      'Wert',
      'Bedrohungen und Schwachstellen',
      'Behandlung',
      'Was wir dagegen tun',
      'Verantwortlich',
    ]);
    expect(full.rows[0]).toEqual([
      '1',
      'Ransomware\nEncrypts the file server',
      '12',
      'G 0.39',
      'Reduce',
      'Offline backups',
      'Ada',
    ]);
    // The same data draws the heat map, which is no table.
    expect(tableOf(block('riskMatrix'), risks, 'en')).toBeNull();
  });

  it('shows KPIs as a table only where the editor chose that', () => {
    expect(tableOf(block('kpis', { display: 'tiles' }), kpis, 'en')).toBeNull();
    expect(tableOf(block('kpis'), kpis, 'en')).toBeNull();
    const table = tableOf(block('kpis', { display: 'table' }), kpis, 'en')!;
    expect(table.columns.map((c) => c.key)).toEqual(['name', 'value', 'previous', 'target', 'status']);
    expect(table.rows).toEqual([['Patched in time', '91.3%', '–', '95.0%', 'Close']]);
  });

  it('shows the confirmations of policies, and nothing else of an assurance block', () => {
    const confirmed: BlockDataOf['assurance'] = {
      kind: 'acknowledgements',
      rows: [
        {
          ref: 'POL-0001',
          title: 'Acceptable use',
          version: '2',
          total: 8,
          acknowledged: 6,
          rate: 75,
          due: null,
          status: 'active',
        },
        {
          ref: 'POL-0002',
          title: 'Passwords',
          version: '',
          total: 0,
          acknowledged: 0,
          rate: 0,
          due: null,
          status: 'closed',
        },
      ],
    };
    expect(tableOf(block('assurance'), confirmed, 'en')!.rows).toEqual([
      ['Acceptable use v2', '75'],
      ['Passwords', '0'],
    ]);
    const controls: BlockDataOf['assurance'] = { kind: 'controls', counts: { proven: 3 }, applicable: 4 };
    expect(tableOf(block('assurance'), controls, 'en')).toBeNull();
  });
});

describe('whether a block is empty', () => {
  const none = { added: [], worsened: [], improved: [], closed: [] };
  const moved = { ref: 'RSK-0001', title: 'Ransomware', from: 16, to: 12 };
  const cases: [string, Block, BlockDataOf[BlockType] | { error: string } | undefined, boolean | null][] = [
    // These never decide whether a page is left out.
    ['a heading', block('heading'), { text: '' }, null],
    ['a divider', block('divider'), {}, null],
    ['an image', block('image'), { src: '' }, null],
    ['a table of contents', block('toc'), undefined, null],
    ['a figure', block('stat'), undefined, null],
    // Without data, or with a reason why there is none.
    ['records without data', block('records'), undefined, true],
    ['a chart that failed', block('chart'), { error: 'This block could not be filled.' }, true],
    // A text that is typed into the layout never is. One that shows a field can be.
    ['a typed text', block('text', { text: 'Fixed' }), { text: '' }, null],
    ['a text with a field that is filled', block('text', { text: '{{summary}}' }), { text: 'Filled' }, false],
    ['a text with a field that is not', block('text', { text: '{{summary}}' }), { text: '  ' }, true],
    ['a callout in two languages', block('callout', { text: { en: '{{summary}}', de: 'x' } }), { text: '' }, true],
    // Fields.
    ['a field the type no longer has', block('field'), { type: 'missing' }, true],
    ['a text field', block('field'), { type: 'text', label: 'L', value: 'x' }, false],
    ['an empty text field', block('field'), { type: 'text', label: 'L', value: '' }, true],
    ['a number of zero', block('field'), { type: 'number', label: 'L', value: 0, unit: '', decimals: 0 }, false],
    [
      'a number that is not there',
      block('field'),
      { type: 'number', label: 'L', value: null, unit: 'CHF', decimals: 2 },
      true,
    ],
    ['a switch that is off', block('field'), { type: 'boolean', label: 'L', value: false }, false],
    ['an empty list', block('field'), { type: 'list', label: 'L', columns: [], rows: [] }, true],
    [
      'chosen records',
      block('field'),
      { type: 'records', label: 'L', chosen: true, ids: ['r1'], table: records },
      false,
    ],
    // The rest.
    ['a risk table', block('riskTable'), risks, false],
    ['a heat map without risks', block('riskMatrix'), { basis: 'residual', rows: [] }, true],
    ['risks that moved', block('riskMovement'), { ...none, improved: [moved] }, false],
    ['no risk that moved', block('riskMovement'), none, true],
    ['a chart', block('chart'), { categories: ['Q1'], series: [{ name: 'Open', values: [3] }] }, false],
    ['a chart without categories', block('chart'), { categories: [], series: [] }, true],
    ['KPIs', block('kpis'), kpis, false],
    ['records', block('records'), records, false],
    ['records, none found', block('records'), { ...records, rows: [] }, true],
    ['confirmations, none asked for', block('assurance'), { kind: 'acknowledgements', rows: [] }, true],
    [
      'the gap check',
      block('assurance'),
      { kind: 'gaps', asOf: null, counts: { high: 0, medium: 0, low: 0 }, rows: [] },
      false,
    ],
    ['controls', block('assurance'), { kind: 'controls', counts: { proven: 1 }, applicable: 1 }, false],
    ['no control that applies', block('assurance'), { kind: 'controls', counts: {}, applicable: 0 }, true],
    // The risk method is drawn from the settings and never keeps a page.
    ['the risk method', block('riskMethod'), {}, true],
  ];
  for (const [name, b, data, expected] of cases)
    it(`${name}: ${String(expected)}`, () => {
      expect(isEmpty(b, data)).toBe(expected);
    });
});
