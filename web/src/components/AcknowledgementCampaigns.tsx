// The pieces of a policy acknowledgement that are shown outside its own pages: on the dashboard, on a policy and in
// the dialog that starts a campaign. They are apart from the pages, so that those are only loaded when opened.
import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { t, fmtDate } from '../i18n';
import { useApp } from '../app-context';
import { Badge, Button, FormRow, Modal, MultiSelect, Toggle, cx, useToast } from './ui';
import type { Campaign } from '../pages/Acknowledgements';

export function Progress({
  c,
  className,
}: {
  c: { acknowledged: number; total: number; rate: number };
  className?: string;
}) {
  return (
    <div className={cx('flex items-center gap-3', className)}>
      <div
        className="h-2 flex-1 rounded-full bg-zinc-100 dark:bg-zinc-800"
        role="img"
        aria-label={`${c.acknowledged} / ${c.total}`}
      >
        <div className="h-full rounded-full bg-brand-500" style={{ width: `${c.rate}%` }} />
      </div>
      <span className="w-24 shrink-0 text-right text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
        <span className="font-medium text-zinc-900 dark:text-zinc-100">{c.acknowledged}</span> / {c.total} · {c.rate}%
      </span>
    </div>
  );
}

export const CampaignBadge = ({ c }: { c: Campaign }) =>
  c.status === 'closed' ? (
    <Badge>{t('Closed')}</Badge>
  ) : c.overdue ? (
    <Badge color="red">{t('Overdue')}</Badge>
  ) : c.pending === 0 ? (
    <Badge color="green">{t('Complete')}</Badge>
  ) : (
    <Badge color="blue">{t('Running')}</Badge>
  );

export function CampaignList({ items }: { items: Campaign[] }) {
  return (
    <ul className="divide-y">
      {items.map((c) => (
        <li key={c.id}>
          <Link to={`/acknowledgements/${c.id}`} className="block px-5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{c.policy_ref}</span>
              <span className="min-w-0 flex-1 truncate font-medium">
                {c.policy_title} <span className="font-normal text-zinc-500 dark:text-zinc-400">v{c.version}</span>
              </span>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {c.due_date ? `${t('Due')} ${fmtDate(c.due_date)}` : fmtDate(c.created_at)}
              </span>
              <CampaignBadge c={c} />
            </div>
            <Progress c={c} className="mt-2" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export type AudienceDraft = { groups: string[]; users: string[]; externals: string };

export const parseExternals = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = /^(.*?)[\s,;<]*([^\s,;<>]+@[^\s,;<>]+)>?$/.exec(l);
      return m ? { name: m[1].trim().replace(/[,;]$/, '') || m[2], email: m[2] } : { name: l, email: '' };
    });

export function AudienceFields({ a, set }: { a: AudienceDraft; set: (a: AudienceDraft) => void }) {
  const { directory } = useApp();
  const ext = parseExternals(a.externals);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow
          label={`${t('Groups')} (${a.groups.length})`}
          hint={t('Includes groups that come from Entra ID through SCIM.')}
        >
          <MultiSelect options={directory.groups} value={a.groups} onChange={(v) => set({ ...a, groups: v })} />
        </FormRow>
        <FormRow label={`${t('Users')} (${a.users.length})`}>
          <MultiSelect
            options={directory.users.map((u) => ({ id: u.id, name: `${u.name} · ${u.email}` }))}
            value={a.users}
            onChange={(v) => set({ ...a, users: v })}
          />
        </FormRow>
      </div>
      <FormRow
        label={`${t('External people')} (${ext.filter((e) => e.email).length})`}
        hint={t(
          'One per line: name and email address, for example "Mara Keller, mara@supplier.example". They confirm through a personal link and need no account.',
        )}
      >
        <textarea
          className="input"
          rows={3}
          value={a.externals}
          onChange={(e) => set({ ...a, externals: e.target.value })}
        />
      </FormRow>
      {ext.some((e) => !e.email) && (
        <p className="text-xs text-red-600 dark:text-red-400">
          {t('A line has no email address')}:{' '}
          {ext
            .filter((e) => !e.email)
            .map((e) => e.name)
            .join(', ')}
        </p>
      )}
    </div>
  );
}

/** `initial`: the audience and message to start from, for example those of the last campaign after a major version. */
export type CampaignPrefill = {
  audience?: { groups?: string[]; users?: string[]; externals?: { name: string; email: string }[] };
  followGroups?: boolean;
  message?: string;
};

export function StartCampaignModal({
  policy,
  onClose,
  initial,
}: {
  policy: { id: string; ref: string; title: string; data: Record<string, unknown> };
  onClose: () => void;
  initial?: CampaignPrefill | null;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [a, setA] = useState<AudienceDraft>(() => ({
    groups: initial?.audience?.groups ?? [],
    users: initial?.audience?.users ?? [],
    externals: (initial?.audience?.externals ?? []).map((e) => `${e.name} <${e.email}>`).join('\n'),
  }));
  const [due, setDue] = useState(() => new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10));
  const [reminder, setReminder] = useState(7);
  const [follow, setFollow] = useState(initial?.followGroups ?? true);
  const [message, setMessage] = useState(initial?.message ?? '');
  const ext = parseExternals(a.externals);
  const start = useMutation({
    mutationFn: () =>
      api<Campaign>('/api/acknowledgements', {
        body: {
          policyId: policy.id,
          groups: a.groups,
          users: a.users,
          externals: ext,
          dueDate: due || null,
          reminderDays: reminder,
          followGroups: follow,
          message,
        },
      }),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: ['policy-versions'] });
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
      toast.ok(`${t('Request sent to')} ${c.total}`);
      onClose();
    },
    onError: toast.error,
  });
  const empty = !a.groups.length && !a.users.length && !ext.length;
  return (
    <Modal
      wide
      title={`${t('Request acknowledgement')}: ${policy.ref}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            variant="primary"
            loading={start.isPending}
            disabled={empty || ext.some((e) => !e.email)}
            onClick={() => start.mutate()}
          >
            {t('Send request')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <p className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-950/40">
          {t('People confirm exactly this version')}:{' '}
          <span className="font-medium">
            {policy.title}
            {policy.data.version ? ` v${policy.data.version}` : ''}
          </span>
          . {t('A later change to the policy does not alter what they confirmed.')}
        </p>
        <AudienceFields a={a} set={setA} />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label={t('Due date')}>
            <input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
          </FormRow>
          <FormRow label={t('Remind every')}>
            <select className="input" value={reminder} onChange={(e) => setReminder(Number(e.target.value))}>
              <option value={0}>{t('Never')}</option>
              {[3, 7, 14].map((d) => (
                <option key={d} value={d}>
                  {d} {t('days')}
                </option>
              ))}
            </select>
          </FormRow>
        </div>
        <FormRow label={t('Message in the email')}>
          <textarea
            className="input"
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={t('Optional. Why this policy matters or what changed.')}
          />
        </FormRow>
        {a.groups.length > 0 && (
          <Toggle checked={follow} onChange={setFollow} label={t('Also ask people who join these groups later')} />
        )}
      </div>
    </Modal>
  );
}
