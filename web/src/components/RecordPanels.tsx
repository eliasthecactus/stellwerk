import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, type Rec } from '../api';
import type { RiskHistory } from '../../../server/src/shared';
import { t, fmtDate, fmtDateTime } from '../i18n';
import { can, useApp } from '../app-context';
import { Badge, Button, Card, FormRow, Modal, MultiSelect, ask, useToast } from './ui';

/** Who sees the record: everyone who may read the register, or the owner, the creator and chosen groups. */
export function VisibilityRow({ rec, editable, onChange }: { rec: Rec; editable: boolean; onChange: (v: string[] | null) => void }) {
  const { directory } = useApp();
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<string[]>(rec.restricted_to ?? []);
  const names = (rec.restricted_to ?? []).map((g) => directory.groups.find((x) => x.id === g)?.name ?? '?');
  return (
    <div>
      <dt className="label">{t('Visible to')}</dt>
      <dd className="flex items-start justify-between gap-2">
        <span className="flex items-start gap-1.5">
          {rec.restricted_to && <Lock className="mt-0.5 size-3.5 shrink-0 text-amber-600" />}
          {rec.restricted_to ? [t('Owner and creator'), ...names].join(', ') : t('Everyone who may read this register')}
        </span>
        {editable && <button className="shrink-0 text-xs text-brand-600 hover:underline" onClick={() => { setGroups(rec.restricted_to ?? []); setOpen(true); }}>{t('Change')}</button>}
      </dd>
      {open && (
        <Modal title={t('Visible to')} onClose={() => setOpen(false)} footer={
          <>
            {rec.restricted_to && <Button onClick={() => { onChange(null); setOpen(false); }}>{t('Open to everyone')}</Button>}
            <Button variant="primary" onClick={() => { onChange(groups); setOpen(false); }}>{t('Restrict')}</Button>
          </>}>
          <div className="space-y-3 text-sm">
            <p className="text-zinc-600 dark:text-zinc-400">{t('A restricted record is seen by its owner, the person who created it, administrators and the groups chosen here. For everybody else it does not exist: not in lists, the search, links, the gap check, the API or the AI assistant. Figures on the dashboard and in reports still count it.')}</p>
            <FormRow label={t('Groups')} hint={t('No group: only owner, creator and administrators.')}><MultiSelect options={directory.groups} value={groups} onChange={setGroups} /></FormRow>
          </div>
        </Modal>
      )}
    </div>
  );
}

type Acceptance = { id: string; score: number | null; accepted_by_name: string; accepted_at: string; valid_until: string | null; reason: string; revoked_at: string | null; sealValid: boolean; current: boolean };
type AcceptanceView = { appetite: number; score: number | null; above: boolean; accepted: boolean; items: Acceptance[] };

export function RiskAcceptanceCard({ rec }: { rec: Rec }) {
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState('');
  const { data } = useQuery({ queryKey: ['record', 'acceptance', rec.id, rec.updated_at], queryFn: () => api<AcceptanceView>(`/api/risks/${rec.id}/acceptance`) });
  const done = () => { qc.invalidateQueries({ queryKey: ['record'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); qc.invalidateQueries({ queryKey: ['records'] }); };
  const accept = useMutation({ mutationFn: () => api(`/api/risks/${rec.id}/acceptance`, { body: { reason, validUntil: until || null } }), onSuccess: () => { done(); setOpen(false); setReason(''); setUntil(''); }, onError: toast.error });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/api/risks/${rec.id}/acceptance/${id}`, { method: 'DELETE' }), onSuccess: done, onError: toast.error });
  if (!data) return null;
  const may = can(me, 'risks.accept');
  return (
    <Card title={t('Risk acceptance')} pad={false} actions={may && data.score !== null && !data.accepted && <Button size="sm" variant="ghost" icon={<ShieldCheck className="size-3.5" />} onClick={() => setOpen(true)}>{t('Accept risk')}</Button>}>
      <div className="space-y-3 p-5 text-sm">
        <p className="flex items-start gap-2">
          {data.accepted ? <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" /> : data.above ? <ShieldAlert className="mt-0.5 size-4 shrink-0 text-red-500" /> : <ShieldCheck className="mt-0.5 size-4 shrink-0 text-zinc-400" />}
          <span>
            {data.score === null ? t('Not rated yet.') : data.appetite === 0 ? `${t('Score')} ${data.score}. ${t('No risk appetite is set.')}`
              : `${t('Score')} ${data.score}, ${t('risk appetite')} ${data.appetite}: ${data.above ? (data.accepted ? t('above, and formally accepted.') : t('above, and not accepted.')) : t('within the appetite.')}`}
          </span>
        </p>
        {data.items.map((a) => (
          <div key={a.id} className="rounded-lg border p-3">
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              <Badge color={a.current ? 'green' : 'gray'}>{a.revoked_at ? t('revoked') : a.current ? t('in force') : t('no longer in force')}</Badge>
              {!a.sealValid && <Badge color="red">{t('Seal broken')}</Badge>}
              <span className="text-xs text-zinc-500">{a.accepted_by_name} · {fmtDateTime(a.accepted_at)} · {t('Score')} {a.score ?? '—'}{a.valid_until ? ` · ${t('until')} ${fmtDate(a.valid_until)}` : ''}</span>
            </div>
            <p className="whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{a.reason}</p>
            {may && !a.revoked_at && <button className="mt-1 text-xs text-zinc-500 hover:text-red-600 hover:underline" onClick={async () => { if (await ask(t('Revoke this acceptance?'))) revoke.mutate(a.id); }}>{t('Revoke')}</button>}
          </div>
        ))}
      </div>
      {open && (
        <Modal title={`${t('Accept risk')}: ${rec.ref}`} onClose={() => setOpen(false)} footer={<><Button onClick={() => setOpen(false)}>{t('Cancel')}</Button><Button variant="primary" loading={accept.isPending} disabled={reason.trim().length < 10} onClick={() => accept.mutate()}>{t('Accept risk')}</Button></>}>
          <div className="space-y-3 text-sm">
            <p className="text-zinc-600 dark:text-zinc-400">{t('You accept this risk at its current score in your name. The statement is sealed and stays in the history. If the score rises later, the acceptance no longer covers it.')}</p>
            <FormRow label={t('Reason')} required><textarea className="input" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} /></FormRow>
            <FormRow label={t('Valid until')} hint={t('Empty: until revoked.')}><input type="date" className="input" value={until} onChange={(e) => setUntil(e.target.value)} /></FormRow>
          </div>
        </Modal>
      )}
    </Card>
  );
}

export type Deadline = { rule: string; name: string; hours: number; due: string; done_at: string | null; state: 'open' | 'overdue' | 'met' | 'late'; hoursLeft: number };
export const DEADLINE_STATE: Record<Deadline['state'], [string, string]> = { open: ['running', 'amber'], overdue: ['passed', 'red'], met: ['reported in time', 'green'], late: ['reported late', 'orange'] };
export const timeLeft = (h: number) => (h < 0 ? `${t('passed')} ${Math.round(-h)} h` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} d`);

export function DeadlinesCard({ rec, deadlines, editable }: { rec: Rec; deadlines: Deadline[]; editable: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const mark = useMutation({
    mutationFn: (v: { rule: string; done: boolean }) => api(`/api/incidents/${rec.id}/deadlines/${v.rule}`, { method: 'PUT', body: { done: v.done } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['record'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); }, onError: toast.error,
  });
  if (!deadlines.length) return null;
  return (
    <Card title={t('Reporting deadlines')} pad={false}>
      <ul className="divide-y">
        {deadlines.map((d) => (
          <li key={d.rule} className="space-y-1 px-5 py-3 text-sm">
            <div className="flex items-start justify-between gap-2"><span>{d.name}</span><Badge color={DEADLINE_STATE[d.state][1]}>{t(DEADLINE_STATE[d.state][0])}</Badge></div>
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-500">
              <span className="flex items-center gap-1"><Clock className="size-3" />{d.done_at ? `${t('Reported')} ${fmtDateTime(d.done_at)}` : `${t('by')} ${fmtDateTime(d.due)} (${timeLeft(d.hoursLeft)})`}</span>
              {editable && <button className="text-brand-600 hover:underline" disabled={mark.isPending} onClick={() => mark.mutate({ rule: d.rule, done: !d.done_at })}>{d.done_at ? t('Take back') : t('Mark as reported')}</button>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * The course of a risk: inherent and residual score after each change, with the risk appetite as a dashed line.
 * Scores jump when somebody rates anew, so the lines are steps. The list below names every change.
 */
export function RiskHistoryCard({ rec }: { rec: Rec }) {
  const { data } = useQuery({ queryKey: ['record', 'score-history', rec.id, rec.updated_at], queryFn: () => api<RiskHistory>(`/api/risks/${rec.id}/score-history`) });
  if (!data || data.points.length < 2) return null;
  const pts = data.points;
  const W = 720, H = 200, P = { l: 32, r: 16, t: 12, b: 26 };
  const t0 = Date.parse(pts[0].ts), t1 = Math.max(Date.now(), Date.parse(pts.at(-1)!.ts));
  const x = (ms: number) => P.l + ((ms - t0) / Math.max(1, t1 - t0)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - v / 25) * (H - P.t - P.b);
  const steps = (key: 'score' | 'residual') => {
    const out: string[] = [];
    let last: number | null = null;
    for (const p of pts) {
      const v = p[key], px = x(Date.parse(p.ts));
      if (last !== null) out.push(`${px},${y(last)}`);
      if (v === null) { if (out.length) out.push('|'); } else out.push(`${px},${y(v)}`);
      last = v;
    }
    if (last !== null) out.push(`${x(t1)},${y(last)}`);
    // A score that was cleared for a while breaks the line.
    return out.join(' ').split('|').map((s) => s.trim()).filter(Boolean);
  };
  const series = [{ key: 'score' as const, label: t('Inherent'), stroke: 'stroke-brand-500', fill: 'bg-brand-500' }, { key: 'residual' as const, label: t('Residual'), stroke: 'stroke-emerald-500', fill: 'bg-emerald-500' }];
  return (
    <Card title={t('Score over time')}>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
        {series.map((s) => <span key={s.key} className="inline-flex items-center gap-1.5"><span className={`h-0.5 w-4 ${s.fill}`} />{s.label}</span>)}
        {data.appetite > 0 && <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t border-dashed border-zinc-500" />{t('Risk appetite')} {data.appetite}</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${t('Score over time')}: ${pts.length} ${t('values')}`}>
        {[0, 5, 10, 15, 20, 25].map((v) => <g key={v}><line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="stroke-zinc-200 dark:stroke-zinc-800" /><text x={P.l - 8} y={y(v) + 4} textAnchor="end" className="fill-zinc-500 text-[11px] tabular-nums">{v}</text></g>)}
        <text x={P.l} y={H - 6} className="fill-zinc-500 text-[11px]">{fmtDate(pts[0].ts)}</text>
        <text x={W - P.r} y={H - 6} textAnchor="end" className="fill-zinc-500 text-[11px]">{t('Today')}</text>
        {data.appetite > 0 && <line x1={P.l} x2={W - P.r} y1={y(data.appetite)} y2={y(data.appetite)} strokeDasharray="5 4" className="stroke-zinc-500" strokeWidth="1.5" />}
        {series.map((s) => steps(s.key).map((line, i) => <polyline key={`${s.key}${i}`} points={line} fill="none" className={s.stroke} strokeWidth="2" strokeLinejoin="round" />))}
      </svg>
      <table className="mt-3 w-full text-xs">
        <thead><tr className="border-b text-left text-zinc-500"><th className="py-1 font-medium">{t('Date')}</th><th className="py-1 font-medium">{t('Inherent')}</th><th className="py-1 font-medium">{t('Residual')}</th><th className="py-1 font-medium">{t('Changed by')}</th></tr></thead>
        <tbody className="divide-y tabular-nums">
          {[...pts].reverse().slice(0, 12).map((p, i) => <tr key={i}><td className="py-1">{fmtDateTime(p.ts)}</td><td className="py-1">{p.score ?? '—'}</td><td className="py-1">{p.residual ?? '—'}</td><td className="py-1">{p.actor ?? t('Created')}</td></tr>)}
        </tbody>
      </table>
      {pts.length > 12 && <p className="mt-2 text-xs text-zinc-500">{t('The 12 latest changes are listed. The history has all of them.')}</p>}
    </Card>
  );
}
