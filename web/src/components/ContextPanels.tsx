import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenCheck, CopyPlus, Download, ShieldCheck, ShieldX } from 'lucide-react';
import { api, type Rec } from '../api';
import { L, t, fmtDate, fmtDateTime } from '../i18n';
import { can, useApp } from '../app-context';
import { Badge, Button, Card, FormRow, Modal, useToast } from './ui';

type Brief = { id: string; module: string; ref: string; title: string; status: string };
type Decision = {
  id: string;
  kind: string;
  outcome: string;
  reason: string;
  decided_by_name: string;
  decided_at: string;
  valid_until: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  sealValid: boolean;
};
type ApprovalState = {
  status: string;
  exempts: Brief[];
  hidden: number;
  risks: Brief[];
  decisions: Decision[];
  can: { decide: boolean; renew: boolean };
  blocked: 'permission' | 'four_eyes' | null;
};

const refresh = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ['record'] });
  void qc.invalidateQueries({ queryKey: ['records'] });
  void qc.invalidateQueries({ queryKey: ['checks'] });
};

/** On an exception: what it exempts, who decided what (sealed), and the approve, reject and renew actions. */
export function ExceptionApprovalCard({ rec }: { rec: Rec }) {
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const [deciding, setDeciding] = useState<'approved' | 'rejected' | null>(null);
  const [reason, setReason] = useState('');
  const { data } = useQuery({
    queryKey: ['record', 'exception-approval', rec.id, rec.updated_at],
    queryFn: () => api<ApprovalState>(`/api/exceptions/${rec.id}/approval`),
  });
  const decide = useMutation({
    mutationFn: () => api(`/api/exceptions/${rec.id}/decision`, { body: { outcome: deciding, reason } }),
    onSuccess: () => {
      refresh(qc);
      setDeciding(null);
      setReason('');
      toast.ok(deciding === 'approved' ? t('Exception approved') : t('Exception rejected'));
    },
    onError: toast.error,
  });
  const renew = useMutation({
    mutationFn: () => api<Rec>(`/api/exceptions/${rec.id}/renew`, { body: {} }),
    onSuccess: (r) => {
      refresh(qc);
      void nav(`/m/exceptions/${r.id}`);
    },
    onError: toast.error,
  });
  if (!data) return null;
  const until = rec.data.valid_until as string | undefined;
  return (
    <Card
      title={t('Approval')}
      pad={false}
      actions={
        data.can.renew &&
        can(me, 'exceptions.create') && (
          <Button
            size="sm"
            variant="ghost"
            icon={<CopyPlus className="size-3.5" />}
            loading={renew.isPending}
            onClick={() => renew.mutate()}
          >
            {t('Renew')}
          </Button>
        )
      }
    >
      <div className="space-y-3 p-5 text-sm">
        {data.hidden > 0 && (
          <p className="text-zinc-500 dark:text-zinc-400">
            {t('It also exempts records you may not see:')} {data.hidden}
          </p>
        )}
        {data.exempts.length === 0 && !data.hidden ? (
          <p className="text-amber-700 dark:text-amber-400">
            {t(
              'Link the policies or controls this exception deviates from, with the relation "exempts". Until then it cannot be approved.',
            )}
          </p>
        ) : (
          <div>
            <div className="label mb-1">{t('Deviates from')}</div>
            <ul className="space-y-0.5">
              {data.exempts.map((x) => (
                <li key={x.id}>
                  <Link className="hover:text-brand-600" to={`/m/${x.module}/${x.id}`}>
                    <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{x.ref}</span> {x.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        {rec.status === 'requested' &&
          (data.can.decide ? (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                icon={<ShieldCheck className="size-3.5" />}
                disabled={!data.exempts.length && !data.hidden}
                onClick={() => setDeciding('approved')}
              >
                {t('Approve')}
              </Button>
              <Button size="sm" icon={<ShieldX className="size-3.5" />} onClick={() => setDeciding('rejected')}>
                {t('Reject')}
              </Button>
            </div>
          ) : (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {data.blocked === 'four_eyes'
                ? t('Somebody other than the requester and the owner decides on this exception.')
                : t('Waiting for a decision by somebody who may approve exceptions.')}
            </p>
          ))}
        {data.decisions.map((d) => (
          <div key={d.id} className="rounded-lg border p-3">
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              <Badge color={d.outcome === 'approved' ? (d.revoked_at ? 'gray' : 'green') : 'red'}>
                {d.outcome === 'approved' ? t('approved') : t('rejected')}
              </Badge>
              {d.revoked_at && <Badge color="gray">{t('no longer in force')}</Badge>}
              {!d.sealValid && <Badge color="red">{t('Seal broken')}</Badge>}
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {d.decided_by_name} · {fmtDateTime(d.decided_at)}
                {d.valid_until ? ` · ${t('until')} ${fmtDate(d.valid_until)}` : ''}
              </span>
            </div>
            {d.reason && <p className="whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{d.reason}</p>}
            {d.revoked_at && (
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {t('Ended')} {fmtDateTime(d.revoked_at)}
                {d.revoked_by ? ` · ${d.revoked_by}` : ''}
              </p>
            )}
          </div>
        ))}
      </div>
      {deciding && (
        <Modal
          title={`${deciding === 'approved' ? t('Approve exception') : t('Reject exception')}: ${rec.ref}`}
          onClose={() => setDeciding(null)}
          footer={
            <>
              <Button onClick={() => setDeciding(null)}>{t('Cancel')}</Button>
              <Button
                variant="primary"
                loading={decide.isPending}
                disabled={deciding === 'rejected' && reason.trim().length < 5}
                onClick={() => decide.mutate()}
              >
                {deciding === 'approved' ? t('Approve') : t('Reject')}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm">
            <p className="text-zinc-600 dark:text-zinc-400">
              {deciding === 'approved'
                ? `${t('You approve this exception in your name')}${until ? ` ${t('until')} ${fmtDate(until)}` : ''}. ${t('What it says, what it exempts and the linked risks are sealed with your decision. If any of it changes, the exception goes back for a new decision.')}`
                : t('The exception is rejected in your name. Say why, so the requester knows what to change.')}
            </p>
            <FormRow label={t('Reason')} required={deciding === 'rejected'}>
              <textarea className="input" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormRow>
          </div>
        </Modal>
      )}
    </Card>
  );
}

type ExceptionBrief = {
  id: string;
  ref: string;
  title: string;
  status: string;
  valid_until: string | null;
  current: boolean;
};

/** On a policy or control: the exceptions that deviate from it. */
export function ExceptionsForCard({ rec }: { rec: Rec }) {
  const { me, meta } = useApp();
  const may = can(me, 'exceptions.read');
  const { data } = useQuery({
    queryKey: ['record', 'exceptions-for', rec.id, rec.updated_at],
    queryFn: () => api<ExceptionBrief[]>(`/api/records/${rec.module}/${rec.id}/exceptions`),
    enabled: may,
  });
  if (!may || !data?.length) return null;
  const mod = meta.modules.find((m) => m.key === 'exceptions');
  const label = (s: string) => L(mod?.statuses.find((x) => x.value === s)?.label) || s;
  return (
    <Card title={t('Exceptions')} pad={false}>
      <ul className="divide-y">
        {data.map((x) => (
          <li key={x.id} className="px-5 py-2.5 text-sm">
            <Link to={`/m/exceptions/${x.id}`} className="block hover:text-brand-600">
              <div className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                <span className="font-mono">{x.ref}</span>
                {x.valid_until && (
                  <span>
                    · {t('until')} {fmtDate(x.valid_until)}
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate">{x.title}</span>
                <Badge color={x.current ? 'amber' : 'gray'}>{x.current ? t('in force') : label(x.status)}</Badge>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

type Coverage = {
  id: string;
  key: string;
  name: string;
  max: number;
  applicable: number;
  assessed: number;
  average: number | null;
  target: number | null;
  belowTarget: number;
  coverage: Record<string, number>;
};

/** On an obligation that names a framework: how far its requirements are rated, with a link to the framework. */
export function ObligationCoverageCard({ rec }: { rec: Rec }) {
  const { me } = useApp();
  const key = rec.data.framework_key as string | undefined;
  const may = can(me, 'frameworks.read') || can(me, 'frameworks.manage');
  const { data } = useQuery({
    queryKey: ['record', 'obligation-coverage', rec.id, rec.updated_at],
    queryFn: () => api<Coverage | null>(`/api/obligations/${rec.id}/coverage`),
    enabled: !!key && may,
  });
  if (!key || !may || !data) return null;
  return (
    <Card
      title={t('Framework')}
      actions={
        <Link className="text-xs text-brand-600 hover:underline dark:text-brand-400" to={`/frameworks/${data.key}`}>
          {t('Open')}
        </Link>
      }
    >
      <div className="space-y-1.5 text-sm">
        <div className="flex items-center gap-1.5 font-medium">
          <BookOpenCheck className="size-4 text-zinc-400" />
          {data.name}
        </div>
        <p className="text-zinc-600 dark:text-zinc-400">
          {`${data.assessed} ${t('of')} ${data.applicable} ${t('requirements rated')}`}
          {data.average !== null ? `, ${t('average')} ${data.average} ${t('of')} ${data.max}` : ''}
          {data.belowTarget ? `, ${data.belowTarget} ${t('below target')}` : ''}.
        </p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">{`${data.coverage.proven ?? 0} ${t('proven by evidence')}, ${data.coverage.none ?? 0} ${t('without a control')}`}</p>
      </div>
    </Card>
  );
}

/** In the empty obligations register: offers the starter list of Swiss and EU obligations. */
export function StarterObligations() {
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ['obligations-starter'],
    queryFn: () =>
      api<{ checked: string; items: { title: string; reference: string; jurisdiction: string; summary: string }[] }>(
        '/api/obligations/starter',
      ),
    enabled: open,
  });
  const add = useMutation({
    mutationFn: () => api<{ added: number }>('/api/obligations/starter', { body: {} }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['records'] });
      void qc.invalidateQueries({ queryKey: ['checks'] });
      setOpen(false);
      toast.ok(`${r.added} ${t('obligations added')}`);
    },
    onError: toast.error,
  });
  if (!can(me, 'obligations.create')) return null;
  return (
    <>
      <Button icon={<Download className="size-4" />} onClick={() => setOpen(true)}>
        {t('Start with the Swiss list')}
      </Button>
      {open && (
        <Modal
          title={t('Starter list of obligations')}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>{t('Cancel')}</Button>
              <Button variant="primary" loading={add.isPending} disabled={!data} onClick={() => add.mutate()}>
                {t('Add all')}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-left text-sm">
            <p className="text-zinc-600 dark:text-zinc-400">
              {t(
                'Laws most organisations in Switzerland have to look at. They are added as "identified": decide for each whether it applies and how well you comply. The summaries are ours; the binding text is the one in the official collection.',
              )}
              {data ? ` ${t('List last checked')} ${fmtDate(data.checked)}.` : ''}
            </p>
            <ul className="divide-y rounded-lg border">
              {data?.items.map((i) => (
                <li key={i.title} className="px-3 py-2">
                  <div className="font-medium">{i.title}</div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    {i.jurisdiction} · {i.reference}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </Modal>
      )}
    </>
  );
}
