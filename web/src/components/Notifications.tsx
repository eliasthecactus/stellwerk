import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { api } from '../api';
import type { Notification, Notifications as Feed } from '../../../server/src/shared';
import { t, fmtDateTime } from '../i18n';
import { cx } from './ui';

/** What happened, as a sentence in the reader's language. */
export function sentence(n: Pick<Notification, 'kind' | 'actor'>): string {
  const who = n.actor ?? t('A workflow');
  switch (n.kind) {
    case 'assigned':
      return `${who} ${t('assigned this to you')}`;
    case 'comment':
      return `${who} ${t('commented')}`;
    case 'approval':
      return t('Your decision is requested');
    case 'approved':
      return `${who} ${t('approved')}`;
    case 'rejected':
      return `${who} ${t('rejected')}`;
    case 'report':
      return t('A scheduled report is ready as a draft');
    default:
      return '';
  }
}

/** The bell in the header: unread count, the latest notifications, and the way to what they are about. */
export function NotificationBell() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<Feed>('/api/notifications'),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const read = useMutation({
    mutationFn: (ids?: string[]) => api<Feed>('/api/notifications/read', { body: ids ? { ids } : {} }),
    onSuccess: (feed) => qc.setQueryData(['notifications'], feed),
  });
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const unread = data?.unread ?? 0;
  const go = (n: Notification) => {
    if (!n.read_at) read.mutate([n.id]);
    setOpen(false);
    void nav(n.link);
  };
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={unread ? `${t('Notifications')}: ${unread} ${t('unread')}` : t('Notifications')}
        title={t('Notifications')}
        className="relative rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
      >
        <Bell className="size-4" />
        {unread > 0 && (
          <span className="absolute top-0.5 right-0.5 flex min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] leading-4 font-semibold text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded-xl border bg-white shadow-lg dark:bg-zinc-900">
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <span className="text-sm font-semibold">{t('Notifications')}</span>
            {unread > 0 && (
              <button
                className="text-xs text-brand-700 hover:underline dark:text-brand-300"
                onClick={() => read.mutate(undefined)}
              >
                {t('Mark all as read')}
              </button>
            )}
          </div>
          {!data || data.items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">{t('Nothing new.')}</p>
          ) : (
            <ul className="max-h-[26rem] divide-y overflow-y-auto">
              {data.items.map((n) => (
                <li key={n.id}>
                  <button
                    onClick={() => go(n)}
                    className="flex w-full gap-3 px-4 py-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                  >
                    <span
                      className={cx(
                        'mt-1.5 size-2 shrink-0 rounded-full',
                        n.read_at ? 'bg-transparent' : 'bg-brand-600',
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span className={cx('block text-sm', !n.read_at && 'font-medium')}>
                        {sentence(n)}
                        {!n.read_at && <span className="sr-only"> ({t('unread')})</span>}
                      </span>
                      <span className="block truncate text-sm text-zinc-600 dark:text-zinc-400">
                        {n.ref ? `${n.ref} ` : ''}
                        {n.title}
                      </span>
                      <span className="block text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                        {fmtDateTime(n.created_at)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
