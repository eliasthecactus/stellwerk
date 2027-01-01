import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ModuleDef, type Rec } from '../api';
import type { TemplateChoice, TemplateOrigin, TemplateUpdate } from '../../../server/src/shared';
import { L, t, fmtDate } from '../i18n';
import { can, useApp, useModule } from '../app-context';
import { Button, Card, Modal, Spinner, useToast } from './ui';
import { TextDiff } from './DocumentPanels';
import { FillInModal } from './FillIn';
import { optionOf } from './fields';

/** On a document made from a template: what is still to be filled in, and whether the template has a newer version. */
export function TemplateCard({ rec }: { rec: Rec & { version: number } }) {
  const { me } = useApp();
  const mod = useModule(rec.module);
  const qc = useQueryClient();
  const toast = useToast();
  const [comparing, setComparing] = useState(false);
  // Right after the document was made from a template, the gaps are the first thing to do.
  const { pathname, state } = useLocation();
  const nav = useNavigate();
  const [filling, setFilling] = useState(state?.fillIn === true);
  const stopFilling = () => {
    setFilling(false);
    // Or a reload of the page would open the dialog again.
    if (state?.fillIn) void nav(pathname, { replace: true, state: null });
  };
  const base = `/api/records/${rec.module}/${rec.id}/template`;
  const { data } = useQuery({
    queryKey: ['record', rec.id, 'template'],
    queryFn: () => api<TemplateOrigin | null>(base),
  });
  const skip = useMutation({
    mutationFn: (version: number | null) => api<TemplateOrigin>(`${base}/skip`, { body: { version } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['record'] }),
    onError: toast.error,
  });
  if (!data || !mod) return null;
  const mayChange = can(me, `${rec.module}.update`);
  const { newer, open } = data;
  const left = [...new Set(open)];
  const mayFill = mayChange && rec.status === 'draft' && open.length > 0;
  return (
    <Card title={t('Template')}>
      <div className="space-y-4 text-sm">
        <p>
          {t('Made from')}{' '}
          {data.title ? (
            <Link className="text-brand-600 underline dark:text-brand-400" to={`/templates/${data.id}`}>
              {data.title}
            </Link>
          ) : (
            data.id
          )}
          <span className="block text-xs text-zinc-500 dark:text-zinc-400">
            {t('Version')} {data.version} · {fmtDate(data.importedAt)}
            {data.importedBy && ` · ${data.importedBy}`}
            {!data.title && ` · ${t('No longer in the library')}`}
          </span>
        </p>
        {open.length > 0 && (
          <div>
            <p className="font-medium">
              {t('Still to be filled in')} ({open.length})
            </p>
            <ul className="mt-1 list-disc pl-5 text-zinc-600 dark:text-zinc-400">
              {left.slice(0, 6).map((o) => {
                const times = open.filter((x) => x === o).length;
                return (
                  <li key={o}>
                    {o}
                    {times > 1 && ` (${times}×)`}
                  </li>
                );
              })}
            </ul>
            {left.length > 6 && (
              <p className="pl-5 text-zinc-500 dark:text-zinc-400">
                +{left.length - 6} {t('more')}
              </p>
            )}
            {mayFill && (
              <Button size="sm" className="mt-3" onClick={() => setFilling(true)}>
                {t('Fill in')}
              </Button>
            )}
          </div>
        )}
        {newer && !newer.skipped && (
          <div className="rounded-lg bg-brand-50 p-3 dark:bg-brand-500/10">
            <p className="font-medium">
              {t('Version')} {newer.version} {t('of the template is available')}
            </p>
            {newer.changes && <p className="mt-1">{newer.changes}</p>}
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
              {t('Your document stays as it is until you take something over.')}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="primary" onClick={() => setComparing(true)}>
                {t('Compare')}
              </Button>
              {mayChange && (
                <Button size="sm" loading={skip.isPending} onClick={() => skip.mutate(newer.version)}>
                  {t('Skip this version')}
                </Button>
              )}
            </div>
          </div>
        )}
        {newer?.skipped && (
          <p className="text-zinc-500 dark:text-zinc-400">
            {t('Version')} {newer.version} {t('was skipped.')}{' '}
            {mayChange && (
              <button
                className="text-brand-600 underline dark:text-brand-400"
                disabled={skip.isPending}
                onClick={() => skip.mutate(null)}
              >
                {t('Offer it again')}
              </button>
            )}
          </p>
        )}
      </div>
      {filling && mayFill && <FillInModal rec={rec} mod={mod} onClose={stopFilling} />}
      {comparing && <UpdateModal rec={rec} mod={mod} mayChange={mayChange} onClose={() => setComparing(false)} />}
    </Card>
  );
}

const CHOICES: Record<TemplateChoice, string> = {
  mine: 'Keep my text',
  merged: 'Bring both together',
  theirs: 'Take the new text',
};

/** The newer version next to the document, field by field. Only what is chosen here changes. */
function UpdateModal({
  rec,
  mod,
  mayChange,
  onClose,
}: {
  rec: Rec;
  mod: ModuleDef;
  mayChange: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const base = `/api/records/${rec.module}/${rec.id}/template/update`;
  const [take, setTake] = useState<Record<string, TemplateChoice>>({});
  const { data, error } = useQuery({
    queryKey: ['record', rec.id, 'template-update'],
    queryFn: () => api<TemplateUpdate>(base),
    // What is being read must not change under the reader. The server notices when the record did.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const choices = Object.fromEntries((data?.fields ?? []).map((f) => [f.key, take[f.key] ?? f.suggestion]));
  const apply = useMutation({
    mutationFn: () =>
      api<Rec>(base, { body: { version: data!.to, recordVersion: data!.recordVersion, take: choices } }),
    onSuccess: () => {
      onClose();
      // Everything but this comparison: there is no newer version to compare with any more.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[2] !== 'template-update' });
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  const draft = rec.status === 'draft';
  const changing = Object.values(choices).some((c) => c !== 'mine');
  const field = (key: string) => mod.fields.find((f) => f.key === key);
  const say = (key: string, v: string) => {
    const f = field(key);
    return f?.options ? L(optionOf(f, v)?.label) || v : v;
  };
  return (
    <Modal
      wide
      title={data ? `${t('Template')}: ${t('Version')} ${data.from} → ${data.to}` : t('Template')}
      onClose={onClose}
      confirmClose={Object.keys(take).length > 0 && t('Discard your changes?')}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          {mayChange && (
            <Button
              variant="primary"
              disabled={!data || !draft}
              loading={apply.isPending}
              onClick={() => apply.mutate()}
            >
              {t(!data || changing ? 'Take over the selection' : 'Keep everything as it is')}
            </Button>
          )}
        </>
      }
    >
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error.message}
        </p>
      )}
      {!data && !error && <Spinner />}
      {data && (
        <div className="space-y-6 text-sm">
          <div className="space-y-2">
            {data.changes && <p className="font-medium">{data.changes}</p>}
            <p className="text-zinc-600 dark:text-zinc-400">
              {t(
                'Choose for each field. Red is taken out of your document, green comes in. Nothing changes before you confirm, and the document stays a draft that you can go on editing.',
              )}
            </p>
            {!draft && (
              <p className="rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                {t(
                  'This document is not a draft. Start a revision on the card "Document control" first, then take over what you want.',
                )}
              </p>
            )}
            {!data.fields.length && (
              <p>{t('Your document says all of this already. Confirm, and the version is no longer offered.')}</p>
            )}
          </div>
          {data.fields.map((f) => {
            const choice = choices[f.key];
            const label = f.key === 'title' ? t('Title') : L(field(f.key)?.label);
            const after = choice === 'merged' ? f.merged! : f.theirs;
            return (
              <fieldset key={f.key} className="rounded-lg border p-4">
                <legend className="px-1 font-semibold">{label}</legend>
                <div className="mb-3 flex flex-wrap gap-x-5 gap-y-2">
                  {(Object.keys(CHOICES) as TemplateChoice[])
                    .filter((c) => c !== 'merged' || f.merged !== null)
                    .map((c) => (
                      <label key={c} className="flex items-center gap-2">
                        <input
                          type="radio"
                          className="accent-brand-600"
                          name={`take-${f.key}`}
                          checked={choice === c}
                          onChange={() => setTake({ ...take, [f.key]: c })}
                        />
                        {t(CHOICES[c])}
                      </label>
                    ))}
                </div>
                {choice === 'mine' && (
                  <p className="mb-2 text-zinc-500 dark:text-zinc-400">
                    {t('Nothing changes here. For comparison, the difference to the new text:')}
                  </p>
                )}
                <TextDiff before={say(f.key, f.mine)} after={say(f.key, after)} byWords />
                {choice === 'merged' && f.conflicts.length > 0 && (
                  <div className="mt-3 rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                    <p className="font-medium">
                      {t('Changed by you and in the template. Your text stays; the template says:')}
                    </p>
                    <ul className="mt-2 space-y-2">
                      {f.conflicts.map((c, i) => (
                        <li key={i} className="whitespace-pre-line">
                          {c.theirs || t('(taken out)')}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </fieldset>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
