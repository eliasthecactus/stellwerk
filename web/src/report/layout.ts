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
  errorOf,
  filled,
  fmtNumber,
  tx,
  TYPE,
  type Block,
  type BlockData,
  type Definition,
  type Page,
  type Rect,
  type Resolved,
  type RiskRow,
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
export type TableModel = { columns: TableColumn[]; rows: string[][] };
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
export function tableOf(block: Block, data: BlockData | undefined, lang: string): TableModel | null {
  if (!data || errorOf(data)) return null;
  const o = block.options ?? {};
  const f = filled(block, data);
  const records = f.type === 'records' ? f.d : f.type === 'field' && f.d.type === 'records' ? f.d.table : null;
  if (records)
    return {
      columns: (records.columns ?? []).map((c) => ({
        key: c.key,
        label: c.label,
        weight: c.key === 'ref' ? 0.9 : c.long ? 3 : 1.2,
      })),
      rows: (records.rows ?? []).map((r) => r.cells),
    };
  if (f.type === 'field' && f.d.type === 'list') {
    const cols = f.d.columns ?? [];
    return {
      columns: cols.map((c) => ({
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
      rows: (f.d.rows ?? []).map((r) =>
        cols.map((c) => {
          const v = r[c.key];
          if (c.type !== 'number') return String(v ?? '');
          return v === null || v === undefined ? '' : fmtNumber(typeof v === 'number' ? v : null);
        }),
      ),
    };
  }
  if (f.type === 'riskTable') {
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
    return {
      columns,
      rows: (f.d.rows ?? []).map((r) =>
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
                  : String(r[c.key as keyof RiskRow] ?? ''),
        ),
      ),
    };
  }
  if (f.type === 'kpis' && o.display === 'table')
    return {
      columns: [
        { key: 'name', label: tr(lang, 'Key figure', 'Kennzahl'), weight: 3 },
        { key: 'value', label: tr(lang, 'Value', 'Wert'), weight: 1, align: 'right' },
        { key: 'previous', label: tr(lang, 'Before', 'Vorher'), weight: 1, align: 'right' },
        { key: 'target', label: tr(lang, 'Target', 'Ziel'), weight: 1, align: 'right' },
        { key: 'status', label: tr(lang, 'Status', 'Status'), weight: 0.9, kind: 'status' },
      ],
      rows: (f.d.rows ?? []).map((k) => [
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
  if (f.type === 'assurance' && f.d.kind === 'acknowledgements')
    return {
      columns: [
        { key: 'title', label: tr(lang, 'Policy', 'Richtlinie'), weight: 3 },
        { key: 'rate', label: tr(lang, 'Confirmed', 'Bestätigt'), weight: 1.6, kind: 'progress', align: 'right' },
      ],
      rows: (f.d.rows ?? []).map((r) => [`${r.title}${r.version ? ` v${r.version}` : ''}`, String(r.rate)]),
    };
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
function pieces(
  block: Block,
  data: BlockData | undefined,
  inner: number,
  lang: string,
): { head: number; heights: number[] } | null {
  const table = tableOf(block, data, lang);
  if (table) {
    const widths = columnWidths(table.columns, inner);
    return { head: TABLE_HEAD, heights: table.rows.map((r) => rowHeight(r, widths)) };
  }
  const f = filled(block, data);
  if (f.type === 'text')
    return { head: 0, heights: paragraphsOf(f.d.text ?? '').map((p) => paragraphHeight(p, inner)) };
  if (f.type === 'field' && f.d.type === 'longtext')
    return { head: 0, heights: paragraphsOf(f.d.value ?? '').map((p) => paragraphHeight(p, inner)) };
  if (f.type === 'kpis' && f.d.rows)
    return {
      head: 0,
      heights: Array.from({ length: Math.ceil(f.d.rows.length / tilesPerRow(inner)) }, () => KPI_TILE.h + 12),
    };
  return null;
}

const CARDLESS = ['heading', 'text', 'divider', 'image', 'callout'];
export const padOf = (block: Block) => (CARDLESS.includes(block.type) ? 0 : PAD);

/** Whether a block has nothing to show, used to leave out pages that would be empty. */
export function isEmpty(block: Block, data: BlockData | undefined): boolean | null {
  if (['heading', 'divider', 'image', 'toc', 'stat'].includes(block.type)) return null;
  if (!data || errorOf(data)) return true;
  const f = filled(block, data);
  switch (f.type) {
    case 'text':
    case 'callout': {
      // A text that only repeats what is typed into the layout is never empty. One that shows a field can be.
      const text = block.options?.text;
      return text && /\{\{/.test(typeof text === 'string' ? text : text.en) ? !String(f.d.text ?? '').trim() : null;
    }
    case 'field':
      return f.d.type === 'list'
        ? !f.d.rows?.length
        : f.d.type === 'records'
          ? !f.d.table?.rows?.length
          : f.d.type === 'missing'
            ? true
            : f.d.value === null || f.d.value === undefined || f.d.value === '';
    case 'riskMovement':
      return !(f.d.added?.length || f.d.worsened?.length || f.d.improved?.length || f.d.closed?.length);
    case 'chart':
      return !f.d.categories?.length;
    case 'assurance':
      return f.d.kind === 'acknowledgements' ? !f.d.rows?.length : f.d.kind === 'gaps' ? false : !f.d.applicable;
    case 'riskMatrix':
    case 'riskTable':
    case 'kpis':
    case 'records':
    case 'maturity':
      return !f.d.rows?.length;
    default:
      // The risk method is drawn from the settings and has no rows of its own.
      return true;
  }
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
