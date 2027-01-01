import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Download, FilePlus2, Layers, Lock, Plus, Search, Upload, X } from 'lucide-react';
import { api, type ModuleDef, type Rec } from '../api';
import type { TemplateLibrary } from '../../../server/src/shared';
import { L, t, fmtDate } from '../i18n';
import { can, useApp, useModule } from '../app-context';
import { Button, Card, Empty, Modal, PageHeader, Spinner, cx, useToast } from '../components/ui';
import { StarterObligations } from '../components/ContextPanels';
import { FieldValue, RecordForm, StatusBadge, optionOf, type RecordDraft } from '../components/fields';
import { BulkBar, ColumnsButton, ImportModal, ViewsMenu, useColumns } from '../components/ListTools';
import {
  CveSearch,
  VulnerabilityActions,
  VulnerabilityOverview,
  draftFromCve,
} from '../components/VulnerabilityPanels';

/** Leads to the templates for a register. Not there when the library has none for it. */
function FromTemplate({ register }: { register: string }) {
  const { data } = useQuery({
    queryKey: ['templates', '', '', ''],
    queryFn: () => api<TemplateLibrary>('/api/templates'),
    staleTime: 10 * 60_000,
  });
  const found = data?.templates.filter((x) => x.register === register) ?? [];
  if (!found.length) return null;
  const only = found.length === 1 && found[0].entries;
  return (
    <Link to={only ? `/templates/${found[0].id}` : `/templates?register=${register}`}>
      <Button icon={<FilePlus2 className="size-4" />}>{t('From a template')}</Button>
    </Link>
  );
}

export function CreateRecordModal({
  mod,
  onClose,
  initial,
}: {
  mod: ModuleDef;
  onClose: () => void;
  initial?: Partial<Rec>;
}) {
  const { me } = useApp();
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const create = useMutation({
    mutationFn: (d: RecordDraft) => api<Rec>(`/api/records/${mod.key}`, { body: d }),
    onSuccess: (r) => {
      void qc.invalidateQueries();
      toast.ok(`${r.ref} ${t('Saved').toLowerCase()}`);
      onClose();
      void nav(`/m/${mod.key}/${r.id}`);
    },
    onError: toast.error,
  });
  const [dirty, setDirty] = useState(false);
  // A vulnerability can start from a CVE: the form is drawn again with what the databases know.
  const [seed, setSeed] = useState<{ n: number; rec?: Partial<Rec> }>({ n: 0, rec: initial });
  const [lookup, setLookup] = useState(false);
  return (
    <Modal
      wide
      title={`${t('New')}: ${L(mod.label)}`}
      onClose={onClose}
      confirmClose={dirty && t('Discard your changes?')}
    >
      {mod.key === 'vulnerabilities' && (
        <div className="mb-4 rounded-lg border p-3">
          <button
            type="button"
            className="flex items-center gap-1.5 text-sm font-medium text-brand-700 dark:text-brand-300"
            onClick={() => setLookup(!lookup)}
          >
            <Search className="size-4" />
            {t('Fill in from a CVE')}
          </button>
          {lookup && (
            <div className="mt-3">
              <CveSearch
                compact
                onUse={(item) => {
                  setSeed({ n: seed.n + 1, rec: draftFromCve(item) });
                  setLookup(false);
                }}
              />
            </div>
          )}
        </div>
      )}
      <RecordForm
        key={seed.n}
        mod={mod}
        initial={seed.rec as Rec | undefined}
        full={can(me, `${mod.key}.update`)}
        busy={create.isPending}
        onCancel={onClose}
        onDirty={setDirty}
        onSubmit={(d) => create.mutate(d)}
      />
    </Modal>
  );
}

const PAGE = 50;

export function ModuleList() {
  const { module } = useParams();
  const mod = useModule(module);
  const { me } = useApp();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState<boolean | Partial<Rec>>(false);
  const [importing, setImporting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [searchText, setSearchText] = useState(params.get('search') || '');
  const location = useLocation();
  const here = location.pathname + location.search;
  // Another register starts with its own search text and nothing ticked.
  useEffect(() => {
    setSearchText(new URLSearchParams(window.location.search).get('search') || '');
    setPicked([]);
  }, [module]);
  const picker = useColumns(mod);
  // The command palette starts a new record here. The mark is then taken off the history entry, so Back or a reload does not open the dialog again.
  const nav = useNavigate();
  useEffect(() => {
    const { create, ...rest } = (location.state ?? {}) as { create?: boolean };
    if (!create || !mod || !can(me, `${mod.key}.create`)) return;
    setCreating(true);
    void nav(here + location.hash, { replace: true, state: rest });
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: string | null) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    p.delete('offset');
    setParams(p, { replace: true });
  };
  const query = new URLSearchParams(params);
  if (!query.get('limit')) query.set('limit', String(PAGE));
  if (!query.get('sort')) {
    query.set('sort', module === 'controls' ? 'ref' : 'updated_at');
    query.set('order', module === 'controls' ? 'asc' : 'desc');
  }
  const { data, isFetching, isPlaceholderData } = useQuery({
    queryKey: ['records', module, query.toString()],
    queryFn: () => api<{ items: Rec[]; total: number }>(`/api/records/${module}?${query}`),
    enabled: !!mod,
    placeholderData: keepPreviousData,
  });
  // Coming back from a record puts the list where it was left.
  const loaded = !!data;
  useEffect(() => {
    if (!loaded) return;
    try {
      const y = sessionStorage.getItem(`stellwerk:scroll:${here}`);
      if (y) {
        sessionStorage.removeItem(`stellwerk:scroll:${here}`);
        window.scrollTo(0, Number(y));
      }
    } catch {
      /* no session storage */
    }
  }, [loaded, here]);
  // A page that lost its last row, after a bulk delete or a status change under a filter, gives way to the last page that still has rows.
  useEffect(() => {
    if (!data || isPlaceholderData || data.total <= 0 || !(Number(params.get('offset') || 0) >= data.total)) return;
    const p = new URLSearchParams(params),
      last = Math.floor((data.total - 1) / PAGE) * PAGE;
    if (last) p.set('offset', String(last));
    else p.delete('offset');
    setParams(p, { replace: true });
  }, [data, isPlaceholderData]); // eslint-disable-line react-hooks/exhaustive-deps
  const leave = () => {
    try {
      sessionStorage.setItem(`stellwerk:scroll:${here}`, String(window.scrollY));
    } catch {
      /* no session storage */
    }
  };
  if (!mod) return <Empty title={t('Page not found')} />;
  const cols = picker.columns;
  const sort = query.get('sort'),
    order = query.get('order');
  const sortBy = (k: string) => {
    const p = new URLSearchParams(params);
    p.set('sort', k);
    p.set('order', sort === k && order === 'asc' ? 'desc' : 'asc');
    setParams(p, { replace: true });
  };
  const offset = Number(params.get('offset') || 0);
  const fieldFilters = [...params.entries()].filter(([k]) => k.startsWith('f.'));
  const Th = ({ k, children }: { k: string; children: React.ReactNode }) => (
    <th className="th">
      <button
        className="inline-flex items-center gap-1 uppercase hover:text-zinc-800 dark:hover:text-zinc-200"
        onClick={() => sortBy(k)}
      >
        {children}
        {sort === k && (order === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
      </button>
    </th>
  );
  const selectFilters = mod.fields.filter((f) => f.type === 'select' && f.list).slice(0, 2);
  const mayBulk = can(me, `${mod.key}.update`) || can(me, `${mod.key}.delete`);
  const shown = data?.items.map((r) => r.id) ?? [];
  // Only what is on the page counts as ticked: a filter or page change drops the rest.
  const chosen = picked.filter((id) => shown.includes(id));
  const allChosen = shown.length > 0 && chosen.length === shown.length;

  return (
    <>
      <PageHeader
        title={L(mod.labelPlural)}
        subtitle={L(mod.description)}
        actions={
          <>
            <ViewsMenu
              mod={mod}
              params={params}
              apply={(p) => {
                setSearchText(p.get('search') || '');
                setParams(p, { replace: true });
              }}
            />
            {mod.key === 'vulnerabilities' && <VulnerabilityActions onCreate={(d) => setCreating(d)} />}
            {mod.key === 'evidence' && (
              <Link to="/evidence-reuse">
                <Button icon={<Layers className="size-4" />}>{t('Reuse')}</Button>
              </Link>
            )}
            <ColumnsButton mod={mod} keys={picker.keys} set={picker.set} />
            {mod.key !== 'vulnerabilities' && (can(me, `${mod.key}.create`) || can(me, `${mod.key}.update`)) && (
              <Button icon={<Upload className="size-4" />} onClick={() => setImporting(true)}>
                {t('Import')}
              </Button>
            )}
            <a
              href={`/api/records/${mod.key}/export.csv?${new URLSearchParams([...params.entries()].filter(([k]) => k !== 'offset' && k !== 'limit'))}`}
              download
            >
              <Button icon={<Download className="size-4" />}>{t('Export CSV')}</Button>
            </a>
            {can(me, `${mod.key}.create`) && <FromTemplate register={mod.key} />}
            {can(me, `${mod.key}.create`) && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
                {t('New')}
              </Button>
            )}
          </>
        }
      />
      {creating && (
        <CreateRecordModal
          mod={mod}
          initial={typeof creating === 'object' ? creating : undefined}
          onClose={() => setCreating(false)}
        />
      )}
      {mod.key === 'vulnerabilities' && <VulnerabilityOverview />}
      {importing && <ImportModal mod={mod} onClose={() => setImporting(false)} />}
      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <form
            className="relative min-w-48 flex-1"
            onSubmit={(e) => {
              e.preventDefault();
              set('search', searchText.trim() || null);
            }}
          >
            <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-zinc-400" />
            <input
              className="input pl-9"
              placeholder={`${t('Search records…')}`}
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                if (!e.target.value) set('search', null);
              }}
            />
          </form>
          <select
            className="input w-auto"
            aria-label={t('Status')}
            value={params.get('status') || ''}
            onChange={(e) => set('status', e.target.value || null)}
          >
            <option value="">
              {t('Status')}: {t('All')}
            </option>
            {mod.statuses.map((s) => (
              <option key={s.value} value={s.value}>
                {L(s.label)}
              </option>
            ))}
          </select>
          {selectFilters.map((f) => (
            <select
              key={f.key}
              className="input w-auto"
              aria-label={L(f.label)}
              value={params.get(`f.${f.key}`) || ''}
              onChange={(e) => set(`f.${f.key}`, e.target.value || null)}
            >
              <option value="">
                {L(f.label)}: {t('All')}
              </option>
              {f.options!.map((o) => (
                <option key={o.value} value={o.value}>
                  {L(o.label)}
                </option>
              ))}
            </select>
          ))}
          <label className="flex items-center gap-1.5 px-1 text-sm">
            <input
              type="checkbox"
              className="accent-brand-600"
              checked={!!params.get('open')}
              onChange={(e) => set('open', e.target.checked ? '1' : null)}
            />
            {t('Open only')}
          </label>
          <label className="flex items-center gap-1.5 px-1 text-sm">
            <input
              type="checkbox"
              className="accent-brand-600"
              checked={params.get('owner') === 'me'}
              onChange={(e) => set('owner', e.target.checked ? 'me' : null)}
            />
            {t('Mine')}
          </label>
        </div>
        {fieldFilters.filter(([k]) => !selectFilters.some((f) => `f.${f.key}` === k)).length > 0 && (
          <div className="flex flex-wrap gap-2 border-b px-3 py-2">
            {fieldFilters
              .filter(([k]) => !selectFilters.some((f) => `f.${f.key}` === k))
              .map(([k, v]) => {
                const f = mod.fields.find((x) => x.key === k.slice(2));
                return (
                  <button
                    key={k}
                    onClick={() => set(k, null)}
                    className="inline-flex items-center gap-1 rounded-md bg-brand-50 px-2 py-1 text-xs text-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
                  >
                    {f ? L(f.label) : k}: {f ? (optionOf(f, v) ? L(optionOf(f, v)!.label) : v) : v}
                    <X className="size-3" />
                  </button>
                );
              })}
          </div>
        )}
        {chosen.length > 0 && <BulkBar mod={mod} ids={chosen} clear={() => setPicked([])} />}
        {!data ? (
          <Spinner />
        ) : data.items.length === 0 ? (
          <Empty
            title={params.toString() ? t('Nothing matches these filters.') : t('No entries yet')}
            action={
              can(me, `${mod.key}.create`) && !params.toString() ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="primary" onClick={() => setCreating(true)} icon={<Plus className="size-4" />}>
                    {t('New')}
                  </Button>
                  {mod.key === 'obligations' && <StarterObligations />}
                  <FromTemplate register={mod.key} />
                </div>
              ) : undefined
            }
          />
        ) : (
          <div className={cx('overflow-x-auto', isFetching && 'opacity-60')}>
            <table className="w-full">
              <thead className="border-b bg-zinc-50/60 dark:bg-zinc-800/30">
                <tr>
                  {mayBulk && (
                    <th className="th w-8">
                      <input
                        type="checkbox"
                        className="accent-brand-600"
                        aria-label={t('Select all')}
                        checked={allChosen}
                        onChange={() => setPicked(allChosen ? [] : shown)}
                      />
                    </th>
                  )}
                  <Th k="ref">{t('Reference')}</Th>
                  <Th k="title">{t('Title')}</Th>
                  <Th k="status">{t('Status')}</Th>
                  {cols.map((f) => (
                    <Th key={f.key} k={f.key}>
                      {L(f.label)}
                    </Th>
                  ))}
                  <Th k="owner">{t('Owner')}</Th>
                  <Th k="updated_at">{t('Updated')}</Th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.items.map((r) => (
                  <tr key={r.id} className="group hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                    {mayBulk && (
                      <td className="td w-8">
                        <input
                          type="checkbox"
                          className="accent-brand-600"
                          aria-label={`${t('Select')} ${r.ref}`}
                          checked={chosen.includes(r.id)}
                          onChange={(e) =>
                            setPicked(e.target.checked ? [...chosen, r.id] : chosen.filter((x) => x !== r.id))
                          }
                        />
                      </td>
                    )}
                    <td className="td font-mono text-xs whitespace-nowrap text-zinc-500 dark:text-zinc-400">{r.ref}</td>
                    <td className="td max-w-md">
                      <Link
                        to={`/m/${mod.key}/${r.id}`}
                        state={{ list: here }}
                        onClick={leave}
                        className="flex items-center gap-1.5 font-medium group-hover:text-brand-600 dark:group-hover:text-brand-400"
                      >
                        {r.restricted_to && (
                          <Lock className="size-3.5 shrink-0 text-zinc-400" aria-label={t('Restricted')} />
                        )}
                        <span className="line-clamp-1">{r.title}</span>
                      </Link>
                    </td>
                    <td className="td">
                      <StatusBadge mod={mod} status={r.status} />
                    </td>
                    {cols.map((f) => (
                      <td key={f.key} className="td whitespace-nowrap">
                        <FieldValue field={f} value={r.data[f.key]} compact />
                      </td>
                    ))}
                    <td className="td whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                      {r.owner?.name || <span className="text-zinc-400">—</span>}
                    </td>
                    <td className="td whitespace-nowrap text-zinc-500 tabular-nums dark:text-zinc-400">
                      {fmtDate(r.updated_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > 0 && (
          <div className="flex items-center justify-between border-t px-4 py-2.5 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="tabular-nums">
              {offset + 1}–{Math.min(offset + PAGE, data.total)} {t('of')} {data.total} {t('records')}
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={offset === 0}
                onClick={() => {
                  const p = new URLSearchParams(params);
                  p.set('offset', String(Math.max(0, offset - PAGE)));
                  setParams(p);
                }}
              >
                {t('Previous')}
              </Button>
              <Button
                size="sm"
                disabled={offset + PAGE >= data.total}
                onClick={() => {
                  const p = new URLSearchParams(params);
                  p.set('offset', String(offset + PAGE));
                  setParams(p);
                }}
              >
                {t('Next')}
              </Button>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
