import { useState } from 'react';
import type { Field, ModuleDef, Option, Rec } from '../api';
import { L, t, fmtDate, fmtDateTime } from '../i18n';
import { useApp } from '../app-context';
import { Badge, Button, FormRow, Markdown, cx } from './ui';
import { AiAssist, type AiContext } from './AiAssist';

export function StatusBadge({ mod, status }: { mod: ModuleDef | undefined; status: string }) {
  const s = mod?.statuses.find((x) => x.value === status);
  return <Badge color={s?.color}>{s ? L(s.label) : status}</Badge>;
}

export const optionOf = (f: Field, v: unknown): Option | undefined => f.options?.find((o) => o.value === v);

export function scoreColor(score: number | null | undefined): string {
  if (!score) return 'gray';
  return score >= 15 ? 'red' : score >= 10 ? 'orange' : score >= 5 ? 'amber' : 'green';
}

export function FieldValue({ field, value, compact }: { field: Field; value: any; compact?: boolean }) {
  if (value === null || value === undefined || value === '') return <span className="text-zinc-400">—</span>;
  switch (field.type) {
    case 'select': { const o = optionOf(field, value); return o?.color ? <Badge color={o.color}>{L(o.label)}</Badge> : <span>{o ? L(o.label) : String(value)}</span>; }
    case 'boolean': return <span>{value ? t('Yes') : t('No')}</span>;
    case 'date': return <span className="tabular-nums">{fmtDate(value)}</span>;
    case 'datetime': return <span className="tabular-nums">{fmtDateTime(value)}</span>;
    case 'rating': return (
      <span className="inline-flex items-center gap-1.5" title={`${value} / 5`}>
        <span className="flex gap-0.5">{[1, 2, 3, 4, 5].map((n) => <span key={n} className={cx('h-2 w-3.5 rounded-sm', n <= value ? 'bg-brand-500' : 'bg-zinc-200 dark:bg-zinc-700')} />)}</span>
        <span className="text-xs text-zinc-500 tabular-nums">{value}</span>
      </span>
    );
    case 'number': return field.key.includes('score') ? <Badge color={scoreColor(value)}>{value}</Badge> : <span className="tabular-nums">{value}</span>;
    case 'url': return <a className="text-brand-600 underline dark:text-brand-400" href={value} target="_blank" rel="noopener noreferrer">{value}</a>;
    case 'email': return <a className="text-brand-600 underline dark:text-brand-400" href={`mailto:${value}`}>{value}</a>;
    case 'markdown': return compact ? <span className="line-clamp-1">{String(value)}</span> : <Markdown text={String(value)} />;
    default: return compact ? <span className="line-clamp-1">{String(value)}</span> : <span className="whitespace-pre-wrap">{String(value)}</span>;
  }
}

export function FieldInput({ field, value, onChange, ai }: { field: Field; value: any; onChange: (v: any) => void; ai?: AiContext }) {
  // Long text fields get the assistant menu when the form says which record they belong to.
  const assisted = (el: React.ReactElement) => (ai ? <AiAssist value={value ?? ''} onChange={onChange} context={{ ...ai, field: field.key }}>{el}</AiAssist> : el);
  switch (field.type) {
    case 'textarea': return assisted(<textarea className={cx('input min-h-20', ai && 'pr-14')} rows={3} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />);
    case 'markdown': return assisted(<textarea className={cx('input min-h-40 font-mono text-[13px]', ai && 'pr-14')} rows={8} value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder="Markdown" />);
    case 'select': return (
      <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">—</option>
        {field.options!.map((o) => <option key={o.value} value={o.value}>{L(o.label)}</option>)}
      </select>
    );
    case 'boolean': return (
      <div className="flex gap-1.5">
        {[[true, t('Yes')], [false, t('No')]].map(([v, label]) => (
          <button key={String(v)} type="button" onClick={() => onChange(value === v ? null : v)}
            className={cx('rounded-lg border px-3.5 py-1.5 text-sm', value === v ? 'border-brand-600 bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'border-zinc-300 dark:border-zinc-700')}>{label as string}</button>
        ))}
      </div>
    );
    case 'rating': return (
      <div className="flex gap-1.5" role="radiogroup">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} onClick={() => onChange(value === n ? null : n)}
            className={cx('size-9 rounded-lg border text-sm font-medium tabular-nums', value === n ? 'border-brand-600 bg-brand-600 text-white' : 'border-zinc-300 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800')}>{n}</button>
        ))}
      </div>
    );
    case 'number': return <input className="input" type="number" value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />;
    case 'date': return <input className="input" type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} />;
    case 'datetime': return <input className="input" type="datetime-local" value={value ? toLocalInput(value) : ''} onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : null)} />;
    default: return <input className="input" type={field.type === 'email' ? 'email' : field.type === 'url' ? 'url' : 'text'} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  }
}

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function OwnerSelect({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const { directory } = useApp();
  return (
    <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{t('Nobody')}</option>
      {directory.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
    </select>
  );
}

export type RecordDraft = { title: string; status: string; owner_id: string | null; data: Record<string, any> };

/** Create and edit form for any module, built from the field definitions. */
export function RecordForm({ mod, initial, full, onSubmit, onCancel, busy }: { mod: ModuleDef; initial?: Rec; full: boolean; onSubmit: (d: RecordDraft) => void; onCancel: () => void; busy?: boolean }) {
  const [draft, setDraft] = useState<RecordDraft>({ title: initial?.title ?? '', status: initial?.status ?? mod.statuses[0].value, owner_id: initial?.owner_id ?? null, data: { ...(initial?.data ?? {}) } });
  const set = (key: string, v: any) => setDraft((d) => ({ ...d, data: { ...d.data, [key]: v } }));
  const wide = (f: Field) => f.type === 'textarea' || f.type === 'markdown';
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(draft); }} className="space-y-4">
      <FormRow label={t('Title')} required><input className="input" autoFocus required value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></FormRow>
      {full && (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label={t('Status')}>
            <select className="input" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>{mod.statuses.map((s) => <option key={s.value} value={s.value}>{L(s.label)}</option>)}</select>
          </FormRow>
          <FormRow label={t('Owner')}><OwnerSelect value={draft.owner_id} onChange={(v) => setDraft({ ...draft, owner_id: v })} /></FormRow>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {mod.fields.filter((f) => !f.computed).map((f) => (
          <div key={f.key} className={cx(wide(f) && 'sm:col-span-2', f.section && 'sm:col-span-2')}>
            {f.section && <h3 className="mt-2 mb-3 border-b pb-1.5 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{L(f.section)}</h3>}
            <div className={cx(f.section && !wide(f) && 'sm:w-1/2 sm:pr-2')}>
              <FormRow label={L(f.label)} required={f.required} hint={f.help ? L(f.help) : undefined}><FieldInput field={f} value={draft.data[f.key]} onChange={(v) => set(f.key, v)} ai={{ module: mod.key, recordId: initial?.id, draft: { title: draft.title, status: draft.status, data: draft.data } }} /></FormRow>
            </div>
          </div>
        ))}
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button onClick={onCancel}>{t('Cancel')}</Button>
        <Button variant="primary" type="submit" loading={busy}>{t('Save')}</Button>
      </div>
    </form>
  );
}
