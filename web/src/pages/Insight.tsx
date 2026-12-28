import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, CheckCircle2, Copy, PencilLine, Plus, Send, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import type { Integrations } from '../components/AiAssist';
import { L, t } from '../i18n';
import { askKey, useApp } from '../app-context';
import { Badge, Button, Card, Empty, Markdown, PageHeader, Spinner, Toggle, cx, useToast } from '../components/ui';
import { SEVERITY, type Finding } from '../components/RecordExtras';

type Checks = {
  counts: Record<string, number>;
  total: number;
  byModule: { module: string; records: number; findings: number; high: number }[];
  items: { record: { id: string; module: string; ref: string; title: string }; findings: Finding[] }[];
  system?: Finding[];
};

export function Gaps() {
  const { meta } = useApp();
  const [module, setModule] = useState('');
  const [severity, setSeverity] = useState<'high' | 'medium' | 'low'>('medium');
  const { data } = useQuery({ queryKey: ['checks'], queryFn: () => api<Checks>('/api/checks') });
  if (!data) return <Spinner />;
  const rank = { high: 0, medium: 1, low: 2 };
  const items = data.items
    .filter((i) => !module || i.record.module === module)
    .map((i) => ({ ...i, findings: i.findings.filter((f) => rank[f.severity] <= rank[severity]) }))
    .filter((i) => i.findings.length);
  const name = (k: string) => L(meta.modules.find((m) => m.key === k)?.labelPlural) || k;
  const system = module ? [] : (data.system ?? []).filter((f) => rank[f.severity] <= rank[severity]);
  return (
    <>
      <PageHeader
        title={t('Gaps')}
        subtitle={t('What an auditor would ask about: found by fixed rules across the registers you may read.')}
      />
      <div className="mb-6 grid grid-cols-3 gap-3">
        {(['high', 'medium', 'low'] as const).map((s) => {
          const S = SEVERITY[s];
          return (
            <button
              key={s}
              onClick={() => setSeverity(s)}
              className={cx(
                'card p-4 text-left transition',
                severity === s && 'border-brand-400 ring-2 ring-brand-500/20',
              )}
            >
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                <S.icon className={cx('size-4', S.tone)} />
                {t(S.label)}
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{data.counts[s]}</div>
            </button>
          );
        })}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select
          className="input w-auto"
          value={module}
          onChange={(e) => setModule(e.target.value)}
          aria-label={t('Register')}
        >
          <option value="">{t('All registers')}</option>
          {data.byModule.map((m) => (
            <option key={m.module} value={m.module}>
              {name(m.module)} ({m.findings})
            </option>
          ))}
        </select>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          {t(
            severity === 'high'
              ? 'Showing serious gaps'
              : severity === 'medium'
                ? 'Showing serious and medium gaps'
                : 'Showing all gaps',
          )}{' '}
          · {items.length} {t('records')}
        </span>
      </div>
      {system.length > 0 && (
        <Card title={t('The ISMS as a whole')} pad={false} className="mb-4">
          <ul className="space-y-1.5 px-5 py-3">
            {system.map((f) => {
              const S = SEVERITY[f.severity];
              return (
                <li key={f.code} className="flex items-start gap-2 text-sm text-zinc-600 dark:text-zinc-400">
                  <S.icon className={cx('mt-0.5 size-3.5 shrink-0', S.tone)} aria-label={t(S.label)} />
                  {L(f.message)}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <Card pad={false}>
        {items.length === 0 && !system.length ? (
          <div className="flex flex-col items-center gap-2 p-10 text-sm text-zinc-500 dark:text-zinc-400">
            <CheckCircle2 className="size-6 text-emerald-500" />
            {t('The checks found nothing.')}
          </div>
        ) : (
          <ul className="divide-y">
            {items.slice(0, 300).map((i) => (
              <li key={i.record.id}>
                <Link
                  to={`/m/${i.record.module}/${i.record.id}`}
                  className="block px-5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                >
                  <div className="flex items-center gap-2 text-sm">
                    <span className="w-20 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                      {i.record.ref}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{i.record.title}</span>
                    <span className="text-xs text-zinc-500 dark:text-zinc-400">{name(i.record.module)}</span>
                  </div>
                  <ul className="mt-1.5 space-y-1 pl-22">
                    {i.findings.map((f) => {
                      const S = SEVERITY[f.severity];
                      return (
                        <li key={f.code} className="flex items-start gap-2 text-sm text-zinc-600 dark:text-zinc-400">
                          <S.icon className={cx('mt-0.5 size-3.5 shrink-0', S.tone)} aria-label={t(S.label)} />
                          {L(f.message)}
                        </li>
                      );
                    })}
                  </ul>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

type Proposal = {
  id: string;
  tool: string;
  title: string;
  module: string | null;
  target: { ref: string; title: string; url: string } | null;
  fields: { label: string; value: string }[];
  state?: 'applying' | 'applied' | 'discarded' | 'failed';
  error?: string;
  result?: { ref: string | null; url: string | null };
};
type Turn = { role: 'user' | 'assistant'; text: string; proposals?: Proposal[] };
const EXAMPLES = [
  'Which high risks have no control that is proven by evidence?',
  'Where are we furthest below target in the IKT-Minimalstandard?',
  'Which suppliers are critical and when were they last assessed?',
  'Summarise the incidents of the last three months.',
];

/** Makes record references in an answer clickable through the search. */
function Answer({ text }: { text: string }) {
  const { meta } = useApp();
  const prefixes = meta.modules.map((m) => m.prefix).join('|');
  const linked = text.replace(
    new RegExp(`\\b((?:${prefixes})-\\d{3,})\\b`, 'g'),
    (ref) => `[${ref}](${window.location.origin}/r/${ref})`,
  );
  return <Markdown text={linked} />;
}

const GENERIC: Record<string, string> = {
  module: 'Register',
  title: 'Title',
  status: 'Status',
  owner_email: 'Owner',
  body: 'Comment',
  relation: 'Relation',
  to: 'With',
};

function ProposalCard({ p, onApply, onDiscard }: { p: Proposal; onApply: () => void; onDiscard: () => void }) {
  const { meta } = useApp();
  const mod = meta.modules.find((m) => m.key === p.module);
  // Field keys and option values become the labels people see in the register.
  const label = (k: string) => {
    const f = mod?.fields.find((x) => x.key === k);
    return f ? L(f.label) : t(GENERIC[k] ?? k);
  };
  const value = (k: string, v: string) => {
    if (k === 'module') {
      const m = meta.modules.find((x) => x.key === v);
      return m ? L(m.labelPlural) : v;
    }
    if (k === 'status') {
      const o = mod?.statuses.find((x) => x.value === v);
      return o ? L(o.label) : v;
    }
    const o = mod?.fields.find((x) => x.key === k)?.options?.find((x) => String(x.value) === v);
    return o ? L(o.label) : v;
  };
  const done = p.state === 'applied' || p.state === 'discarded';
  return (
    <div
      className={cx(
        'rounded-xl border p-4',
        p.state === 'applied'
          ? 'border-emerald-300 bg-emerald-50/60 dark:border-emerald-500/40 dark:bg-emerald-500/10'
          : p.state === 'discarded'
            ? 'opacity-60'
            : 'border-brand-200 bg-brand-50/40 dark:border-brand-500/30 dark:bg-brand-500/5',
      )}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <PencilLine className="size-4 text-brand-600 dark:text-brand-400" />
        <span className="font-medium">{t(p.title)}</span>
        {p.target && (
          <Link to={p.target.url} className="text-brand-700 hover:underline dark:text-brand-300">
            {p.target.ref} {p.target.title}
          </Link>
        )}
        {p.state === 'applied' && <Badge color="green">{t('Applied')}</Badge>}
        {p.state === 'discarded' && <Badge>{t('Discarded')}</Badge>}
      </div>
      {p.fields.length > 0 && (
        <dl className="mt-2 grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-3 gap-y-1 text-sm">
          {p.fields.map((f, i) => (
            <div key={i} className="contents">
              <dt className="text-zinc-500 dark:text-zinc-400">{label(f.label)}</dt>
              <dd className="break-words whitespace-pre-wrap">{value(f.label, f.value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {p.state === 'failed' && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{p.error}</p>}
      {p.state === 'applied' && p.result?.url && (
        <p className="mt-2 text-sm">
          <Link to={p.result.url} className="text-brand-700 hover:underline dark:text-brand-300">
            {t('Show')} {p.result.ref ?? ''}
          </Link>
        </p>
      )}
      {!done && (
        <div className="mt-3 flex gap-2">
          <Button
            size="sm"
            variant="primary"
            icon={<Check className="size-4" />}
            loading={p.state === 'applying'}
            onClick={onApply}
          >
            {t('Apply')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<X className="size-4" />}
            disabled={p.state === 'applying'}
            onClick={onDiscard}
          >
            {t('Discard')}
          </Button>
        </div>
      )}
    </div>
  );
}

type Saved = { turns: Turn[]; allowChanges: boolean };
/** The conversation survives a look at a record the answer names: it is kept for this browser tab, under the person it belongs to. */
function saved(store: string): Saved {
  try {
    const v = JSON.parse(sessionStorage.getItem(store) || 'null');
    if (v && Array.isArray(v.turns))
      return {
        turns: v.turns.map((t: Turn) => ({
          ...t,
          proposals: t.proposals?.map((p) => (p.state === 'applying' ? { ...p, state: undefined } : p)),
        })),
        allowChanges: !!v.allowChanges,
      };
  } catch {
    /* nothing kept */
  }
  return { turns: [], allowChanges: false };
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 dark:text-zinc-400"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {t(done ? 'Copied' : 'Copy')}
    </button>
  );
}

/** While the model works: what it is doing and for how long, since an answer with lookups can take a while. */
function Working({ label }: { label: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="flex items-center gap-3 px-1 text-sm text-zinc-500 dark:text-zinc-400" role="status">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
        <Sparkles className="size-3.5 animate-pulse" />
      </span>
      <span>{label}</span>
      {seconds >= 3 && <span className="text-xs tabular-nums text-zinc-500 dark:text-zinc-400">{seconds} s</span>}
    </div>
  );
}

export function Ask() {
  const toast = useToast();
  const store = askKey(useApp().me.id);
  const [start] = useState(() => saved(store));
  const [turns, setTurns] = useState<Turn[]>(start.turns);
  const [q, setQ] = useState('');
  // Changes are allowed per conversation only: a new conversation starts read-only again.
  const [allowChanges, setAllowChanges] = useState(start.allowChanges);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const integrations = useQuery({ queryKey: ['integrations'], queryFn: () => api<Integrations>('/api/integrations') });
  const ask = useMutation({
    mutationFn: (question: string) =>
      api<{ answer: string; proposals: Proposal[] }>('/api/ai/ask', {
        body: { question, history: turns.map(({ role, text }) => ({ role, text })), allowChanges },
      }),
    onSuccess: (r) =>
      setTurns((x) => [
        ...x,
        { role: 'assistant', text: r.answer, proposals: r.proposals?.length ? r.proposals : undefined },
      ]),
    // The question goes back into the box, so a failed request does not cost the typing.
    onError: (e, question) => {
      setTurns((x) => x.slice(0, -1));
      setQ((now) => now || question);
      toast.error(e);
    },
  });
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, ask.isPending]);
  useEffect(() => {
    try {
      sessionStorage.setItem(store, JSON.stringify({ turns, allowChanges }));
    } catch {
      /* storage full or off */
    }
  }, [turns, allowChanges, store]);
  // The box grows with the text, up to a third of the window.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight / 3))}px`;
  }, [q]);
  const setProposal = (id: string, patch: Partial<Proposal>) =>
    setTurns((x) =>
      x.map((turn) =>
        turn.proposals?.some((p) => p.id === id)
          ? { ...turn, proposals: turn.proposals.map((p) => (p.id === id ? { ...p, ...patch } : p)) }
          : turn,
      ),
    );
  const apply = async (p: Proposal) => {
    setProposal(p.id, { state: 'applying', error: undefined });
    try {
      const r = await api<{ ref: string | null; url: string | null }>('/api/ai/apply', { body: { id: p.id } });
      setProposal(p.id, { state: 'applied', result: r });
    } catch (e) {
      // What went wrong in its own words, where it has any.
      setProposal(p.id, { state: 'failed', error: (e as { message?: string } | null)?.message ?? String(e) });
    }
  };
  const discard = (p: Proposal) => {
    setProposal(p.id, { state: 'discarded' });
    void api('/api/ai/discard', { body: { id: p.id } }).catch(() => undefined);
  };
  const send = (question: string) => {
    const text = question.trim();
    if (!text || ask.isPending) return;
    setTurns((x) => [...x, { role: 'user', text }]);
    setQ('');
    ask.mutate(text);
    box.current?.focus();
  };
  if (!integrations.data) return <Spinner />;
  if (!integrations.data.ai.context)
    return (
      <>
        <PageHeader title={t('Ask the ISMS')} />
        <Card>
          <Empty
            title={t('No AI connection is set up')}
            hint={t(
              'An administrator can connect a model under Settings, AI assistant. Sending records to the provider must be switched on there.',
            )}
          />
        </Card>
      </>
    );
  if (!integrations.data.ai.chat)
    return (
      <>
        <PageHeader title={t('Ask the ISMS')} />
        <Card>
          <Empty
            title={t('You do not have the permission to use the AI chat')}
            hint={t('An administrator can give one of your roles the permission "AI chat: ask the ISMS".')}
          />
        </Card>
      </>
    );
  const max = allowChanges ? 4000 : 2000;
  return (
    <div className="mx-auto flex min-h-[calc(100vh-9rem)] max-w-3xl flex-col">
      <PageHeader
        title={t('Ask the ISMS')}
        subtitle={t(
          'Answers come from the records, frameworks, KPIs and gaps you may read. Check the records they name before you rely on them.',
        )}
        actions={
          turns.length > 0 && (
            <Button
              icon={<Plus className="size-4" />}
              onClick={() => {
                setTurns([]);
                setAllowChanges(false);
                setQ('');
                box.current?.focus();
              }}
            >
              {t('New conversation')}
            </Button>
          )
        }
      />
      <div className="flex-1 space-y-5">
        {turns.length === 0 && !ask.isPending && (
          <div className="flex flex-col items-center px-2 pt-6 pb-2 text-center sm:pt-12">
            <span className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
              <Sparkles className="size-6" />
            </span>
            <h2 className="text-lg font-semibold">{t('What would you like to know?')}</h2>
            <p className="mt-1 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
              {t('Ask in your own words, or start with one of these.')}
            </p>
            <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
              {EXAMPLES.map((e) => (
                <button
                  key={e}
                  className="card px-4 py-3 text-left text-sm transition hover:border-brand-300 hover:shadow-sm dark:hover:border-brand-700"
                  onClick={() => send(t(e))}
                >
                  {t(e)}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((turn, i) =>
          turn.role === 'user' ? (
            <div
              key={i}
              className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-sm break-words whitespace-pre-wrap text-white"
            >
              {turn.text}
            </div>
          ) : (
            <div key={i} className="flex gap-3">
              <span
                className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
                title={t('AI answer')}
              >
                <Sparkles className="size-3.5" aria-label={t('AI answer')} />
              </span>
              <div className="card min-w-0 flex-1 px-5 pt-4 pb-2">
                <Answer text={turn.text} />
                {turn.proposals && (
                  <div className="mt-4 space-y-3">
                    {turn.proposals.map((p) => (
                      <ProposalCard key={p.id} p={p} onApply={() => apply(p)} onDiscard={() => discard(p)} />
                    ))}
                    {turn.proposals.filter((p) => !p.state || p.state === 'failed').length > 1 && (
                      <div className="flex justify-end">
                        <Button
                          size="sm"
                          icon={<Check className="size-4" />}
                          onClick={async () => {
                            for (const p of turn.proposals!.filter((x) => !x.state || x.state === 'failed'))
                              await apply(p);
                          }}
                        >
                          {t('Apply all')}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                <div className="mt-2 -ml-1.5 flex">
                  <CopyButton text={turn.text} />
                </div>
              </div>
            </div>
          ),
        )}
        {ask.isPending && <Working label={t(allowChanges ? 'Looking things up…' : 'Reading the ISMS…')} />}
        <div ref={end} />
      </div>
      <div className="sticky bottom-0 -mx-2 mt-6 bg-gradient-to-t from-zinc-50 from-70% to-transparent px-2 pt-6 pb-4 dark:from-zinc-950">
        <form
          className={cx(
            'rounded-2xl border bg-white shadow-lg transition focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-500/20 dark:bg-zinc-900',
            allowChanges && 'border-amber-300 dark:border-amber-500/50',
          )}
          onSubmit={(e) => {
            e.preventDefault();
            send(q);
          }}
        >
          <textarea
            ref={box}
            rows={1}
            autoFocus
            className="block w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-sm outline-none placeholder:text-zinc-400"
            aria-label={t('Your question')}
            placeholder={t(allowChanges ? 'Ask a question or describe a change…' : 'Ask a question about your ISMS…')}
            value={q}
            maxLength={max}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(q);
              }
            }}
          />
          <div className="flex items-center gap-3 px-3 pt-1 pb-2.5">
            <Toggle
              checked={allowChanges}
              onChange={setAllowChanges}
              label={
                <span
                  className={cx(
                    'text-xs font-medium',
                    allowChanges ? 'text-amber-700 dark:text-amber-300' : 'text-zinc-600 dark:text-zinc-400',
                  )}
                >
                  {t('Allow changes')}
                </span>
              }
            />
            <span className="min-w-0 flex-1 truncate text-xs text-zinc-500 dark:text-zinc-400">
              {q.length > max * 0.9 ? (
                `${q.length} / ${max}`
              ) : (
                <span className="hidden sm:inline">{t('Enter sends, Shift+Enter starts a new line')}</span>
              )}
            </span>
            <Button
              variant="primary"
              size="sm"
              type="submit"
              icon={<Send className="size-4" />}
              loading={ask.isPending}
              disabled={!q.trim()}
            >
              {t('Ask')}
            </Button>
          </div>
        </form>
        <p className="mt-2 px-1 text-center text-xs text-zinc-500 dark:text-zinc-400">
          {allowChanges
            ? t(
                'The assistant may propose new records and changes. Nothing changes until you apply a proposal; it is then done with your permissions and logged.',
              )
            : t('Read only: the assistant answers questions and changes nothing.')}
        </p>
      </div>
    </div>
  );
}
