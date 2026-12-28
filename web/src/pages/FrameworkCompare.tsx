import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CopyPlus } from 'lucide-react';
import { api } from '../api';
import type { EditionComparison, EditionRow, EditionSide } from '../../../server/src/shared';
import { L, t } from '../i18n';
import { can, useApp } from '../app-context';
import { Badge, Button, Card, Empty, FormRow, Modal, PageHeader, Spinner, ask, useToast } from '../components/ui';
import type { FrameworkBrief } from './Frameworks';

const STATUS: Record<EditionRow['status'], [string, string]> = {
  same: ['Unchanged', 'gray'],
  changed: ['Reworded', 'amber'],
  added: ['New', 'green'],
  removed: ['Dropped', 'red'],
};

function Rating({ side }: { side: EditionSide | null }) {
  if (!side) return <span className="text-zinc-400">—</span>;
  return (
    <span className="text-xs whitespace-nowrap text-zinc-600 tabular-nums dark:text-zinc-400">
      {!side.applicable
        ? t('Not applicable')
        : side.maturity === null
          ? t('Not rated')
          : `${t('Rating')} ${side.maturity}`}
      {` · ${side.controls} ${side.controls === 1 ? t('control') : t('controls')}`}
    </span>
  );
}

/** Picks the edition to compare a framework with. */
export function CompareButton({ current }: { current: { id: string; key: string } }) {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState('');
  const { data } = useQuery({
    queryKey: ['frameworks'],
    queryFn: () => api<FrameworkBrief[]>('/api/frameworks'),
    enabled: open,
  });
  const others = (data ?? []).filter((f) => f.id !== current.id);
  return (
    <>
      <Button icon={<CopyPlus className="size-4" />} onClick={() => setOpen(true)}>
        {t('Compare editions')}
      </Button>
      {open && (
        <Modal
          title={t('Compare editions')}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>{t('Cancel')}</Button>
              <Button
                variant="primary"
                disabled={!other}
                onClick={() => nav(`/frameworks/${current.key}/compare/${other}`)}
              >
                {t('Compare')}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm">
            <p className="text-zinc-600 dark:text-zinc-400">
              {t(
                'Choose the older edition. The requirements are matched by their code. To move to a new edition, add it as a framework of its own first.',
              )}
            </p>
            <FormRow label={t('Compare with')}>
              <select className="input" value={other} onChange={(e) => setOther(e.target.value)}>
                <option value="">—</option>
                {others.map((f) => (
                  <option key={f.id} value={f.key}>
                    {f.name} {f.version}
                  </option>
                ))}
              </select>
            </FormRow>
          </div>
        </Modal>
      )}
    </>
  );
}

/** Two editions of a framework side by side: what is new, dropped or reworded, and what the new one can take over. */
export function FrameworkCompare() {
  const { key, other } = useParams();
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [show, setShow] = useState<EditionRow['status'] | 'all' | 'carry'>('all');
  const { data, error } = useQuery({
    queryKey: ['framework', key, 'compare', other],
    queryFn: () => api<EditionComparison>(`/api/frameworks/${key}/compare/${other}`),
  });
  const carry = useMutation({
    mutationFn: () =>
      api<{ ratings: number; controls: number }>(`/api/frameworks/${data!.to.id}/carry-over`, {
        body: { from: data!.from.id },
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['framework'] });
      void qc.invalidateQueries({ queryKey: ['frameworks'] });
      toast.ok(`${r.ratings} ${t('ratings and')} ${r.controls} ${t('mappings taken over')}`);
    },
    onError: toast.error,
  });
  if (error)
    return (
      <Empty
        title={t('Page not found')}
        action={
          <Link to="/frameworks">
            <Button>{t('Back')}</Button>
          </Link>
        }
      />
    );
  if (!data) return <Spinner />;
  const name = (f: EditionComparison['to']) => `${f.name} ${f.version}`.trim();
  const rows = data.rows.filter((r) =>
    show === 'all' ? true : show === 'carry' ? r.carry.rating || r.carry.controls > 0 : r.status === show,
  );
  const some = data.carry.ratings + data.carry.controls > 0;
  const takeOver = async () => {
    if (
      await ask({
        title: t('Take over ratings and controls?'),
        body: `${data.carry.ratings} ${t('ratings and')} ${data.carry.controls} ${t('mappings')}: ${name(data.from)} → ${name(data.to)}\n\n${t('Only requirements with the same code are touched. A requirement that already has a rating, a note or a target keeps it, and controls are only added. Reworded requirements are taken over as well: check their ratings afterwards.')}`,
        action: t('Take over'),
      })
    )
      carry.mutate();
  };
  const tabs: [typeof show, string, number][] = [
    ['all', t('All'), data.rows.length],
    ['added', t('New'), data.counts.added],
    ['changed', t('Reworded'), data.counts.changed],
    ['removed', t('Dropped'), data.counts.removed],
    ['same', t('Unchanged'), data.counts.same],
    ['carry', t('Can be taken over'), data.rows.filter((r) => r.carry.rating || r.carry.controls > 0).length],
  ];
  return (
    <>
      <Link
        to={`/frameworks/${data.to.key}`}
        className="mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 dark:text-zinc-400"
      >
        <ArrowLeft className="size-4" />
        {name(data.to)}
      </Link>
      <PageHeader
        title={t('Compare editions')}
        subtitle={
          <>
            {name(data.to)} {t('compared with')}{' '}
            <Link to={`/frameworks/${data.from.key}`} className="underline decoration-dotted">
              {name(data.from)}
            </Link>
            . {t('Requirements are matched by their code.')}
          </>
        }
        actions={
          can(me, 'frameworks.manage') && (
            <Button
              variant="primary"
              disabled={!some}
              loading={carry.isPending}
              onClick={() => void takeOver()}
              title={some ? undefined : t('There is nothing to take over.')}
            >
              {t('Take over ratings and controls')}
            </Button>
          )
        }
      />
      {!data.sameScale && (
        <p className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          {t('The two editions rate on different scales. Ratings cannot be taken over, mapped controls can.')}
        </p>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([k, label, n]) => (
          <Button key={k} size="sm" variant={show === k ? 'primary' : 'secondary'} onClick={() => setShow(k)}>
            {label} <span className="tabular-nums opacity-80">{n}</span>
          </Button>
        ))}
      </div>
      <Card pad={false}>
        {rows.length === 0 ? (
          <Empty title={t('No requirements here.')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b bg-zinc-50/60 dark:bg-zinc-800/30">
                <tr>
                  <th className="th">{t('Code')}</th>
                  <th className="th">{t('Requirement')}</th>
                  <th className="th" />
                  <th className="th">{name(data.from)}</th>
                  <th className="th">{name(data.to)}</th>
                  <th className="th">{t('Can be taken over')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => {
                  const [label, color] = STATUS[r.status];
                  return (
                    <tr key={`${r.status}${r.code}`} className="align-top">
                      <td className="td font-mono text-xs whitespace-nowrap">{r.code}</td>
                      <td className="td max-w-md text-sm">
                        <span className={r.status === 'removed' ? 'text-zinc-500 line-through dark:text-zinc-400' : ''}>
                          {L((r.to ?? r.from)!.title)}
                        </span>
                        {r.status === 'changed' && (
                          <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">
                            {t('Before')}: {L(r.from!.title)}
                          </span>
                        )}
                      </td>
                      <td className="td">
                        <Badge color={color}>{t(label)}</Badge>
                      </td>
                      <td className="td">
                        <Rating side={r.from} />
                      </td>
                      <td className="td">
                        <Rating side={r.to} />
                      </td>
                      <td className="td text-xs whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                        {[
                          r.carry.rating ? t('Rating') : '',
                          r.carry.controls
                            ? `${r.carry.controls} ${r.carry.controls === 1 ? t('control') : t('controls')}`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(', ') || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
