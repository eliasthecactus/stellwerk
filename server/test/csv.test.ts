import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { parseCsv } from '../src/services/import.js';

describe('reading a CSV', () => {
  const table = [
    ['Title', 'Residual\nlikelihood', 'Owner'],
    ['Fire, water', '2', 'a;b\tc'],
  ];
  const write = (rows: string[][], sep: string, eol = '\r\n') =>
    rows.map((r) => r.map((c) => (/[",;\t\r\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(sep)).join(eol);

  it('finds the separator when a heading has two lines, wherever it stands', () => {
    for (const sep of [',', ';', '\t'])
      for (const eol of ['\r\n', '\n', '\r'])
        for (const order of [
          [0, 1, 2],
          [1, 0, 2],
          [2, 0, 1],
        ]) {
          const rows = table.map((r) => order.map((i) => r[i]));
          expect(parseCsv(write(rows, sep, eol)), JSON.stringify([sep, eol, order])).toEqual(rows);
          expect(parseCsv('\uFEFF' + write(rows, sep, eol) + eol)).toEqual(rows);
        }
  });

  it('does not count what stands inside quotes', () => {
    const rows = [
      ['Name, first name, title', 'He said ""yes, no, maybe""', 'Status'],
      ['Muster', 'x', 'open'],
    ];
    expect(parseCsv(write(rows, ';'))).toEqual(rows);
    // A quote inside a cell is a character like any other.
    expect(parseCsv('5" pipe;Status\n1;open')).toEqual([
      ['5" pipe', 'Status'],
      ['1', 'open'],
    ]);
  });

  it('reads one column, empty lines before the headings, and nothing', () => {
    expect(parseCsv('Title\nFire')).toEqual([['Title'], ['Fire']]);
    expect(parseCsv('\n\r\nTitle;Status\nFire;open')).toEqual([
      ['Title', 'Status'],
      ['Fire', 'open'],
    ]);
    expect(parseCsv('')).toEqual([]);
  });
});

describe('importing a file with a heading of two lines', () => {
  let app: FastifyInstance;
  let admin: Client;
  beforeAll(async () => {
    ({ app, admin } = await setup());
  });
  afterAll(() => shutdown(app));

  it('fills the fields of a register', async () => {
    const res = await admin.post('/api/records/risks/import', {
      csv: '"Residual\nlikelihood";Title;Likelihood;Impact\r\n2;Fire;3;4\r\n',
      dryRun: false,
    });
    expect(res.status).toBe(200);
    const { items } = (await admin.get('/api/records/risks')).body;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: 'Fire', data: { residual_likelihood: 2, likelihood: 3, impact: 4 } });
  });

  it('fills the fields of findings', async () => {
    const res = await admin.post('/api/vulnerabilities/import', {
      csv: 'Title;Severity;"First\nseen"\nOpen port;high;2026-02-03\n',
      dryRun: false,
    });
    expect(res.status).toBe(200);
    const { items } = (await admin.get('/api/records/vulnerabilities')).body;
    expect(items[0]).toMatchObject({ title: 'Open port', data: { severity: 'high', first_seen: '2026-02-03' } });
  });
});
