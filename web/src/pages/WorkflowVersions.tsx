import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import type { WorkflowVersion } from '../../../server/src/shared';
import { t, fmtDateTime } from '../i18n';
import { Badge, Button, Card, Modal, Spinner, ask, cx, useToast } from '../components/ui';

type Line = { kind: 'same' | 'removed' | 'added'; text: string };

/** Lines of `a` and `b` side by side in one list: what only the first has is removed, what only the second has is added. */
export function diffLines(a: string[], b: string[]): Line[] {
  // Longest common subsequence, from the end, so the walk below can go forward.
  const lcs = Array.from({ length: a.length + 1 }, () => Array.from<number>({ length: b.length + 1 }).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: Line[] = [];
  let i = 0,
    j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ kind: 'removed', text: a[i++] });
    else out.push({ kind: 'added', text: b[j++] });
  }
  while (i < a.length) out.push({ kind: 'removed', text: a[i++] });
  while (j < b.length) out.push({ kind: 'added', text: b[j++] });
  return out;
}

const asText = (v: WorkflowVersion) =>
  JSON.stringify({ name: v.name, description: v.description, ...(v.definition as object) }, null, 2).split('\n');

/** The saved states of a workflow, each comparable with the current one and restorable. */
export function WorkflowVersionsCard({ workflowId, manage }: { workflowId: string; manage: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState<WorkflowVersion | null>(null);
  const { data } = useQuery({
    queryKey: ['workflow', workflowId, 'versions'],
    queryFn: () => api<WorkflowVersion[]>(`/api/workflows/${workflowId}/versions`),
  });
  const restore = useMutation({
    mutationFn: (v: WorkflowVersion) => api(`/api/workflows/${workflowId}/versions/${v.version}/restore`, { body: {} }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['workflow'] });
      void qc.invalidateQueries({ queryKey: ['workflows'] });
      toast.ok(t('Restored'));
      setOpen(null);
    },
    onError: toast.error,
  });
  const current = data?.[0];
  const lines = open && current ? diffLines(asText(open), asText(current)) : [];
  const changed = lines.some((l) => l.kind !== 'same');
  return (
    <Card title={t('Versions')} pad={false}>
      {!data ? (
        <Spinner />
      ) : data.length === 0 ? (
        <p className="p-5 text-sm text-zinc-500 dark:text-zinc-400">{t('Versions are kept from the next save on.')}</p>
      ) : (
        <ul className="max-h-72 divide-y overflow-y-auto">
          {data.map((v) => (
            <li key={v.version} className="flex items-center gap-3 px-5 py-2.5 text-sm">
              <span className="w-8 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">v{v.version}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  {v.saved_by ?? '—'}
                  {v.note ? ` · ${v.note}` : ''}
                </span>
                <span className="block text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                  {fmtDateTime(v.saved_at)}
                </span>
              </span>
              {v.current ? (
                <Badge color="green">{t('Current')}</Badge>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setOpen(v)}>
                  {t('Compare')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && current && (
        <Modal
          wide
          title={`${t('Version')} ${open.version} → ${t('Version')} ${current.version}`}
          onClose={() => setOpen(null)}
          footer={
            <>
              <Button onClick={() => setOpen(null)}>{t('Close')}</Button>
              {manage && changed && (
                <Button
                  variant="primary"
                  loading={restore.isPending}
                  onClick={async () => {
                    if (
                      await ask({
                        title: `${t('Restore version')} ${open.version}?`,
                        body: t(
                          'It becomes the current version for new runs. Runs that are under way keep the version they started with. Unsaved changes on this page are lost.',
                        ),
                        action: t('Restore'),
                      })
                    )
                      restore.mutate(open);
                  }}
                >
                  {t('Restore this version')}
                </Button>
              )}
            </>
          }
        >
          {!changed ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {t('This version is the same as the current one.')}
            </p>
          ) : (
            <>
              <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
                <span className="rounded bg-red-50 px-1 text-red-800 dark:bg-red-500/15 dark:text-red-300">
                  − {t('only in this version')}
                </span>{' '}
                <span className="rounded bg-emerald-50 px-1 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                  + {t('only in the current one')}
                </span>
              </p>
              <pre className="max-h-[28rem] overflow-auto rounded-lg border text-xs leading-5">
                {lines.map((l, i) => (
                  <div
                    key={i}
                    className={cx(
                      'px-3 whitespace-pre-wrap',
                      l.kind === 'removed' && 'bg-red-50 text-red-800 dark:bg-red-500/15 dark:text-red-300',
                      l.kind === 'added' &&
                        'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
                    )}
                  >
                    {l.kind === 'removed' ? '− ' : l.kind === 'added' ? '+ ' : '  '}
                    {l.text}
                  </div>
                ))}
              </pre>
            </>
          )}
        </Modal>
      )}
    </Card>
  );
}
