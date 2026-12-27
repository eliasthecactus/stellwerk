import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, FilePlus2, ShieldCheck } from 'lucide-react';
import { api, type Rec } from '../api';
import { L, t, fmtDateTime } from '../i18n';
import { can, useApp } from '../app-context';
import { levelsOf, useRiskMethod } from '../scales';
import { Badge, Button, Card, FormRow, Modal, useToast } from './ui';

type Label = { en: string; de: string };
type Brief = { id: string; module: string; ref: string; title: string; status: string };
type Decision = {
  id: string;
  outcome: string;
  reason: string;
  decided_by_name: string;
  decided_at: string;
  revoked_at: string | null;
  revoked_by: string | null;
  sealValid: boolean;
};
type DpiaState = {
  status: string;
  activities: Brief[];
  risks: (Brief & { score: number | null; residual_score: number | null })[];
  decisions: Decision[];
  changed: string[];
  missing: string[];
  advisor: { name: string; email: string } | null;
  can: { signOff: boolean };
  blocked: 'permission' | null;
};
type ActivityState = {
  needed: 'required' | 'recommended' | 'not_required' | 'not_assessed';
  reasons: Label[];
  dpias: (Brief & { signedAt: string | null; signedBy: string | null; changed: boolean })[];
};
type Source = { id: string; module: string; ref: string; title: string; level: number; via?: string };
type Protection = Record<
  'confidentiality' | 'integrity' | 'availability',
  { set: number | null; derived: number | null; sources: Source[] }
>;

const refresh = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ['record'] });
  void qc.invalidateQueries({ queryKey: ['records'] });
  void qc.invalidateQueries({ queryKey: ['checks'] });
};

/** The label of a field of a register, for lists of field keys the server sends. */
function useFieldLabel(module: string) {
  const { meta } = useApp();
  const mod = meta.modules.find((m) => m.key === module);
  return (key: string) =>
    key === 'processing_activities'
      ? t('a linked processing activity')
      : L(mod?.fields.find((f) => f.key === key)?.label) || key;
}

/** On a DPIA: what it covers, the sealed sign-offs, what changed since, and the sign-off itself. */
export function DpiaSignOffCard({ rec }: { rec: Rec }) {
  const qc = useQueryClient();
  const toast = useToast();
  const label = useFieldLabel('dpias');
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const { data } = useQuery({
    queryKey: ['record', 'dpia-sign-off', rec.id, rec.updated_at],
    queryFn: () => api<DpiaState>(`/api/dpias/${rec.id}/sign-off`),
  });
  const sign = useMutation({
    mutationFn: () => api(`/api/dpias/${rec.id}/sign-off`, { body: { reason } }),
    onSuccess: () => {
      refresh(qc);
      setOpen(false);
      setReason('');
      toast.ok(t('DPIA signed off'));
    },
    onError: toast.error,
  });
  if (!data) return null;
  const high = rec.data.residual_risk === 'high' && rec.data.fdpic_consultation !== 'answered';
  const signedBefore = data.decisions.some((d) => !d.revoked_at);
  return (
    <Card title={t('Sign-off')} pad={false}>
      <div className="space-y-3 p-5 text-sm">
        {data.activities.length > 0 && (
          <div>
            <div className="label mb-1">{t('For the processing activities')}</div>
            <ul className="space-y-0.5">
              {data.activities.map((x) => (
                <li key={x.id}>
                  <Link className="hover:text-brand-600" to={`/m/${x.module}/${x.id}`}>
                    <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{x.ref}</span> {x.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data.risks.length > 0 && (
          <div>
            <div className="label mb-1">{t('Risks to the people concerned')}</div>
            <ul className="space-y-0.5">
              {data.risks.map((x) => (
                <li key={x.id} className="flex items-center gap-1.5">
                  <Link className="min-w-0 flex-1 truncate hover:text-brand-600" to={`/m/risks/${x.id}`}>
                    <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{x.ref}</span> {x.title}
                  </Link>
                  <span className="text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                    {x.residual_score ?? x.score ?? '—'}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data.changed.length > 0 && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-500/10 dark:text-amber-300">
            {t('Changed since the sign-off:')} {data.changed.map(label).join(', ')}.{' '}
            {t('Sign it off again so the sign-off covers the text as it is.')}
          </p>
        )}
        {data.missing.length > 0 && rec.status !== 'closed' && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t('Before the sign-off, fill in:')} {data.missing.map(label).join(', ')}.
          </p>
        )}
        {data.advisor && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t('Data protection advisor')}: {data.advisor.name}
            {data.advisor.email ? ` · ${data.advisor.email}` : ''}
          </p>
        )}
        {data.can.signOff ? (
          <Button size="sm" variant="primary" icon={<ShieldCheck className="size-3.5" />} onClick={() => setOpen(true)}>
            {signedBefore ? t('Sign off again') : t('Sign off')}
          </Button>
        ) : (
          data.blocked === 'permission' &&
          rec.status !== 'closed' && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t('Signed off by somebody with the permission "DPIAs: sign off".')}
            </p>
          )
        )}
        {data.decisions.map((d) => (
          <div key={d.id} className="rounded-lg border p-3">
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              <Badge color={d.revoked_at ? 'gray' : d.outcome === 'consultation' ? 'orange' : 'green'}>
                {d.outcome === 'consultation' ? t('signed off, FDPIC to consult') : t('signed off')}
              </Badge>
              {d.revoked_at && <Badge color="gray">{t('replaced')}</Badge>}
              {!d.sealValid && <Badge color="red">{t('Seal broken')}</Badge>}
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {d.decided_by_name} · {fmtDateTime(d.decided_at)}
              </span>
            </div>
            {d.reason && <p className="whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{d.reason}</p>}
          </div>
        ))}
      </div>
      {open && (
        <Modal
          title={`${t('Sign off DPIA')}: ${rec.ref}`}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>{t('Cancel')}</Button>
              <Button variant="primary" loading={sign.isPending} onClick={() => sign.mutate()}>
                {t('Sign off')}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm">
            <p className="text-zinc-600 dark:text-zinc-400">
              {t(
                'You sign off this DPIA in your name. Its text, the processing activities and the risks with their scores are sealed with your decision; a later change shows up as changed since the sign-off.',
              )}
            </p>
            {high && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-500/10 dark:text-amber-300">
                {t(
                  'The residual risk is high: the DPIA goes to consultation, and the FDPIC must be consulted before the processing starts (DSG Art. 23).',
                )}
              </p>
            )}
            <FormRow label={t('Reason')}>
              <textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormRow>
          </div>
        </Modal>
      )}
    </Card>
  );
}

const NEEDED: Record<ActivityState['needed'], [string, string]> = {
  required: ['red', 'DPIA required'],
  recommended: ['amber', 'DPIA recommended'],
  not_required: ['green', 'No DPIA required'],
  not_assessed: ['gray', 'Not assessed yet'],
};

/** On a processing activity: whether a DPIA is needed, by which rule, and the DPIAs for it. */
export function ProcessingDpiaCard({ rec, editable }: { rec: Rec; editable: boolean }) {
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const { data } = useQuery({
    queryKey: ['record', 'processing-dpia', rec.id, rec.updated_at],
    queryFn: () => api<ActivityState>(`/api/processing_activities/${rec.id}/dpia`),
  });
  const start = useMutation({
    mutationFn: async () => {
      const d = await api<Rec>('/api/records/dpias', {
        body: { title: `${t('DPIA')} ${rec.title}`, status: 'draft', data: {} },
      });
      await api('/api/links', { body: { a: d.id, b: rec.id, relation: 'related' } });
      return d;
    },
    onSuccess: (d) => {
      refresh(qc);
      void nav(`/m/dpias/${d.id}`);
    },
    onError: toast.error,
  });
  if (!data) return null;
  const [color, text] = NEEDED[data.needed];
  const mayStart = editable && can(me, 'dpias.create') && (data.needed === 'required' || data.needed === 'recommended');
  return (
    <Card
      title={t('Impact assessment')}
      actions={
        mayStart && (
          <Button
            size="sm"
            variant="ghost"
            icon={<FilePlus2 className="size-3.5" />}
            loading={start.isPending}
            onClick={() => start.mutate()}
          >
            {t('Start a DPIA')}
          </Button>
        )
      }
    >
      <div className="space-y-3 text-sm">
        <Badge color={color}>{t(text)}</Badge>
        {data.reasons.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5 text-zinc-600 dark:text-zinc-400">
            {data.reasons.map((r, i) => (
              <li key={i}>{L(r)}</li>
            ))}
          </ul>
        )}
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {data.needed === 'not_assessed'
            ? t('Answer the questions in the section "Risk to the people concerned" to see whether a DPIA is needed.')
            : t(
                'A hint after DSG Art. 22 and GDPR Art. 35: large-scale sensitive data, high-risk profiling and large-scale monitoring of public areas need one. You decide in the end.',
              )}
        </p>
        {data.dpias.length > 0 && (
          <ul className="divide-y border-t">
            {data.dpias.map((x) => (
              <li key={x.id} className="py-2">
                <Link to={`/m/dpias/${x.id}`} className="block hover:text-brand-600">
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="font-mono">{x.ref}</span>
                    {x.signedAt
                      ? ` · ${t('signed off')} ${fmtDateTime(x.signedAt)}${x.signedBy ? `, ${x.signedBy}` : ''}`
                      : ` · ${t('not signed off')}`}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate">{x.title}</span>
                    {x.changed && <Badge color="amber">{t('changed since')}</Badge>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

/** On an asset: the protection needs set, the ones derived from what depends on it, and where they come from. */
export function ProtectionNeedsCard({ rec, editable }: { rec: Rec; editable: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { meta } = useApp();
  const risk = useRiskMethod();
  const field = meta.modules.find((m) => m.key === 'assets')?.fields.find((f) => f.key === 'confidentiality');
  const levels = field ? levelsOf(field, risk) : [];
  const { data } = useQuery({
    queryKey: ['record', 'protection', rec.id, rec.updated_at],
    queryFn: () => api<Protection | null>(`/api/assets/${rec.id}/protection`),
  });
  const adopt = useMutation({
    mutationFn: (patch: Record<string, number>) =>
      api(`/api/records/assets/${rec.id}`, { method: 'PATCH', body: { data: patch } }),
    onSuccess: () => {
      refresh(qc);
      toast.ok(t('Derived need taken over'));
    },
    onError: toast.error,
  });
  if (!data || !Object.values(data).some((g) => g.derived !== null)) return null;
  const name = (v: number | null) => (v === null ? '—' : `${v}${levels[v - 1] ? ` ${L(levels[v - 1].label)}` : ''}`);
  const goals: [keyof Protection, string][] = [
    ['confidentiality', t('Confidentiality')],
    ['integrity', t('Integrity')],
    ['availability', t('Availability')],
  ];
  const higher = goals.filter(([k]) => data[k].derived !== null && (data[k].set ?? 0) < data[k].derived!);
  return (
    <Card
      title={t('Derived protection needs')}
      pad={false}
      actions={
        editable &&
        higher.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            icon={<ArrowDownToLine className="size-3.5" />}
            loading={adopt.isPending}
            onClick={() => adopt.mutate(Object.fromEntries(higher.map(([k]) => [k, data[k].derived!])))}
          >
            {t('Take over the derived values')}
          </Button>
        )
      }
    >
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-zinc-500 dark:text-zinc-400">
            <th className="px-5 py-2 font-medium">{t('Goal')}</th>
            <th className="px-2 py-2 font-medium">{t('As set')}</th>
            <th className="px-2 py-2 font-medium">{t('Derived')}</th>
            <th className="px-5 py-2 font-medium">{t('From')}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {goals.map(([k, label]) => {
            const g = data[k];
            const below = g.derived !== null && (g.set ?? 0) < g.derived;
            return (
              <tr key={k} className="align-top">
                <td className="px-5 py-2 font-medium">{label}</td>
                <td className="px-2 py-2 tabular-nums">{name(g.set)}</td>
                <td
                  className={
                    below
                      ? 'px-2 py-2 font-medium text-amber-700 tabular-nums dark:text-amber-400'
                      : 'px-2 py-2 tabular-nums'
                  }
                >
                  {name(g.derived)}
                </td>
                <td className="px-5 py-2 text-xs text-zinc-600 dark:text-zinc-400">
                  {g.sources.map((s, i) => (
                    <div key={i}>
                      {s.id ? (
                        <>
                          <Link className="hover:text-brand-600" to={`/m/${s.module}/${s.id}`}>
                            <span className="font-mono">{s.ref}</span> {s.title}
                          </Link>
                          {s.via && (
                            <span className="text-zinc-500 dark:text-zinc-400">
                              {' '}
                              ({t('from')} {s.via})
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-zinc-500 dark:text-zinc-400">{t('a record you cannot see')}</span>
                      )}
                    </div>
                  ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="border-t px-5 py-3 text-xs text-zinc-500 dark:text-zinc-400">
        {higher.length && !rec.data.protection_note
          ? t(
              'A need set lower than derived needs a reason in the field "Reason for a different need", for example when the load is spread over several systems.',
            )
          : t(
              'Derived: the highest need of the processes, processing activities and assets that depend on this asset (maximum principle). The value set is never overwritten.',
            )}
      </p>
    </Card>
  );
}
