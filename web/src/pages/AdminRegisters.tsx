import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { api, type Label } from '../api';
import { L, t } from '../i18n';
import { Badge, Button, Card, FormRow, Modal, MultiSelect, PageHeader, Spinner, ask, useToast } from '../components/ui';

type Opt = { value?: string; label: Label; color?: string; closed?: boolean };
type FieldDraft = {
  key?: string;
  label: Label;
  type: string;
  required?: boolean;
  list?: boolean;
  options?: Opt[];
  help?: Label;
  section?: Label;
};
type Register = {
  key: string;
  prefix: string;
  label: Label;
  labelPlural: Label;
  description: Label;
  icon: string;
  area: string;
  custom: boolean;
  statuses: Opt[];
  records: number;
  builtinFields: { key: string; label: Label; type: string }[];
  fields: FieldDraft[];
};
type View = {
  icons: string[];
  colors: string[];
  fieldTypes: string[];
  areas: { key: string; label: Label }[];
  registers: Register[];
};

const TYPE_LABEL: Record<string, string> = {
  text: 'Short text',
  textarea: 'Long text',
  markdown: 'Formatted text',
  select: 'Selection',
  number: 'Number',
  date: 'Date',
  datetime: 'Date and time',
  boolean: 'Yes / No',
  email: 'Email address',
  url: 'Link',
  rating: 'Rating 1 to 5',
};
const blank = (): Label => ({ en: '', de: '' });

function LabelInput({
  value,
  onChange,
  placeholder,
}: {
  value: Label;
  onChange: (l: Label) => void;
  placeholder?: [string, string];
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <input
        className="input"
        placeholder={placeholder?.[0] ?? 'English'}
        value={value.en}
        onChange={(e) => onChange({ ...value, en: e.target.value })}
        aria-label="English"
      />
      <input
        className="input"
        placeholder={placeholder?.[1] ?? 'Deutsch'}
        value={value.de}
        onChange={(e) => onChange({ ...value, de: e.target.value })}
        aria-label="Deutsch"
      />
    </div>
  );
}

function move<T>(list: T[], i: number, by: number): T[] {
  const next = [...list];
  const j = i + by;
  if (j < 0 || j >= next.length) return list;
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

function OptionsEditor({
  value,
  onChange,
  colors,
  closable,
}: {
  value: Opt[];
  onChange: (o: Opt[]) => void;
  colors: string[];
  closable?: boolean;
}) {
  return (
    <div className="space-y-2">
      {value.map((o, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <div className="min-w-56 flex-1">
            <LabelInput
              value={o.label}
              onChange={(l) => onChange(value.map((x, j) => (j === i ? { ...x, label: l } : x)))}
            />
          </div>
          <select
            className="input w-28"
            value={o.color ?? 'gray'}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))}
            aria-label={t('Colour')}
          >
            {colors.map((c) => (
              <option key={c} value={c}>
                {t(c)}
              </option>
            ))}
          </select>
          {closable && (
            <label className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
              <input
                type="checkbox"
                className="accent-brand-600"
                checked={!!o.closed}
                onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, closed: e.target.checked } : x)))}
              />
              {t('counts as done')}
            </label>
          )}
          <button
            type="button"
            aria-label={t('Up')}
            className="rounded p-1 text-zinc-400 hover:text-zinc-700"
            onClick={() => onChange(move(value, i, -1))}
          >
            <ArrowUp className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={t('Remove')}
            className="rounded p-1 text-zinc-400 hover:text-red-600"
            onClick={() => onChange(value.filter((_x, j) => j !== i))}
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ))}
      <Button
        size="sm"
        variant="ghost"
        icon={<Plus className="size-3.5" />}
        onClick={() => onChange([...value, { label: blank(), color: 'gray' }])}
      >
        {t('Add option')}
      </Button>
    </div>
  );
}

function FieldsEditor({
  value,
  onChange,
  view,
}: {
  value: FieldDraft[];
  onChange: (f: FieldDraft[]) => void;
  view: View;
}) {
  const set = (i: number, patch: Partial<FieldDraft>) =>
    onChange(value.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="space-y-3">
      {value.length === 0 && <p className="text-sm text-zinc-500 dark:text-zinc-400">{t('No additional fields.')}</p>}
      {value.map((f, i) => (
        <div key={f.key ?? `new-${i}`} className="rounded-xl border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-56 flex-1">
              <LabelInput
                value={f.label}
                onChange={(l) => set(i, { label: l })}
                placeholder={['Label (English)', 'Bezeichnung (Deutsch)']}
              />
            </div>
            <select
              className="input w-44"
              value={f.type}
              disabled={!!f.key}
              title={f.key ? t('The type of a saved field cannot change.') : undefined}
              onChange={(e) =>
                set(i, {
                  type: e.target.value,
                  options: e.target.value === 'select' ? [{ label: blank(), color: 'gray' }] : undefined,
                })
              }
              aria-label={t('Type')}
            >
              {view.fieldTypes.map((ty) => (
                <option key={ty} value={ty}>
                  {t(TYPE_LABEL[ty] ?? ty)}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label={t('Up')}
              className="rounded p-1 text-zinc-400 hover:text-zinc-700"
              onClick={() => onChange(move(value, i, -1))}
            >
              <ArrowUp className="size-4" />
            </button>
            <button
              type="button"
              aria-label={t('Down')}
              className="rounded p-1 text-zinc-400 hover:text-zinc-700"
              onClick={() => onChange(move(value, i, 1))}
            >
              <ArrowDown className="size-4" />
            </button>
            <button
              type="button"
              aria-label={t('Remove')}
              className="rounded p-1 text-zinc-400 hover:text-red-600"
              onClick={async () => {
                if (
                  !f.key ||
                  (await ask(
                    t(
                      'Remove this field? Values already entered stay stored and come back if you add the field again with the same key.',
                    ),
                  ))
                )
                  onChange(value.filter((_x, j) => j !== i));
              }}
            >
              <Trash2 className="size-4" />
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                className="accent-brand-600"
                checked={!!f.required}
                onChange={(e) => set(i, { required: e.target.checked })}
              />
              {t('Required')}
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                className="accent-brand-600"
                checked={!!f.list}
                onChange={(e) => set(i, { list: e.target.checked })}
              />
              {t('Show as a column in the list')}
            </label>
            {f.key && <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{f.key}</span>}
          </div>
          {f.type === 'select' && (
            <div className="mt-3 border-t pt-3">
              <div className="label">{t('Options')}</div>
              <OptionsEditor value={f.options ?? []} onChange={(o) => set(i, { options: o })} colors={view.colors} />
            </div>
          )}
        </div>
      ))}
      <Button
        size="sm"
        icon={<Plus className="size-3.5" />}
        onClick={() => onChange([...value, { label: blank(), type: 'text' }])}
      >
        {t('Add field')}
      </Button>
    </div>
  );
}

function RegisterEditor({ reg, view, onClose }: { reg: Register | null; view: View; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const roles = useQuery({
    queryKey: ['roles'],
    queryFn: () => api<{ id: string; name: string }[]>('/api/admin/roles'),
    enabled: !reg,
  });
  const [d, setD] = useState(() => ({
    label: reg?.label ?? blank(),
    labelPlural: reg?.labelPlural ?? blank(),
    description: reg?.description ?? blank(),
    prefix: reg?.prefix ?? '',
    icon: reg?.icon ?? 'folder',
    area: reg?.area ?? 'more',
    statuses:
      reg?.statuses ??
      ([
        { label: { en: 'Open', de: 'Offen' }, color: 'blue' },
        { label: { en: 'Closed', de: 'Geschlossen' }, color: 'gray', closed: true },
      ] as Opt[]),
    fields: reg?.fields ?? ([] as FieldDraft[]),
    full: [] as string[],
    read: [] as string[],
  }));
  const set = (p: Partial<typeof d>) => setD({ ...d, ...p });
  const builtin = !!reg && !reg.custom;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['registers'] });
    void qc.invalidateQueries({ queryKey: ['meta'] });
    void qc.invalidateQueries({ queryKey: ['me'] });
  };
  const save = useMutation({
    mutationFn: () =>
      reg
        ? api(`/api/admin/registers/${reg.key}`, {
            method: 'PATCH',
            body: builtin
              ? { fields: d.fields }
              : {
                  label: d.label,
                  labelPlural: d.labelPlural,
                  description: d.description,
                  icon: d.icon,
                  area: d.area,
                  statuses: d.statuses,
                  fields: d.fields,
                },
          })
        : api('/api/admin/registers', { body: { ...d, roles: { full: d.full, read: d.read } } }),
    onSuccess: () => {
      refresh();
      toast.ok(t('Saved'));
      onClose();
    },
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/admin/registers/${reg!.key}`, { method: 'DELETE' }),
    onSuccess: () => {
      refresh();
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      wide
      title={reg ? `${L(reg.labelPlural)}: ${t(builtin ? 'Additional fields' : 'Edit register')}` : t('New register')}
      onClose={onClose}
      footer={
        <>
          {reg?.custom && (
            <Button
              variant="ghost"
              className="mr-auto"
              icon={<Trash2 className="size-4" />}
              disabled={reg.records > 0}
              title={reg.records > 0 ? t('A register with records cannot be deleted.') : undefined}
              onClick={async () => {
                if (await ask(t('Delete this register?'))) remove.mutate();
              }}
            >
              {t('Delete')}
            </Button>
          )}
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {!builtin && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormRow label={t('Name (plural)')} required>
                <LabelInput
                  value={d.labelPlural}
                  onChange={(l) => set({ labelPlural: l })}
                  placeholder={['Exceptions', 'Ausnahmen']}
                />
              </FormRow>
              <FormRow label={t('Name (singular)')} required>
                <LabelInput
                  value={d.label}
                  onChange={(l) => set({ label: l })}
                  placeholder={['Exception', 'Ausnahme']}
                />
              </FormRow>
            </div>
            <FormRow label={t('Description')}>
              <LabelInput value={d.description} onChange={(l) => set({ description: l })} />
            </FormRow>
            <div className="grid gap-4 sm:grid-cols-3">
              <FormRow
                label={t('Prefix for references')}
                required
                hint={reg ? undefined : t('2 to 5 letters, for example EXC gives EXC-0001. Cannot be changed later.')}
              >
                <input
                  className="input font-mono uppercase"
                  maxLength={5}
                  disabled={!!reg}
                  value={d.prefix}
                  onChange={(e) => set({ prefix: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })}
                />
              </FormRow>
              <FormRow label={t('Icon')}>
                <select className="input" value={d.icon} onChange={(e) => set({ icon: e.target.value })}>
                  {view.icons.map((i) => (
                    <option key={i} value={i}>
                      {i}
                    </option>
                  ))}
                </select>
              </FormRow>
              <FormRow label={t('Shown under')}>
                <select className="input" value={d.area} onChange={(e) => set({ area: e.target.value })}>
                  {view.areas.map((a) => (
                    <option key={a.key} value={a.key}>
                      {L(a.label)}
                    </option>
                  ))}
                </select>
              </FormRow>
            </div>
            <div>
              <div className="label">{t('Statuses')}</div>
              <OptionsEditor value={d.statuses} onChange={(s) => set({ statuses: s })} colors={view.colors} closable />
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {t('The first status is given to new records.')}
              </p>
            </div>
            {!reg && roles.data && (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormRow
                  label={t('Roles that may edit')}
                  hint={t('Administrators always may. More can be set under Roles.')}
                >
                  <MultiSelect options={roles.data} value={d.full} onChange={(v) => set({ full: v })} />
                </FormRow>
                <FormRow label={t('Roles that may read')}>
                  <MultiSelect options={roles.data} value={d.read} onChange={(v) => set({ read: v })} />
                </FormRow>
              </div>
            )}
          </>
        )}
        {builtin && reg && (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {t('Built-in fields')}: {reg.builtinFields.map((f) => L(f.label)).join(', ')}
          </p>
        )}
        <div>
          <div className="label">{builtin ? t('Additional fields') : t('Fields')}</div>
          <FieldsEditor value={d.fields} onChange={(f) => set({ fields: f })} view={view} />
        </div>
      </div>
    </Modal>
  );
}

export function AdminRegisters() {
  const [editing, setEditing] = useState<Register | null | 'new'>(null);
  const { data } = useQuery({ queryKey: ['registers'], queryFn: () => api<View>('/api/admin/registers') });
  if (!data) return <Spinner />;
  return (
    <>
      <PageHeader
        title={t('Registers and fields')}
        subtitle={t(
          'Add fields to the built-in registers, or create registers of your own. They get lists, links, workflows, rights, the API and MCP like the built-in ones.',
        )}
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
            {t('New register')}
          </Button>
        }
      />
      <Card pad={false}>
        <table className="w-full">
          <thead>
            <tr className="border-b">
              <th className="th">{t('Register')}</th>
              <th className="th">{t('Prefix')}</th>
              <th className="th text-right">{t('Records')}</th>
              <th className="th">{t('Additional fields')}</th>
              <th className="th" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.registers.map((r) => (
              <tr
                key={r.key}
                className="cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                onClick={() => setEditing(r)}
              >
                <td className="td">
                  <span className="font-medium">{L(r.labelPlural)}</span>
                  {r.custom && (
                    <span className="ml-2">
                      <Badge color="purple">{t('Own')}</Badge>
                    </span>
                  )}
                </td>
                <td className="td font-mono text-xs text-zinc-500 dark:text-zinc-400">{r.prefix}</td>
                <td className="td text-right tabular-nums">{r.records}</td>
                <td className="td text-zinc-500 dark:text-zinc-400">
                  {r.custom
                    ? `${r.fields.length} ${t('Fields').toLowerCase()}`
                    : r.fields.length
                      ? r.fields.map((f) => L(f.label)).join(', ')
                      : '—'}
                </td>
                <td className="td text-right">
                  <Button size="sm" variant="ghost">
                    {t('Edit')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {editing && (
        <RegisterEditor reg={editing === 'new' ? null : editing} view={data} onClose={() => setEditing(null)} />
      )}
    </>
  );
}
