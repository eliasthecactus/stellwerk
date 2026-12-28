/**
 * The shape of report types and of a filled report, and the page geometry shared by the screen renderer,
 * the print view, the editor and the PowerPoint export. Pages are laid out in fixed pixels and scaled as a whole,
 * so a report looks the same everywhere.
 */
import { LEGACY_REPORT_SCALE, TONES, bandOf } from '../scales';
import type {
  BlockData,
  BlockDataOf,
  BlockType,
  ResolvedReport,
  RiskMethod,
  StatData,
} from '../../../server/src/shared';
// The filter and the measures of a report are the ones of a KPI, and so are their editors.
import type { Cond, Measure } from '../pages/Kpis';
import type { Label } from '../api';
import { getLocale } from '../i18n';

export type Txt = string | Label;
export type Format = 'slide' | 'a4l' | 'a4p';
export const FORMATS: Record<
  Format,
  { w: number; h: number; rows: number; margin: number; label: string; inches: [number, number] }
> = {
  slide: { w: 1280, h: 720, rows: 8, margin: 44, label: 'Slide 16:9', inches: [13.333, 7.5] },
  a4l: { w: 1123, h: 794, rows: 8, margin: 44, label: 'A4 landscape', inches: [11.693, 8.268] },
  a4p: { w: 794, h: 1123, rows: 12, margin: 44, label: 'A4 portrait', inches: [8.268, 11.693] },
};
export const COLS = 12;
export const GAP = 14;
export const HEADER = 62;
export const FOOTER = 30;

/** A measure of a calculation: what it counts, over which part of the period. */
export type ReportMeasure = Measure & {
  scope?: 'all' | 'period' | 'compare';
  dateField?: string;
  at?: 'end' | 'start';
};
export type Column = { key: string; label: Txt; type: 'text' | 'longtext' | 'number' | 'choice'; options?: string[] };
export type FieldType = 'text' | 'longtext' | 'number' | 'date' | 'choice' | 'boolean' | 'list' | 'records' | 'calc';
export type FieldDef = {
  key: string;
  label: Txt;
  type: FieldType;
  help?: Txt;
  options?: string[];
  columns?: Column[];
  module?: string;
  filter?: Cond;
  limit?: number;
  measures?: ReportMeasure[];
  formula?: string;
  unit?: string;
  decimals?: number;
};
export type {
  AssuranceData,
  BlockData,
  BlockDataOf,
  BlockType,
  ChartData,
  KpiLine,
  MaturityData,
  RiskData,
  RiskMoved,
  RiskMovement,
  RiskRow,
  StatData,
} from '../../../server/src/shared';
/** The columns of a risk table that can be switched on and off. */
export type RiskColumn = 'rating' | 'movement' | 'threats' | 'treatment' | 'plan' | 'owner' | 'description';
/**
 * What the editor sets for a block. Which of these are there depends on the type of the block. The server reads the
 * ones that choose the data and keeps the rest as it came: how a block looks is decided here.
 */
export type BlockOptions = {
  // How it looks.
  text?: Txt;
  size?: 'xl' | 'lg' | 'md';
  align?: 'left' | 'center';
  muted?: boolean;
  tone?: 'accent' | 'neutral' | 'warn';
  fit?: 'contain' | 'cover';
  src?: string;
  showLabel?: boolean;
  overflow?: 'clip' | 'continue';
  display?: 'tiles' | 'table';
  show?: Partial<Record<RiskColumn, boolean>>;
  /** Of a chart: how it is drawn. Of an assurance block: what it reports on. */
  kind?: string;
  // What it shows.
  source?: string;
  field?: string;
  metric?: string;
  measures?: ReportMeasure[];
  formula?: string;
  compare?: boolean;
  unit?: string;
  decimals?: number;
  good?: StatData['good'];
  basis?: string;
  kpis?: string[];
  labelColumn?: string;
  valueColumns?: string[];
  valueLabels?: Record<string, string>;
  framework?: string;
  level?: string;
  module?: string;
  scope?: string;
  at?: string;
  filter?: Cond;
  dateField?: string;
  interval?: string;
  lookback?: number;
  groupBy?: string;
  aggregate?: string;
  valueField?: string;
  ids?: string[] | null;
  columns?: string[];
  sort?: string;
  dir?: string;
  limit?: number;
};
export type Block = {
  id: string;
  type: BlockType;
  x: number;
  y: number;
  w: number;
  h: number;
  title?: Txt;
  options: BlockOptions;
};
export type Page = { id: string; title: Txt; hideIfEmpty?: boolean; blocks: Block[] };
export type Definition = {
  format: Format;
  header: { logo: boolean; title: boolean };
  footer: { text: Txt; pageNumbers: boolean; period: boolean };
  fields: FieldDef[];
  pages: Page[];
};
export type Period = ResolvedReport['period'];
/**
 * A report type filled with the data of a period, as the server answers it. A report published before 0.29 was
 * stored without the risk method of its day.
 */
export type Resolved = Omit<ResolvedReport, 'scale'> & { scale?: RiskMethod };

/**
 * A block with its data. The server fills a block by its type, so the type of the one says what the other holds:
 * `filled(block, d)` puts them next to each other, and a look at `type` then tells what `d` is.
 */
export type Filled = { [T in BlockType]: { type: T; d: BlockDataOf[T] } }[BlockType];
export const filled = (block: Pick<Block, 'type'>, d: BlockData | undefined): Filled =>
  ({ type: block.type, d: d ?? {} }) as Filled;
/** A figure with what it is compared with: of a stat block, or of a field that holds a number. */
export type Figure = Pick<StatData, 'value' | 'label'> &
  Partial<Pick<StatData, 'previous' | 'unit' | 'decimals'>> & { good: StatData['good'] };
/** Why a block could not be filled, if it could not. A calculation that failed says so the same way. */
export const errorOf = (d: BlockData | undefined): string | undefined =>
  d && 'error' in d ? d.error || undefined : undefined;

export type Branding = { accent: string; logo: string };
export type Rect = { x: number; y: number; w: number; h: number };

export const tx = (v: Txt | undefined): string => (typeof v === 'string' ? v : v ? v[getLocale()] || v.en : '');

/** The area blocks live in: below the page header, above the footer. */
export function contentRect(def: Definition, hasHeader: boolean): Rect {
  const f = FORMATS[def.format];
  const top = f.margin + (hasHeader ? HEADER : 0);
  return { x: f.margin, y: top, w: f.w - 2 * f.margin, h: f.h - top - f.margin - FOOTER + 10 };
}

export function blockRect(def: Definition, b: Pick<Block, 'x' | 'y' | 'w' | 'h'>, hasHeader: boolean): Rect {
  const c = contentRect(def, hasHeader);
  const rows = FORMATS[def.format].rows;
  const cw = (c.w - (COLS - 1) * GAP) / COLS,
    ch = (c.h - (rows - 1) * GAP) / rows;
  return {
    x: c.x + b.x * (cw + GAP),
    y: c.y + b.y * (ch + GAP),
    w: b.w * cw + (b.w - 1) * GAP,
    h: b.h * ch + (b.h - 1) * GAP,
  };
}

export const uid = () => Math.random().toString(36).slice(2, 10);

/** Text sizes used on pages, in one place so that every block speaks with the same voice. */
export const TYPE = { title: 22, body: 13.5, small: 11.5, label: 11, line: 1.45 } as const;

export const PALETTE = ['#3b6fd9', '#e07b39', '#2a9d8f', '#c44569', '#8e6bbf', '#a8902a', '#4b9cd3', '#7a8794'];
/** Text is readable on white and on `wash`: `faint`, the lightest, has 5.3 and 4.8 to 1. */
export const INK = {
  text: '#18181b',
  soft: '#52525b',
  faint: '#6b6b74',
  line: '#e4e4e7',
  wash: '#f4f4f5',
  good: '#15803d',
  bad: '#b91c1c',
  warn: '#b45309',
};

export function seriesColors(accent: string, n: number): string[] {
  const base = [accent || '#4f46e5', ...PALETTE.filter((c) => c.toLowerCase() !== (accent || '').toLowerCase())];
  return Array.from({ length: n }, (_x, i) => base[i % base.length]);
}

/** The risk method a report was made with. Reports published before 0.29 carry none and keep their colours. */
export const scaleOf = (data: Pick<Resolved, 'scale'>): RiskMethod => data.scale ?? LEGACY_REPORT_SCALE;
export const scoreFill = (score: number | null | undefined, m: RiskMethod): string => {
  const b = bandOf(score, m.bands);
  return b ? TONES[b.color].fill : '#f4f4f5';
};
export const scoreInk = (score: number | null | undefined, m: RiskMethod): string => {
  const b = bandOf(score, m.bands);
  return b ? TONES[b.color].ink : INK.soft;
};

export function fmtNumber(v: number | null | undefined, decimals = 0, unit = ''): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const s = v.toLocaleString(getLocale() === 'de' ? 'de-CH' : 'en-GB', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return unit ? (unit === '%' ? `${s}%` : `${s} ${unit}`) : s;
}
