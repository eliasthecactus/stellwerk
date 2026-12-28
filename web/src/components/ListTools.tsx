import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Bookmark, Columns3, Trash2, Upload, X } from 'lucide-react';
import { api, pickableStatuses, type Field, type ModuleDef } from '../api';
import type { SavedView, ViewQuery } from '../../../server/src/shared';
import { L, t } from '../i18n';
import { can, useApp } from '../app-context';
import { Badge, Button, Modal, ask, cx, useToast } from './ui';

type ImportResult = {
  applied: boolean;
  columns: { header: string; target: string }[];
  targets: { key: string; label: { en: string; de: string } }[];
  rows: {
    line: number;
    action: 'create' | 'update' | 'error' | 'unchanged';
    ref: string | null;
    title: string;
    errors: string[];
  }[];
  summary: { create: number; update: number; unchanged: number; error: number };
};

/** Import in three steps: give the file or paste cells, check the columns and the preview, import. */
export function ImportModal({ mod, onClose }: { mod: ModuleDef; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState('');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<ImportResult | null>(null);
  const check = useMutation({
    mutationFn: (m: Record<string, string>) =>
      api<ImportResult>(`/api/records/${mod.key}/import`, { body: { csv, mapping: m, dryRun: true } }),
    onSuccess: (r) => {
      setPlan(r);
      setMapping(Object.fromEntries(r.columns.map((c) => [c.header, c.target])));
    },
    onError: toast.error,
  });
  const run = useMutation({
    mutationFn: () =>
      api<ImportResult>(`/api/records/${mod.key}/import`, { body: { csv, mapping, dryRun: false, skipErrors: true } }),
    onSuccess: (r) => {
      void qc.invalidateQueries();
      toast.ok(
        `${r.summary.create} ${t('created')}, ${r.summary.update} ${t('updated')}${r.summary.error ? `, ${r.summary.error} ${t('left out')}` : ''}`,
      );
      onClose();
    },
    onError: toast.error,
  });
  const remap = (header: string, target: string) => {
    const m = { ...mapping, [header]: target };
    setMapping(m);
    check.mutate(m);
  };
  const good = plan ? plan.summary.create + plan.summary.update : 0;
  const color = { create: 'green', update: 'blue', error: 'red', unchanged: 'gray' } as const;

  return (
    <Modal
      wide
      title={`${t('Import')}: ${L(mod.labelPlural)}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          {!plan ? (
            <Button variant="primary" disabled={!csv.trim()} loading={check.isPending} onClick={() => check.mutate({})}>
              {t('Check')}
            </Button>
          ) : (
            <Button variant="primary" disabled={!good} loading={run.isPending} onClick={() => run.mutate()}>
              {t('Import')} ({good})
            </Button>
          )}
        </>
      }
    >
      {!plan ? (
        <div className="space-y-3 text-sm">
          <p className="text-zinc-600 dark:text-zinc-400">
            {t(
              'Choose a CSV file, or copy the cells in your spreadsheet and paste them here. The first line holds the column names. A column "ref" updates the record with that reference; rows without it create records.',
            )}
          </p>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setCsv(await f.text());
              e.target.value = '';
            }}
          />
          <Button icon={<Upload className="size-4" />} onClick={() => fileRef.current?.click()}>
            {t('Choose file')}
          </Button>
          <textarea
            className="input font-mono text-xs"
            rows={10}
            spellCheck={false}
            placeholder={`title;${mod.fields
              .filter((f) => !f.computed)
              .slice(0, 3)
              .map((f) => f.key)
              .join(';')}`}
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
            aria-label={t('Import')}
          />
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t('Excel files: save as CSV, or paste the cells. At most 2000 rows and 2 MB.')}
          </p>
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <div>
            <h3 className="label">{t('Columns')}</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {plan.columns.map((c) => (
                <label key={c.header} className="flex items-center gap-2">
                  <span className="w-2/5 truncate font-mono text-xs" title={c.header}>
                    {c.header || '—'}
                  </span>
                  <select
                    className="input"
                    value={mapping[c.header] ?? ''}
                    onChange={(e) => remap(c.header, e.target.value)}
                  >
                    <option value="">{t('Leave out')}</option>
                    {plan.targets.map((x) => (
                      <option key={x.key} value={x.key}>
                        {L(x.label)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge color="green">
              {plan.summary.create} {t('new')}
            </Badge>
            <Badge color="blue">
              {plan.summary.update} {t('to update')}
            </Badge>
            {plan.summary.error > 0 && (
              <Badge color="red">
                {plan.summary.error} {t('with errors, left out')}
              </Badge>
            )}
            <button
              className="ml-auto text-xs text-brand-600 hover:underline dark:text-brand-400"
              onClick={() => setPlan(null)}
            >
              {t('Change the data')}
            </button>
          </div>
          <div className={cx('max-h-72 overflow-auto rounded-lg border', check.isPending && 'opacity-60')}>
            <table className="w-full text-xs">
              <tbody className="divide-y">
                {plan.rows.slice(0, 200).map((r) => (
                  <tr key={r.line}>
                    <td className="td w-10 text-zinc-500 tabular-nums dark:text-zinc-400">{r.line}</td>
                    <td className="td w-24">
                      <Badge color={color[r.action]}>
                        {t(
                          r.action === 'create'
                            ? 'new'
                            : r.action === 'update'
                              ? 'update'
                              : r.action === 'error'
                                ? 'error'
                                : 'unchanged',
                        )}
                      </Badge>
                    </td>
                    <td className="td">
                      <span className="font-mono text-zinc-500 dark:text-zinc-400">{r.ref} </span>
                      {r.title}
                      {r.errors.length > 0 && (
                        <div className="text-red-600 dark:text-red-400">{r.errors.join(' · ')}</div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}

type View = SavedView;
/** What a view remembers as it stands in the address: one value under one name. */
const PLAIN = ['search', 'status', 'owner', 'sort', 'order'] as const;
const isPlain = (k: string): k is (typeof PLAIN)[number] => (PLAIN as readonly string[]).includes(k);

/** Saved filters of a register: the own ones, and the ones somebody shared. */
export function ViewsMenu({
  mod,
  params,
  apply,
}: {
  mod: ModuleDef;
  params: URLSearchParams;
  apply: (p: URLSearchParams) => void;
}) {
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const [toRight, setToRight] = useState(false);
  // On a narrow window the buttons wrap below the title and start at the left edge. The menu then opens to the right,
  // where there is room, and not to the left under the sidebar.
  const toggle = () => {
    const el = anchor.current;
    if (!open && el)
      setToRight(el.getBoundingClientRect().right - 320 < (el.closest('main')?.getBoundingClientRect().left ?? 0) + 8);
    setOpen(!open);
  };
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const views = useQuery({ queryKey: ['views', mod.key], queryFn: () => api<View[]>(`/api/views?module=${mod.key}`) });
  const current = () => {
    const q: ViewQuery = {},
      filters: Record<string, string> = {};
    for (const [k, v] of params) {
      if (k.startsWith('f.')) filters[k.slice(2)] = v;
      else if (k === 'open') q.open = true;
      else if (isPlain(k)) q[k] = v;
    }
    return Object.keys(filters).length ? { ...q, filters } : q;
  };
  const toParams = (q: ViewQuery) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) {
      if (k === 'filters') for (const [f, x] of Object.entries(v as object)) p.set(`f.${f}`, String(x));
      else if (k === 'open') p.set('open', '1');
      else p.set(k, String(v));
    }
    return p;
  };
  const save = useMutation({
    mutationFn: () => api('/api/views', { body: { module: mod.key, name, shared, query: current() } }),
    onSuccess: () => {
      setName('');
      setShared(false);
      void qc.invalidateQueries({ queryKey: ['views'] });
    },
    onError: toast.error,
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/api/views/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['views'] }),
    onError: toast.error,
  });
  return (
    <div ref={anchor} className="relative">
      <Button icon={<Bookmark className="size-4" />} onClick={toggle} aria-expanded={open}>
        {t('Views')}
        {views.data?.length ? ` (${views.data.length})` : ''}
      </Button>
      {open && (
        <div
          className={cx(
            'card absolute z-20 mt-1 w-80 max-w-[calc(100vw-2rem)] p-2 shadow-xl',
            toRight ? 'left-0' : 'right-0',
          )}
        >
          {!views.data?.length && (
            <p className="px-2 py-1.5 text-sm text-zinc-500 dark:text-zinc-400">
              {t('No saved views yet. Set filters and save them here.')}
            </p>
          )}
          <ul>
            {views.data?.map((v) => (
              <li key={v.id} className="group flex items-center gap-1">
                <button
                  className="min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  onClick={() => {
                    apply(toParams(v.query));
                    setOpen(false);
                  }}
                >
                  {v.name}
                  {v.shared && (
                    <span className="ml-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                      {v.mine ? t('shared') : v.owner}
                    </span>
                  )}
                </button>
                {(v.mine || can(me, 'admin.settings')) && (
                  <button
                    aria-label={`${t('Delete')}: ${v.name}`}
                    className="rounded p-1 text-zinc-400 hover:text-red-600"
                    onClick={() => del.mutate(v.id)}
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          <form
            className="mt-2 space-y-2 border-t pt-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) save.mutate();
            }}
          >
            <div className="flex gap-2">
              <input
                className="input"
                placeholder={t('Save the current filters as…')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-label={t('Name')}
              />
              <Button type="submit" variant="primary" loading={save.isPending} disabled={!name.trim()}>
                {t('Save')}
              </Button>
            </div>
            {can(me, `${mod.key}.update`) && (
              <label className="flex items-center gap-1.5 px-1 text-xs text-zinc-600 dark:text-zinc-400">
                <input
                  type="checkbox"
                  className="accent-brand-600"
                  checked={shared}
                  onChange={(e) => setShared(e.target.checked)}
                />
                {t('Show this view to everyone')}
              </label>
            )}
          </form>
        </div>
      )}
    </div>
  );
}

/** Shown above the list while records are ticked. */
export function BulkBar({ mod, ids, clear }: { mod: ModuleDef; ids: string[]; clear: () => void }) {
  const { me, directory } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const bulk = useMutation({
    mutationFn: (body: object) =>
      api<{ done: number; failed: number; results: { ref: string | null; ok: boolean; error?: string }[] }>(
        `/api/records/${mod.key}/bulk`,
        { body: { ids, ...body } },
      ),
    onSuccess: (r) => {
      void qc.invalidateQueries();
      if (r.failed)
        toast.error(
          new Error(
            `${r.done} ${t('changed')}, ${r.failed} ${t('failed')}: ${r.results.find((x) => !x.ok)?.error ?? ''}`,
          ),
        );
      else toast.ok(`${r.done} ${t('records')} ${t('changed')}`);
      clear();
    },
    onError: toast.error,
  });
  const dateFields = mod.fields.filter((f) => f.type === 'date' && !f.computed);
  const [field, setField] = useState(dateFields[0]?.key ?? '');
  const [date, setDate] = useState('');
  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-brand-50/60 px-3 py-2 text-sm dark:bg-brand-500/10">
      <span className="font-medium tabular-nums">
        {ids.length} {t('selected')}
      </span>
      {can(me, `${mod.key}.update`) && (
        <>
          {!mod.controlled && (
            <select
              className="input w-auto"
              value=""
              aria-label={t('Set status')}
              disabled={bulk.isPending}
              onChange={(e) => e.target.value && bulk.mutate({ set: { status: e.target.value } })}
            >
              <option value="">{t('Set status')}…</option>
              {pickableStatuses(mod).map((s) => (
                <option key={s.value} value={s.value}>
                  {L(s.label)}
                </option>
              ))}
            </select>
          )}
          <select
            className="input w-auto"
            value=""
            aria-label={t('Set owner')}
            disabled={bulk.isPending}
            onChange={(e) =>
              e.target.value && bulk.mutate({ set: { owner_id: e.target.value === '-' ? null : e.target.value } })
            }
          >
            <option value="">{t('Set owner')}…</option>
            <option value="-">{t('Nobody')}</option>
            {directory.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          {dateFields.length > 0 && (
            <span className="flex items-center gap-1">
              <select
                className="input w-auto"
                value={field}
                onChange={(e) => setField(e.target.value)}
                aria-label={t('Date field')}
              >
                {dateFields.map((f) => (
                  <option key={f.key} value={f.key}>
                    {L(f.label)}
                  </option>
                ))}
              </select>
              <input
                type="date"
                className="input w-auto"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                aria-label={t('Date')}
              />
              <Button
                size="sm"
                disabled={!date || bulk.isPending}
                onClick={() => bulk.mutate({ set: { data: { [field]: date } } })}
              >
                {t('Set')}
              </Button>
            </span>
          )}
        </>
      )}
      {can(me, `${mod.key}.delete`) && (
        <Button
          size="sm"
          variant="ghost"
          icon={<Trash2 className="size-3.5" />}
          disabled={bulk.isPending}
          onClick={async () => {
            if (
              await ask({
                title: `${t('Delete')}: ${ids.length} ${L(mod.labelPlural)}?`,
                body: t(
                  'The records leave all lists, reports and the records linked to them. They can be put back from the recycle bin, with everything that belongs to them.',
                ),
                action: t('Delete'),
              })
            )
              bulk.mutate({ delete: true });
          }}
        >
          {t('Delete')}
        </Button>
      )}
      <button className="ml-auto text-xs text-zinc-500 hover:underline dark:text-zinc-400" onClick={clear}>
        {t('Clear selection')}
      </button>
    </div>
  );
}

// ----- columns of a register list -----

const columnsKey = (userId: string, module: string) => `stellwerk:columns:${userId}:${module}`;
const defaultColumns = (mod: ModuleDef) => mod.fields.filter((f) => f.list).map((f) => f.key);

/** The columns a person chose for a register, in their order. Kept in this browser; without a choice the register's own list columns. */
export function useColumns(mod: ModuleDef | undefined): {
  columns: Field[];
  keys: string[];
  set: (keys: string[] | null) => void;
} {
  const { me } = useApp();
  const [, setVersion] = useState(0);
  if (!mod) return { columns: [], keys: [], set: () => undefined };
  let keys = defaultColumns(mod);
  try {
    const saved = JSON.parse(localStorage.getItem(columnsKey(me.id, mod.key)) ?? 'null');
    if (Array.isArray(saved)) keys = saved.filter((k) => mod.fields.some((f) => f.key === k));
  } catch {
    /* private mode or a broken entry: the default columns */
  }
  const set = (next: string[] | null) => {
    try {
      if (next) localStorage.setItem(columnsKey(me.id, mod.key), JSON.stringify(next));
      else localStorage.removeItem(columnsKey(me.id, mod.key));
    } catch {
      /* not kept */
    }
    setVersion((v) => v + 1);
  };
  return { columns: keys.map((k) => mod.fields.find((f) => f.key === k)!), keys, set };
}

export function ColumnsButton({
  mod,
  keys,
  set,
}: {
  mod: ModuleDef;
  keys: string[];
  set: (keys: string[] | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const rest = mod.fields.filter((f) => !keys.includes(f.key));
  const move = (i: number, d: number) => {
    const next = [...keys];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    set(next);
  };
  return (
    <>
      <Button icon={<Columns3 className="size-4" />} onClick={() => setOpen(true)}>
        {t('Columns')}
      </Button>
      {open && (
        <Modal
          title={`${t('Columns')}: ${L(mod.labelPlural)}`}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button variant="ghost" className="mr-auto" onClick={() => set(null)}>
                {t('Reset to default')}
              </Button>
              <Button variant="primary" onClick={() => setOpen(false)}>
                {t('Done')}
              </Button>
            </>
          }
        >
          <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
            {t(
              'Reference, title, status, owner and the date of the last change are always shown. Your choice is kept in this browser.',
            )}
          </p>
          <ul className="divide-y rounded-lg border">
            {keys.map((k, i) => (
              <li key={k} className="flex items-center gap-2 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  className="accent-brand-600"
                  checked
                  aria-label={L(mod.fields.find((f) => f.key === k)!.label)}
                  onChange={() => set(keys.filter((x) => x !== k))}
                />
                <span className="flex-1">{L(mod.fields.find((f) => f.key === k)!.label)}</span>
                <button
                  type="button"
                  aria-label={t('Move up')}
                  disabled={i === 0}
                  className="rounded p-1 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 dark:hover:bg-zinc-800"
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={t('Move down')}
                  disabled={i === keys.length - 1}
                  className="rounded p-1 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 dark:hover:bg-zinc-800"
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown className="size-3.5" />
                </button>
              </li>
            ))}
            {rest.map((f) => (
              <li key={f.key} className="flex items-center gap-2 px-3 py-2 text-sm text-zinc-500 dark:text-zinc-400">
                <input
                  type="checkbox"
                  className="accent-brand-600"
                  checked={false}
                  aria-label={L(f.label)}
                  onChange={() => set([...keys, f.key])}
                />
                <span className="flex-1">{L(f.label)}</span>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </>
  );
}
