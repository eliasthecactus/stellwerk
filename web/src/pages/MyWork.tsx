import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { api } from '../api';
import type { DueItem, MyWork as MyWorkData, OwnedRecord, PendingApproval } from '../../../server/src/shared';
import { L, t, fmtDate, fmtDateTime } from '../i18n';
import { useApp } from '../app-context';
import { Badge, Button, Card, Empty, Modal, PageHeader, Spinner, cx, useToast } from '../components/ui';
import { StatusBadge } from '../components/fields';

export function MyWork() {
  const { meta } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ['my-work'], queryFn: () => api<MyWorkData>('/api/my-work') });
  const [deciding, setDecidingState] = useState<{
    approval: PendingApproval;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [comment, setComment] = useState('');
  // A comment belongs to one decision: opening or closing the dialog starts with an empty one.
  const setDeciding = (d: typeof deciding) => {
    setComment('');
    setDecidingState(d);
  };
  const decide = useMutation({
    mutationFn: () =>
      api(`/api/approvals/${deciding!.approval.id}/decide`, { body: { decision: deciding!.decision, comment } }),
    onSuccess: () => {
      setDeciding(null);
      void qc.invalidateQueries();
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  if (!data) return <Spinner />;
  const today = new Date().toISOString().slice(0, 10);
  const toConfirm = (data.acknowledgements ?? []).filter((a) => a.status === 'pending');
  const due: DueItem[] = data.due ?? [];
  const trainings = (data.trainings ?? []).filter((x) => x.status === 'assigned' || x.status === 'overdue');
  const reviews = (data.reviews ?? []).filter((r) => r.pending > 0);
  const nothing =
    !data.approvals.length &&
    !data.tasks.length &&
    !data.owned.length &&
    !toConfirm.length &&
    !trainings.length &&
    !reviews.length;
  // Never a silently shortened list: when there is more than the page shows, it says so.
  const more = (shown: number, total: number | undefined, to?: string) =>
    (total ?? shown) > shown && (
      <p className="border-t px-5 py-2 text-xs text-amber-700 dark:text-amber-400">
        {t('Showing')} {shown} {t('of')} {total}.{' '}
        {to ? (
          <Link className="underline" to={to}>
            {t('Show all')}
          </Link>
        ) : (
          t('Open a register and tick "Mine" to see all of them.')
        )}
      </p>
    );
  const row = (r: OwnedRecord) => (
    <li key={r.id}>
      <Link
        to={`/m/${r.module}/${r.id}`}
        className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
      >
        <span className="w-20 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">{r.ref}</span>
        <span className="flex-1 truncate">{r.title}</span>
        {r.due_date && (
          <span
            className={cx(
              'text-xs tabular-nums',
              r.due_date < today ? 'font-medium text-red-600 dark:text-red-400' : 'text-zinc-500 dark:text-zinc-400',
            )}
          >
            {t('Due')} {fmtDate(r.due_date)}
          </span>
        )}
        <StatusBadge mod={meta.modules.find((m) => m.key === r.module)} status={r.status} />
      </Link>
    </li>
  );
  return (
    <>
      <PageHeader title={t('My work')} />
      {nothing && (
        <Card>
          <Empty title={t('Nothing is waiting for you.')} />
        </Card>
      )}
      <div className="space-y-6">
        {toConfirm.length > 0 && (
          <Card title={`${t('Policies to confirm')} (${toConfirm.length})`} pad={false}>
            <ul className="divide-y">
              {toConfirm.map((a) => (
                <li key={a.id}>
                  <Link
                    to={`/acknowledgements/mine/${a.id}`}
                    className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                  >
                    <span className="flex-1 truncate font-medium">
                      {a.title} <span className="font-normal text-zinc-500 dark:text-zinc-400">v{a.version}</span>
                    </span>
                    {a.due_date && (
                      <span
                        className={cx(
                          'text-xs tabular-nums',
                          a.overdue ? 'font-medium text-red-600 dark:text-red-400' : 'text-zinc-500 dark:text-zinc-400',
                        )}
                      >
                        {t('Due')} {fmtDate(a.due_date)}
                      </span>
                    )}
                    <Button size="sm" variant="primary">
                      {t('Read and confirm')}
                    </Button>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {trainings.length > 0 && (
          <Card title={`${t('My trainings')} (${trainings.length})`} pad={false}>
            <ul className="divide-y">
              {trainings.map((x) => (
                <li key={x.id}>
                  <Link
                    to={`/training-campaigns/mine/${x.id}`}
                    className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                  >
                    {x.ref && (
                      <span className="w-20 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">{x.ref}</span>
                    )}
                    <span className="flex-1 truncate font-medium">{x.title}</span>
                    {x.due && (
                      <span
                        className={cx(
                          'text-xs tabular-nums',
                          x.overdue ? 'font-medium text-red-600 dark:text-red-400' : 'text-zinc-500 dark:text-zinc-400',
                        )}
                      >
                        {t('Due')} {fmtDate(x.due)}
                      </span>
                    )}
                    <Button size="sm" variant="primary">
                      {t('Open')}
                    </Button>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {reviews.length > 0 && (
          <Card title={`${t('Access reviews')} (${reviews.length})`} pad={false}>
            <ul className="divide-y">
              {reviews.map((r) => (
                <li key={r.id}>
                  <Link
                    to={`/access-reviews/${r.id}/review`}
                    className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                  >
                    <span className="flex-1 truncate font-medium">{r.title}</span>
                    <span className="text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                      {r.pending} / {r.total} {t('open')}
                    </span>
                    {r.due_date && (
                      <span
                        className={cx(
                          'text-xs tabular-nums',
                          r.overdue ? 'font-medium text-red-600 dark:text-red-400' : 'text-zinc-500 dark:text-zinc-400',
                        )}
                      >
                        {t('Due')} {fmtDate(r.due_date)}
                      </span>
                    )}
                    <Button size="sm" variant="primary">
                      {t('Review')}
                    </Button>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {data.approvals.length > 0 && (
          <Card title={`${t('Approvals')} (${data.approvals.length})`} pad={false}>
            <ul className="divide-y">
              {data.approvals.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">
                      {a.title}
                      {a.on_behalf_of && (
                        <span className="ml-2">
                          <Badge color="amber">
                            {t('As deputy of')} {a.on_behalf_of}
                          </Badge>
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      {a.record_id && (
                        <Link
                          className="text-brand-600 hover:underline dark:text-brand-400"
                          to={`/m/${a.record_module}/${a.record_id}`}
                        >
                          {a.record_ref} {a.record_title}
                        </Link>
                      )}
                      {a.description && <span> · {a.description}</span>} · {fmtDateTime(a.created_at)}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    icon={<X className="size-3.5" />}
                    onClick={() => setDeciding({ approval: a, decision: 'rejected' })}
                  >
                    {t('Reject')}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Check className="size-3.5" />}
                    onClick={() => setDeciding({ approval: a, decision: 'approved' })}
                  >
                    {t('Approve')}
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {due.length > 0 && (
          <Card title={`${t('Overdue and coming up')} (${due.length})`} pad={false}>
            <ul className="max-h-[28rem] divide-y overflow-y-auto">
              {due.map((d) => {
                const m = meta.modules.find((x) => x.key === d.module);
                return (
                  <li key={d.id + d.field}>
                    <Link
                      to={`/m/${d.module}/${d.id}`}
                      className="flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                    >
                      <span
                        className={cx(
                          'w-24 shrink-0 text-xs tabular-nums',
                          d.overdue ? 'font-medium text-red-600 dark:text-red-400' : 'text-zinc-500 dark:text-zinc-400',
                        )}
                      >
                        {fmtDate(d.date)}
                      </span>
                      <span className="w-20 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">{d.ref}</span>
                      <span className="flex-1 truncate">{d.title}</span>
                      <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400">
                        {L(m?.fields.find((f) => f.key === d.field)?.label)}
                        {d.overdue ? ` · ${t('overdue')}` : ''}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
        {data.tasks.length > 0 && (
          <Card title={`${t('Tasks')} (${data.tasksTotal ?? data.tasks.length})`} pad={false}>
            <ul className="divide-y">{data.tasks.map(row)}</ul>
            {more(data.tasks.length, data.tasksTotal, '/m/tasks?owner=me&open=1')}
          </Card>
        )}
        {data.owned.length > 0 && (
          <Card title={`${t('Records I own')} (${data.ownedTotal ?? data.owned.length})`} pad={false}>
            <ul className="divide-y">{data.owned.map((r) => row({ ...r, due_date: null }))}</ul>
            {more(data.owned.length, data.ownedTotal)}
            <p className="border-t px-5 py-2 text-xs text-zinc-500 dark:text-zinc-400">
              {[...new Set(data.owned.map((r) => r.module))]
                .map((k) => L(meta.modules.find((m) => m.key === k)?.labelPlural))
                .join(' · ')}
            </p>
          </Card>
        )}
      </div>
      {deciding && (
        <Modal
          title={`${t(deciding.decision === 'approved' ? 'Approve' : 'Reject')}: ${deciding.approval.title}`}
          onClose={() => setDeciding(null)}
          footer={
            <>
              <Button onClick={() => setDeciding(null)}>{t('Cancel')}</Button>
              <Button
                variant={deciding.decision === 'approved' ? 'primary' : 'danger'}
                loading={decide.isPending}
                onClick={() => decide.mutate()}
              >
                {t(deciding.decision === 'approved' ? 'Approve' : 'Reject')}
              </Button>
            </>
          }
        >
          <textarea
            className="input"
            rows={3}
            placeholder={t('Optional comment')}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            autoFocus
          />
        </Modal>
      )}
    </>
  );
}
