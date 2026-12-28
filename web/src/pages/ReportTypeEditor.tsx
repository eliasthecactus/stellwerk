/**
 * The editor for report types: pages on the left, the page as it will look in the middle, settings on the right.
 * Blocks sit on a grid of twelve columns and are moved and resized with the pointer. The page is filled with real
 * data of a sample period while designing, so every change shows what a report will actually look like.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlignLeft,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  Copy,
  Download,
  FileText,
  Gauge,
  Grid3x3,
  Scale,
  Hash,
  Heading,
  Image as ImageIcon,
  LayoutList,
  List,
  ListOrdered,
  Megaphone,
  Minus,
  Plus,
  Redo2,
  ShieldCheck,
  Table2,
  Target,
  Trash2,
  TrendingUp,
  Undo2,
} from 'lucide-react';
import { api, errorText } from '../api';
import { getLocale, t } from '../i18n';
import { can, useApp } from '../app-context';
import { Badge, Button, Empty, FormRow, Modal, Spinner, Toggle, ask, cx, useToast } from '../components/ui';
import {
  COLS,
  FORMATS,
  GAP,
  blockRect,
  contentRect,
  tx,
  uid,
  type Block,
  type BlockOptions,
  type BlockType,
  type Column,
  type Definition,
  type FieldDef,
  type FieldType,
  type Format,
  type Page,
  type ReportMeasure,
  type Resolved,
  type Txt,
} from '../report/model';
import { layout } from '../report/layout';
import { PageView, Scaled } from '../report/render';
import { CondEditor, MeasureEditor, type Cond, type Sources as KpiSources } from './Kpis';
import { PRESETS, fileName, presetPeriod, saveFile } from './Reports';

type Sources = {
  modules: {
    key: string;
    label: string;
    fields: { key: string; label: string; type: string }[];
    columns?: { key: string; label: string }[];
  }[];
  kpis: { id: string; name: string; unit: string }[];
  frameworks: { key: string; name: string }[];
  metrics: { key: string; label: string; unit: string; good: string }[];
  calc: KpiSources;
};
type TypeFull = { id: string; name: string; description: string; builtin: boolean; definition: Definition };

const MODULES: {
  type: BlockType;
  label: string;
  hint: string;
  icon: typeof Heading;
  group: string;
  w: number;
  h: number;
  options: BlockOptions;
}[] = [
  {
    type: 'heading',
    label: 'Heading',
    hint: 'A large line of text',
    icon: Heading,
    group: 'Text',
    w: 12,
    h: 1,
    options: { text: 'Heading', size: 'lg' },
  },
  {
    type: 'text',
    label: 'Text',
    hint: 'Fixed text, with placeholders',
    icon: AlignLeft,
    group: 'Text',
    w: 6,
    h: 2,
    options: { text: 'Text' },
  },
  {
    type: 'callout',
    label: 'Callout',
    hint: 'One highlighted statement',
    icon: Megaphone,
    group: 'Text',
    w: 12,
    h: 1,
    options: { text: 'Key message', tone: 'accent' },
  },
  {
    type: 'image',
    label: 'Image',
    hint: 'A picture or diagram',
    icon: ImageIcon,
    group: 'Text',
    w: 4,
    h: 3,
    options: {},
  },
  { type: 'divider', label: 'Divider', hint: 'A thin line', icon: Minus, group: 'Text', w: 12, h: 1, options: {} },
  {
    type: 'toc',
    label: 'Contents',
    hint: 'Page titles with page numbers',
    icon: ListOrdered,
    group: 'Text',
    w: 6,
    h: 4,
    options: {},
  },
  {
    type: 'field',
    label: 'Report field',
    hint: 'What the author fills in per report',
    icon: FileText,
    group: 'Filled in per report',
    w: 6,
    h: 4,
    options: { overflow: 'continue', showLabel: true },
  },
  {
    type: 'stat',
    label: 'Figure',
    hint: 'One number, with the change',
    icon: Hash,
    group: 'Figures',
    w: 3,
    h: 2,
    options: { source: 'metric', metric: 'risks_open', compare: true },
  },
  {
    type: 'chart',
    label: 'Chart',
    hint: 'Bars, lines or a donut',
    icon: BarChart3,
    group: 'Figures',
    w: 6,
    h: 4,
    options: { kind: 'bar', source: 'records_group', module: 'risks', groupBy: 'status', scope: 'all' },
  },
  {
    type: 'kpis',
    label: 'Key figures',
    hint: 'Your KPIs as tiles or a table',
    icon: Gauge,
    group: 'Figures',
    w: 12,
    h: 4,
    options: { display: 'tiles', overflow: 'continue' },
  },
  {
    type: 'riskMatrix',
    label: 'Risk heat map',
    hint: 'Risks by likelihood and impact',
    icon: Grid3x3,
    group: 'Risks',
    w: 5,
    h: 8,
    options: { basis: 'residual', source: 'filter' },
  },
  {
    type: 'riskTable',
    label: 'Risk table',
    hint: 'Numbered like on the heat map',
    icon: Table2,
    group: 'Risks',
    w: 7,
    h: 8,
    options: {
      basis: 'residual',
      source: 'filter',
      show: { rating: true, movement: true, owner: true },
      overflow: 'continue',
    },
  },
  {
    type: 'riskMovement',
    label: 'Risk movement',
    hint: 'New, higher, lower, closed',
    icon: TrendingUp,
    group: 'Risks',
    w: 12,
    h: 4,
    options: { basis: 'residual' },
  },
  {
    type: 'riskMethod',
    label: 'Risk method',
    hint: 'Scales and score bands, for auditors',
    icon: Scale,
    group: 'Risks',
    w: 12,
    h: 8,
    options: {},
  },
  {
    type: 'records',
    label: 'Record list',
    hint: 'Rows from any register',
    icon: LayoutList,
    group: 'Data',
    w: 12,
    h: 5,
    options: { module: 'incidents', scope: 'period', columns: ['ref', 'title', 'status'], overflow: 'continue' },
  },
  {
    type: 'maturity',
    label: 'Framework maturity',
    hint: 'Rating per function',
    icon: Target,
    group: 'Data',
    w: 6,
    h: 6,
    options: { framework: 'ikt-minimalstandard', level: 'functions' },
  },
  {
    type: 'assurance',
    label: 'Assurance',
    hint: 'Evidence, acknowledgements, gaps',
    icon: ShieldCheck,
    group: 'Data',
    w: 4,
    h: 4,
    options: { kind: 'controls' },
  },
];
const MODULE = Object.fromEntries(MODULES.map((m) => [m.type, m]));

const FIELD_LABEL: Record<FieldType, string> = {
  text: 'Short text',
  longtext: 'Long text',
  number: 'Number',
  date: 'Date',
  choice: 'Choice',
  boolean: 'Yes or no',
  list: 'List with columns',
  records: 'Selection of records',
  calc: 'Calculation',
};
const EMPTY: Resolved = {
  period: { start: '', end: '', compareStart: null, compareEnd: null },
  periodLabel: '',
  language: 'en',
  title: '',
  org: '',
  fields: {},
  blocks: {},
  texts: { pages: {}, blocks: {}, footer: '' },
  denied: [],
};

// ----- small inputs -----

const Row = ({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) => (
  <label className="block">
    <span className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{label}</span>
    {children}
    {hint && <span className="mt-1 block text-[11px] text-zinc-500 dark:text-zinc-400">{hint}</span>}
  </label>
);
/** A choice among a few. Where the choices are fixed, what is chosen is one of them and not any text. */
const Sel = <T extends string>({
  label,
  value,
  onChange,
  options,
  hint,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: readonly (readonly [T, string])[];
  hint?: string;
}) => (
  <Row label={label} hint={hint}>
    <select className="input py-1.5 text-sm" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  </Row>
);
const Num = ({
  label,
  value,
  onChange,
  min,
  max,
  hint,
}: {
  label: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  min?: number;
  max?: number;
  hint?: string;
}) => (
  <Row label={label} hint={hint}>
    <input
      type="number"
      className="input py-1.5 text-sm"
      min={min}
      max={max}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
    />
  </Row>
);
const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="flex items-center gap-2 text-sm">
    <input
      type="checkbox"
      className="accent-brand-600"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
    {label}
  </label>
);

/** Text that may differ per language. One input by default, a switch between English and German once split. */
function TxtInput({
  value,
  onChange,
  area,
  placeholder,
}: {
  value: Txt | undefined;
  onChange: (v: Txt) => void;
  area?: boolean;
  placeholder?: string;
}) {
  const [lng, setLng] = useState<'en' | 'de'>(getLocale());
  const both = typeof value === 'object' && value !== null;
  const cur = both ? value[lng] : (value ?? '');
  const set = (v: string) => onChange(both ? { ...value, [lng]: v } : v);
  return (
    <div className="relative">
      {area ? (
        <textarea
          className="input min-h-24 pr-14 text-sm"
          placeholder={placeholder}
          value={cur}
          onChange={(e) => set(e.target.value)}
        />
      ) : (
        <input
          className="input py-1.5 pr-14 text-sm"
          placeholder={placeholder}
          value={cur}
          onChange={(e) => set(e.target.value)}
        />
      )}
      <span className="absolute top-1.5 right-1.5 flex overflow-hidden rounded border text-[10px] font-medium">
        {both ? (
          (['en', 'de'] as const).map((l) => (
            <button
              key={l}
              type="button"
              title={t(l === 'en' ? 'English text' : 'German text')}
              onClick={() => setLng(l)}
              className={cx(
                'px-1.5 py-0.5 uppercase',
                lng === l ? 'bg-brand-600 text-white' : 'bg-white text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400',
              )}
            >
              {l}
            </button>
          ))
        ) : (
          <button
            type="button"
            title={t('Write a separate text for English and German')}
            onClick={() => onChange({ en: String(value ?? ''), de: String(value ?? '') })}
            className="bg-white px-1.5 py-0.5 text-zinc-500 hover:text-zinc-700 dark:bg-zinc-900 dark:text-zinc-400"
          >
            EN/DE
          </button>
        )}
      </span>
    </div>
  );
}

function FilterButton({
  value,
  onChange,
  fields,
  ops,
}: {
  value: Cond | undefined;
  onChange: (c: Cond | undefined) => void;
  fields: string[];
  ops: string[];
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Cond>(value ?? { all: [] });
  const count = (c: Cond | undefined): number =>
    !c
      ? 0
      : 'field' in c
        ? 1
        : 'not' in c
          ? count(c.not)
          : (('all' in c ? c.all : undefined) ?? ('any' in c ? c.any : undefined) ?? []).reduce(
              (a: number, x) => a + count(x),
              0,
            );
  return (
    <>
      <Row label={t('Filter')}>
        <button
          type="button"
          className="input flex items-center justify-between py-1.5 text-left text-sm"
          onClick={() => {
            setDraft(value ?? { all: [] });
            setOpen(true);
          }}
        >
          {count(value) ? (
            `${count(value)} ${t(count(value) === 1 ? 'condition' : 'conditions')}`
          ) : (
            <span className="text-zinc-500 dark:text-zinc-400">{t('All items')}</span>
          )}
          <span className="text-xs text-brand-600 dark:text-brand-400">{t('Change')}</span>
        </button>
      </Row>
      {open && (
        <Modal
          wide
          title={t('Which items count')}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  onChange(undefined);
                  setOpen(false);
                }}
              >
                {t('Remove filter')}
              </Button>
              <Button onClick={() => setOpen(false)}>{t('Cancel')}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  onChange(count(draft) ? draft : undefined);
                  setOpen(false);
                }}
              >
                {t('Apply')}
              </Button>
            </>
          }
        >
          <datalist id="report-filter-fields">
            {fields.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
          <CondEditor value={draft} ops={ops} listId="report-filter-fields" onChange={setDraft} />
        </Modal>
      )}
    </>
  );
}

function CalcButton({
  measures,
  formula,
  onChange,
  sources,
}: {
  measures: ReportMeasure[] | undefined;
  formula: string | undefined;
  onChange: (m: ReportMeasure[], f: string) => void;
  sources: Sources;
}) {
  const [open, setOpen] = useState(false);
  const [ms, setMs] = useState<ReportMeasure[]>([]);
  const [fx, setFx] = useState('');
  const start = () => {
    setMs(
      measures?.length
        ? structuredClone(measures)
        : [{ name: 'a', source: 'records', module: 'risks', aggregate: 'count', filter: { all: [] } }],
    );
    setFx(formula ?? '');
    setOpen(true);
  };
  const dates = (m: ReportMeasure) =>
    sources.modules.find((x) => x.key === m.module)?.fields.filter((f) => f.type === 'date' || f.key.endsWith('_at')) ??
    [];
  return (
    <>
      <Row label={t('Calculation')}>
        <button
          type="button"
          className="input flex items-center justify-between py-1.5 text-left text-sm"
          onClick={start}
        >
          <span className="truncate font-mono text-xs">
            {measures?.length ? (
              formula || measures[0].name
            ) : (
              <span className="font-sans text-zinc-500 dark:text-zinc-400">{t('Not set')}</span>
            )}
          </span>
          <span className="text-xs text-brand-600 dark:text-brand-400">{t('Change')}</span>
        </button>
      </Row>
      {open && (
        <Modal
          wide
          title={t('Calculation')}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>{t('Cancel')}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  onChange(ms, fx.trim() || ms[0]?.name || '');
                  setOpen(false);
                }}
              >
                {t('Apply')}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {t(
                'Each measure counts or sums items. The formula combines them by name, for example a / b * 100. Items are taken as they were at the end of the report period.',
              )}
            </p>
            {ms.map((m, i) => (
              <div key={i}>
                <MeasureEditor
                  m={m}
                  sources={sources.calc}
                  onChange={(n) =>
                    setMs(
                      ms.map((x, j) =>
                        j === i ? { ...x, ...n, scope: x.scope, dateField: x.dateField, at: x.at } : x,
                      ),
                    )
                  }
                  onRemove={ms.length > 1 ? () => setMs(ms.filter((_x, j) => j !== i)) : undefined}
                />
                {m.source === 'records' && (
                  <div className="-mt-px grid grid-cols-3 gap-3 rounded-b-xl border border-t-0 bg-zinc-50 p-3 dark:bg-zinc-800/40">
                    <Sel
                      label={t('Limit to a time')}
                      value={m.scope ?? 'all'}
                      onChange={(v) =>
                        setMs(ms.map((x, j) => (j === i ? { ...x, scope: v === 'all' ? undefined : v } : x)))
                      }
                      options={[
                        ['all', t('No, all items')],
                        ['period', t('Dated within the period')],
                        ['compare', t('Dated within the comparison period')],
                      ]}
                    />
                    {m.scope && (
                      <Sel
                        label={t('Date field')}
                        value={m.dateField ?? 'created_at'}
                        onChange={(v) => setMs(ms.map((x, j) => (j === i ? { ...x, dateField: v } : x)))}
                        options={dates(m).map((f) => [f.key, f.label])}
                      />
                    )}
                    <Sel
                      label={t('State of the items')}
                      value={m.at ?? 'end'}
                      onChange={(v) =>
                        setMs(ms.map((x, j) => (j === i ? { ...x, at: v === 'start' ? 'start' : undefined } : x)))
                      }
                      options={[
                        ['end', t('At the end of the period')],
                        ['start', t('At the start of the period')],
                      ]}
                    />
                  </div>
                )}
              </div>
            ))}
            <Button
              size="sm"
              icon={<Plus className="size-3.5" />}
              onClick={() =>
                setMs([
                  ...ms,
                  {
                    name: 'abcdefgh'[ms.length] ?? `m${ms.length}`,
                    source: 'records',
                    module: 'risks',
                    aggregate: 'count',
                    filter: { all: [] },
                  },
                ])
              }
            >
              {t('Add measure')}
            </Button>
            <FormRow
              label={t('Formula')}
              hint={t('Names of the measures with + - * / and brackets. Empty means the first measure.')}
            >
              <input
                className="input font-mono"
                placeholder={ms.map((m) => m.name).join(' + ')}
                value={fx}
                onChange={(e) => setFx(e.target.value)}
              />
            </FormRow>
          </div>
        </Modal>
      )}
    </>
  );
}

/** A pick list that keeps the order in which entries were chosen. */
function OrderedPick({
  options,
  value,
  onChange,
}: {
  options: [string, string][];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const label = new Map(options);
  const move = (i: number, d: number) => {
    const n = [...value];
    const [x] = n.splice(i, 1);
    n.splice(i + d, 0, x);
    onChange(n);
  };
  return (
    <div>
      <div className="space-y-1">
        {value.map((v, i) => (
          <div key={v} className="flex items-center gap-1 rounded border px-2 py-1 text-xs">
            <span className="min-w-0 flex-1 truncate">{label.get(v) ?? v}</span>
            <button
              type="button"
              aria-label={t('Move up')}
              disabled={i === 0}
              className="text-zinc-400 hover:text-zinc-700 disabled:opacity-30"
              onClick={() => move(i, -1)}
            >
              <ArrowUp className="size-3" />
            </button>
            <button
              type="button"
              aria-label={t('Move down')}
              disabled={i === value.length - 1}
              className="text-zinc-400 hover:text-zinc-700 disabled:opacity-30"
              onClick={() => move(i, 1)}
            >
              <ArrowDown className="size-3" />
            </button>
            <button
              type="button"
              aria-label={t('Remove')}
              className="text-zinc-400 hover:text-red-600"
              onClick={() => onChange(value.filter((x) => x !== v))}
            >
              <Trash2 className="size-3" />
            </button>
          </div>
        ))}
      </div>
      <select
        className="input mt-1.5 py-1.5 text-sm"
        value=""
        onChange={(e) => {
          if (e.target.value) onChange([...value, e.target.value]);
        }}
      >
        <option value="">{t('Add…')}</option>
        {options
          .filter(([v]) => !value.includes(v))
          .map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
      </select>
    </div>
  );
}

// ----- settings of one block -----

const OVERFLOW = (): ['clip' | 'continue', string][] => [
  ['clip', t('Stop and say how many are left')],
  ['continue', t('Continue on further pages')],
];

function BlockOptions({
  block,
  def,
  sources,
  set,
}: {
  block: Block;
  def: Definition;
  sources: Sources;
  set: (patch: Partial<BlockOptions>) => void;
}) {
  const o = block.options ?? {};
  const mods: [string, string][] = sources.modules.map((m) => [m.key, m.label]);
  const fieldsOf = (key?: string) => sources.modules.find((m) => m.key === key)?.fields ?? [];
  const all = (key?: string): [string, string][] => fieldsOf(key).map((f) => [f.key, f.label]);
  const dates = (key?: string): [string, string][] =>
    fieldsOf(key)
      .filter((f) => f.type === 'date' || f.key.endsWith('_at'))
      .map((f) => [f.key, f.label]);
  const groupable = (key?: string): [string, string][] =>
    fieldsOf(key)
      .filter(
        (f) => ['select', 'user', 'boolean', 'text', 'number'].includes(f.type) && !['ref', 'title'].includes(f.key),
      )
      .map((f) => [f.key, f.label]);
  const ops = sources.calc.ops;
  const ofType = (...types: FieldType[]): [string, string][] =>
    def.fields.filter((f) => types.includes(f.type)).map((f) => [f.key, tx(f.label)]);
  const basis: [string, string][] = [
    ['residual', t('After treatment (residual)')],
    ['inherent', t('Before treatment (inherent)')],
  ];
  const scope: [string, string][] = [
    ['all', t('All')],
    ['open', t('Only open ones')],
    ['period', t('Dated within the period')],
  ];
  switch (block.type) {
    case 'heading':
      return (
        <>
          <Row label={t('Text')}>
            <TxtInput value={o.text} onChange={(v) => set({ text: v })} />
          </Row>
          <div className="grid grid-cols-2 gap-3">
            <Sel
              label={t('Size')}
              value={o.size ?? 'lg'}
              onChange={(v) => set({ size: v })}
              options={[
                ['xl', t('Very large')],
                ['lg', t('Large')],
                ['md', t('Medium')],
              ]}
            />
            <Sel
              label={t('Alignment')}
              value={o.align ?? 'left'}
              onChange={(v) => set({ align: v })}
              options={[
                ['left', t('Left')],
                ['center', t('Centred')],
              ]}
            />
          </div>
        </>
      );
    case 'text':
      return (
        <>
          <Row label={t('Text')} hint={t('Leave an empty line between paragraphs.')}>
            <TxtInput area value={o.text} onChange={(v) => set({ text: v })} />
          </Row>
          <div className="grid grid-cols-2 gap-3">
            <Sel
              label={t('Alignment')}
              value={o.align ?? 'left'}
              onChange={(v) => set({ align: v })}
              options={[
                ['left', t('Left')],
                ['center', t('Centred')],
              ]}
            />
            <Sel
              label={t('If it does not fit')}
              value={o.overflow ?? 'clip'}
              onChange={(v) => set({ overflow: v })}
              options={OVERFLOW()}
            />
          </div>
          <Check label={t('Muted colour')} checked={!!o.muted} onChange={(v) => set({ muted: v })} />
        </>
      );
    case 'callout':
      return (
        <>
          <Row label={t('Text')}>
            <TxtInput value={o.text} onChange={(v) => set({ text: v })} />
          </Row>
          <Sel
            label={t('Look')}
            value={o.tone ?? 'accent'}
            onChange={(v) => set({ tone: v })}
            options={[
              ['accent', t('Accent colour')],
              ['neutral', t('Neutral')],
              ['warn', t('Warning')],
            ]}
          />
        </>
      );
    case 'image':
      return (
        <>
          <Row label={t('Image')} hint={t('PNG, JPEG, WebP or SVG, below 400 KB.')}>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="block w-full text-xs"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                if (file.size > 400_000) {
                  alert(t('The image is too large. Use one below 400 KB.'));
                  return;
                }
                const r = new FileReader();
                r.onload = () => set({ src: String(r.result) });
                r.readAsDataURL(file);
              }}
            />
          </Row>
          <Sel
            label={t('Fit')}
            value={o.fit ?? 'contain'}
            onChange={(v) => set({ fit: v })}
            options={[
              ['contain', t('Show all of it')],
              ['cover', t('Fill the block')],
            ]}
          />
          {o.src && (
            <Button size="sm" variant="ghost" onClick={() => set({ src: '' })}>
              {t('Remove image')}
            </Button>
          )}
        </>
      );
    case 'field':
      return (
        <>
          <Sel
            label={t('Field')}
            value={o.field ?? ''}
            onChange={(v) => set({ field: v })}
            options={[
              ['', t('Choose…')],
              ...def.fields.map((f) => [f.key, `${tx(f.label)} (${t(FIELD_LABEL[f.type])})`] as [string, string]),
            ]}
            hint={def.fields.length ? undefined : t('Create fields under "Fields" first.')}
          />
          <Check
            label={t('Show the name of the field as title')}
            checked={!!o.showLabel}
            onChange={(v) => set({ showLabel: v })}
          />
          <Sel
            label={t('If it does not fit')}
            value={o.overflow ?? 'clip'}
            onChange={(v) => set({ overflow: v })}
            options={OVERFLOW()}
          />
        </>
      );
    case 'stat':
      return (
        <>
          <Sel
            label={t('Shows')}
            value={o.source ?? 'metric'}
            onChange={(v) => set({ source: v })}
            options={[
              ['metric', t('A ready-made figure')],
              ['calc', t('An own calculation')],
              ['field', t('A number or calculation field')],
            ]}
          />
          {(o.source ?? 'metric') === 'metric' && (
            <Sel
              label={t('Figure')}
              value={o.metric ?? 'risks_open'}
              onChange={(v) => set({ metric: v })}
              options={sources.metrics.map((m) => [m.key, m.label])}
            />
          )}
          {o.source === 'calc' && (
            <>
              <CalcButton
                measures={o.measures}
                formula={o.formula}
                sources={sources}
                onChange={(m, f) => set({ measures: m, formula: f })}
              />
              <div className="grid grid-cols-2 gap-3">
                <Row label={t('Unit')}>
                  <input
                    className="input py-1.5 text-sm"
                    value={o.unit ?? ''}
                    onChange={(e) => set({ unit: e.target.value })}
                  />
                </Row>
                <Num label={t('Decimals')} min={0} max={4} value={o.decimals} onChange={(v) => set({ decimals: v })} />
              </div>
            </>
          )}
          {o.source === 'field' && (
            <Sel
              label={t('Field')}
              value={o.field ?? ''}
              onChange={(v) => set({ field: v })}
              options={[['', t('Choose…')], ...ofType('number', 'calc')]}
            />
          )}
          <Check
            label={t('Show the change against the comparison period')}
            checked={o.compare !== false}
            onChange={(v) => set({ compare: v })}
          />
          <Sel
            label={t('A higher value is')}
            value={o.good ?? ''}
            onChange={(v) => set({ good: v || undefined })}
            options={[
              ['', t('As usual for this figure')],
              ['up', t('Good (green when rising)')],
              ['down', t('Bad (red when rising)')],
              ['none', t('Neither')],
            ]}
          />
        </>
      );
    case 'chart': {
      const src = o.source ?? 'records_group';
      const list = def.fields.find((f) => f.key === o.field && f.type === 'list');
      return (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Sel
              label={t('Chart')}
              value={o.kind ?? 'bar'}
              onChange={(v) => set({ kind: v })}
              options={[
                ['bar', t('Bars')],
                ['stacked', t('Stacked bars')],
                ['line', t('Line')],
                ['donut', t('Donut')],
              ]}
            />
            <Sel
              label={t('Data')}
              value={src}
              onChange={(v) => set({ source: v })}
              options={[
                ['records_group', t('Records by a field')],
                ['records_time', t('Records over time')],
                ['records_open', t('Open records at the end of each month')],
                ['kpis', t('Key figures over time')],
                ['list', t('A list of this report')],
                ['maturity', t('Framework maturity')],
              ]}
            />
          </div>
          {(src === 'records_group' || src === 'records_time' || src === 'records_open') && (
            <Sel
              label={t('Register')}
              value={o.module ?? ''}
              onChange={(v) =>
                set({ module: v, groupBy: src === 'records_group' ? 'status' : undefined, filter: undefined })
              }
              options={mods}
            />
          )}
          {src === 'records_group' && (
            <>
              <Sel
                label={t('Grouped by')}
                value={o.groupBy ?? 'status'}
                onChange={(v) => set({ groupBy: v })}
                options={groupable(o.module)}
              />
              <Sel
                label={t('Which records')}
                value={o.scope ?? 'all'}
                onChange={(v) => set({ scope: v })}
                options={scope}
              />
            </>
          )}
          {src === 'records_time' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Sel
                  label={t('Date field')}
                  value={o.dateField ?? 'created_at'}
                  onChange={(v) => set({ dateField: v })}
                  options={dates(o.module)}
                />
                <Sel
                  label={t('Per')}
                  value={o.interval ?? 'month'}
                  onChange={(v) => set({ interval: v })}
                  options={[
                    ['month', t('Month')],
                    ['quarter', t('Quarter')],
                    ['year', t('Year')],
                  ]}
                />
              </div>
              <Num
                label={t('Look back before the period (days)')}
                min={0}
                max={1500}
                value={o.lookback}
                onChange={(v) => set({ lookback: v })}
                hint={t('So that a short period still shows a trend. Empty shows the period only.')}
              />
              <Sel
                label={t('One series per')}
                value={o.groupBy ?? ''}
                onChange={(v) => set({ groupBy: v || undefined })}
                options={[['', t('No split')], ...groupable(o.module)]}
              />
            </>
          )}
          {src === 'records_open' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Sel
                  label={t('Per')}
                  value={o.interval ?? 'month'}
                  onChange={(v) => set({ interval: v })}
                  options={[
                    ['month', t('Month')],
                    ['quarter', t('Quarter')],
                    ['year', t('Year')],
                  ]}
                />
                <Sel
                  label={t('One series per')}
                  value={o.groupBy ?? ''}
                  onChange={(v) => set({ groupBy: v || undefined })}
                  options={[['', t('No split')], ...groupable(o.module)]}
                />
              </div>
              <Num
                label={t('Look back before the period (days)')}
                min={0}
                max={1500}
                value={o.lookback}
                onChange={(v) => set({ lookback: v })}
                hint={t('So that a short period still shows a trend. Empty shows the period only.')}
              />
            </>
          )}
          {src === 'records_group' && o.scope === 'period' && (
            <Sel
              label={t('Date field')}
              value={o.dateField ?? 'created_at'}
              onChange={(v) => set({ dateField: v })}
              options={dates(o.module)}
            />
          )}
          {(src === 'records_group' || src === 'records_time' || src === 'records_open') && (
            <FilterButton
              value={o.filter}
              onChange={(c) => set({ filter: c })}
              fields={fieldsOf(o.module).map((f) => f.key)}
              ops={ops}
            />
          )}
          {src === 'kpis' && (
            <Row label={t('Key figures')}>
              <OrderedPick
                options={sources.kpis.map((k) => [k.id, k.name])}
                value={o.kpis ?? []}
                onChange={(v) => set({ kpis: v })}
              />
            </Row>
          )}
          {src === 'list' && (
            <>
              <Sel
                label={t('List')}
                value={o.field ?? ''}
                onChange={(v) => set({ field: v, labelColumn: undefined, valueColumns: [] })}
                options={[['', t('Choose…')], ...ofType('list')]}
              />
              {list && (
                <>
                  <Sel
                    label={t('Labels from')}
                    value={o.labelColumn ?? ''}
                    onChange={(v) => set({ labelColumn: v })}
                    options={[
                      ['', t('Choose…')],
                      ...(list.columns ?? [])
                        .filter((c) => c.type !== 'number')
                        .map((c) => [c.key, tx(c.label)] as [string, string]),
                    ]}
                  />
                  <Row label={t('Values from')}>
                    <OrderedPick
                      options={(list.columns ?? []).filter((c) => c.type === 'number').map((c) => [c.key, tx(c.label)])}
                      value={o.valueColumns ?? []}
                      onChange={(v) =>
                        set({
                          valueColumns: v,
                          valueLabels: Object.fromEntries((list.columns ?? []).map((c) => [c.key, tx(c.label)])),
                        })
                      }
                    />
                  </Row>
                </>
              )}
            </>
          )}
          {src === 'maturity' && (
            <div className="grid grid-cols-2 gap-3">
              <Sel
                label={t('Framework')}
                value={o.framework ?? ''}
                onChange={(v) => set({ framework: v })}
                options={sources.frameworks.map((f) => [f.key, f.name])}
              />
              <Sel
                label={t('Detail')}
                value={o.level ?? 'functions'}
                onChange={(v) => set({ level: v })}
                options={[
                  ['functions', t('Functions')],
                  ['categories', t('Categories')],
                ]}
              />
            </div>
          )}
        </>
      );
    }
    case 'riskMatrix':
    case 'riskTable':
      return (
        <>
          <Sel
            label={t('Which risks')}
            value={o.source ?? 'filter'}
            onChange={(v) => set({ source: v })}
            options={[
              ['filter', t('The highest open risks')],
              ['field', t('The selection of a report field')],
            ]}
          />
          {o.source === 'field' ? (
            <Sel
              label={t('Field')}
              value={o.field ?? ''}
              onChange={(v) => set({ field: v })}
              options={[
                ['', t('Choose…')],
                ...def.fields
                  .filter((f) => f.type === 'records' && f.module === 'risks')
                  .map((f) => [f.key, tx(f.label)] as [string, string]),
              ]}
              hint={t(
                'A field of type "Selection of records" on the risk register. Use the same field for heat map and table, so the numbers match.',
              )}
            />
          ) : (
            <>
              <FilterButton
                value={o.filter}
                onChange={(c) => set({ filter: c })}
                fields={fieldsOf('risks').map((f) => f.key)}
                ops={ops}
              />
              <Num label={t('At most')} min={1} max={200} value={o.limit} onChange={(v) => set({ limit: v })} />
            </>
          )}
          <Sel label={t('Rating')} value={o.basis ?? 'residual'} onChange={(v) => set({ basis: v })} options={basis} />
          {block.type === 'riskTable' && (
            <>
              <div>
                <span className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  {t('Columns')}
                </span>
                <div className="space-y-1.5">
                  {(
                    [
                      ['rating', 'Rating'],
                      ['movement', 'Change since the comparison period'],
                      ['threats', 'Threat and weakness codes'],
                      ['treatment', 'Treatment'],
                      ['plan', 'What we do about it'],
                      ['owner', 'Owner'],
                      ['description', 'Description under the title'],
                    ] as const
                  ).map(([k, l]) => (
                    <Check
                      key={k}
                      label={t(l)}
                      checked={!!{ rating: true, movement: true, ...o.show }[k]}
                      onChange={(v) => set({ show: { rating: true, movement: true, ...o.show, [k]: v } })}
                    />
                  ))}
                </div>
              </div>
              <Sel
                label={t('If it does not fit')}
                value={o.overflow ?? 'clip'}
                onChange={(v) => set({ overflow: v })}
                options={OVERFLOW()}
              />
            </>
          )}
        </>
      );
    case 'riskMovement':
      return (
        <>
          <Sel label={t('Rating')} value={o.basis ?? 'residual'} onChange={(v) => set({ basis: v })} options={basis} />
          <FilterButton
            value={o.filter}
            onChange={(c) => set({ filter: c })}
            fields={fieldsOf('risks').map((f) => f.key)}
            ops={ops}
          />
        </>
      );
    case 'kpis':
      return (
        <>
          <Row label={t('Key figures')} hint={t('None chosen shows all of them.')}>
            <OrderedPick
              options={sources.kpis.map((k) => [k.id, k.name])}
              value={o.kpis ?? []}
              onChange={(v) => set({ kpis: v })}
            />
          </Row>
          <div className="grid grid-cols-2 gap-3">
            <Sel
              label={t('Shown as')}
              value={o.display ?? 'tiles'}
              onChange={(v) => set({ display: v })}
              options={[
                ['tiles', t('Tiles with trend')],
                ['table', t('Table')],
              ]}
            />
            <Num label={t('At most')} min={1} max={100} value={o.limit} onChange={(v) => set({ limit: v })} />
          </div>
          <Sel
            label={t('If it does not fit')}
            value={o.overflow ?? 'clip'}
            onChange={(v) => set({ overflow: v })}
            options={OVERFLOW()}
          />
        </>
      );
    case 'records':
      return (
        <>
          <Sel
            label={t('Register')}
            value={o.module ?? ''}
            onChange={(v) =>
              set({ module: v, columns: ['ref', 'title', 'status'], filter: undefined, sort: undefined })
            }
            options={mods}
          />
          <Sel
            label={t('Which records')}
            value={o.scope ?? 'all'}
            onChange={(v) => set({ scope: v })}
            options={scope}
          />
          {o.scope === 'period' && (
            <Sel
              label={t('Date field')}
              value={o.dateField ?? 'created_at'}
              onChange={(v) => set({ dateField: v })}
              options={dates(o.module)}
            />
          )}
          <FilterButton
            value={o.filter}
            onChange={(c) => set({ filter: c })}
            fields={fieldsOf(o.module).map((f) => f.key)}
            ops={ops}
          />
          <Row label={t('Columns')}>
            <OrderedPick
              options={[
                ...all(o.module),
                ...(sources.modules.find((m) => m.key === o.module)?.columns ?? []).map(
                  (c) => [c.key, c.label] as [string, string],
                ),
              ]}
              value={o.columns ?? []}
              onChange={(v) => set({ columns: v })}
            />
          </Row>
          <div className="grid grid-cols-2 gap-3">
            <Sel
              label={t('Sorted by')}
              value={o.sort ?? ''}
              onChange={(v) => set({ sort: v || undefined })}
              options={[['', t('Reference')], ...all(o.module)]}
            />
            <Sel
              label={t('Order')}
              value={o.dir ?? 'asc'}
              onChange={(v) => set({ dir: v })}
              options={[
                ['asc', t('Ascending')],
                ['desc', t('Descending')],
              ]}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Num label={t('At most')} min={1} max={500} value={o.limit} onChange={(v) => set({ limit: v })} />
            <Sel
              label={t('If it does not fit')}
              value={o.overflow ?? 'clip'}
              onChange={(v) => set({ overflow: v })}
              options={OVERFLOW()}
            />
          </div>
        </>
      );
    case 'maturity':
      return (
        <>
          <Sel
            label={t('Framework')}
            value={o.framework ?? ''}
            onChange={(v) => set({ framework: v })}
            options={sources.frameworks.map((f) => [f.key, f.name])}
          />
          <Sel
            label={t('Detail')}
            value={o.level ?? 'functions'}
            onChange={(v) => set({ level: v })}
            options={[
              ['functions', t('Functions')],
              ['categories', t('Categories')],
            ]}
          />
        </>
      );
    case 'assurance':
      return (
        <Sel
          label={t('Shows')}
          value={o.kind ?? 'controls'}
          onChange={(v) => set({ kind: v })}
          options={[
            ['controls', t('Controls proven by evidence')],
            ['acknowledgements', t('Acknowledgement of policies')],
            ['gaps', t('Open gaps')],
          ]}
        />
      );
    default:
      return <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('This block has no settings.')}</p>;
  }
}

// ----- fields of the type -----

const keyOf = (label: string, taken: string[]) => {
  const base =
    label
      .toLowerCase()
      .normalize('NFD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^[^a-z]+|_+$/g, '')
      .slice(0, 30) || 'field';
  let k = base,
    i = 2;
  while (taken.includes(k)) k = `${base}_${i++}`;
  return k;
};

function FieldEditor({
  field,
  sources,
  taken,
  onChange,
}: {
  field: FieldDef;
  sources: Sources;
  taken: string[];
  onChange: (f: FieldDef) => void;
}) {
  const set = (patch: Partial<FieldDef>) => onChange({ ...field, ...patch });
  const cols = field.columns ?? [];
  const setCol = (i: number, patch: Partial<Column>) =>
    set({ columns: cols.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const lines = (v: string[] | undefined) => (v ?? []).join('\n');
  // The key is renamed when the input is left or Enter is pressed, not per keystroke. A key that passes through the key of another field while it is typed would take over that field's blocks and placeholders.
  const [keyText, setKeyText] = useState(field.key);
  useEffect(() => setKeyText(field.key), [field.key]);
  const keyBad = !/^[a-z][a-z0-9_]{0,39}$/.test(keyText) || taken.includes(keyText);
  const commitKey = () => {
    if (keyBad) setKeyText(field.key);
    else if (keyText !== field.key) set({ key: keyText });
  };
  return (
    <div className="space-y-3 border-t bg-zinc-50/60 p-3 dark:bg-zinc-800/30">
      <Row label={t('Name')}>
        <TxtInput value={field.label} onChange={(v) => set({ label: v })} />
      </Row>
      <div className="grid grid-cols-2 gap-3">
        <Sel
          label={t('Type')}
          value={field.type}
          onChange={(v) =>
            set({
              type: v as FieldType,
              ...(v === 'list' && !field.columns?.length
                ? { columns: [{ key: 'item', label: 'Item', type: 'text' }] }
                : {}),
              ...(v === 'records' && !field.module ? { module: 'risks', limit: 10 } : {}),
            })
          }
          options={(Object.keys(FIELD_LABEL) as FieldType[]).map((k) => [k, t(FIELD_LABEL[k])])}
        />
        <Row
          label={t('Key')}
          hint={
            keyBad ? (
              <span className="text-red-600">{t('Lower-case letters, digits and _, unique.')}</span>
            ) : (
              <span className="font-mono">{`{{${keyText}}}`}</span>
            )
          }
        >
          <input
            className={cx('input py-1.5 font-mono text-xs', keyBad && 'border-red-400')}
            value={keyText}
            onChange={(e) => setKeyText(e.target.value)}
            onBlur={commitKey}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitKey();
            }}
          />
        </Row>
      </div>
      <Row label={t('Help for the author')}>
        <TxtInput value={field.help} onChange={(v) => set({ help: v })} placeholder={t('Optional')} />
      </Row>
      {field.type === 'choice' && (
        <Row label={t('Options, one per line')}>
          <textarea
            className="input min-h-20 text-sm"
            value={lines(field.options)}
            onChange={(e) => set({ options: e.target.value.split('\n') })}
            onBlur={() => set({ options: (field.options ?? []).map((x) => x.trim()).filter(Boolean) })}
          />
        </Row>
      )}
      {(field.type === 'number' || field.type === 'calc') && (
        <div className="grid grid-cols-2 gap-3">
          <Row label={t('Unit')}>
            <input
              className="input py-1.5 text-sm"
              value={field.unit ?? ''}
              onChange={(e) => set({ unit: e.target.value })}
            />
          </Row>
          <Num label={t('Decimals')} min={0} max={4} value={field.decimals} onChange={(v) => set({ decimals: v })} />
        </div>
      )}
      {field.type === 'calc' && (
        <CalcButton
          measures={field.measures}
          formula={field.formula}
          sources={sources}
          onChange={(m, f) => set({ measures: m, formula: f })}
        />
      )}
      {field.type === 'records' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Sel
              label={t('Register')}
              value={field.module ?? ''}
              onChange={(v) => set({ module: v, filter: undefined })}
              options={sources.modules.map((m) => [m.key, m.label])}
            />
            <Num
              label={t('Suggested number')}
              min={1}
              max={100}
              value={field.limit}
              onChange={(v) => set({ limit: v })}
            />
          </div>
          <FilterButton
            value={field.filter}
            onChange={(c) => set({ filter: c })}
            fields={sources.modules.find((m) => m.key === field.module)?.fields.map((f) => f.key) ?? []}
            ops={sources.calc.ops}
          />
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {t(
              'Until the author chooses by hand, the report shows the open records that match, highest first for risks.',
            )}
          </p>
        </>
      )}
      {field.type === 'list' && (
        <div>
          <span className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{t('Columns')}</span>
          <div className="space-y-2">
            {cols.map((c, i) => (
              <div key={i} className="rounded-lg border bg-white p-2 dark:bg-zinc-900">
                <div className="grid grid-cols-[1fr_110px_auto] items-end gap-2">
                  <TxtInput
                    value={c.label}
                    onChange={(v) =>
                      setCol(i, {
                        label: v,
                        ...(c.key.startsWith('col') || !c.key
                          ? {
                              key: keyOf(
                                tx(v),
                                cols.filter((_x, j) => j !== i).map((x) => x.key),
                              ),
                            }
                          : {}),
                      })
                    }
                    placeholder={t('Column name')}
                  />
                  <select
                    className="input py-1.5 text-sm"
                    aria-label={t('Type')}
                    value={c.type}
                    onChange={(e) => setCol(i, { type: e.target.value as Column['type'] })}
                  >
                    <option value="text">{t('Short text')}</option>
                    <option value="longtext">{t('Long text')}</option>
                    <option value="number">{t('Number')}</option>
                    <option value="choice">{t('Choice')}</option>
                  </select>
                  <button
                    type="button"
                    aria-label={t('Remove')}
                    disabled={cols.length < 2}
                    className="mb-1.5 text-zinc-400 hover:text-red-600 disabled:opacity-30"
                    onClick={() => set({ columns: cols.filter((_x, j) => j !== i) })}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
                {c.type === 'choice' && (
                  <input
                    className="input mt-2 py-1.5 text-xs"
                    placeholder={t('Options, separated by commas')}
                    value={(c.options ?? []).join(', ')}
                    onChange={(e) => setCol(i, { options: e.target.value.split(',').map((x) => x.trimStart()) })}
                    onBlur={() => setCol(i, { options: (c.options ?? []).map((x) => x.trim()).filter(Boolean) })}
                  />
                )}
              </div>
            ))}
          </div>
          {cols.length < 8 && (
            <Button
              size="sm"
              className="mt-2"
              icon={<Plus className="size-3.5" />}
              onClick={() => set({ columns: [...cols, { key: `col${cols.length + 1}`, label: '', type: 'text' }] })}
            >
              {t('Column')}
            </Button>
          )}
          <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400">
            {t(
              'The author adds the rows. A number column named "Progress" is drawn as a bar, choices like "On track" get a colour.',
            )}
          </p>
        </div>
      )}
    </div>
  );
}

// ----- the editor -----

function freeSpot(page: Page, w: number, h: number, rows: number): { x: number; y: number } {
  const hit = (x: number, y: number) =>
    page.blocks.some((b) => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y);
  for (let y = 0; y + h <= rows; y++) for (let x = 0; x + w <= COLS; x++) if (!hit(x, y)) return { x, y };
  return { x: 0, y: Math.max(0, rows - h) };
}

type Drag = {
  id: string;
  mode: string;
  sx: number;
  sy: number;
  orig: { x: number; y: number; w: number; h: number };
  cur: { x: number; y: number; w: number; h: number };
};
const HANDLES: [string, string][] = [
  ['nw', 'top-0 left-0 cursor-nwse-resize'],
  ['n', 'top-0 left-1/2 cursor-ns-resize'],
  ['ne', 'top-0 left-full cursor-nesw-resize'],
  ['e', 'top-1/2 left-full cursor-ew-resize'],
  ['se', 'top-full left-full cursor-nwse-resize'],
  ['s', 'top-full left-1/2 cursor-ns-resize'],
  ['sw', 'top-full left-0 cursor-nesw-resize'],
  ['w', 'top-1/2 left-0 cursor-ew-resize'],
];

export function ReportTypeEditor() {
  const { id = '' } = useParams();
  const { me, branding } = useApp();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const type = useQuery({
    queryKey: ['report-type', id],
    queryFn: () => api<TypeFull>(`/api/report-types/${id}`),
    enabled: can(me, 'reports.design'),
  });
  const sources = useQuery({
    queryKey: ['report-sources'],
    queryFn: () => api<Sources>('/api/report-sources'),
    enabled: can(me, 'reports.design'),
    staleTime: 60_000,
  });
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [def, setDef] = useState<Definition | null>(null);
  const [dirty, setDirty] = useState(false);
  const history = useRef<{ past: Definition[]; future: Definition[]; key: string; at: number }>({
    past: [],
    future: [],
    key: '',
    at: 0,
  });
  const [, bump] = useState(0);
  const [pageIdx, setPageIdx] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [panel, setPanel] = useState<'block' | 'page' | 'fields' | 'type'>('type');
  const [openField, setOpenField] = useState<number | null>(null);
  const [preset, setPreset] = useState('ytd');
  const [data, setData] = useState<Resolved>(EMPTY);
  const [previewError, setPreviewError] = useState('');
  const [drag, setDrag] = useState<Drag | null>(null);
  const scaleRef = useRef(1);
  const pageRef = useRef<HTMLDivElement>(null);
  const loaded = useRef('');

  useEffect(() => {
    if (!type.data) return;
    setName(type.data.name);
    setDescription(type.data.description);
    setDef(type.data.definition);
    setDirty(false);
    // The same type coming back from a save keeps the page, the selection and the undo steps. Only another type starts from the top.
    const pages = type.data.definition.pages.length;
    if (loaded.current === type.data.id) {
      setPageIdx((i) => Math.max(0, Math.min(i, pages - 1)));
      return;
    }
    loaded.current = type.data.id;
    history.current = { past: [], future: [], key: '', at: 0 };
    setPageIdx(0);
    setSel(null);
  }, [type.data]);

  /** Every change goes through here. Changes with the same key in quick succession (typing) count as one step. */
  const update = useCallback((fn: (d: Definition) => Definition, key = '') => {
    setDef((cur) => {
      if (!cur) return cur;
      const next = fn(cur);
      if (next === cur) return cur;
      const h = history.current,
        now = Date.now();
      if (!(key && key === h.key && now - h.at < 1500)) {
        h.past.push(cur);
        if (h.past.length > 80) h.past.shift();
      }
      h.future = [];
      h.key = key;
      h.at = now;
      return next;
    });
    setDirty(true);
  }, []);
  const undo = useCallback(
    () =>
      setDef((cur) => {
        const h = history.current;
        const prev = h.past.pop();
        if (!prev || !cur) return cur;
        h.future.push(cur);
        h.key = '';
        setDirty(true);
        bump((x) => x + 1);
        return prev;
      }),
    [],
  );
  const redo = useCallback(
    () =>
      setDef((cur) => {
        const h = history.current;
        const next = h.future.pop();
        if (!next || !cur) return cur;
        h.past.push(cur);
        h.key = '';
        setDirty(true);
        bump((x) => x + 1);
        return next;
      }),
    [],
  );

  // The preview: the unsaved layout, filled by the server with the data of the sample period.
  const period = useMemo(() => presetPeriod(preset) ?? presetPeriod('last_quarter')!, [preset]);
  const defJson = useMemo(() => (def ? JSON.stringify(def) : ''), [def]);
  useEffect(() => {
    if (!defJson || drag) return;
    let stale = false;
    const timer = setTimeout(() => {
      api<{ data: Resolved }>('/api/report-types/preview', {
        body: {
          definition: JSON.parse(defJson),
          period,
          values: {},
          language: getLocale(),
          title: name || t('Report title'),
        },
      })
        .then((r) => {
          if (!stale) {
            setData(r.data);
            setPreviewError('');
          }
        })
        .catch((e) => {
          if (!stale) setPreviewError(errorText(e));
        });
    }, 450);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [defJson, period, name, drag === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: async () => {
      if (type.data!.builtin)
        return api<{ id: string }>('/api/report-types', {
          body: { name: name === type.data!.name ? `${name} (${t('copy')})` : name, description, definition: def },
        });
      return api<TypeFull>(`/api/report-types/${id}`, {
        method: 'PATCH',
        body: { name, description, definition: def },
      });
    },
    onSuccess: (r) => {
      setDirty(false);
      void qc.invalidateQueries({ queryKey: ['report-types'] });
      toast.ok(t('Saved'));
      if (r.id !== id) void nav(`/reports/types/${r.id}`);
      else qc.setQueryData(['report-type', id], r);
    },
    onError: toast.error,
  });

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const page = def?.pages[Math.min(pageIdx, (def?.pages.length ?? 1) - 1)];
  const block = page?.blocks.find((b) => b.id === sel) ?? null;
  const rows = def ? FORMATS[def.format].rows : 8;

  const setPage = useCallback(
    (fn: (p: Page) => Page, key = '') =>
      update(
        (d) => ({ ...d, pages: d.pages.map((p, i) => (i === Math.min(pageIdx, d.pages.length - 1) ? fn(p) : p)) }),
        key,
      ),
    [update, pageIdx],
  );
  const setBlock = useCallback(
    (bid: string, fn: (b: Block) => Block, key = '') =>
      setPage((p) => ({ ...p, blocks: p.blocks.map((b) => (b.id === bid ? fn(b) : b)) }), key),
    [setPage],
  );
  const addBlock = (type: BlockType, at?: { x: number; y: number }, options?: BlockOptions) => {
    if (!page) return;
    const m = MODULE[type];
    const w = Math.min(m.w, COLS),
      h = Math.min(m.h, rows);
    const spot = at
      ? { x: Math.max(0, Math.min(COLS - w, at.x)), y: Math.max(0, Math.min(rows - h, at.y)) }
      : freeSpot(page, w, h, rows);
    const b: Block = {
      id: uid(),
      type,
      ...spot,
      w,
      h,
      title: '',
      options: { ...structuredClone(m.options), ...options },
    };
    setPage((p) => ({ ...p, blocks: [...p.blocks, b] }));
    setSel(b.id);
    setPanel('block');
  };
  const removeBlock = useCallback(
    (bid: string) => {
      setPage((p) => ({ ...p, blocks: p.blocks.filter((b) => b.id !== bid) }));
      setSel(null);
    },
    [setPage],
  );
  const duplicateBlock = useCallback(
    (bid: string) => {
      if (!page) return;
      const src = page.blocks.find((b) => b.id === bid);
      if (!src) return;
      const copy: Block = { ...structuredClone(src), id: uid(), ...freeSpot(page, src.w, src.h, rows) };
      setPage((p) => ({ ...p, blocks: [...p.blocks, copy] }));
      setSel(copy.id);
    },
    [page, rows, setPage],
  );

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirty || type.data?.builtin) save.mutate();
        return;
      }
      if (typing || document.querySelector('[role="dialog"]')) return;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (!sel) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeBlock(sel);
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateBlock(sel);
      } else if (e.key === 'Escape') setSel(null);
      else if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0,
          dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        setBlock(
          sel,
          (b) =>
            e.shiftKey
              ? { ...b, w: Math.max(1, Math.min(COLS - b.x, b.w + dx)), h: Math.max(1, Math.min(rows - b.y, b.h + dy)) }
              : {
                  ...b,
                  x: Math.max(0, Math.min(COLS - b.w, b.x + dx)),
                  y: Math.max(0, Math.min(rows - b.h, b.y + dy)),
                },
          `nudge-${sel}`,
        );
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [sel, dirty, rows, undo, redo, removeBlock, duplicateBlock, setBlock, save, type.data?.builtin]);

  // While a block is dragged, the page is laid out with its position of the moment.
  const liveDef = useMemo(
    () =>
      def && drag
        ? {
            ...def,
            pages: def.pages.map((p) => ({
              ...p,
              blocks: p.blocks.map((b) => (b.id === drag.id ? { ...b, ...drag.cur } : b)),
            })),
          }
        : def,
    [def, drag],
  );
  const rendered = useMemo(() => (liveDef ? layout(liveDef, data, { all: true }) : []), [liveDef, data]);

  if (!can(me, 'reports.design')) return <Empty title={t('You may not design report types.')} />;
  if (type.error) return <Empty title={errorText(type.error)} />;
  if (!def || !page || !sources.data || !type.data || !liveDef) return <Spinner />;
  const src = sources.data;
  const f = FORMATS[def.format];
  const current = rendered[Math.min(pageIdx, rendered.length - 1)];
  const hasHeader = current?.hasHeader ?? false;
  const content = contentRect(def, hasHeader);
  const strideX = (content.w + GAP) / COLS,
    strideY = (content.h + GAP) / rows;

  const startDrag = (e: React.PointerEvent, b: Block, mode: string) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSel(b.id);
    setPanel('block');
    setDrag({
      id: b.id,
      mode,
      sx: e.clientX,
      sy: e.clientY,
      orig: { x: b.x, y: b.y, w: b.w, h: b.h },
      cur: { x: b.x, y: b.y, w: b.w, h: b.h },
    });
  };
  const moveDrag = (e: React.PointerEvent) => {
    if (!drag) return;
    const dx = Math.round((e.clientX - drag.sx) / scaleRef.current / strideX),
      dy = Math.round((e.clientY - drag.sy) / scaleRef.current / strideY);
    let { x, y, w, h } = drag.orig;
    if (drag.mode === 'move') {
      x = Math.max(0, Math.min(COLS - w, x + dx));
      y = Math.max(0, Math.min(rows - h, y + dy));
    } else {
      if (drag.mode.includes('e')) w = Math.max(1, Math.min(COLS - x, w + dx));
      if (drag.mode.includes('s')) h = Math.max(1, Math.min(rows - y, h + dy));
      if (drag.mode.includes('w')) {
        const nx = Math.max(0, Math.min(x + w - 1, x + dx));
        w += x - nx;
        x = nx;
      }
      if (drag.mode.includes('n')) {
        const ny = Math.max(0, Math.min(y + h - 1, y + dy));
        h += y - ny;
        y = ny;
      }
    }
    if (x !== drag.cur.x || y !== drag.cur.y || w !== drag.cur.w || h !== drag.cur.h)
      setDrag({ ...drag, cur: { x, y, w, h } });
  };
  const endDrag = () => {
    if (!drag) return;
    const { cur, orig, id: bid } = drag;
    setDrag(null);
    if (cur.x !== orig.x || cur.y !== orig.y || cur.w !== orig.w || cur.h !== orig.h)
      setBlock(bid, (b) => ({ ...b, ...cur }));
  };
  const drop = (e: React.DragEvent) => {
    const kind = e.dataTransfer.getData('application/x-report-block') as BlockType;
    if (!kind || !pageRef.current) return;
    e.preventDefault();
    const r = pageRef.current.getBoundingClientRect();
    addBlock(kind, {
      x: Math.floor(((e.clientX - r.left) / scaleRef.current - content.x) / strideX),
      y: Math.floor(((e.clientY - r.top) / scaleRef.current - content.y) / strideY),
    });
  };

  const movePage = (i: number, d: number) => {
    update((x) => {
      const pages = [...x.pages];
      const [p] = pages.splice(i, 1);
      pages.splice(i + d, 0, p);
      return { ...x, pages };
    });
    setPageIdx(i + d);
  };
  const setFields = (fn: (fs: FieldDef[]) => FieldDef[], key = '') =>
    update((d) => ({ ...d, fields: fn(d.fields) }), key);
  const renameField = (i: number, next: FieldDef) =>
    update((d) => {
      const old = d.fields[i].key;
      const fields = d.fields.map((x, j) => (j === i ? next : x));
      if (old === next.key) return { ...d, fields };
      // Blocks and placeholders that point at the field follow its new key. The old key is escaped, so one with a bracket in it cannot break the pattern.
      const re = new RegExp(`\\{\\{\\s*${old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}\\}`, 'g');
      // A text comes back as the kind it went in: one line, or one per language.
      const swap = <T extends Txt | undefined>(v: T): T =>
        (typeof v === 'string'
          ? v.replace(re, `{{${next.key}}}`)
          : v && typeof v === 'object' && 'en' in v
            ? { en: swap(v.en), de: swap(v.de) }
            : v) as T;
      return {
        ...d,
        fields,
        pages: d.pages.map((p) => ({
          ...p,
          title: swap(p.title),
          blocks: p.blocks.map((b) => ({
            ...b,
            title: swap(b.title),
            options: {
              ...b.options,
              ...(b.options.field === old ? { field: next.key } : {}),
              ...(b.options.text !== undefined ? { text: swap(b.options.text) } : {}),
            },
          })),
        })),
      };
    }, `field-${i}`);
  const changeFormat = (format: Format) =>
    update((d) => {
      const r = FORMATS[format].rows;
      return {
        ...d,
        format,
        pages: d.pages.map((p) => ({
          ...p,
          blocks: p.blocks.map((b) => {
            const h = Math.min(b.h, r);
            return { ...b, h, y: Math.min(b.y, r - h) };
          }),
        })),
      };
    });
  const groups = [...new Set(MODULES.map((m) => m.group))];
  const tabs: [typeof panel, string][] = [
    ['block', 'Block'],
    ['page', 'Page'],
    ['fields', 'Fields'],
    ['type', 'Type'],
  ];

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b bg-white px-4 py-2.5 dark:bg-zinc-900">
        <Link
          to="/reports"
          aria-label={t('Back')}
          onClick={(e) => {
            if (dirty && !confirm(t('Leave without saving?'))) e.preventDefault();
          }}
          className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <input
          className="min-w-40 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-base font-semibold hover:border-zinc-200 focus:border-brand-500 focus:outline-none dark:hover:border-zinc-700"
          aria-label={t('Name')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setDirty(true);
          }}
        />
        {type.data.builtin && <Badge>{t('Built in')}</Badge>}
        <div className="flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400">
          <span className="hidden md:inline">{t('Sample data')}:</span>
          <select
            className="input w-auto py-1 text-xs"
            aria-label={t('Sample period')}
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
          >
            {PRESETS.filter(([k]) => k !== 'custom').map(([k, l]) => (
              <option key={k} value={k}>
                {t(l)}
              </option>
            ))}
          </select>
        </div>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('Undo')}
          title={t('Undo')}
          disabled={!history.current.past.length}
          icon={<Undo2 className="size-4" />}
          onClick={undo}
        />
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('Redo')}
          title={t('Redo')}
          disabled={!history.current.future.length}
          icon={<Redo2 className="size-4" />}
          onClick={redo}
        />
        <Button
          size="sm"
          variant="ghost"
          title={t('Export as file')}
          aria-label={t('Export as file')}
          icon={<Download className="size-4" />}
          onClick={() =>
            saveFile(
              `${fileName(name)}.report-type.json`,
              JSON.stringify({ stellwerk: 'report-type', name, description, definition: def }, null, 2),
            )
          }
        />
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={!type.data.builtin && !dirty}
          onClick={() => save.mutate()}
        >
          {t(type.data.builtin ? 'Save as own type' : 'Save')}
        </Button>
      </div>
      {type.data.builtin && (
        <div className="border-b bg-amber-50 px-4 py-1.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-400">
          {t('Built-in types cannot be changed. Try things out here and save the result as your own type.')}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* pages and modules */}
        <aside className="flex w-56 shrink-0 flex-col overflow-y-auto border-r bg-white dark:bg-zinc-900">
          <div className="p-3">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
              {t('Pages')}
              <button
                type="button"
                aria-label={t('Add page')}
                title={t('Add page')}
                className="rounded p-0.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                onClick={() => {
                  update((d) => ({
                    ...d,
                    pages: [
                      ...d.pages.slice(0, pageIdx + 1),
                      { id: uid(), title: '', hideIfEmpty: false, blocks: [] },
                      ...d.pages.slice(pageIdx + 1),
                    ],
                  }));
                  setPageIdx(pageIdx + 1);
                  setSel(null);
                  setPanel('page');
                }}
              >
                <Plus className="size-4" />
              </button>
            </div>
            <div className="space-y-1">
              {def.pages.map((p, i) => (
                <div
                  key={p.id}
                  className={cx(
                    'group flex items-center gap-1 rounded-lg border px-2 py-1.5 text-sm',
                    i === pageIdx
                      ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10'
                      : 'border-transparent hover:bg-zinc-50 dark:hover:bg-zinc-800',
                  )}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    onClick={() => {
                      setPageIdx(i);
                      setSel(null);
                    }}
                  >
                    <span className="w-4 shrink-0 text-right text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                      {i + 1}
                    </span>
                    <span className={cx('truncate', !tx(p.title) && 'text-zinc-500 dark:text-zinc-400')}>
                      {tx(p.title) || t('No title')}
                    </span>
                  </button>
                  <span
                    className={cx(
                      'flex shrink-0 text-zinc-400',
                      i === pageIdx ? '' : 'opacity-0 group-hover:opacity-100',
                    )}
                  >
                    <button
                      type="button"
                      aria-label={t('Move up')}
                      disabled={i === 0}
                      className="p-0.5 hover:text-zinc-700 disabled:opacity-30"
                      onClick={() => movePage(i, -1)}
                    >
                      <ArrowUp className="size-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('Move down')}
                      disabled={i === def.pages.length - 1}
                      className="p-0.5 hover:text-zinc-700 disabled:opacity-30"
                      onClick={() => movePage(i, 1)}
                    >
                      <ArrowDown className="size-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('Duplicate')}
                      className="p-0.5 hover:text-zinc-700"
                      onClick={() => {
                        update((d) => ({
                          ...d,
                          pages: [
                            ...d.pages.slice(0, i + 1),
                            {
                              ...structuredClone(p),
                              id: uid(),
                              blocks: p.blocks.map((b) => ({ ...structuredClone(b), id: uid() })),
                            },
                            ...d.pages.slice(i + 1),
                          ],
                        }));
                        setPageIdx(i + 1);
                      }}
                    >
                      <Copy className="size-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('Delete')}
                      disabled={def.pages.length < 2}
                      className="p-0.5 hover:text-red-600 disabled:opacity-30"
                      onClick={async () => {
                        if (!p.blocks.length || (await ask(t('Delete this page with its blocks?')))) {
                          update((d) => ({ ...d, pages: d.pages.filter((_x, j) => j !== i) }));
                          setPageIdx(Math.max(0, Math.min(pageIdx, def.pages.length - 2)));
                          setSel(null);
                        }
                      }}
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div className="border-t p-3">
            <div className="mb-1 text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
              {t('Modules')}
            </div>
            <p className="mb-2 text-[11px] text-zinc-500 dark:text-zinc-400">{t('Click or drag onto the page.')}</p>
            {groups.map((g) => (
              <div key={g} className="mb-3">
                <div className="mb-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{t(g)}</div>
                <div className="space-y-0.5">
                  {MODULES.filter((m) => m.group === g).map((m) => (
                    <button
                      key={m.type}
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-report-block', m.type);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => addBlock(m.type)}
                      title={t(m.hint)}
                      className="flex w-full cursor-grab items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-zinc-100 active:cursor-grabbing dark:hover:bg-zinc-800"
                    >
                      <m.icon className="size-4 shrink-0 text-zinc-400" />
                      <span className="truncate">{t(m.label)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* the page. It scrolls, and without a mouse that needs the focus: it has a tab stop. */}
        <main
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className="min-w-0 flex-1 overflow-auto bg-zinc-100 p-6 dark:bg-zinc-950"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setSel(null);
          }}
        >
          {previewError && (
            <p className="mx-auto mb-3 max-w-3xl rounded-lg bg-red-50 p-2.5 text-xs text-red-700 dark:bg-red-500/10 dark:text-red-400">
              {previewError}
            </p>
          )}
          <div
            className="mx-auto shadow-lg ring-1 ring-zinc-300 dark:ring-zinc-700"
            style={{ maxWidth: def.format === 'a4p' ? 720 : f.w }}
          >
            <Scaled w={f.w} h={f.h}>
              {(scale) => {
                scaleRef.current = scale;
                return (
                  <div
                    ref={pageRef}
                    className="relative select-none"
                    style={{ width: f.w, height: f.h }}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes('application/x-report-block')) e.preventDefault();
                    }}
                    onDrop={drop}
                    onPointerDown={(e) => {
                      if ((e.target as HTMLElement).closest('[data-block]') === null) {
                        setSel(null);
                        setPanel('page');
                      }
                    }}
                  >
                    {current && (
                      <PageView def={liveDef} page={current} data={data} branding={branding} pages={rendered} />
                    )}
                    {/* the grid the blocks snap to */}
                    <div
                      className="pointer-events-none absolute"
                      style={{ left: content.x, top: content.y, width: content.w, height: content.h }}
                    >
                      {Array.from({ length: COLS }, (_x, i) => (
                        <div
                          key={i}
                          className={cx(
                            'absolute top-0 bottom-0 border-x border-dashed',
                            drag ? 'border-brand-400/50 bg-brand-500/5' : 'border-zinc-300/40',
                          )}
                          style={{ left: i * strideX, width: strideX - GAP }}
                        />
                      ))}
                      {drag &&
                        Array.from({ length: rows + 1 }, (_x, i) => (
                          <div
                            key={i}
                            className="absolute right-0 left-0 border-t border-dashed border-brand-400/40"
                            style={{ top: Math.min(content.h, i * strideY - (i ? GAP / 2 : 0)) }}
                          />
                        ))}
                    </div>
                    {page.blocks.map((b) => {
                      const live = drag?.id === b.id ? { ...b, ...drag.cur } : b;
                      const r = blockRect(def, live, hasHeader);
                      const on = sel === b.id;
                      return (
                        <div
                          key={b.id}
                          data-block={b.id}
                          className={cx(
                            'absolute cursor-move rounded-[10px]',
                            on ? 'ring-2 ring-brand-500' : 'ring-1 ring-transparent hover:ring-brand-300',
                          )}
                          style={{ left: r.x, top: r.y, width: r.w, height: r.h, touchAction: 'none' }}
                          onPointerDown={(e) => startDrag(e, b, 'move')}
                          onPointerMove={moveDrag}
                          onPointerUp={endDrag}
                          onPointerCancel={endDrag}
                        >
                          {on && (
                            <span
                              className="absolute -top-6 left-0 rounded bg-brand-600 px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-white"
                              style={{ transform: `scale(${1 / scale})`, transformOrigin: '0 100%' }}
                            >
                              {t(MODULE[b.type].label)} · {live.w} × {live.h}
                            </span>
                          )}
                          {on &&
                            HANDLES.map(([h, cls]) => (
                              <span
                                key={h}
                                className={cx(
                                  'absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-brand-600 bg-white',
                                  cls,
                                )}
                                style={{
                                  touchAction: 'none',
                                  transform: `translate(-50%, -50%) scale(${Math.min(2, 1 / scale)})`,
                                }}
                                onPointerDown={(e) => startDrag(e, b, h)}
                                onPointerMove={moveDrag}
                                onPointerUp={endDrag}
                                onPointerCancel={endDrag}
                              />
                            ))}
                        </div>
                      );
                    })}
                    {!page.blocks.length && (
                      <div
                        className="pointer-events-none absolute inset-0 flex items-center justify-center text-zinc-500 dark:text-zinc-400"
                        style={{ fontSize: 16 / scale }}
                      >
                        {t('Add a module from the left.')}
                      </div>
                    )}
                  </div>
                );
              }}
            </Scaled>
          </div>
          <p className="mx-auto mt-3 max-w-3xl text-center text-[11px] text-zinc-600 dark:text-zinc-400">
            {t('Page')} {pageIdx + 1} / {def.pages.length} · {data.periodLabel || '…'} ·{' '}
            {t('Arrow keys move the selected block, Shift with arrows resizes it, Delete removes it.')}
          </p>
        </main>

        {/* settings */}
        <aside className="flex w-80 shrink-0 flex-col border-l bg-white dark:bg-zinc-900">
          <div className="flex border-b">
            {tabs.map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPanel(k)}
                className={cx(
                  '-mb-px flex-1 border-b-2 px-2 py-2.5 text-sm',
                  panel === k
                    ? 'border-brand-600 font-medium text-brand-700 dark:text-brand-300'
                    : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 dark:text-zinc-400',
                )}
              >
                {t(l)}
                {k === 'fields' && def.fields.length > 0 && (
                  <span className="ml-1 text-xs text-zinc-500 dark:text-zinc-400">{def.fields.length}</span>
                )}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {panel === 'block' &&
              (block ? (
                <div className="space-y-3 p-4">
                  <div className="flex items-center gap-2">
                    {(() => {
                      const Icon = MODULE[block.type].icon;
                      return <Icon className="size-4 text-zinc-400" />;
                    })()}
                    <span className="text-sm font-semibold">{t(MODULE[block.type].label)}</span>
                    <span className="ml-auto flex text-zinc-400">
                      <button
                        type="button"
                        title={t('Duplicate')}
                        aria-label={t('Duplicate')}
                        className="rounded p-1 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
                        onClick={() => duplicateBlock(block.id)}
                      >
                        <Copy className="size-4" />
                      </button>
                      <button
                        type="button"
                        title={t('Delete')}
                        aria-label={t('Delete')}
                        className="rounded p-1 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800"
                        onClick={() => removeBlock(block.id)}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </span>
                  </div>
                  {!['heading', 'text', 'callout', 'divider', 'image'].includes(block.type) && (
                    <Row label={t(block.type === 'stat' ? 'Label' : 'Title')}>
                      <TxtInput
                        value={block.title}
                        placeholder={t(block.type === 'stat' ? 'Name of the figure' : 'Optional')}
                        onChange={(v) => setBlock(block.id, (b) => ({ ...b, title: v }), `title-${block.id}`)}
                      />
                    </Row>
                  )}
                  <BlockOptions
                    block={block}
                    def={def}
                    sources={src}
                    set={(patch) =>
                      setBlock(
                        block.id,
                        (b) => ({ ...b, options: { ...b.options, ...patch } }),
                        `opt-${block.id}-${Object.keys(patch).join()}`,
                      )
                    }
                  />
                  <div className="border-t pt-3">
                    <span className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      {t('Position and size on the grid')}
                    </span>
                    <div className="grid grid-cols-4 gap-2">
                      {(
                        [
                          ['x', 'Column', 0, COLS - block.w],
                          ['y', 'Row', 0, rows - block.h],
                          ['w', 'Width', 1, COLS - block.x],
                          ['h', 'Height', 1, rows - block.y],
                        ] as const
                      ).map(([k, l, min, max]) => (
                        <label key={k} className="block">
                          <span className="mb-0.5 block text-[10px] text-zinc-500 dark:text-zinc-400">{t(l)}</span>
                          <input
                            type="number"
                            className="input px-2 py-1 text-sm"
                            min={min + (k === 'x' || k === 'y' ? 1 : 0)}
                            max={max + (k === 'x' || k === 'y' ? 1 : 0)}
                            value={block[k] + (k === 'x' || k === 'y' ? 1 : 0)}
                            onChange={(e) => {
                              const v = Math.max(
                                min,
                                Math.min(max, (Number(e.target.value) || 0) - (k === 'x' || k === 'y' ? 1 : 0)),
                              );
                              setBlock(block.id, (b) => ({ ...b, [k]: v }), `pos-${block.id}`);
                            }}
                          />
                        </label>
                      ))}
                    </div>
                    {def.pages.length > 1 && (
                      <div className="mt-3">
                        <Sel
                          label={t('Move to page')}
                          value=""
                          onChange={(v) => {
                            if (v === '') return;
                            const target = Number(v);
                            update((d) => ({
                              ...d,
                              pages: d.pages.map((p, i) =>
                                i === pageIdx
                                  ? { ...p, blocks: p.blocks.filter((b) => b.id !== block.id) }
                                  : i === target
                                    ? {
                                        ...p,
                                        blocks: [...p.blocks, { ...block, ...freeSpot(p, block.w, block.h, rows) }],
                                      }
                                    : p,
                              ),
                            }));
                            setPageIdx(target);
                          }}
                          options={[
                            ['', t('Choose…')],
                            ...def.pages
                              .map((p, i) => [String(i), `${i + 1} ${tx(p.title)}`] as [string, string])
                              .filter(([i]) => Number(i) !== pageIdx),
                          ]}
                        />
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <p className="p-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  {t('Select a block on the page, or add a module from the left.')}
                </p>
              ))}

            {panel === 'page' && (
              <div className="space-y-3 p-4">
                <Row
                  label={t('Page title')}
                  hint={t(
                    'Shown at the top of the page and in the table of contents. Without a title the page has no header, which suits a cover.',
                  )}
                >
                  <TxtInput
                    value={page.title}
                    onChange={(v) => setPage((p) => ({ ...p, title: v }), `ptitle-${page.id}`)}
                  />
                </Row>
                <Toggle
                  checked={!!page.hideIfEmpty}
                  onChange={(v) => setPage((p) => ({ ...p, hideIfEmpty: v }))}
                  label={t('Leave the page out when it has nothing to show')}
                />
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {t('In the editor every page is shown, also those a report would leave out.')}
                </p>
              </div>
            )}

            {panel === 'fields' && (
              <div>
                <p className="p-4 pb-2 text-xs text-zinc-500 dark:text-zinc-400">
                  {t(
                    'Fields are what the author fills in for each report: texts, lists, a selection of records, or a figure calculated from the data. Place them on a page with the "Report field" module, or use them in texts as {{key}}.',
                  )}
                </p>
                <div className="divide-y border-y">
                  {def.fields.map((fd, i) => (
                    <div key={i}>
                      <div className="flex items-center gap-1 px-3 py-2">
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm"
                          onClick={() => setOpenField(openField === i ? null : i)}
                        >
                          <List className="size-3.5 shrink-0 text-zinc-400" />
                          <span className="min-w-0 flex-1 truncate font-medium">{tx(fd.label) || fd.key}</span>
                          <span className="shrink-0 text-[11px] text-zinc-500 dark:text-zinc-400">
                            {t(FIELD_LABEL[fd.type])}
                          </span>
                        </button>
                        <button
                          type="button"
                          title={t('Place on this page')}
                          aria-label={t('Place on this page')}
                          className="p-0.5 text-zinc-400 hover:text-brand-600"
                          onClick={() => addBlock('field', undefined, { field: fd.key })}
                        >
                          <Plus className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={t('Move up')}
                          disabled={i === 0}
                          className="p-0.5 text-zinc-400 hover:text-zinc-700 disabled:opacity-30"
                          onClick={() => {
                            setFields((fs) => {
                              const n = [...fs];
                              const [x] = n.splice(i, 1);
                              n.splice(i - 1, 0, x);
                              return n;
                            });
                            setOpenField(null);
                          }}
                        >
                          <ArrowUp className="size-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={t('Delete')}
                          className="p-0.5 text-zinc-400 hover:text-red-600"
                          onClick={async () => {
                            if (await ask(t('Delete this field? Blocks that show it become empty.'))) {
                              setFields((fs) => fs.filter((_x, j) => j !== i));
                              setOpenField(null);
                            }
                          }}
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                      {openField === i && (
                        <FieldEditor
                          field={fd}
                          sources={src}
                          taken={def.fields.filter((_x, j) => j !== i).map((x) => x.key)}
                          onChange={(next) => renameField(i, next)}
                        />
                      )}
                    </div>
                  ))}
                </div>
                <div className="p-4">
                  <Button
                    size="sm"
                    icon={<Plus className="size-3.5" />}
                    onClick={() => {
                      const key = keyOf(
                        'field',
                        def.fields.map((x) => x.key),
                      );
                      setFields((fs) => [...fs, { key, label: t('New field'), type: 'longtext' }]);
                      setOpenField(def.fields.length);
                    }}
                  >
                    {t('Add field')}
                  </Button>
                </div>
              </div>
            )}

            {panel === 'type' && (
              <div className="space-y-4 p-4">
                <Row label={t('Description')}>
                  <textarea
                    className="input min-h-16 text-sm"
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      setDirty(true);
                    }}
                  />
                </Row>
                <div>
                  <span className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    {t('Page format')}
                  </span>
                  <div className="flex gap-2">
                    {(Object.keys(FORMATS) as Format[]).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => changeFormat(k)}
                        className={cx(
                          'flex flex-1 flex-col items-center gap-1.5 rounded-lg border p-2 text-[11px]',
                          def.format === k
                            ? 'border-brand-600 bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                            : 'hover:bg-zinc-50 dark:hover:bg-zinc-800',
                        )}
                      >
                        <span
                          className="rounded-sm border-2 border-current"
                          style={{ width: FORMATS[k].w / 40, height: FORMATS[k].h / 40 }}
                        />
                        {t(FORMATS[k].label)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <span className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{t('Header')}</span>
                  <Check
                    label={t('Page title')}
                    checked={def.header.title}
                    onChange={(v) => update((d) => ({ ...d, header: { ...d.header, title: v } }))}
                  />
                  <Check
                    label={t('Logo')}
                    checked={def.header.logo}
                    onChange={(v) => update((d) => ({ ...d, header: { ...d.header, logo: v } }))}
                  />
                  {def.header.logo && !branding.logo && (
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {t('No logo yet. An administrator uploads it under Settings, Branding.')}
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <span className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{t('Footer')}</span>
                  <TxtInput
                    value={def.footer.text}
                    onChange={(v) => update((d) => ({ ...d, footer: { ...d.footer, text: v } }), 'footer')}
                    placeholder={t('Text on the left')}
                  />
                  <Check
                    label={t('Period')}
                    checked={def.footer.period}
                    onChange={(v) => update((d) => ({ ...d, footer: { ...d.footer, period: v } }))}
                  />
                  <Check
                    label={t('Page numbers')}
                    checked={def.footer.pageNumbers}
                    onChange={(v) => update((d) => ({ ...d, footer: { ...d.footer, pageNumbers: v } }))}
                  />
                </div>
                <div className="rounded-lg bg-zinc-50 p-3 text-[11px] leading-relaxed text-zinc-500 dark:bg-zinc-800/50 dark:text-zinc-400">
                  <div className="mb-1 font-medium text-zinc-600 dark:text-zinc-300">
                    {t('Placeholders for texts and titles')}
                  </div>
                  {[
                    ['title', 'Title of the report'],
                    ['period', 'Period, for example 01.07.2026 to 30.09.2026'],
                    ['start', 'First day'],
                    ['end', 'Last day'],
                    ['org', 'Name of the organisation'],
                    ['today', 'Date of today'],
                  ].map(([k, l]) => (
                    <div key={k}>
                      <span className="font-mono text-zinc-700 dark:text-zinc-200">{`{{${k}}}`}</span> {t(l)}
                    </div>
                  ))}
                  <div>
                    <span className="font-mono text-zinc-700 dark:text-zinc-200">{'{{key}}'}</span>{' '}
                    {t('Value of a field with this key')}
                  </div>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
