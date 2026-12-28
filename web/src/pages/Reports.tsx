import { today as currentDay } from '../day';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileDown,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  Presentation,
  Printer,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, errorText } from '../api';
import type {
  ListRow,
  ReportList,
  ReportTypeSummary,
  ReportValue,
  ReportValues,
  ResolvedField,
} from '../../../server/src/shared';
import { fmtDate, fmtDateTime, getLocale, t } from '../i18n';
import { can, useApp } from '../app-context';
import {
  Badge,
  Button,
  Card,
  Empty,
  FormRow,
  Modal,
  PageHeader,
  Spinner,
  Toggle,
  ask,
  cx,
  shown,
  useToast,
} from '../components/ui';
import { ReportSchedules } from './ReportSchedules';
import { useIntegrations } from '../components/AiAssist';
import { FORMATS, tx, type Definition, type FieldDef, type Format, type Resolved } from '../report/model';
import { layout } from '../report/layout';
import { PageView, Scaled } from '../report/render';
import { useReportAutosave } from '../report/autosave';

/** A report type as the list names it. The layout is there once the type is read on its own. */
export type TypeInfo = ReportTypeSummary & { definition?: Definition };
export type Report = {
  id: string;
  typeId: string;
  typeName: string;
  title: string;
  language: 'en' | 'de';
  status: 'draft' | 'published';
  period: { start: string; end: string; compareStart: string | null; compareEnd: string | null };
  createdBy: string;
  updatedAt: string;
  publishedAt: string | null;
  publishedBy: string | null;
  values: ReportValues;
  definition: Definition;
  data: Resolved;
  can: { write: boolean };
};

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const PRESETS: [string, string][] = [
  ['last_quarter', 'Last quarter'],
  ['last_month', 'Last month'],
  ['last_half', 'Last half-year'],
  ['last_year', 'Last year'],
  ['ytd', 'This year so far'],
  ['last_90', 'Last 90 days'],
  ['custom', 'Own dates'],
];

/** Start and end of a named span, and the span of the same kind right before it for comparison. */
export function presetPeriod(
  key: string,
  today = new Date(`${currentDay()}T00:00:00`),
): { start: string; end: string; compareStart: string; compareEnd: string; name: string } | null {
  const y = today.getFullYear(),
    m = today.getMonth();
  const span = (from: Date, months: number) => ({
    start: iso(from),
    end: iso(new Date(from.getFullYear(), from.getMonth() + months, 0)),
    compareStart: iso(new Date(from.getFullYear(), from.getMonth() - months, 1)),
    compareEnd: iso(new Date(from.getFullYear(), from.getMonth(), 0)),
  });
  if (key === 'last_quarter') {
    const from = new Date(y, m - (m % 3) - 3, 1);
    return { ...span(from, 3), name: `Q${from.getMonth() / 3 + 1} ${from.getFullYear()}` };
  }
  if (key === 'last_month') {
    const from = new Date(y, m - 1, 1);
    return { ...span(from, 1), name: `${pad(from.getMonth() + 1)}/${from.getFullYear()}` };
  }
  if (key === 'last_half') {
    const from = new Date(y, m - (m % 6) - 6, 1);
    return { ...span(from, 6), name: `H${from.getMonth() / 6 + 1} ${from.getFullYear()}` };
  }
  if (key === 'last_year') return { ...span(new Date(y - 1, 0, 1), 12), name: String(y - 1) };
  if (key === 'ytd')
    return {
      start: `${y}-01-01`,
      end: iso(today),
      compareStart: `${y - 1}-01-01`,
      compareEnd: iso(new Date(y - 1, m, today.getDate())),
      name: String(y),
    };
  if (key === 'last_90') {
    const from = new Date(y, m, today.getDate() - 89),
      cEnd = new Date(y, m, today.getDate() - 90);
    return {
      start: iso(from),
      end: iso(today),
      compareStart: iso(new Date(y, m, today.getDate() - 179)),
      compareEnd: iso(cEnd),
      name: '',
    };
  }
  return null;
}

const save = (name: string, content: string, type = 'application/json') => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
const fileName = (s: string) =>
  s
    .replace(/[^\p{L}\p{N} _.-]+/gu, '')
    .trim()
    .replace(/\s+/g, '-') || 'report';

// ----- overview -----

export function Reports() {
  const { me } = useApp();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const design = can(me, 'reports.design'),
    write = can(me, 'reports.write');
  const [tab, setTab] = useState<'reports' | 'schedules' | 'types'>('reports');
  const [newSchedule, setNewSchedule] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const [newType, setNewType] = useState(false);
  const reports = useQuery({ queryKey: ['reports'], queryFn: () => api<ReportList>('/api/reports') });
  const types = useQuery({ queryKey: ['report-types'], queryFn: () => api<TypeInfo[]>('/api/report-types') });
  const duplicate = useMutation({
    mutationFn: (id: string) => api<{ id: string }>(`/api/report-types/${id}/duplicate`, { body: {} }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['report-types'] });
      void nav(`/reports/types/${r.id}`);
    },
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/report-types/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['report-types'] }),
    onError: toast.error,
  });
  const importType = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      if (!data?.definition) throw new Error(t('This file is not a report type.'));
      const r = await api<{ id: string }>('/api/report-types', {
        body: {
          name: String(data.name || file.name.replace(/\.json$/, '')),
          description: String(data.description || ''),
          definition: data.definition,
        },
      });
      void qc.invalidateQueries({ queryKey: ['report-types'] });
      void nav(`/reports/types/${r.id}`);
    } catch (e) {
      toast.error(e);
    }
  };
  if (!reports.data || !types.data) return <Spinner />;
  return (
    <>
      <PageHeader
        title={t('Reports')}
        subtitle={t('Reports for the board and for audits, filled with the data of a period you choose.')}
        actions={
          <>
            {design && tab === 'types' && (
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800">
                <Upload className="size-4" />
                {t('Import')}
                <input
                  type="file"
                  accept="application/json,.json"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void importType(f);
                  }}
                />
              </label>
            )}
            {design && tab === 'types' && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setNewType(true)}>
                {t('New report type')}
              </Button>
            )}
            {write && tab === 'reports' && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating('')}>
                {t('New report')}
              </Button>
            )}
            {write && tab === 'schedules' && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setNewSchedule(true)}>
                {t('New schedule')}
              </Button>
            )}
          </>
        }
      />
      <div className="mb-5 flex gap-1 border-b">
        {(
          [
            ['reports', 'Reports'],
            ['schedules', 'Schedules'],
            ['types', 'Report types'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={cx(
              '-mb-px border-b-2 px-3.5 py-2 text-sm',
              tab === k
                ? 'border-brand-600 font-medium text-brand-700 dark:text-brand-300'
                : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 dark:text-zinc-400',
            )}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {tab === 'reports' && (
        <Card pad={false}>
          {reports.data.reports.length === 0 ? (
            <Empty
              title={t('No reports yet')}
              hint={t('Pick a report type, choose the period, and the report fills itself with the data of that time.')}
              action={
                write ? (
                  <Button variant="primary" onClick={() => setCreating('')}>
                    {t('New report')}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-zinc-500 dark:text-zinc-400">
                    <th className="th">{t('Title')}</th>
                    <th className="th">{t('Type')}</th>
                    <th className="th">{t('Period')}</th>
                    <th className="th">{t('Status')}</th>
                    <th className="th">{t('Changed')}</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.data.reports.map((r) => (
                    <tr
                      key={r.id}
                      className="cursor-pointer border-b last:border-0 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                      onClick={() => nav(`/reports/${r.id}`)}
                    >
                      <td className="td font-medium">
                        <Link to={`/reports/${r.id}`} onClick={(e) => e.stopPropagation()}>
                          {r.title}
                        </Link>
                      </td>
                      <td className="td text-zinc-500 dark:text-zinc-400">{r.type_name}</td>
                      <td className="td whitespace-nowrap">
                        {fmtDate(r.period_start)} {t('to')} {fmtDate(r.period_end)}
                      </td>
                      <td className="td">
                        {r.status === 'published' ? (
                          <Badge color="green">{t('Published')}</Badge>
                        ) : (
                          <Badge color="amber">{t('Draft')}</Badge>
                        )}
                      </td>
                      <td className="td whitespace-nowrap text-zinc-500 dark:text-zinc-400">
                        {fmtDate(r.updated_at)} · {r.created_by_name}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {tab === 'schedules' && (
        <ReportSchedules
          types={types.data}
          write={write}
          creating={newSchedule}
          onCreated={() => setNewSchedule(false)}
        />
      )}
      {tab === 'types' && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {types.data.map((ty) => (
            <div key={ty.id} className="card flex flex-col p-5">
              <div className="flex items-start gap-3">
                <span
                  className="flex h-10 w-14 shrink-0 items-center justify-center rounded border bg-zinc-50 text-[10px] text-zinc-400 dark:bg-zinc-800"
                  style={{
                    aspectRatio: `${FORMATS[ty.format].w} / ${FORMATS[ty.format].h}`,
                    height: ty.format === 'a4p' ? 56 : 36,
                    width: 'auto',
                  }}
                >
                  {ty.pages}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate font-semibold">{t(ty.name)}</h3>
                    {ty.builtin && <Badge>{t('Built in')}</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    {t(FORMATS[ty.format].label)} · {ty.pages} {t('pages')} · {ty.fields} {t('fields')}
                  </p>
                </div>
              </div>
              <p className="mt-3 flex-1 text-sm text-zinc-600 dark:text-zinc-400">{t(ty.description)}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {write && (
                  <Button size="sm" variant="primary" onClick={() => setCreating(ty.id)}>
                    {t('Create report')}
                  </Button>
                )}
                {design && (
                  <Link to={`/reports/types/${ty.id}`}>
                    <Button size="sm" icon={<Pencil className="size-3.5" />}>
                      {t(ty.builtin ? 'Show' : 'Edit')}
                    </Button>
                  </Link>
                )}
                {design && (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Copy className="size-3.5" />}
                    loading={duplicate.isPending && duplicate.variables === ty.id}
                    onClick={() => duplicate.mutate(ty.id)}
                  >
                    {t('Duplicate')}
                  </Button>
                )}
                {design && !ty.builtin && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t('Delete')}
                    icon={<Trash2 className="size-3.5" />}
                    onClick={async () => {
                      if (await ask(t('Delete this report type? Reports made from it must be deleted first.')))
                        remove.mutate(ty.id);
                    }}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {creating !== null && <CreateReport types={types.data} typeId={creating} onClose={() => setCreating(null)} />}
      {newType && <NewType onClose={() => setNewType(false)} />}
    </>
  );
}

function NewType({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [format, setFormat] = useState<Format>('slide');
  const create = useMutation({
    mutationFn: () =>
      api<{ id: string }>('/api/report-types', {
        body: {
          name,
          description: '',
          definition: {
            format,
            header: { logo: true, title: true },
            footer: { text: '{{org}}', pageNumbers: true, period: true },
            fields: [],
            pages: [
              {
                title: '',
                blocks: [
                  {
                    type: 'heading',
                    x: 0,
                    y: format === 'a4p' ? 3 : 2,
                    w: 12,
                    h: 2,
                    options: { text: '{{title}}', size: 'xl' },
                  },
                  {
                    type: 'text',
                    x: 0,
                    y: format === 'a4p' ? 5 : 4,
                    w: 12,
                    h: 1,
                    options: { text: '{{org}} · {{period}}' },
                  },
                ],
              },
            ],
          },
        },
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['report-types'] });
      void nav(`/reports/types/${r.id}`);
    },
    onError: toast.error,
  });
  return (
    <Modal
      title={t('New report type')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" disabled={!name.trim()} loading={create.isPending} onClick={() => create.mutate()}>
            {t('Create')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormRow label={t('Name')} required>
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </FormRow>
        <div>
          <div className="label">{t('Page format')}</div>
          <div className="flex gap-3">
            {(Object.keys(FORMATS) as Format[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFormat(f)}
                className={cx(
                  'flex flex-1 flex-col items-center gap-2 rounded-xl border p-4 text-sm',
                  format === f
                    ? 'border-brand-600 bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                    : 'hover:bg-zinc-50 dark:hover:bg-zinc-800',
                )}
              >
                <span
                  className="rounded-sm border-2 border-current"
                  style={{ width: FORMATS[f].w / 22, height: FORMATS[f].h / 22 }}
                />
                {t(FORMATS[f].label)}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
            {t(
              'Slides suit a presentation, A4 a document to read. To start from an example, duplicate a built-in type instead.',
            )}
          </p>
        </div>
      </div>
    </Modal>
  );
}

/** The dates of a period and of the one it is compared with, as the date fields hold them: empty where none is set. */
type Span = { start: string; end: string; compareStart: string; compareEnd: string };

export function PeriodFields({
  preset,
  setPreset,
  period,
  setPeriod,
  compare,
  setCompare,
}: {
  preset: string;
  setPreset: (k: string) => void;
  period: Span;
  setPeriod: (p: Span) => void;
  compare: boolean;
  setCompare: (v: boolean) => void;
}) {
  return (
    <>
      <div>
        <div className="label">{t('Period')}</div>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setPreset(k);
                const p = presetPeriod(k);
                if (p) setPeriod(p);
              }}
              className={cx(
                'rounded-full border px-3 py-1 text-sm',
                preset === k
                  ? 'border-brand-600 bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                  : 'hover:bg-zinc-50 dark:hover:bg-zinc-800',
              )}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <FormRow label={t('From')}>
            <input
              type="date"
              className="input"
              value={period.start}
              onChange={(e) => {
                setPreset('custom');
                setPeriod({ ...period, start: e.target.value, compareStart: '', compareEnd: '' });
              }}
            />
          </FormRow>
          <FormRow label={t('To')}>
            <input
              type="date"
              className="input"
              value={period.end}
              onChange={(e) => {
                setPreset('custom');
                setPeriod({ ...period, end: e.target.value, compareStart: '', compareEnd: '' });
              }}
            />
          </FormRow>
        </div>
      </div>
      <div>
        <Toggle checked={compare} onChange={setCompare} label={t('Compare with an earlier period')} />
        {compare && (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <FormRow label={t('Compared from')}>
              <input
                type="date"
                className="input"
                value={period.compareStart}
                onChange={(e) => setPeriod({ ...period, compareStart: e.target.value })}
              />
            </FormRow>
            <FormRow label={t('Compared to')}>
              <input
                type="date"
                className="input"
                value={period.compareEnd}
                onChange={(e) => setPeriod({ ...period, compareEnd: e.target.value })}
              />
            </FormRow>
            {!period.compareStart && !period.compareEnd && (
              <p className="col-span-2 -mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {t('Left empty, the equally long span right before the period is used.')}
              </p>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function CreateReport({ types, typeId, onClose }: { types: TypeInfo[]; typeId: string; onClose: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [type, setType] = useState(typeId || types[0]?.id || '');
  const [preset, setPreset] = useState('last_quarter');
  const [period, setPeriod] = useState<Span>(() => presetPeriod('last_quarter')!);
  const [compare, setCompare] = useState(true);
  const [language, setLanguage] = useState<string>(getLocale());
  const [title, setTitle] = useState('');
  const [copy, setCopy] = useState(true);
  const ty = types.find((x) => x.id === type);
  const auto = ty
    ? `${t(ty.name)}${preset !== 'custom' && presetPeriod(preset)?.name ? ` ${presetPeriod(preset)!.name}` : ''}`
    : '';
  const previous = useQuery({
    queryKey: ['report-previous', type],
    queryFn: () => api<{ previous: { id: string; title: string } | null }>(`/api/reports/previous?type=${type}`),
    enabled: !!type,
  });
  const create = useMutation({
    mutationFn: () =>
      api<{ id: string }>('/api/reports', {
        body: {
          typeId: type,
          title: title.trim() || auto,
          language,
          period: compare
            ? {
                start: period.start,
                end: period.end,
                compareStart: period.compareStart || undefined,
                compareEnd: period.compareEnd || undefined,
              }
            : { start: period.start, end: period.end, compare: 'none' },
          copyFrom: copy && previous.data?.previous ? previous.data.previous.id : undefined,
        },
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['reports'] });
      void nav(`/reports/${r.id}`);
    },
    onError: toast.error,
  });
  return (
    <Modal
      title={t('New report')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            variant="primary"
            disabled={!type || !period.start || !period.end}
            loading={create.isPending}
            onClick={() => create.mutate()}
          >
            {t('Create')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <FormRow label={t('Report type')}>
          <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
            {types.map((x) => (
              <option key={x.id} value={x.id}>
                {t(x.name)}
              </option>
            ))}
          </select>
        </FormRow>
        <PeriodFields
          preset={preset}
          setPreset={setPreset}
          period={period}
          setPeriod={setPeriod}
          compare={compare}
          setCompare={setCompare}
        />
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <FormRow label={t('Title')}>
              <input className="input" placeholder={auto} value={title} onChange={(e) => setTitle(e.target.value)} />
            </FormRow>
          </div>
          <FormRow label={t('Language')}>
            <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
              <option value="en">English</option>
              <option value="de">Deutsch</option>
            </select>
          </FormRow>
        </div>
        {previous.data?.previous && (
          <Toggle
            checked={copy}
            onChange={setCopy}
            label={
              <>
                {t('Start with the texts and lists of')}{' '}
                <span className="font-medium">{previous.data.previous.title}</span>
              </>
            }
          />
        )}
      </div>
    </Modal>
  );
}

// ----- one report -----

function ListEditor({
  field,
  rows,
  onChange,
}: {
  field: FieldDef;
  rows: ListRow[];
  onChange: (rows: ListRow[]) => void;
}) {
  const cols = field.columns ?? [];
  const set = (i: number, key: string, v: ListRow[string]) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, [key]: v } : r)));
  const move = (i: number, d: number) => {
    const next = [...rows];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    onChange(next);
  };
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div key={i} className="rounded-lg border p-2.5">
          <div className="grid grid-cols-2 gap-2">
            {cols.map((c) => (
              <label
                key={c.key}
                className={cx(
                  'block',
                  c.type === 'longtext' || (c.type === 'text' && cols.length % 2 === 1 && c === cols[0])
                    ? 'col-span-2'
                    : '',
                )}
              >
                <span className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">{tx(c.label)}</span>
                {c.type === 'longtext' ? (
                  <textarea
                    className="input min-h-16 text-sm"
                    value={row[c.key] ?? ''}
                    onChange={(e) => set(i, c.key, e.target.value)}
                  />
                ) : c.type === 'choice' ? (
                  <select
                    className="input text-sm"
                    value={row[c.key] ?? ''}
                    onChange={(e) => set(i, c.key, e.target.value)}
                  >
                    <option value="" />
                    {(c.options ?? []).map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="input text-sm"
                    type={c.type === 'number' ? 'number' : 'text'}
                    value={row[c.key] ?? ''}
                    onChange={(e) =>
                      set(
                        i,
                        c.key,
                        c.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value,
                      )
                    }
                  />
                )}
              </label>
            ))}
          </div>
          <div className="mt-1.5 flex justify-end gap-0.5 text-zinc-400">
            <button
              type="button"
              aria-label={t('Move up')}
              disabled={i === 0}
              className="rounded p-1 hover:text-zinc-700 disabled:opacity-30"
              onClick={() => move(i, -1)}
            >
              <ArrowUp className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label={t('Move down')}
              disabled={i === rows.length - 1}
              className="rounded p-1 hover:text-zinc-700 disabled:opacity-30"
              onClick={() => move(i, 1)}
            >
              <ArrowDown className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label={t('Remove')}
              className="rounded p-1 hover:text-red-600"
              onClick={() => onChange(rows.filter((_r, j) => j !== i))}
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        </div>
      ))}
      <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => onChange([...rows, {}])}>
        {t('Add row')}
      </Button>
    </div>
  );
}

function RecordPicker({
  module,
  chosen,
  onClose,
  onSave,
}: {
  module: string;
  chosen: string[];
  onClose: () => void;
  onSave: (ids: string[] | null) => void;
}) {
  const [search, setSearch] = useState('');
  const [ids, setIds] = useState<string[]>(chosen);
  const list = useQuery({
    queryKey: ['pick', module, search],
    queryFn: () =>
      api<{ items: { id: string; ref: string; title: string; status: string }[] }>(
        `/api/records/${module}?limit=200&search=${encodeURIComponent(search)}`,
      ),
    placeholderData: keepPreviousData,
  });
  return (
    <Modal
      title={t('Choose records')}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={() => onSave(null)}>
            {t('Choose automatically')}
          </Button>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" onClick={() => onSave(ids)}>
            {t('Use')} ({ids.length})
          </Button>
        </>
      }
    >
      <input
        className="input mb-3"
        autoFocus
        placeholder={t('Search')}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="divide-y rounded-lg border">
        {(list.data?.items ?? []).map((r) => (
          <label
            key={r.id}
            className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
          >
            <input
              type="checkbox"
              className="accent-brand-600"
              checked={ids.includes(r.id)}
              onChange={(e) => setIds(e.target.checked ? [...ids, r.id] : ids.filter((x) => x !== r.id))}
            />
            <span className="w-20 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">{r.ref}</span>
            <span className="min-w-0 flex-1 truncate">{r.title}</span>
            {ids.includes(r.id) && <span className="text-xs text-zinc-400">{ids.indexOf(r.id) + 1}</span>}
          </label>
        ))}
        {list.data && !list.data.items.length && (
          <p className="p-4 text-center text-sm text-zinc-500 dark:text-zinc-400">{t('Nothing found')}</p>
        )}
      </div>
    </Modal>
  );
}

function FieldInput({
  field,
  value,
  resolved,
  reportId,
  onChange,
}: {
  field: FieldDef;
  value: ReportValue | undefined;
  resolved: ResolvedField | undefined;
  reportId: string;
  onChange: (v: ReportValue) => void;
}) {
  // The server fills a field as the type the layout gives it, and both come in the same answer.
  const picked = resolved?.type === 'records' ? resolved : undefined;
  const calc = resolved?.type === 'calc' ? resolved : undefined;
  const ai = useIntegrations()?.ai.enabled;
  const toast = useToast();
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState('');
  const write = useMutation({
    mutationFn: () => api<{ text: string }>(`/api/reports/${reportId}/draft`, { body: { field: field.key } }),
    onSuccess: (r) => setDraft(r.text),
    onError: toast.error,
  });
  const label = (
    <span className="flex items-center gap-2">
      {tx(field.label)}
      {ai && (field.type === 'longtext' || field.type === 'text') && (
        <button
          type="button"
          className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:underline disabled:opacity-50 dark:text-brand-400"
          disabled={write.isPending}
          onClick={(e) => {
            e.preventDefault();
            write.mutate();
          }}
        >
          <Sparkles className="size-3" />
          {write.isPending ? t('Writing…') : t('Draft from the data')}
        </button>
      )}
    </span>
  );
  let input;
  if (field.type === 'longtext')
    input = <textarea className="input min-h-32" value={shown(value)} onChange={(e) => onChange(e.target.value)} />;
  else if (field.type === 'number')
    input = (
      <input
        type="number"
        className="input"
        value={shown(value)}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      />
    );
  else if (field.type === 'date')
    input = <input type="date" className="input" value={shown(value)} onChange={(e) => onChange(e.target.value)} />;
  else if (field.type === 'choice')
    input = (
      <select className="input" value={shown(value)} onChange={(e) => onChange(e.target.value)}>
        <option value="" />
        {(field.options ?? []).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  else if (field.type === 'boolean')
    input = (
      <div>
        <Toggle checked={!!value} onChange={onChange} />
      </div>
    );
  else if (field.type === 'list')
    return (
      <div>
        <div className="label">{tx(field.label)}</div>
        {field.help && <p className="-mt-1 mb-2 text-xs text-zinc-500 dark:text-zinc-400">{tx(field.help)}</p>}
        {/* What a list field holds is its rows. */}
        <ListEditor field={field} rows={(Array.isArray(value) ? value : []) as ListRow[]} onChange={onChange} />
      </div>
    );
  else if (field.type === 'records') {
    const rows = picked?.table?.rows ?? [];
    return (
      <div>
        <div className="label">{tx(field.label)}</div>
        {field.help && <p className="-mt-1 mb-2 text-xs text-zinc-500 dark:text-zinc-400">{tx(field.help)}</p>}
        <div className="rounded-lg border p-2.5 text-sm">
          <div className="mb-1.5 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            {picked?.chosen ? t('Chosen by hand') : t('Chosen automatically')} · {rows.length}
            <Button size="sm" className="ml-auto" onClick={() => setPicking(true)}>
              {t('Choose')}
            </Button>
          </div>
          {rows.slice(0, 6).map((r) => (
            <div key={r.id} className="truncate text-xs">
              {r.cells.slice(0, 2).join(' · ')}
            </div>
          ))}
          {rows.length > 6 && <div className="text-xs text-zinc-400">+{rows.length - 6}</div>}
        </div>
        {picking && (
          <RecordPicker
            module={field.module ?? ''}
            chosen={picked?.chosen ? picked.ids : []}
            onClose={() => setPicking(false)}
            onSave={(ids) => {
              setPicking(false);
              onChange(ids);
            }}
          />
        )}
      </div>
    );
  } else if (field.type === 'calc')
    return (
      <div>
        <div className="label">{tx(field.label)}</div>
        <div className="rounded-lg border bg-zinc-50 px-3 py-2 text-sm dark:bg-zinc-800/50">
          <span className="font-semibold">
            {calc?.value ?? '–'}
            {calc?.unit ? ` ${calc.unit}` : ''}
          </span>
          <span className="ml-2 text-xs text-zinc-500 dark:text-zinc-400">{t('Calculated from the data')}</span>
        </div>
      </div>
    );
  else input = <input className="input" value={shown(value)} onChange={(e) => onChange(e.target.value)} />;
  return (
    <div>
      <FormRow label={label} hint={field.help ? tx(field.help) : undefined}>
        {input}
      </FormRow>
      {draft && (
        <div className="mt-2 rounded-lg border border-brand-200 bg-brand-50/60 p-3 text-sm dark:border-brand-500/30 dark:bg-brand-500/10">
          <p className="whitespace-pre-wrap">{draft}</p>
          <div className="mt-2 flex gap-2">
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                onChange(draft);
                setDraft('');
              }}
            >
              {t('Use')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDraft('')}>
              {t('Discard')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Full-screen slides. Arrow keys, space and a click move on, Escape closes. */
function Present({ report, onClose }: { report: Report; onClose: () => void }) {
  const { branding } = useApp();
  const pages = useMemo(() => layout(report.definition, report.data), [report]);
  const [i, setI] = useState(0);
  const f = FORMATS[report.definition.format];
  const ref = useRef<HTMLDivElement>(null);
  // Full screen is entered once and left when the presentation closes. The keys read the latest close function and page count from here, so a re-render of the page behind does not end the presentation.
  const live = useRef({ onClose, last: pages.length - 1 });
  live.current = { onClose, last: pages.length - 1 };
  useEffect(() => {
    ref.current?.requestFullscreen?.().catch(() => {
      /* stays as an overlay */
    });
    const key = (e: KeyboardEvent) => {
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) {
        e.preventDefault();
        setI((x) => Math.min(live.current.last, x + 1));
      } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) {
        e.preventDefault();
        setI((x) => Math.max(0, x - 1));
      } else if (e.key === 'Home') setI(0);
      else if (e.key === 'End') setI(live.current.last);
      else if (e.key === 'Escape') live.current.onClose();
    };
    const fs = () => {
      if (!document.fullscreenElement && ref.current?.dataset.was === '1') live.current.onClose();
      else if (ref.current) ref.current.dataset.was = '1';
    };
    window.addEventListener('keydown', key);
    document.addEventListener('fullscreenchange', fs);
    return () => {
      window.removeEventListener('keydown', key);
      document.removeEventListener('fullscreenchange', fs);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, []);
  return createPortal(
    <div ref={ref} className="group fixed inset-0 z-[80] bg-black">
      <div className="absolute inset-0" onClick={() => setI((x) => Math.min(pages.length - 1, x + 1))}>
        <Scaled w={f.w} h={f.h} fitHeight>
          {pages[i] && (
            <PageView def={report.definition} page={pages[i]} data={report.data} branding={branding} pages={pages} />
          )}
        </Scaled>
      </div>
      <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-zinc-900/80 px-2 py-1 text-sm text-white opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <button
          aria-label={t('Previous page')}
          className="rounded-full p-1.5 hover:bg-white/15"
          onClick={() => setI((x) => Math.max(0, x - 1))}
        >
          <ChevronLeft className="size-4" />
        </button>
        <span className="px-2 tabular-nums">
          {i + 1} / {pages.length}
        </span>
        <button
          aria-label={t('Next page')}
          className="rounded-full p-1.5 hover:bg-white/15"
          onClick={() => setI((x) => Math.min(pages.length - 1, x + 1))}
        >
          <ChevronRight className="size-4" />
        </button>
        <button aria-label={t('Close')} className="rounded-full p-1.5 hover:bg-white/15" onClick={onClose}>
          <X className="size-4" />
        </button>
      </div>
    </div>,
    document.body,
  );
}

/**
 * All pages at their real size, shown only when printing. The print dialog turns them into a PDF with selectable text.
 * Nothing else of the document goes on paper: not the app, and not a dialog that is open, which stands beside the app.
 */
export function PrintPages({ def, data }: { def: Definition; data: Resolved }) {
  const { branding } = useApp();
  const pages = useMemo(() => layout(def, data), [def, data]);
  const f = FORMATS[def.format];
  return createPortal(
    <div className="report-print">
      <style>{`@media print { @page { size: ${f.w}px ${f.h}px; margin: 0; } html, body { background: #fff !important; } body > :not(.report-print) { display: none !important; } .report-print { display: block !important; } .report-print .report-page { break-after: page; break-inside: avoid; } * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; } }`}</style>
      {pages.map((p) => (
        <PageView key={p.key} def={def} page={p} data={data} branding={branding} pages={pages} />
      ))}
    </div>,
    document.body,
  );
}

export function ReportView() {
  const { id = '' } = useParams();
  const { branding } = useApp();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['report', id],
    queryFn: () => api<Report>(`/api/reports/${id}`),
    placeholderData: keepPreviousData,
  });
  const report = q.data;
  const [values, setValues] = useState<ReportValues | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [settings, setSettings] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { saving, change: queue, flush } = useReportAutosave(id, toast.error);
  useEffect(() => {
    setValues(null);
  }, [id]);
  useEffect(() => {
    if (report && report.id === id && values === null) setValues(report.values ?? {});
  }, [report, id, values]);
  const change = (key: string, v: ReportValue) => {
    setValues((x) => {
      const next = { ...x };
      if (v === null) delete next[key];
      else next[key] = v;
      return next;
    });
    queue(key, v);
  };
  /** Sends what is still unsaved and returns the report as the server has it now. Rejects when saving failed. */
  const saved = async (): Promise<Report> => {
    try {
      await flush();
    } catch (e) {
      throw new Error(`${t('The last changes could not be saved.')} ${errorText(e)}`);
    }
    return qc.getQueryData<Report>(['report', id]) ?? report!;
  };
  const act = useMutation({
    mutationFn: async (what: 'publish' | 'reopen' | 'delete') => {
      if (what === 'publish') await saved();
      return what === 'delete'
        ? api(`/api/reports/${id}`, { method: 'DELETE' })
        : api(`/api/reports/${id}/${what}`, { body: {} });
    },
    onSuccess: (_r, what) => {
      void qc.invalidateQueries({ queryKey: ['reports'] });
      if (what === 'delete') void nav('/reports');
      else {
        setValues(null);
        void qc.invalidateQueries({ queryKey: ['report', id] });
      }
    },
    onError: toast.error,
  });
  const pages = useMemo(() => (report ? layout(report.definition, report.data) : []), [report]);
  if (q.error) return <Empty title={errorText(q.error)} />;
  if (!report || report.id !== id) return <Spinner />;
  const f = FORMATS[report.definition.format];
  const editable = report.status === 'draft' && report.can.write;
  const fields = report.definition.fields;
  const pptx = async () => {
    setExporting(true);
    try {
      const now = await saved();
      const { exportPptx } = await import('../report/pptx');
      await exportPptx(now.definition, now.data, branding, fileName(now.title));
    } catch (e) {
      toast.error(e);
    } finally {
      setExporting(false);
    }
  };
  const print = async () => {
    // The pages to print are drawn from the saved report, so they get a moment to follow it.
    try {
      await saved();
      await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 50)));
      window.print();
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <>
      <div className="no-print">
        <PageHeader
          title={
            <span className="flex flex-wrap items-center gap-3">
              <Link
                to="/reports"
                aria-label={t('Back')}
                className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
              >
                <ArrowLeft className="size-5" />
              </Link>
              {report.title}
              {report.status === 'published' ? (
                <Badge color="green">{t('Published')}</Badge>
              ) : (
                <Badge color="amber">{t('Draft')}</Badge>
              )}
            </span>
          }
          subtitle={
            <>
              {report.typeName} · {report.data.periodLabel}
              {report.status === 'published' && report.publishedAt
                ? ` · ${t('published')} ${fmtDateTime(report.publishedAt)}${report.publishedBy ? `, ${report.publishedBy}` : ''}`
                : editable
                  ? ` · ${saving === 'pending' ? t('Saving…') : saving === 'saved' ? t('Saved') : saving === 'failed' ? '' : t('Shows current data until published')}`
                  : ''}
              {editable && saving === 'failed' && (
                <span className="font-medium text-red-600 dark:text-red-400">
                  {t('Not saved. Your changes are kept here, check the connection.')}{' '}
                  <button
                    className="underline"
                    onClick={() => {
                      flush().catch(toast.error);
                    }}
                  >
                    {t('Try again')}
                  </button>
                </span>
              )}
            </>
          }
          actions={
            <>
              <Button icon={<Presentation className="size-4" />} onClick={() => setPresenting(true)}>
                {t('Present')}
              </Button>
              <Button icon={<Printer className="size-4" />} onClick={print}>
                PDF
              </Button>
              <Button icon={<FileDown className="size-4" />} loading={exporting} onClick={pptx}>
                PowerPoint
              </Button>
              {editable && <Button onClick={() => setSettings(true)}>{t('Period and title')}</Button>}
              {editable && (
                <Button
                  variant="primary"
                  icon={<Lock className="size-4" />}
                  loading={act.isPending && act.variables === 'publish'}
                  onClick={async () => {
                    if (await ask(t('Publish this report? Its layout and data are frozen as they are now.')))
                      act.mutate('publish');
                  }}
                >
                  {t('Publish')}
                </Button>
              )}
              {report.status === 'published' && report.can.write && (
                <Button
                  icon={<LockOpen className="size-4" />}
                  loading={act.isPending && act.variables === 'reopen'}
                  onClick={async () => {
                    if (
                      await ask(
                        t('Reopen this report? The frozen data is dropped and the report shows current data again.'),
                      )
                    )
                      act.mutate('reopen');
                  }}
                >
                  {t('Reopen')}
                </Button>
              )}
              {report.can.write && (
                <Button
                  variant="ghost"
                  aria-label={t('Delete')}
                  icon={<Trash2 className="size-4" />}
                  onClick={async () => {
                    if (await ask(t('Delete this report?'))) act.mutate('delete');
                  }}
                />
              )}
            </>
          }
        />
        {report.data.denied.length > 0 && (
          <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-400">
            {t('Some parts are empty because you may not read these registers:')} {report.data.denied.join(', ')}
          </p>
        )}
        <div className={cx('grid gap-6', editable && fields.length ? 'lg:grid-cols-[minmax(320px,400px)_1fr]' : '')}>
          {editable && fields.length > 0 && values && (
            <div className="space-y-5 lg:sticky lg:top-4 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:pr-1">
              <Card title={t('Content of this report')}>
                <div className="space-y-5">
                  {fields.map((fd) => (
                    <FieldInput
                      key={fd.key}
                      field={fd}
                      value={values[fd.key]}
                      resolved={report.data.fields[fd.key]}
                      reportId={id}
                      onChange={(v) => change(fd.key, v)}
                    />
                  ))}
                </div>
              </Card>
            </div>
          )}
          <div className="min-w-0 space-y-5">
            {pages.map((p) => (
              <div
                key={p.key}
                className="overflow-hidden rounded-lg shadow-md ring-1 ring-zinc-200 dark:ring-zinc-700"
                style={{ maxWidth: f.w, margin: '0 auto' }}
              >
                <Scaled w={f.w} h={f.h}>
                  <PageView def={report.definition} page={p} data={report.data} branding={branding} pages={pages} />
                </Scaled>
              </div>
            ))}
          </div>
        </div>
      </div>
      <PrintPages def={report.definition} data={report.data} />
      {presenting && <Present report={report} onClose={() => setPresenting(false)} />}
      {settings && <ReportSettings report={report} onClose={() => setSettings(false)} />}
    </>
  );
}

function ReportSettings({ report, onClose }: { report: Report; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState(report.title);
  const [language, setLanguage] = useState<string>(report.language);
  const [preset, setPreset] = useState('custom');
  const [period, setPeriod] = useState({
    start: report.period.start,
    end: report.period.end,
    compareStart: report.period.compareStart ?? '',
    compareEnd: report.period.compareEnd ?? '',
  });
  const [compare, setCompare] = useState(!!report.period.compareStart);
  const saveIt = useMutation({
    mutationFn: () =>
      api(`/api/reports/${report.id}`, {
        method: 'PATCH',
        body: {
          title,
          language,
          period: compare
            ? {
                start: period.start,
                end: period.end,
                compareStart: period.compareStart || undefined,
                compareEnd: period.compareEnd || undefined,
              }
            : { start: period.start, end: period.end, compare: 'none' },
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['report', report.id] });
      void qc.invalidateQueries({ queryKey: ['reports'] });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      title={t('Period and title')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" disabled={!title.trim()} loading={saveIt.isPending} onClick={() => saveIt.mutate()}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <FormRow label={t('Title')}>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
            </FormRow>
          </div>
          <FormRow label={t('Language')}>
            <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
              <option value="en">English</option>
              <option value="de">Deutsch</option>
            </select>
          </FormRow>
        </div>
        <PeriodFields
          preset={preset}
          setPreset={setPreset}
          period={period}
          setPeriod={setPeriod}
          compare={compare}
          setCompare={setCompare}
        />
      </div>
    </Modal>
  );
}

export { save as saveFile, fileName };
