import { Fragment, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, pickableStatuses, type Field, type ModuleDef, type Option, type Rec } from '../api';
import { L, t, fmtDate, fmtDateTime } from '../i18n';
import { draftKey, useApp } from '../app-context';
import { Badge, Button, FormRow, Markdown, ask, cx, shown } from './ui';
import { AiAssist, type AiContext } from './AiAssist';
import { TONES, bandOf, levelsOf, useRiskMethod } from '../scales';
import type { RiskBand } from '../../../server/src/shared';

export function StatusBadge({ mod, status }: { mod: ModuleDef | undefined; status: string }) {
  const s = mod?.statuses.find((x) => x.value === status);
  return <Badge color={s?.color}>{s ? L(s.label) : status}</Badge>;
}

export const optionOf = (f: Field, v: unknown): Option | undefined => f.options?.find((o) => o.value === v);

/** The badge colour of a risk score, from the bands of the risk method. */
export function scoreColor(score: number | null | undefined, bands: RiskBand[]): string {
  const b = bandOf(score, bands);
  return b ? TONES[b.color].badge : 'gray';
}

/**
 * What a control of a record form hands back: text for most kinds of field, a number for a number or a rating, yes or
 * no, and null where nothing is set.
 */
export type FieldEntry = string | number | boolean | null;

// A value is read as the kind of its field has it: the server checks it against that kind before it stores it, so a
// date is text and a rating a number.
const asText = (v: unknown) => v as string;
const asNumber = (v: unknown) => v as number;

export function FieldValue({ field, value, compact }: { field: Field; value: unknown; compact?: boolean }) {
  const risk = useRiskMethod();
  if (value === null || value === undefined || value === '') return <span className="text-zinc-400">—</span>;
  if (field.people) {
    const people = parsePeople(value);
    if (compact) return <span className="line-clamp-1">{people.map((p) => p.name || p.email).join(', ')}</span>;
    return (
      <span className="flex flex-wrap gap-x-3 gap-y-1">
        {people.map((p) => (
          <a
            key={p.email}
            className="text-brand-600 underline dark:text-brand-400"
            href={`mailto:${p.email}`}
            title={p.email}
          >
            {p.name || p.email}
          </a>
        ))}
      </span>
    );
  }
  switch (field.type) {
    case 'select': {
      const o = optionOf(field, value);
      return o?.color ? <Badge color={o.color}>{L(o.label)}</Badge> : <span>{o ? L(o.label) : String(value)}</span>;
    }
    case 'boolean':
      return <span>{value ? t('Yes') : t('No')}</span>;
    case 'date':
      return <span className="tabular-nums">{fmtDate(asText(value))}</span>;
    case 'datetime':
      return <span className="tabular-nums">{fmtDateTime(asText(value))}</span>;
    case 'rating': {
      const levels = levelsOf(field, risk);
      const level = levels.find((l) => l.value === value);
      return (
        <span
          className="inline-flex items-center gap-1.5"
          title={
            level
              ? `${asNumber(value)} / ${levels.length}${L(level.description) ? `: ${L(level.description)}` : ''}`
              : `${asNumber(value)} / ${levels.length}`
          }
        >
          <span className="flex gap-0.5">
            {levels.map((l) => (
              <span
                key={l.value}
                className={cx(
                  'h-2 w-3.5 rounded-sm',
                  l.value <= asNumber(value) ? 'bg-brand-500' : 'bg-zinc-200 dark:bg-zinc-700',
                )}
              />
            ))}
          </span>
          <span className="text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
            {asNumber(value)}
            {field.scale && level && !compact ? ` · ${L(level.label)}` : ''}
          </span>
        </span>
      );
    }
    case 'number': {
      if (!field.key.includes('score')) return <span className="tabular-nums">{asNumber(value)}</span>;
      const b = bandOf(asNumber(value), risk.bands);
      return (
        <Badge color={scoreColor(asNumber(value), risk.bands)} title={b ? L(b.label) : undefined}>
          {asNumber(value)}
        </Badge>
      );
    }
    case 'url':
      return (
        <a
          className="text-brand-600 underline dark:text-brand-400"
          href={asText(value)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {asText(value)}
        </a>
      );
    case 'email':
      return (
        <a className="text-brand-600 underline dark:text-brand-400" href={`mailto:${asText(value)}`}>
          {asText(value)}
        </a>
      );
    case 'markdown':
      return compact ? <span className="line-clamp-1">{String(value)}</span> : <Markdown text={String(value)} />;
    default:
      return compact ? (
        <span className="line-clamp-1">{String(value)}</span>
      ) : (
        <span className="whitespace-pre-wrap">{String(value)}</span>
      );
  }
}

export function FieldInput({
  field,
  value,
  onChange,
  ai,
  floor,
}: {
  field: Field;
  value: unknown;
  onChange: (v: FieldEntry) => void;
  ai?: AiContext;
  floor?: number | null;
}) {
  // Long text fields get the assistant menu when the form says which record they belong to.
  const assisted = (el: React.ReactElement) =>
    ai ? (
      <AiAssist value={asText(value) ?? ''} onChange={onChange} context={{ ...ai, field: field.key }}>
        {el}
      </AiAssist>
    ) : (
      el
    );
  if (field.people) return <PeopleInput value={value} onChange={onChange} />;
  switch (field.type) {
    case 'textarea':
      return assisted(
        <textarea
          className={cx('input min-h-20', ai && 'pr-14')}
          rows={3}
          value={shown(value)}
          onChange={(e) => onChange(e.target.value)}
        />,
      );
    case 'markdown':
      return assisted(
        <textarea
          className={cx('input min-h-40 font-mono text-[13px]', ai && 'pr-14')}
          rows={8}
          value={shown(value)}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Markdown"
        />,
      );
    case 'select':
      return (
        <select className="input" value={shown(value)} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">—</option>
          {field.options!.map((o) => (
            <option key={o.value} value={o.value}>
              {L(o.label)}
            </option>
          ))}
        </select>
      );
    case 'boolean':
      return (
        <div className="flex gap-1.5">
          {[
            [true, t('Yes')],
            [false, t('No')],
          ].map(([v, label]) => (
            <button
              key={String(v)}
              type="button"
              onClick={() => onChange(value === v ? null : v)}
              className={cx(
                'rounded-lg border px-3.5 py-1.5 text-sm',
                value === v
                  ? 'border-brand-600 bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300'
                  : 'border-zinc-300 dark:border-zinc-700',
              )}
            >
              {label as string}
            </button>
          ))}
        </div>
      );
    case 'rating':
      return <RatingInput field={field} value={value} onChange={onChange} floor={floor} />;
    case 'number':
      return (
        <input
          className="input"
          type="number"
          value={shown(value)}
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        />
      );
    case 'date':
      return (
        <input className="input" type="date" value={shown(value)} onChange={(e) => onChange(e.target.value || null)} />
      );
    case 'datetime':
      return (
        <input
          className="input"
          type="datetime-local"
          value={value ? toLocalInput(asText(value)) : ''}
          onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : null)}
        />
      );
    default:
      return (
        <input
          className="input"
          type={field.type === 'email' ? 'email' : field.type === 'url' ? 'url' : 'text'}
          value={shown(value)}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
}

/** The people of a field with `people`, stored as "Name <email>; Name <email>" (see parsePeople in server/src/modules.ts). */
type NamedPerson = { name: string; email: string };
export function parsePeople(v: unknown): NamedPerson[] {
  const out: NamedPerson[] = [];
  for (const part of typeof v === 'string' ? v.split(/[;\n]/) : []) {
    const m = part.trim().match(/^(.*)<([^<>]+)>$/);
    const email = (m ? m[2] : part).trim().toLowerCase();
    if (email && !out.some((x) => x.email === email)) out.push({ name: (m ? m[1] : '').trim(), email });
  }
  return out;
}
const formatPeople = (people: NamedPerson[]) =>
  people
    .map((x) => {
      const name = x.name.replace(/[;<>\n]/g, ' ').trim();
      return name ? `${name} <${x.email}>` : x.email;
    })
    .join('; ');
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Picks people: a search over the users and, when connected, Microsoft 365, or any name with an email address. */
function PeopleInput({ value, onChange }: { value: unknown; onChange: (v: string | null) => void }) {
  const people = parsePeople(value);
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [custom, setCustom] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setTerm(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);
  const found = useQuery({
    queryKey: ['people', term],
    enabled: term.length >= 2,
    staleTime: 60_000,
    retry: false,
    queryFn: () =>
      api<{ items: (NamedPerson & { source: 'user' | 'm365' })[]; note: string | null }>(
        `/api/people/search?q=${encodeURIComponent(term)}`,
      ),
  });
  const set = (next: NamedPerson[]) => onChange(formatPeople(next) || null);
  const add = (p: NamedPerson) => {
    if (!people.some((x) => x.email === p.email.toLowerCase()))
      set([...people, { name: p.name, email: p.email.toLowerCase() }]);
    setQ('');
    setTerm('');
  };
  const addCustom = () => {
    if (!EMAIL.test(email.trim())) return;
    add({ name: name.trim(), email: email.trim() });
    setName('');
    setEmail('');
    setCustom(false);
  };
  const items = (found.data?.items ?? []).filter((x) => !people.some((p) => p.email === x.email));
  // The fields sit inside the form of the record: Enter adds the person and must not save the record.
  const onEnter = (fn: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      fn();
    }
  };
  return (
    <div className="space-y-2">
      {people.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {people.map((p) => (
            <span
              key={p.email}
              title={p.email}
              className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 py-1 pr-1.5 pl-3 text-sm dark:bg-zinc-800"
            >
              {p.name || p.email}
              <button
                type="button"
                aria-label={`${t('Remove')} ${p.name || p.email}`}
                className="rounded-full px-1.5 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                onClick={() => set(people.filter((x) => x.email !== p.email))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {custom ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="input min-w-40 flex-1"
            placeholder={t('Name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={onEnter(addCustom)}
            autoFocus
          />
          <input
            className="input min-w-40 flex-1"
            type="email"
            placeholder={t('Email')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={onEnter(addCustom)}
          />
          <Button size="sm" onClick={addCustom} disabled={!EMAIL.test(email.trim())}>
            {t('Add')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setCustom(false)}>
            {t('Cancel')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="input min-w-40 flex-1"
            placeholder={t('Search for a person…')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onEnter(() => {
              if (items[0]) add(items[0]);
              else if (EMAIL.test(q.trim())) add({ name: '', email: q.trim() });
            })}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setCustom(true);
              if (EMAIL.test(q.trim())) setEmail(q.trim());
              else setName(q.trim());
              setQ('');
            }}
          >
            {t('Other person')}
          </Button>
        </div>
      )}
      {!custom && term.length >= 2 && (
        <div className="rounded-lg border border-zinc-200 text-sm dark:border-zinc-700">
          {found.isLoading && <p className="px-3 py-2 text-zinc-500 dark:text-zinc-400">{t('Searching…')}</p>}
          {found.isError && (
            <p className="px-3 py-2 text-red-600 dark:text-red-400">{(found.error as Error).message}</p>
          )}
          {items.map((p) => (
            <button
              key={p.email}
              type="button"
              onClick={() => add(p)}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800"
            >
              <span className="min-w-0 flex-1 truncate">
                {p.name || p.email} <span className="text-zinc-500 dark:text-zinc-400">{p.name ? p.email : ''}</span>
              </span>
              <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400">
                {p.source === 'm365' ? 'Microsoft 365' : t('User')}
              </span>
            </button>
          ))}
          {found.data && !items.length && (
            <p className="px-3 py-2 text-zinc-500 dark:text-zinc-400">
              {t('Nobody found. Add the person with "Other person".')}
            </p>
          )}
          {found.data?.note && (
            <p className="border-t border-zinc-200 px-3 py-2 text-xs text-amber-700 dark:border-zinc-700 dark:text-amber-400">
              Microsoft 365: {found.data.note}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** `label` names the list for a screen reader where it does not sit inside the label of a form row. */
export function OwnerSelect({
  value,
  onChange,
  label,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  label?: string;
}) {
  const { directory } = useApp();
  return (
    <select className="input" aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{t('Nobody')}</option>
      {directory.users.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name}
        </option>
      ))}
    </select>
  );
}

export type RecordDraft = { title: string; status: string; owner_id: string | null; data: Record<string, unknown> };

/** Create and edit form for any module, built from the field definitions. */
/** What somebody typed into a record form and did not save, kept in this browser for that person for a week in case the tab closes or the browser crashes. */
type Kept = { at: number; values: RecordDraft };
const KEEP_MS = 7 * 86_400_000;
function readKept(key: string): Kept | null {
  try {
    const k = JSON.parse(localStorage.getItem(key) ?? 'null') as Kept | null;
    return k &&
      typeof k.at === 'number' &&
      Date.now() - k.at < KEEP_MS &&
      k.values &&
      typeof k.values.title === 'string'
      ? k
      : null;
  } catch {
    return null;
  }
}

/**
 * The form of a record. While it has unsaved changes it tells its parent through `onDirty` (so the dialog asks before
 * it closes), asks before Cancel, warns when the tab is closed, and keeps a copy that is offered when the form opens again.
 */
export function RecordForm({
  mod,
  initial,
  full,
  onSubmit,
  onCancel,
  busy,
  onDirty,
}: {
  mod: ModuleDef;
  initial?: Rec;
  full: boolean;
  onSubmit: (d: RecordDraft) => void;
  onCancel: () => void;
  busy?: boolean;
  onDirty?: (dirty: boolean) => void;
}) {
  const [start] = useState<RecordDraft>(() => ({
    title: initial?.title ?? '',
    status: initial?.status ?? mod.statuses[0].value,
    owner_id: initial?.owner_id ?? null,
    data: { ...initial?.data },
  }));
  const [draft, setDraft] = useState<RecordDraft>(start);
  const set = (key: string, v: FieldEntry) => setDraft((d) => ({ ...d, data: { ...d.data, [key]: v } }));
  const wide = (f: Field) => f.type === 'textarea' || f.type === 'markdown' || !!f.people;
  const dirty = draft !== start && JSON.stringify(draft) !== JSON.stringify(start);
  const key = draftKey(useApp().me.id, mod.key, initial?.id ?? 'new');
  const [kept, setKept] = useState<Kept | null>(() => readKept(key));
  const forget = () => {
    try {
      localStorage.removeItem(key);
    } catch {
      /* nothing kept */
    }
  };
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!dirty) return;
    try {
      localStorage.setItem(key, JSON.stringify({ at: Date.now(), values: draft } satisfies Kept));
    } catch {
      /* not kept */
    }
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, draft, key]);
  // Saving, discarding and cancelling all close the form: the copy is only for a tab that closed without any of them.
  useEffect(() => forget, []); // eslint-disable-line react-hooks/exhaustive-deps
  const cancel = async () => {
    if (!dirty || (await ask({ title: t('Discard your changes?'), action: t('Discard') }))) onCancel();
  };
  // A controlled document changes its content only as a draft; the approval date is set by the approval.
  const c = mod.controlled;
  const locked = (k: string) =>
    !!c && (k === c.approvedOnField || (!!initial && draft.status !== 'draft' && c.contentFields.includes(k)));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(draft);
      }}
      className="space-y-4"
    >
      {kept && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-300">
          <span className="flex-1">
            {t('Unsaved changes from')} {fmtDateTime(new Date(kept.at).toISOString())}{' '}
            {t('were found in this browser.')}
          </span>
          <Button
            size="sm"
            onClick={() => {
              setDraft({ ...start, ...kept.values, data: { ...start.data, ...kept.values.data } });
              setKept(null);
            }}
          >
            {t('Restore')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              forget();
              setKept(null);
            }}
          >
            {t('Discard')}
          </Button>
        </div>
      )}
      {c && initial && draft.status !== 'draft' && (
        <p className="rounded-lg bg-zinc-100 px-3 py-2 text-sm text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
          {t('The content can only be changed in a draft. Start a revision on the card "Document control".')}
        </p>
      )}
      <FormRow label={t('Title')} required>
        <input
          className="input"
          autoFocus
          required
          disabled={locked('title')}
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </FormRow>
      {full && (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label={t('Status')}>
            <select
              className="input"
              value={draft.status}
              onChange={(e) => setDraft({ ...draft, status: e.target.value })}
            >
              {pickableStatuses(mod, draft.status).map((s) => (
                <option key={s.value} value={s.value}>
                  {L(s.label)}
                </option>
              ))}
            </select>
          </FormRow>
          <FormRow label={t('Owner')}>
            <OwnerSelect value={draft.owner_id} onChange={(v) => setDraft({ ...draft, owner_id: v })} />
          </FormRow>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {mod.fields
          .filter((f) => !f.computed && !(c && f.key === c.approvedOnField))
          .map((f) => (
            <div key={f.key} className={cx(wide(f) && 'sm:col-span-2', f.section && 'sm:col-span-2')}>
              {f.section && (
                <h3 className="mt-2 mb-3 border-b pb-1.5 text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
                  {L(f.section)}
                </h3>
              )}
              <div className={cx(f.section && !wide(f) && 'sm:w-1/2 sm:pr-2')}>
                <FormRow label={L(f.label)} required={f.required} hint={f.help ? L(f.help) : undefined}>
                  {locked(f.key) ? (
                    <div className="text-sm text-zinc-600 dark:text-zinc-400">
                      <FieldValue field={f} value={draft.data[f.key]} />
                    </div>
                  ) : (
                    <FieldInput
                      field={f}
                      value={draft.data[f.key]}
                      onChange={(v) => set(f.key, v)}
                      // The floor of a risk's impact is a number the server works out, or nothing.
                      floor={
                        mod.key === 'risks' && f.key === 'impact'
                          ? (draft.data.impact_floor as number | null | undefined)
                          : undefined
                      }
                      ai={{
                        module: mod.key,
                        recordId: initial?.id,
                        draft: { title: draft.title, status: draft.status, data: draft.data },
                      }}
                    />
                  )}
                </FormRow>
              </div>
            </div>
          ))}
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button onClick={() => void cancel()}>{t('Cancel')}</Button>
        <Button variant="primary" type="submit" loading={busy}>
          {t('Save')}
        </Button>
      </div>
    </form>
  );
}

/**
 * A rating on a scale: the levels with their names, the description of the chosen one, and for impact what each
 * dimension (money, operations, ...) means at that level, so that people rate against the same criteria.
 */
function RatingInput({
  field,
  value,
  onChange,
  floor,
}: {
  field: Field;
  value: unknown;
  onChange: (v: number | null) => void;
  floor?: number | null;
}) {
  const risk = useRiskMethod();
  const levels = levelsOf(field, risk);
  const [hover, setHover] = useState<number | null>(null);
  const shown = levels.find((l) => l.value === (hover ?? value));
  const dims = field.scale === 'impact' ? risk.dimensions : [];
  return (
    <div>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" onMouseLeave={() => setHover(null)}>
        {levels.map((l) => (
          <button
            key={l.value}
            type="button"
            role="radio"
            aria-checked={value === l.value}
            title={field.scale ? `${L(l.label)}${L(l.description) ? `: ${L(l.description)}` : ''}` : undefined}
            onClick={() => onChange(value === l.value ? null : l.value)}
            onMouseEnter={() => setHover(l.value)}
            onFocus={() => setHover(l.value)}
            className={cx(
              'h-9 min-w-9 rounded-lg border px-2.5 text-sm font-medium tabular-nums',
              value === l.value
                ? 'border-brand-600 bg-brand-600 text-white'
                : 'border-zinc-300 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800',
            )}
          >
            {l.value}
            {field.scale && <span className="ml-1.5 hidden font-normal sm:inline">{L(l.label)}</span>}
          </button>
        ))}
      </div>
      {field.scale && shown && (L(shown.description) || dims.length > 0) && (
        <div className="mt-2 rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400">
          {L(shown.description) && <p>{L(shown.description)}</p>}
          {dims.length > 0 && (
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              {dims
                .filter((d) => L(d.levels[shown.value - 1] ?? { en: '', de: '' }))
                .map((d) => (
                  <Fragment key={d.key}>
                    <dt className="font-medium">{L(d.label)}</dt>
                    <dd>{L(d.levels[shown.value - 1])}</dd>
                  </Fragment>
                ))}
            </dl>
          )}
        </div>
      )}
      {typeof floor === 'number' && typeof value === 'number' && value < floor && (
        <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">
          {t('The protection needs of the affected assets suggest at least this impact:')} {floor}
          {levels[floor - 1] ? ` (${L(levels[floor - 1].label)})` : ''}.
        </p>
      )}
    </div>
  );
}
