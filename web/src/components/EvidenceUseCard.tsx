import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api, type Rec } from '../api';
import type { EvidenceUse } from '../../../server/src/shared';
import { t } from '../i18n';
import { Card } from './ui';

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
        <Link
          to="/evidence-reuse"
          className="text-xs text-zinc-500 hover:text-brand-600 dark:hover:text-brand-400 dark:text-zinc-400"
        >
          {t('All evidence')}
        </Link>
      }
    >
      {data.controls.length === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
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
                className="text-xs font-medium text-zinc-500 hover:text-brand-600 dark:hover:text-brand-400 dark:text-zinc-400"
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
