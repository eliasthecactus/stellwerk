import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Send, Sparkles } from 'lucide-react';
import { api } from '../api';
import { L, t } from '../i18n';
import { useApp } from '../app-context';
import { Button, Card, Empty, Markdown, PageHeader, Spinner, cx, useToast } from '../components/ui';
import { SEVERITY, type Finding } from '../components/RecordExtras';

type Checks = { counts: Record<string, number>; total: number; byModule: { module: string; records: number; findings: number; high: number }[]; items: { record: { id: string; module: string; ref: string; title: string }; findings: Finding[] }[] };

export function Gaps() {
  const { meta } = useApp();
  const [module, setModule] = useState('');
  const [severity, setSeverity] = useState<'high' | 'medium' | 'low'>('medium');
  const { data } = useQuery({ queryKey: ['checks'], queryFn: () => api<Checks>('/api/checks') });
  if (!data) return <Spinner />;
  const rank = { high: 0, medium: 1, low: 2 };
  const items = data.items.filter((i) => !module || i.record.module === module).map((i) => ({ ...i, findings: i.findings.filter((f) => rank[f.severity] <= rank[severity]) })).filter((i) => i.findings.length);
  const name = (k: string) => L(meta.modules.find((m) => m.key === k)?.labelPlural) || k;
  return (
    <>
      <PageHeader title={t('Gaps')} subtitle={t('What an auditor would ask about: found by fixed rules across the registers you may read.')} />
      <div className="mb-6 grid grid-cols-3 gap-3">
        {(['high', 'medium', 'low'] as const).map((s) => { const S = SEVERITY[s]; return (
          <button key={s} onClick={() => setSeverity(s)} className={cx('card p-4 text-left transition', severity === s && 'border-brand-400 ring-2 ring-brand-500/20')}>
            <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-500"><S.icon className={cx('size-4', S.tone)} />{t(S.label)}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{data.counts[s]}</div>
          </button>); })}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select className="input w-auto" value={module} onChange={(e) => setModule(e.target.value)} aria-label={t('Register')}>
          <option value="">{t('All registers')}</option>
          {data.byModule.map((m) => <option key={m.module} value={m.module}>{name(m.module)} ({m.findings})</option>)}
        </select>
        <span className="text-xs text-zinc-500">{t(severity === 'high' ? 'Showing serious gaps' : severity === 'medium' ? 'Showing serious and medium gaps' : 'Showing all gaps')} · {items.length} {t('records')}</span>
      </div>
      <Card pad={false}>
        {items.length === 0 ? <div className="flex flex-col items-center gap-2 p-10 text-sm text-zinc-500"><CheckCircle2 className="size-6 text-emerald-500" />{t('The checks found nothing.')}</div> : (
          <ul className="divide-y">
            {items.slice(0, 300).map((i) => (
              <li key={i.record.id}>
                <Link to={`/m/${i.record.module}/${i.record.id}`} className="block px-5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                  <div className="flex items-center gap-2 text-sm"><span className="w-20 shrink-0 font-mono text-xs text-zinc-500">{i.record.ref}</span><span className="min-w-0 flex-1 truncate font-medium">{i.record.title}</span><span className="text-xs text-zinc-400">{name(i.record.module)}</span></div>
                  <ul className="mt-1.5 space-y-1 pl-22">
                    {i.findings.map((f) => { const S = SEVERITY[f.severity]; return <li key={f.code} className="flex items-start gap-2 text-sm text-zinc-600 dark:text-zinc-400"><S.icon className={cx('mt-0.5 size-3.5 shrink-0', S.tone)} aria-label={t(S.label)} />{L(f.message)}</li>; })}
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

type Turn = { role: 'user' | 'assistant'; text: string };
const EXAMPLES = ['Which high risks have no control that is proven by evidence?', 'Where are we furthest below target in the IKT-Minimalstandard?', 'Which suppliers are critical and when were they last assessed?', 'Summarise the incidents of the last three months.'];

/** Makes record references in an answer clickable through the search. */
function Answer({ text }: { text: string }) {
  const { meta } = useApp();
  const prefixes = meta.modules.map((m) => m.prefix).join('|');
  const linked = text.replace(new RegExp(`\\b((?:${prefixes})-\\d{3,})\\b`, 'g'), (ref) => `[${ref}](${window.location.origin}/r/${ref})`);
  return <Markdown text={linked} />;
}

export function Ask() {
  const toast = useToast();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const integrations = useQuery({ queryKey: ['integrations'], queryFn: () => api<any>('/api/integrations') });
  const ask = useMutation({
    mutationFn: (question: string) => api<{ answer: string }>('/api/ai/ask', { body: { question, history: turns } }),
    onSuccess: (r) => setTurns((x) => [...x, { role: 'assistant', text: r.answer }]),
    onError: (e) => { setTurns((x) => x.slice(0, -1)); toast.error(e); },
  });
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [turns, ask.isPending]);
  const send = (question: string) => { const text = question.trim(); if (!text || ask.isPending) return; setTurns((x) => [...x, { role: 'user', text }]); setQ(''); ask.mutate(text); };
  if (!integrations.data) return <Spinner />;
  if (!integrations.data.ai.context) return <><PageHeader title={t('Ask the ISMS')} /><Card><Empty title={t('No AI connection is set up')} hint={t('An administrator can connect a model under Settings, AI assistant. Sending records to the provider must be switched on there.')} /></Card></>;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={t('Ask the ISMS')} subtitle={t('Answers come from the records, frameworks, KPIs and gaps you may read. Check the records they name before you rely on them.')}
        actions={turns.length > 0 && <Button onClick={() => setTurns([])}>{t('New conversation')}</Button>} />
      <div className="space-y-4">
        {turns.length === 0 && (
          <Card title={t('Try one of these')} pad={false}>
            <ul className="divide-y">{EXAMPLES.map((e) => <li key={e}><button className="w-full px-5 py-3 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => send(t(e))}>{t(e)}</button></li>)}</ul>
          </Card>
        )}
        {turns.map((turn, i) => turn.role === 'user'
          ? <div key={i} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-sm whitespace-pre-wrap text-white">{turn.text}</div>
          : <div key={i} className="card px-5 py-4"><div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-brand-700 dark:text-brand-300"><Sparkles className="size-3.5" />{t('AI answer')}</div><Answer text={turn.text} /></div>)}
        {ask.isPending && <div className="card flex items-center gap-2 px-5 py-4 text-sm text-zinc-500"><Sparkles className="size-4 animate-pulse text-brand-500" />{t('Reading the ISMS…')}</div>}
        <div ref={end} />
      </div>
      <form className="sticky bottom-4 mt-6 flex gap-2" onSubmit={(e) => { e.preventDefault(); send(q); }}>
        <input className="input shadow-lg" autoFocus placeholder={t('Ask a question about your ISMS…')} value={q} onChange={(e) => setQ(e.target.value)} maxLength={2000} />
        <Button variant="primary" type="submit" icon={<Send className="size-4" />} loading={ask.isPending} disabled={!q.trim()}>{t('Ask')}</Button>
      </form>
    </div>
  );
}
