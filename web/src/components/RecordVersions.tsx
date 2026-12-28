import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type Directory, type ModuleDef } from '../api';
import type { RecordVersion } from '../../../server/src/shared';
import { L, t, fmtDateTime } from '../i18n';
import { useApp } from '../app-context';
import { Button, Modal, Spinner, useToast } from './ui';

/** The name of a field of a record as people know it. */
export function fieldLabel(mod: ModuleDef, key: string): string {
  const f = mod.fields.find((x) => x.key === key);
  return f
    ? L(f.label)
    : t(
        key === 'status'
          ? 'Status'
          : key === 'title'
            ? 'Title'
            : key === 'owner_id'
              ? 'Owner'
              : key === 'restricted_to'
                ? 'Visible to'
                : key,
      );
}

/** A value from the history as people read it: the log keeps ids and option keys. */
export function showValue(mod: ModuleDef, directory: Directory, key: string, v: unknown): string {
  if (key === 'restricted_to') {
    return Array.isArray(v)
      ? v.map((g) => directory.groups.find((x) => x.id === g)?.name ?? t('Former group')).join(', ') ||
          t('Owner and creator only')
      : t('Everyone with access to the register');
  }
  if (v === null || v === undefined || v === '') return '—';
  if (key === 'owner_id') return directory.users.find((u) => u.id === v)?.name ?? t('Former user');
  if (key === 'status') return L(mod.statuses.find((s) => s.value === v)?.label) || String(v);
  const f = mod.fields.find((x) => x.key === key);
  return f?.options ? L(f.options.find((o) => o.value === v)?.label) || String(v) : String(v);
}

/** Compares the record of an earlier point in its history with today and brings chosen fields back. */
export function VersionModal({
  mod,
  recordId,
  seq,
  editable,
  onClose,
}: {
  mod: ModuleDef;
  recordId: string;
  seq: number;
  editable: boolean;
  onClose: () => void;
}) {
  const { directory } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const url = `/api/records/${mod.key}/${recordId}/versions/${seq}`;
  const { data } = useQuery({
    queryKey: ['record-version', recordId, seq],
    queryFn: () => api<RecordVersion>(url),
    gcTime: 0,
  });
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const chosen = (data?.fields ?? []).filter((f) => f.restorable && !skip.has(f.key)).map((f) => f.key);
  const restore = useMutation({
    mutationFn: () => api(`${url}/restore`, { body: { fields: chosen } }),
    onSuccess: () => {
      void qc.invalidateQueries();
      toast.ok(t('Restored'));
      onClose();
    },
    onError: toast.error,
  });
  const toggle = (key: string) =>
    setSkip((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  return (
    <Modal
      wide
      title={data ? `${t('Version of')} ${fmtDateTime(data.ts)}` : t('Earlier version')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Close')}</Button>
          {editable && data && data.fields.some((f) => f.restorable) && (
            <Button
              variant="primary"
              loading={restore.isPending}
              disabled={!chosen.length}
              onClick={() => restore.mutate()}
            >
              {t('Restore selected fields')}
            </Button>
          )}
        </>
      }
    >
      {!data ? (
        <Spinner />
      ) : data.fields.length === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">{t('This version is the same as today.')}</p>
      ) : (
        <>
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
            {t('These fields were different then. Restoring is a new change: the history in between stays.')}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-zinc-500 dark:text-zinc-400">
                  <th className="w-8 py-2" />
                  <th className="py-2 pr-3 font-medium">{t('Field')}</th>
                  <th className="py-2 pr-3 font-medium">{t('Then')}</th>
                  <th className="py-2 font-medium">{t('Today')}</th>
                </tr>
              </thead>
              <tbody className="divide-y align-top">
                {data.fields.map((f) => (
                  <tr key={f.key}>
                    <td className="py-2">
                      {editable && f.restorable && (
                        <input
                          type="checkbox"
                          aria-label={`${t('Restore')}: ${fieldLabel(mod, f.key)}`}
                          checked={!skip.has(f.key)}
                          onChange={() => toggle(f.key)}
                        />
                      )}
                    </td>
                    <td className="py-2 pr-3 font-medium whitespace-nowrap">{fieldLabel(mod, f.key)}</td>
                    <td className="max-w-xs py-2 pr-3 break-words whitespace-pre-wrap">
                      {showValue(mod, directory, f.key, f.then)}
                      {!f.restorable && (
                        <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">
                          {t('Cannot be restored from here.')}
                        </span>
                      )}
                    </td>
                    <td className="max-w-xs py-2 break-words whitespace-pre-wrap text-zinc-600 dark:text-zinc-400">
                      {showValue(mod, directory, f.key, f.now)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
