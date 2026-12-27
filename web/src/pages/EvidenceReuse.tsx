import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api, type Rec } from '../api';
import type { EvidenceReuse as Reuse, EvidenceUse } from '../../../server/src/shared';
import { t, fmtDate } from '../i18n';
import { Badge, Button, Card, Empty, PageHeader, Spinner } from '../components/ui';

const RESULT: Record<string, [string, string]> = {
  pass: ['Passed', 'green'],
  partial: ['Passed with remarks', 'amber'],
  fail: ['Failed', 'red'],
};
const state = (e: EvidenceUse): [string, string] =>
  e.status === 'expired'
    ? ['Expired', 'gray']
    : e.status === 'withdrawn'
      ? ['Withdrawn', 'gray']
      : (RESULT[e.result ?? ''] ?? ['Valid', 'green']);

function Frameworks({ use }: { use: EvidenceUse }) {
  if (!use.frameworks.length) return <span className="text-zinc-400">—</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {use.frameworks.map((f) => (
        <Link
          key={f.key}
          to={`/frameworks/${f.key}`}
          title={f.requirements.join(', ')}
          className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-xs hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700"
        >
          {f.name} <span className="tabular-nums text-zinc-500">{f.requirements.length}</span>
        </Link>
      ))}
    </div>
  );
}

/** Which evidence proves how much: the controls behind each piece and the requirements it serves, the most reused first. */
export function EvidenceReuse() {
  const [show, setShow] = useState<'all' | 'reused' | 'unlinked'>('all');
  const { data } = useQuery({
    queryKey: ['records', 'evidence-reuse'],
    queryFn: () => api<Reuse>('/api/evidence/reuse'),
  });
  if (!data) return <Spinner />;
  const items = data.items.filter((i) =>
    show === 'reused' ? i.controls.length > 1 : show === 'unlinked' ? i.controls.length === 0 : true,
  );
  const tabs: [typeof show, string, number][] = [
    ['all', t('All'), data.total],
    ['reused', t('Proves several controls'), data.reused],
    ['unlinked', t('Proves no control'), data.unlinked],
  ];
  return (
    <>
      <PageHeader
        title={t('Evidence reuse')}
        subtitle={t(
          'What each piece of evidence proves: its controls and, through them, the requirements of every framework. Link one piece to every control it proves, so one test serves them all.',
        )}
        actions={
          <Link to="/m/evidence">
            <Button>{t('Evidence register')}</Button>
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([key, label, n]) => (
          <Button key={key} size="sm" variant={show === key ? 'primary' : 'secondary'} onClick={() => setShow(key)}>
            {label} <span className="tabular-nums opacity-70">{n}</span>
          </Button>
        ))}
      </div>
      <Card pad={false}>
        {items.length === 0 ? (
          <Empty title={t('No evidence here.')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b bg-zinc-50/60 dark:bg-zinc-800/30">
                <tr>
                  <th className="th">{t('Evidence')}</th>
                  <th className="th">{t('Result')}</th>
                  <th className="th">{t('Valid until')}</th>
                  <th className="th">{t('Controls')}</th>
                  <th className="th">{t('Requirements per framework')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map((e) => {
                  const [label, color] = state(e);
                  return (
                    <tr key={e.id} className="align-top">
                      <td className="td max-w-sm">
                        <Link
                          to={`/m/evidence/${e.id}`}
                          className="block hover:text-brand-600 dark:hover:text-brand-400"
                        >
                          <span className="line-clamp-2 font-medium">{e.title}</span>
                          <span className="font-mono text-xs text-zinc-500">{e.ref}</span>
                        </Link>
                      </td>
                      <td className="td">
                        <Badge color={color}>{t(label)}</Badge>
                      </td>
                      <td className="td whitespace-nowrap text-zinc-600 tabular-nums dark:text-zinc-400">
                        {e.valid_until ? fmtDate(e.valid_until) : '—'}
                      </td>
                      <td className="td max-w-xs">
                        {e.controls.length === 0 ? (
                          <span className="text-zinc-400">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {e.controls.map((c) => (
                              <Link
                                key={c.id}
                                to={`/m/controls/${c.id}`}
                                title={c.title}
                                className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-xs hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700"
                              >
                                {c.ref}
                              </Link>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="td max-w-sm">
                        <Frameworks use={e} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data.total > data.items.length && (
          <p className="border-t px-5 py-2 text-xs text-zinc-500">
            {t('Showing')} {data.items.length} {t('of')} {data.total}.
          </p>
        )}
      </Card>
    </>
  );
}

/** On a piece of evidence: the requirements it serves through its controls. The controls themselves are in the links. */
export function EvidenceUseCard({ rec }: { rec: Rec }) {
  const { data } = useQuery({
    queryKey: ['record', 'evidence-use', rec.id, rec.updated_at],
    queryFn: () => api<EvidenceUse | null>(`/api/evidence/${rec.id}/reuse`),
  });
  if (!data) return null;
  return (
    <Card
      title={t('What it proves')}
      actions={
        <Link to="/evidence-reuse" className="text-xs text-zinc-500 hover:text-brand-600 dark:hover:text-brand-400">
          {t('All evidence')}
        </Link>
      }
    >
      {data.controls.length === 0 ? (
        <p className="text-sm text-zinc-500">
          {t('Not linked to a control yet. Add a link with the relation "evidence for".')}
        </p>
      ) : (
        <div className="space-y-3 text-sm">
          <p>
            {data.controls.length === 1 ? t('One control') : `${data.controls.length} ${t('controls')}`}
            {data.frameworks.length > 0 &&
              `, ${data.frameworks.reduce((n, f) => n + f.requirements.length, 0)} ${t('requirements in')} ${data.frameworks.length === 1 ? t('one framework') : `${data.frameworks.length} ${t('frameworks')}`}`}
          </p>
          {data.frameworks.map((f) => (
            <div key={f.key}>
              <Link
                to={`/frameworks/${f.key}`}
                className="text-xs font-medium text-zinc-500 hover:text-brand-600 dark:hover:text-brand-400"
              >
                {f.name}
              </Link>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {f.requirements.map((code) => (
                  <span key={code} className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-xs dark:bg-zinc-800">
                    {code}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
