import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { ReportSchedule } from '../../../server/src/shared';
import { t, fmtDate } from '../i18n';
import { Badge, Button, Card, Empty, FormRow, Modal, Spinner, Toggle, ask, useToast } from '../components/ui';

export const CADENCE_LABEL: Record<ReportSchedule['cadence'], string> = {
  monthly: 'Every month',
  quarterly: 'Every quarter',
  half_yearly: 'Every half year',
  yearly: 'Every year',
};
type Draft = {
  id?: string;
  typeId: string;
  title: string;
  cadence: ReportSchedule['cadence'];
  language: 'en' | 'de';
  copyPrevious: boolean;
  enabled: boolean;
  startNow: boolean;
};

/** Schedules that create a draft report when a calendar period has ended. */
export function ReportSchedules({
  types,
  write,
  creating,
  onCreated,
}: {
  types: { id: string; name: string }[];
  write: boolean;
  creating: boolean;
  onCreated: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [edit, setEdit] = useState<Draft | null>(null);
  const { data } = useQuery({
    queryKey: ['report-schedules'],
    queryFn: () => api<ReportSchedule[]>('/api/report-schedules'),
  });
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['report-schedules'] });
    void qc.invalidateQueries({ queryKey: ['reports'] });
    void qc.invalidateQueries({ queryKey: ['notifications'] });
  };
  const save = useMutation({
    mutationFn: ({ id, ...body }: Draft) =>
      api(id ? `/api/report-schedules/${id}` : '/api/report-schedules', { method: id ? 'PATCH' : 'POST', body }),
    onSuccess: () => {
      done();
      toast.ok(t('Saved'));
      setEdit(null);
      onCreated();
    },
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/report-schedules/${id}`, { method: 'DELETE' }),
    onSuccess: done,
    onError: toast.error,
  });
  const blank: Draft = {
    typeId: types[0]?.id ?? '',
    title: '',
    cadence: 'quarterly',
    language: 'en',
    copyPrevious: true,
    enabled: true,
    startNow: false,
  };
  const form = edit ?? (creating ? blank : null);
  const openKey = edit?.id ?? (creating ? 'new' : null);
  const [draft, setDraft] = useState<Draft>(blank);
  const [shown, setShown] = useState<string | null>(null);
  // The dialog works on its own copy, taken when it opens.
  if (openKey !== shown) {
    setShown(openKey);
    if (form) setDraft(form);
  }
  const close = () => {
    setEdit(null);
    onCreated();
  };
  if (!data) return <Spinner />;
  return (
    <>
      <Card pad={false}>
        {data.length === 0 ? (
          <Empty
            title={t('No schedules yet')}
            hint={t(
              'A schedule creates a draft when a month, a quarter, a half year or a year has ended, and tells you.',
            )}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-zinc-500 dark:text-zinc-400">
                  <th className="th">{t('Title')}</th>
                  <th className="th">{t('Type')}</th>
                  <th className="th">{t('Rhythm')}</th>
                  <th className="th">{t('Next draft')}</th>
                  <th className="th">{t('Latest')}</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody>
                {data.map((s) => (
                  <tr key={s.id} className="border-b last:border-0">
                    <td className="td font-medium">
                      {s.title}
                      {!s.enabled && (
                        <span className="ml-2">
                          <Badge>{t('Paused')}</Badge>
                        </span>
                      )}
                    </td>
                    <td className="td text-zinc-500 dark:text-zinc-400">{t(s.typeName)}</td>
                    <td className="td whitespace-nowrap">{t(CADENCE_LABEL[s.cadence])}</td>
                    <td className="td whitespace-nowrap tabular-nums">{s.enabled ? fmtDate(s.nextOn) : '—'}</td>
                    <td className="td whitespace-nowrap">
                      {s.lastReportId ? (
                        <Link
                          className="text-brand-600 hover:underline dark:text-brand-400"
                          to={`/reports/${s.lastReportId}`}
                        >
                          {t('Open')}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="td">
                      {write && (
                        <div className="flex justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('Edit')}
                            icon={<Pencil className="size-3.5" />}
                            onClick={() =>
                              setEdit({
                                id: s.id,
                                typeId: s.typeId,
                                title: s.title,
                                cadence: s.cadence,
                                language: s.language,
                                copyPrevious: s.copyPrevious,
                                enabled: s.enabled,
                                startNow: false,
                              })
                            }
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('Delete')}
                            icon={<Trash2 className="size-3.5" />}
                            onClick={async () => {
                              if (
                                await ask({
                                  title: `${t('Delete')}: ${s.title}?`,
                                  body: t('No further drafts are created. The reports it created stay.'),
                                  action: t('Delete'),
                                  danger: true,
                                })
                              )
                                remove.mutate(s.id);
                            }}
                          />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {form && (
        <Modal
          title={draft.id ? t('Edit schedule') : t('New schedule')}
          onClose={close}
          footer={
            <>
              <Button onClick={close}>{t('Cancel')}</Button>
              <Button
                variant="primary"
                disabled={!draft.title.trim() || !draft.typeId}
                loading={save.isPending}
                onClick={() => save.mutate(draft)}
              >
                {t('Save')}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <FormRow label={t('Report type')} required>
              <select
                className="input"
                value={draft.typeId}
                onChange={(e) => setDraft({ ...draft, typeId: e.target.value })}
              >
                {types.map((ty) => (
                  <option key={ty.id} value={ty.id}>
                    {t(ty.name)}
                  </option>
                ))}
              </select>
            </FormRow>
            <FormRow label={t('Title')} required hint={t('The period is added, for example "Q3 2026".')}>
              <input
                className="input"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </FormRow>
            <div className="grid grid-cols-2 gap-3">
              <FormRow label={t('Rhythm')}>
                <select
                  className="input"
                  value={draft.cadence}
                  onChange={(e) => setDraft({ ...draft, cadence: e.target.value as Draft['cadence'] })}
                >
                  {Object.entries(CADENCE_LABEL).map(([k, label]) => (
                    <option key={k} value={k}>
                      {t(label)}
                    </option>
                  ))}
                </select>
              </FormRow>
              <FormRow label={t('Language')}>
                <select
                  className="input"
                  value={draft.language}
                  onChange={(e) => setDraft({ ...draft, language: e.target.value as 'en' | 'de' })}
                >
                  <option value="en">English</option>
                  <option value="de">Deutsch</option>
                </select>
              </FormRow>
            </div>
            <Toggle
              checked={draft.copyPrevious}
              onChange={(v) => setDraft({ ...draft, copyPrevious: v })}
              label={t('Start from the texts of the previous report')}
            />
            {!draft.id && (
              <Toggle
                checked={draft.startNow}
                onChange={(v) => setDraft({ ...draft, startNow: v })}
                label={t('Also create the draft for the period that has just ended')}
              />
            )}
            <Toggle checked={draft.enabled} onChange={(v) => setDraft({ ...draft, enabled: v })} label={t('Enabled')} />
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t(
                'A draft covers the calendar period that has ended and appears on the day after. It is not published by itself.',
              )}
            </p>
          </div>
        </Modal>
      )}
    </>
  );
}
