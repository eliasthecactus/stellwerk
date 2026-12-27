/**
 * Turns a report type and its data into the pages that are actually shown: empty pages drop out, and a block with
 * more rows than fit either stops with a note or continues on further pages.
 *
 * Heights are estimated from text length instead of measured in the browser. That keeps the result identical on
 * screen, in print and in PowerPoint, and lets the export run without rendering anything. The estimate leans to the
 * safe side, so a row may get a little spare room but is not cut off.
 */
import {
  blockRect,
  contentRect,
  fmtNumber,
  tx,
  TYPE,
  type Block,
  type Definition,
  type Page,
  type Rect,
  type Resolved,
} from './model';

export const PAD = 14;
export const TITLE_H = 24;
const ROW_LINE = 16;
const ROW_PAD = 12;
export const TABLE_HEAD = 26;

export type TableColumn = {
  key: string;
  label: string;
  weight: number;
  align?: 'right' | 'center';
  kind?: 'score' | 'move' | 'n' | 'progress' | 'status';
};
export type TableModel = { columns: TableColumn[]; rows: string[][]; raw?: any[] };
export type Placed = {
  block: Block;
  rect: Rect;
  from: number;
  to: number;
  total: number;
  more: number;
  continued: boolean;
};
export type RPage = {
  key: string;
  title: string;
  number: number;
  hasHeader: boolean;
  continued: boolean;
  blocks: Placed[];
  source: Page;
};

const charsPerLine = (width: number, font: number) => Math.max(8, Math.floor(width / (font * 0.56)));
export const linesOf = (text: string, width: number, font: number) =>
  String(text ?? '')
    .split('\n')
    .reduce((n, l) => n + Math.max(1, Math.ceil(l.length / charsPerLine(width, font))), 0);

const tr = (lang: string, en: string, de: string) => (lang === 'de' ? de : en);

/** The table a block shows, if it shows one. Risk tables, KPI tables, lists and record lists all go through here. */
export function tableOf(block: Block, d: any, lang: string): TableModel | null {
  if (!d || d.error) return null;
  const o = block.options ?? {};
  if (block.type === 'records' || (block.type === 'field' && d.type === 'records')) {
    const t = block.type === 'records' ? d : d.table;
    return {
      columns: (t.columns ?? []).map((c: any) => ({
        key: c.key,
        label: c.label,
        weight: c.key === 'ref' ? 0.9 : c.long ? 3 : 1.2,
      })),
      rows: (t.rows ?? []).map((r: any) => r.cells),
    };
  }
  if (block.type === 'field' && d.type === 'list') {
    const cols = d.columns ?? [];
    return {
      columns: cols.map((c: any) => ({
        key: c.key,
        label: c.label,
        weight: c.type === 'longtext' ? 3 : c.type === 'number' ? 0.8 : c.type === 'choice' ? 1 : 1.8,
        align: c.type === 'number' ? 'right' : undefined,
        kind:
          /progress|fortschritt/i.test(c.key + c.label) && c.type === 'number'
            ? 'progress'
            : c.type === 'choice'
              ? 'status'
              : undefined,
      })),
      rows: (d.rows ?? []).map((r: any) =>
        cols.map((c: any) =>
          c.type === 'number'
            ? r[c.key] === null || r[c.key] === undefined
              ? ''
              : fmtNumber(r[c.key])
            : String(r[c.key] ?? ''),
        ),
      ),
    };
  }
  if (block.type === 'riskTable') {
    const show = { rating: true, movement: true, ...o.show };
    const columns: TableColumn[] = [
      { key: 'n', label: '#', weight: 0.35, kind: 'n', align: 'center' },
      { key: 'title', label: tr(lang, 'Risk', 'Risiko'), weight: 3 },
    ];
    if (show.rating)
      columns.push({ key: 'score', label: tr(lang, 'Rating', 'Wert'), weight: 0.8, kind: 'score', align: 'center' });
    if (show.movement)
      columns.push({
        key: 'movement',
        label: tr(lang, 'Change', 'Änderung'),
        weight: 1,
        kind: 'move',
        align: 'center',
      });
    if (show.threats)
      columns.push({
        key: 'threats',
        label: tr(lang, 'Threats and weaknesses', 'Bedrohungen und Schwachstellen'),
        weight: 1.3,
      });
    if (show.treatment) columns.push({ key: 'treatment', label: tr(lang, 'Treatment', 'Behandlung'), weight: 1 });
    if (show.plan)
      columns.push({ key: 'plan', label: tr(lang, 'What we do about it', 'Was wir dagegen tun'), weight: 3 });
    if (show.owner) columns.push({ key: 'owner', label: tr(lang, 'Owner', 'Verantwortlich'), weight: 1.2 });
    const rows = d.rows ?? [];
    return {
      raw: rows,
      columns,
      rows: rows.map((r: any) =>
        columns.map((c) =>
          c.key === 'n'
            ? String(r.n)
            : c.key === 'title'
              ? show.description && r.description
                ? `${r.title}\n${r.description}`
                : r.title
              : c.key === 'score'
                ? r.score
                  ? String(r.score)
                  : '–'
                : c.key === 'movement'
                  ? r.movement
                  : String(r[c.key] ?? ''),
        ),
      ),
    };
  }
  if (block.type === 'kpis' && o.display === 'table') {
    const rows = d.rows ?? [];
    return {
      raw: rows,
      columns: [
        { key: 'name', label: tr(lang, 'Key figure', 'Kennzahl'), weight: 3 },
        { key: 'value', label: tr(lang, 'Value', 'Wert'), weight: 1, align: 'right' },
        { key: 'previous', label: tr(lang, 'Before', 'Vorher'), weight: 1, align: 'right' },
        { key: 'target', label: tr(lang, 'Target', 'Ziel'), weight: 1, align: 'right' },
        { key: 'status', label: tr(lang, 'Status', 'Status'), weight: 0.9, kind: 'status' },
      ],
      rows: rows.map((k: any) => [
        k.name,
        fmtNumber(k.value, k.decimals, k.unit),
        fmtNumber(k.previous, k.decimals, k.unit),
        fmtNumber(k.target, k.decimals, k.unit),
        k.status === 'good'
          ? tr(lang, 'On target', 'Im Ziel')
          : k.status === 'warn'
            ? tr(lang, 'Close', 'Knapp')
            : k.status === 'bad'
              ? tr(lang, 'Off target', 'Neben dem Ziel')
              : '',
      ]),
    };
  }
  if (block.type === 'assurance' && d.kind === 'acknowledgements') {
    return {
      raw: d.rows,
      columns: [
        { key: 'title', label: tr(lang, 'Policy', 'Richtlinie'), weight: 3 },
        { key: 'rate', label: tr(lang, 'Confirmed', 'Bestätigt'), weight: 1.6, kind: 'progress', align: 'right' },
      ],
      rows: (d.rows ?? []).map((r: any) => [`${r.title}${r.version ? ` v${r.version}` : ''}`, String(r.rate)]),
    };
  }
  return null;
}

export function columnWidths(columns: TableColumn[], width: number): number[] {
  const sum = columns.reduce((a, c) => a + c.weight, 0) || 1;
  return columns.map((c) => (width * c.weight) / sum);
}

export const rowHeight = (cells: string[], widths: number[]) =>
  ROW_PAD + ROW_LINE * Math.max(1, ...cells.map((c, i) => linesOf(c, widths[i] - 12, TYPE.small)));

export const paragraphsOf = (text: string) =>
  String(text ?? '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
const PARA_LINE = TYPE.body * TYPE.line;
export const paragraphHeight = (p: string, width: number) => linesOf(p, width, TYPE.body) * PARA_LINE + 8;

export const KPI_TILE = { w: 228, h: 112 };
export const tilesPerRow = (width: number) => Math.max(1, Math.floor((width + 12) / (KPI_TILE.w + 12)));

/** What a block is made of when it can be split: a fixed head and one height per row, paragraph or row of tiles. */
function pieces(block: Block, d: any, inner: number, lang: string): { head: number; heights: number[] } | null {
  const table = tableOf(block, d, lang);
  if (table) {
    const widths = columnWidths(table.columns, inner);
    return { head: TABLE_HEAD, heights: table.rows.map((r) => rowHeight(r, widths)) };
  }
  if (block.type === 'text')
    return { head: 0, heights: paragraphsOf(d?.text ?? '').map((p) => paragraphHeight(p, inner)) };
  if (block.type === 'field' && d?.type === 'longtext')
    return { head: 0, heights: paragraphsOf(d.value ?? '').map((p) => paragraphHeight(p, inner)) };
  if (block.type === 'kpis' && d?.rows)
    return {
      head: 0,
      heights: Array.from({ length: Math.ceil(d.rows.length / tilesPerRow(inner)) }, () => KPI_TILE.h + 12),
    };
  return null;
}

const CARDLESS = ['heading', 'text', 'divider', 'image', 'callout'];
export const padOf = (block: Block) => (CARDLESS.includes(block.type) ? 0 : PAD);

/** Whether a block has nothing to show, used to leave out pages that would be empty. */
export function isEmpty(block: Block, d: any): boolean | null {
  if (['heading', 'divider', 'image', 'toc', 'stat'].includes(block.type)) return null;
  if (!d || d.error) return true;
  if (block.type === 'text' || block.type === 'callout')
    return block.options?.text &&
      /\{\{/.test(typeof block.options.text === 'string' ? block.options.text : block.options.text.en)
      ? !String(d.text ?? '').trim()
      : null;
  if (block.type === 'field')
    return d.type === 'list'
      ? !d.rows?.length
      : d.type === 'records'
        ? !d.table?.rows?.length
        : d.type === 'missing'
          ? true
          : d.value === null || d.value === undefined || d.value === '';
  if (block.type === 'riskMovement')
    return !(d.added?.length || d.worsened?.length || d.improved?.length || d.closed?.length);
  if (block.type === 'chart') return !d.categories?.length;
  if (block.type === 'assurance')
    return d.kind === 'acknowledgements' ? !d.rows?.length : d.kind === 'gaps' ? false : !d.applicable;
  return !d.rows?.length;
}

export function layout(def: Definition, data: Resolved, opts: { all?: boolean } = {}): RPage[] {
  const pages: RPage[] = [];
  for (const page of def.pages) {
    const title = data.texts.pages[page.id] ?? tx(page.title);
    const hasHeader = !!title && def.header.title !== false;
    if (!opts.all && page.hideIfEmpty) {
      const states = page.blocks.map((b) => isEmpty(b, data.blocks[b.id])).filter((s) => s !== null);
      if (states.length && states.every(Boolean)) continue;
    }
    const first: RPage = { key: page.id, title, number: 0, hasHeader, continued: false, blocks: [], source: page };
    const extra: RPage[] = [];
    for (const block of page.blocks) {
      const rect = blockRect(def, block, hasHeader);
      const d = data.blocks[block.id];
      const hasTitle = !!(data.texts.blocks[block.id] || (block.type === 'field' && block.options?.showLabel));
      const pad = padOf(block);
      const p = pieces(block, d, rect.w - 2 * pad, data.language);
      if (!p || !p.heights.length) {
        first.blocks.push({ block, rect, from: 0, to: p ? 0 : -1, total: p ? 0 : -1, more: 0, continued: false });
        continue;
      }
      const mode = block.options?.overflow === 'continue' && !opts.all ? 'continue' : 'clip';
      const room = (r: Rect, reserve: number) => r.h - 2 * pad - (hasTitle ? TITLE_H : 0) - p.head - reserve;
      const take = (start: number, space: number) => {
        let used = 0,
          i = start;
        while (i < p.heights.length && used + p.heights[i] <= space) used += p.heights[i++];
        return Math.max(i, start + 1);
      };
      let to = take(0, room(rect, 0));
      if (to < p.heights.length && mode === 'clip') to = Math.max(1, take(0, room(rect, 18)));
      first.blocks.push({
        block,
        rect,
        from: 0,
        to,
        total: p.heights.length,
        more: mode === 'clip' ? p.heights.length - to : 0,
        continued: false,
      });
      if (mode === 'continue') {
        // Tiles are counted in rows of the block's own width, so a block of tiles keeps its place and width on further pages and only gets the full height.
        const whole = contentRect(def, hasHeader);
        const full =
          block.type === 'kpis' && block.options?.display !== 'table' ? { ...whole, x: rect.x, w: rect.w } : whole;
        for (let from = to, guard = 0; from < p.heights.length && guard < 80; guard++) {
          const next = take(from, room(full, 0));
          extra.push({
            key: `${page.id}-${block.id}-${from}`,
            title,
            number: 0,
            hasHeader,
            continued: true,
            source: page,
            blocks: [{ block, rect: full, from, to: next, total: p.heights.length, more: 0, continued: true }],
          });
          from = next;
        }
      }
    }
    pages.push(first, ...extra);
  }
  pages.forEach((p, i) => {
    p.number = i + 1;
  });
  return pages;
}
