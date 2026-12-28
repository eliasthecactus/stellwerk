import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { DeletedRecord, RecycleBin as Bin } from '../../../server/src/shared';
import { L, t, fmtDateTime } from '../i18n';
import { useApp } from '../app-context';
import { Button, Card, Empty, PageHeader, Spinner, ask, useToast } from '../components/ui';
import { StatusBadge } from '../components/fields';

/** Deleted records of the registers this person may delete in. Restoring brings a record back with everything that hangs on it. */
export function RecycleBin() {
  const { meta } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ['recycle-bin'], queryFn: () => api<Bin>('/api/recycle-bin') });
  const restore = useMutation({
    mutationFn: (r: DeletedRecord) => api(`/api/recycle-bin/${r.id}/restore`, { body: {} }),
    onSuccess: (_x, r) => {
      void qc.invalidateQueries();
      toast.ok(`${r.ref} ${t('restored')}`);
    },
    onError: toast.error,
  });
  const purge = useMutation({
    mutationFn: (r: DeletedRecord) => api(`/api/recycle-bin/${r.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['recycle-bin'] });
      toast.ok(t('Deleted'));
    },
    onError: toast.error,
  });
  if (!data) return <Spinner />;
  const forGood = async (r: DeletedRecord) => {
    if (
      await ask({
        title: `${t('Delete for good')}: ${r.ref}?`,
        body: `${r.title}\n\n${t('The record is removed with its links, comments and attachments. This cannot be undone. The audit log keeps the entries about it.')}`,
        action: t('Delete for good'),
      })
    )
      purge.mutate(r);
  };
  return (
    <>
      <PageHeader
        title={t('Recycle bin')}
        subtitle={t(
          'Deleted records stay here until an administrator deletes them for good. Restoring brings a record back with its links, comments, attachments and history.',
        )}
      />
      <Card pad={false}>
        {data.items.length === 0 ? (
          <Empty title={t('The recycle bin is empty.')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b bg-zinc-50/60 dark:bg-zinc-800/30">
                <tr>
                  <th className="th">{t('Reference')}</th>
                  <th className="th">{t('Title')}</th>
                  <th className="th">{t('Register')}</th>
                  <th className="th">{t('Status')}</th>
                  <th className="th">{t('Deleted')}</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.items.map((r) => {
                  const mod = meta.modules.find((m) => m.key === r.module);
                  return (
                    <tr key={r.id}>
                      <td className="td font-mono text-xs whitespace-nowrap text-zinc-500 dark:text-zinc-400">
                        {r.ref}
                      </td>
                      <td className="td max-w-md">
                        <span className="line-clamp-1 font-medium">{r.title}</span>
                      </td>
                      <td className="td whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                        {mod ? L(mod.label) : r.module}
                      </td>
                      <td className="td">
                        <StatusBadge mod={mod} status={r.status} />
                      </td>
                      <td className="td whitespace-nowrap text-zinc-500 tabular-nums dark:text-zinc-400">
                        {fmtDateTime(r.deleted_at)}
                        {r.deleted_by ? `, ${r.deleted_by}` : ''}
                      </td>
                      <td className="td">
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            icon={<RotateCcw className="size-3.5" />}
                            loading={restore.isPending && restore.variables?.id === r.id}
                            onClick={() => restore.mutate(r)}
                          >
                            {t('Restore')}
                          </Button>
                          {data.can.purge && (
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<Trash2 className="size-3.5" />}
                              loading={purge.isPending && purge.variables?.id === r.id}
                              onClick={() => void forGood(r)}
                            >
                              {t('Delete for good')}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data.total > data.items.length && (
          <p className="border-t px-5 py-2 text-xs text-zinc-500 dark:text-zinc-400">
            {t('Showing')} {data.items.length} {t('of')} {data.total}.
          </p>
        )}
      </Card>
    </>
  );
}
