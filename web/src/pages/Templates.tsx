import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FilePlus2, RefreshCw, Search, Upload } from 'lucide-react';
import { api, type ModuleDef, type Rec } from '../api';
import type {
  LibraryChange,
  TemplateDetail,
  TemplateLanguage,
  TemplateLibrary,
  TemplateSummary,
} from '../../../server/src/shared';
import { L, getLocale, t, fmtDate } from '../i18n';
import { can, useApp } from '../app-context';
import { documentParts } from '../documentText';
import { iconFor } from '../nav';
import { Badge, Button, Card, Empty, Markdown, Modal, PageHeader, Spinner, cx, useToast } from '../components/ui';

/** Each language by its own name, whatever language the page is in. */
const LANGUAGE: Record<TemplateLanguage, string> = { en: 'English', de: 'Deutsch' };

/** What kind of document a template makes, such as "Incident response playbook". */
function useKind() {
  const { meta } = useApp();
  return (s: TemplateSummary) => {
    const mod = meta.modules.find((m) => m.key === s.register);
    const option = Object.entries(s.data)
      .map(([k, v]) => mod?.fields.find((f) => f.key === k)?.options?.find((o) => o.value === v))
      .find(Boolean);
    const kind = s.entries
      ? `${L(mod?.labelPlural)}, ${s.entries.total} ${t('entries')}`
      : L(option?.label ?? mod?.label);
    return { mod, kind };
  };
}

function Used({ records, register }: { records: TemplateSummary['records']; register: string }) {
  if (!records.length) return null;
  return (
    <p className="text-xs text-zinc-500 dark:text-zinc-400">
      {t('Already used for')}{' '}
      {records.slice(0, 3).map((r, i) => (
        <span key={r.id}>
          {i > 0 && ', '}
          <Link className="relative text-brand-600 underline dark:text-brand-400" to={`/m/${register}/${r.id}`}>
            {r.ref}
          </Link>
        </span>
      ))}
      {records.length > 3 && ` +${records.length - 3}`}
    </p>
  );
}

/** The library: playbooks, plans and policies to start from, and sets of entries for other registers. */
export function Templates() {
  const { me, meta } = useApp();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const [renewing, setRenewing] = useState<{ file?: string } | null>(null);
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const kindOf = useKind();
  const register = params.get('register') ?? '',
    topic = params.get('topic') ?? '',
    q = params.get('q') ?? '';
  const set = (key: string, value: string) =>
    setParams(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace: true },
    );
  // The search follows the typing, a moment later.
  useEffect(() => {
    if (text.trim() === q) return;
    const wait = setTimeout(() => set('q', text.trim()), 200);
    return () => clearTimeout(wait);
  });
  const { data, error, isFetching } = useQuery({
    queryKey: ['templates', q, register, topic],
    queryFn: () => api<TemplateLibrary>(`/api/templates?${new URLSearchParams({ q, register, topic })}`),
    placeholderData: keepPreviousData,
  });
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (fileRef.current) fileRef.current.value = '';
    try {
      setRenewing({ file: await file.text() });
    } catch (e) {
      toast.error(e);
    }
  };
  const admin = can(me, 'admin.settings') && data?.renewable;
  const language = getLocale();
  // Without words to search for there is no best match, so the order is the one of the alphabet.
  const shown = q
    ? data?.templates
    : [...(data?.templates ?? [])].sort((a, b) => a.title[language].localeCompare(b.title[language], language));
  // Every register there is a template for. Asked without the filters, or choosing one would take away the others.
  const everything = useQuery({
    queryKey: ['templates', '', '', ''],
    queryFn: () => api<TemplateLibrary>('/api/templates'),
  });
  const registers = meta.modules.filter((m) => everything.data?.templates.some((x) => x.register === m.key));

  return (
    <>
      <PageHeader
        title={t('Templates')}
        subtitle={t(
          'Playbooks, plans and policies to start from, and entries for registers such as the threat catalogue. Everything you take is yours to adapt.',
        )}
        actions={
          admin && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                aria-label={t('Load from a file')}
                onChange={(e) => void readFile(e.target.files?.[0])}
              />
              <Button icon={<Upload className="size-4" />} onClick={() => fileRef.current?.click()}>
                {t('Load from a file')}
              </Button>
              <Button icon={<RefreshCw className="size-4" />} onClick={() => setRenewing({})}>
                {t('Check for new templates')}
              </Button>
            </>
          )
        }
      />
      {renewing && <RenewModal file={renewing.file} onClose={() => setRenewing(null)} />}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-zinc-400" />
          <input
            className="input pl-9"
            type="search"
            aria-label={t('Search templates…')}
            placeholder={t('Search templates…')}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <select
          className="input w-auto"
          aria-label={t('Register')}
          value={register}
          onChange={(e) => set('register', e.target.value)}
        >
          <option value="">
            {t('Register')}: {t('All')}
          </option>
          {registers.map((m) => (
            <option key={m.key} value={m.key}>
              {L(m.labelPlural)}
            </option>
          ))}
        </select>
        <select
          className="input w-auto"
          aria-label={t('Topic')}
          value={topic}
          onChange={(e) => set('topic', e.target.value)}
        >
          <option value="">
            {t('Topic')}: {t('All')}
          </option>
          {Object.entries(data?.topics ?? {}).map(([key, label]) => (
            <option key={key} value={key}>
              {label[language]}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <Empty title={t('Something went wrong')} hint={error.message} />
      ) : !data ? (
        <Spinner />
      ) : !shown?.length ? (
        <Empty
          title={t('No template matches.')}
          hint={t('Try fewer words, or a word from the other language: the search looks at German and English.')}
        />
      ) : (
        <ul className={cx('grid gap-4 md:grid-cols-2 xl:grid-cols-3', isFetching && 'opacity-60')}>
          {shown.map((s) => {
            const { mod, kind } = kindOf(s);
            const Icon = iconFor(mod?.icon ?? 'file-text');
            return (
              <li key={s.id} className="card relative flex flex-col gap-2 p-4 hover:border-brand-500">
                <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <Icon className="size-4 shrink-0" />
                  {kind}
                </div>
                <h2 className="font-semibold">
                  {/* The whole card is the link, and the links inside stay links of their own. */}
                  <Link to={`/templates/${s.id}`} className="after:absolute after:inset-0">
                    {s.title[language]}
                  </Link>
                </h2>
                <p className="flex-1 text-sm text-zinc-600 dark:text-zinc-400">{s.description[language]}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge>{data.topics[s.topic]?.[language] ?? s.topic}</Badge>
                </div>
                <Used records={s.records} register={s.register} />
                {s.entries && s.entries.there > 0 && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {s.entries.there} {t('of')} {s.entries.total} {t('are in the register')}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {data && (
        <p className="mt-6 text-xs text-zinc-500 dark:text-zinc-400">
          {t('Library of')} {fmtDate(data.published)},{' '}
          {data.source === 'release'
            ? t('part of this version.')
            : `${t(data.source === 'file' ? 'loaded from a file on' : 'loaded from GitHub on')} ${fmtDate(data.loadedAt!)}.`}
          {data.leftOut > 0 && ` ${t('Templates that need a newer version')}: ${data.leftOut}.`}{' '}
          {t('A template is a start, not advice: have somebody with the expertise read it before you approve it.')}
        </p>
      )}
    </>
  );
}

/** One template to read, and the button that makes a draft from it. */
export function TemplatePage() {
  const { id } = useParams();
  const { me } = useApp();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const kindOf = useKind();
  const [language, setLanguage] = useState<TemplateLanguage>(getLocale());
  const { data, error } = useQuery({
    queryKey: ['template', id],
    queryFn: () => api<TemplateDetail>(`/api/templates/${id}`),
  });
  const make = useMutation({
    mutationFn: () => api<{ record: Rec; linked: number }>(`/api/templates/${id}/import`, { body: { language } }),
    onSuccess: ({ record, linked }) => {
      void qc.invalidateQueries();
      toast.ok(`${record.ref} ${t('made as a draft')}${linked ? `. ${t('Linked controls')}: ${linked}` : ''}`);
      void nav(`/m/${record.module}/${record.id}`, { state: { fillIn: true } });
    },
    onError: toast.error,
  });
  const back = (
    <Link
      to="/templates"
      className="mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
    >
      <ArrowLeft className="size-4" />
      {t('Templates')}
    </Link>
  );
  if (error)
    return (
      <>
        {back}
        <Empty title={t('This template does not exist.')} />
      </>
    );
  if (!data) return <Spinner />;
  const { mod, kind } = kindOf(data);
  if (!mod) return null;
  if (data.entries) return <SetPage key={data.id} set={data} mod={mod} kind={kind} back={back} />;
  const { facts, parts } = documentParts(mod, { data: { ...data.data, ...data.texts[language] } });
  return (
    <>
      {back}
      <PageHeader
        title={data.title[language]}
        subtitle={`${kind} · ${t('Version')} ${data.version} · ${fmtDate(data.updated)}`}
        actions={
          <>
            <select
              className="input w-auto"
              aria-label={t('Language')}
              value={language}
              onChange={(e) => setLanguage(e.target.value as TemplateLanguage)}
            >
              {(Object.keys(LANGUAGE) as TemplateLanguage[]).map((l) => (
                <option key={l} value={l}>
                  {LANGUAGE[l]}
                </option>
              ))}
            </select>
            {can(me, `${data.register}.create`) && (
              <Button
                variant="primary"
                icon={<FilePlus2 className="size-4" />}
                loading={make.isPending}
                onClick={() => make.mutate()}
              >
                {t('Use this template')}
              </Button>
            )}
          </>
        }
      />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <Card>
          <div className="space-y-5" lang={language}>
            {parts.map((p) => (
              <section key={p.key}>
                {p.label && <h2 className="mb-2 text-sm font-semibold">{p.label}</h2>}
                {p.markdown ? (
                  <Markdown text={p.text} />
                ) : (
                  <p className={cx('text-sm whitespace-pre-line', !p.label && 'font-medium')}>{p.text}</p>
                )}
              </section>
            ))}
          </div>
        </Card>
        <div className="space-y-5">
          <Card title={t('What you get')}>
            <div className="space-y-3 text-sm text-zinc-600 dark:text-zinc-400">
              <p>{data.description[language]}</p>
              <p>
                {t(
                  'A draft that belongs to you. What stands in double brackets is still to be filled in: a document goes to review only when nothing of it is left.',
                )}
              </p>
              <Used records={data.records} register={data.register} />
            </div>
          </Card>
          {(facts.length > 0 || data.controls.length > 0) && (
            <Card title={t('Details')}>
              <dl className="space-y-3 text-sm">
                {facts.map((f) => (
                  <div key={f.key}>
                    <dt className="text-xs text-zinc-500 dark:text-zinc-400">{f.label}</dt>
                    <dd>{f.value}</dd>
                  </div>
                ))}
                {data.controls.length > 0 && (
                  <div>
                    <dt className="text-xs text-zinc-500 dark:text-zinc-400">{t('Linked controls')}</dt>
                    <dd className="mt-1 flex flex-wrap gap-1">
                      {data.controls.map((c) => (
                        <Badge key={c}>{c}</Badge>
                      ))}
                    </dd>
                  </div>
                )}
              </dl>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

/** What an entry says besides its texts, in the words of the register: "Threat, Confidentiality". */
const factsOf = (mod: ModuleDef, data: Record<string, string | number | boolean>) =>
  Object.entries(data).flatMap(([key, v]) => {
    const f = mod.fields.find((x) => x.key === key);
    if (!f || v === false || v === '') return [];
    if (v === true) return [L(f.label)];
    const option = f.options?.find((o) => o.value === v);
    return [option ? L(option.label) : key === 'code' ? String(v) : `${L(f.label)}: ${v}`];
  });

/** A set of entries for a register, such as the elementary threats: choose what you want and add it. */
function SetPage({
  set,
  mod,
  kind,
  back,
}: {
  set: TemplateDetail;
  mod: ModuleDef;
  kind: string;
  back: React.ReactNode;
}) {
  const { me } = useApp();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [language, setLanguage] = useState<TemplateLanguage>(getLocale());
  const missing = set.list.filter((e) => !e.there).map((e) => e.key);
  // All of them to begin with: most people want the catalogue, and take out what does not concern them.
  const [without, setWithout] = useState<string[]>([]);
  const chosen = missing.filter((k) => !without.includes(k));
  const mayAdd = can(me, `${set.register}.create`);
  const add = useMutation({
    mutationFn: () =>
      api<{ created: number; skipped: number }>(`/api/templates/${set.id}/entries`, {
        body: { language, entries: chosen },
      }),
    onSuccess: ({ created }) => {
      void qc.invalidateQueries();
      toast.ok(`${created} ${t('entries added')}`);
      void nav(`/m/${set.register}`);
    },
    onError: toast.error,
  });
  return (
    <>
      {back}
      <PageHeader
        title={set.title[language]}
        subtitle={`${kind} · ${t('Version')} ${set.version} · ${fmtDate(set.updated)}`}
        actions={
          <>
            <select
              className="input w-auto"
              aria-label={t('Language')}
              value={language}
              onChange={(e) => setLanguage(e.target.value as TemplateLanguage)}
            >
              {(Object.keys(LANGUAGE) as TemplateLanguage[]).map((l) => (
                <option key={l} value={l}>
                  {LANGUAGE[l]}
                </option>
              ))}
            </select>
            {mayAdd && missing.length > 0 && (
              <Button
                variant="primary"
                icon={<FilePlus2 className="size-4" />}
                disabled={!chosen.length}
                loading={add.isPending}
                onClick={() => add.mutate()}
              >
                {t('Add to the register')} ({chosen.length})
              </Button>
            )}
          </>
        }
      />
      <p className="mb-4 max-w-3xl text-sm text-zinc-600 dark:text-zinc-400">{set.description[language]}</p>
      <Card pad={false}>
        {mayAdd && missing.length > 0 ? (
          <label className="flex items-center gap-3 border-b px-4 py-3 text-sm font-medium">
            <input
              type="checkbox"
              checked={chosen.length === missing.length}
              ref={(el) => {
                if (el) el.indeterminate = chosen.length > 0 && chosen.length < missing.length;
              }}
              onChange={(e) => setWithout(e.target.checked ? [] : missing)}
            />
            {t('Choose all')}
          </label>
        ) : (
          !missing.length && (
            <p className="border-b px-4 py-3 text-sm text-zinc-600 dark:text-zinc-400">
              {t('All of them are in the register already.')}{' '}
              <Link className="text-brand-600 underline dark:text-brand-400" to={`/m/${set.register}`}>
                {L(mod.labelPlural)}
              </Link>
            </p>
          )
        )}
        <ul className="divide-y" lang={language}>
          {set.list.map((e) => {
            const texts = mod.fields.filter((f) => e.texts[language][f.key]);
            return (
              <li key={e.key} className="flex items-start gap-3 px-4 py-3 text-sm">
                {mayAdd && (
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    aria-label={e.title[language]}
                    disabled={!!e.there}
                    checked={!!e.there || !without.includes(e.key)}
                    onChange={(x) =>
                      setWithout((w) => (x.target.checked ? w.filter((k) => k !== e.key) : [...w, e.key]))
                    }
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{e.title[language]}</p>
                  {texts.map((f) => (
                    <p key={f.key} className="text-zinc-600 dark:text-zinc-400">
                      {texts.length > 1 && <span className="font-medium">{L(f.label)}: </span>}
                      {e.texts[language][f.key]}
                    </p>
                  ))}
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400" lang={getLocale()}>
                    {factsOf(mod, e.data).join(' · ')}
                  </p>
                </div>
                {e.there && (
                  <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400" lang={getLocale()}>
                    {t('There already')}:{' '}
                    <Link
                      className="text-brand-600 underline dark:text-brand-400"
                      to={`/m/${set.register}/${e.there.id}`}
                    >
                      {e.there.ref}
                    </Link>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}

/** Looks for a newer library, or reads one from a file, and shows what it brings before it is taken over. */
function RenewModal({ file, onClose }: { file?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const language = getLocale();
  const look = useMutation({ mutationFn: () => api<LibraryChange>('/api/templates/library', { body: { file } }) });
  const load = useMutation({
    mutationFn: (published: string) =>
      api<LibraryChange>('/api/templates/library', { body: { file, load: true, published } }),
    onSuccess: () => {
      void qc.invalidateQueries();
      toast.ok(t('The new library is loaded.'));
      onClose();
    },
    onError: toast.error,
  });
  const { mutate } = look;
  const online = file === undefined;
  // A file was chosen to be read. GitHub is asked only once the button in here is pressed.
  useEffect(() => {
    if (!online) mutate();
  }, [online, mutate]);
  const found = look.data;
  const list = (title: string, items: { id: string; title: Record<TemplateLanguage, string>; note?: string }[]) =>
    items.length > 0 && (
      <section>
        <h3 className="mb-1 font-medium">
          {title} ({items.length})
        </h3>
        <ul className="divide-y rounded-lg border">
          {items.map((i) => (
            <li key={i.id} className="px-3 py-2">
              {i.title[language]}
              {i.note && <p className="text-xs text-zinc-500 dark:text-zinc-400">{i.note}</p>}
            </li>
          ))}
        </ul>
      </section>
    );
  const nothing = found?.newer && !found.added.length && !found.changed.length && !found.removed.length;
  return (
    <Modal
      title={t(online ? 'Check for new templates' : 'Load from a file')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t(found && !found.newer ? 'Close' : 'Cancel')}</Button>
          {online && !found && (
            <Button variant="primary" loading={look.isPending} onClick={() => look.mutate()}>
              {t('Ask GitHub')}
            </Button>
          )}
          {found?.newer && (
            <Button variant="primary" loading={load.isPending} onClick={() => load.mutate(found.published)}>
              {t('Load the library')}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {online && !found && (
          <p>
            {t(
              'The server fetches the public list of templates from GitHub, now and only now. Nothing about your organisation is sent. You see what is new before anything is loaded.',
            )}
          </p>
        )}
        {look.isPending && <Spinner />}
        {look.error && (
          <p role="alert" className="text-red-600 dark:text-red-400">
            {look.error.message}
          </p>
        )}
        {found && !found.newer && <p>{t('You have the newest library already.')}</p>}
        {found?.newer && (
          <>
            <p>
              {t('Library of')} {fmtDate(found.published)}.{' '}
              {t('Documents you made from a template stay as they are: you decide for each of them later.')}
            </p>
            {nothing && <p>{t('No template is new or changed.')}</p>}
            {list(t('New templates'), found.added)}
            {list(
              t('Newer versions'),
              found.changed.map((c) => ({
                ...c,
                note: `${t('Version')} ${c.from} → ${c.version}${c.changes ? `: ${c.changes[language]}` : ''}`,
              })),
            )}
            {list(t('No longer in the library'), found.removed)}
          </>
        )}
      </div>
    </Modal>
  );
}
