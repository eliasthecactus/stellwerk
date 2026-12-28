import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { t } from '../i18n';
import { useApp } from '../app-context';
import { Icons, iconFor, type NavEntry } from '../nav';
import { cx } from './ui';
import { StatusBadge } from './fields';

type Hit = { id: string; module: string; ref: string; title: string; status: string };
type Row = { key: string; group: string; run: () => void; entry?: NavEntry & { hint?: string }; hit?: Hit };

/** One box for everything: jump to a page, start a new record, or find a record. Opened with Ctrl+K or Cmd+K. */
export function CommandPalette({
  pages,
  create,
  onClose,
}: {
  pages: (NavEntry & { hint?: string })[];
  create: NavEntry[];
  onClose: () => void;
}) {
  const { meta } = useApp();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const text = q.trim().toLowerCase();
  const { data: hits } = useQuery({
    queryKey: ['search', q],
    queryFn: () => api<Hit[]>(`/api/search?q=${encodeURIComponent(q)}`),
    enabled: text.length >= 2,
  });

  const rows = useMemo(() => {
    const go = (to: string, state?: unknown) => () => {
      onClose();
      void nav(to, state ? { state } : undefined);
    };
    const fits = (e: NavEntry & { hint?: string }) =>
      !text || e.label.toLowerCase().includes(text) || (e.hint ?? '').toLowerCase().includes(text);
    // A page whose own name fits comes before one that only sits in a section of that name.
    const named = (e: NavEntry) => (text && e.label.toLowerCase().includes(text) ? 0 : 1);
    const out: Row[] = pages
      .filter(fits)
      .sort((a, b) => named(a) - named(b))
      .map((e) => ({ key: e.id, group: t('Pages'), run: go(e.to), entry: e }));
    // Without a search text the list of pages is long enough.
    if (text)
      out.push(
        ...create
          .filter(fits)
          .map((e) => ({ key: e.id, group: t('Actions'), run: go(e.to, { create: true }), entry: e })),
      );
    if (text.length >= 2)
      out.push(
        ...(hits ?? []).map((h) => ({
          key: `r:${h.id}`,
          group: t('Records'),
          run: go(`/m/${h.module}/${h.id}`),
          hit: h,
        })),
      );
    return out;
  }, [pages, create, hits, text, nav, onClose]);

  useEffect(() => {
    setAt(0);
  }, [text]);
  useEffect(() => {
    list.current?.querySelector('[data-at="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAt((i) => Math.min(i + 1, rows.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAt((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      rows[at]?.run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  // Above a dialog (z-50, drawn at the end of the page): the keys open the palette while a dialog is open as well.
  return (
    <div className="no-print fixed inset-0 z-[55] flex items-start justify-center px-4 pt-[12vh]" onMouseDown={onClose}>
      <div className="absolute inset-0 bg-zinc-950/40" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('Search or jump to…')}
        className="card relative w-full max-w-xl overflow-hidden shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b px-4">
          <Icons.Search className="size-4 shrink-0 text-zinc-400" />
          <input
            autoFocus
            className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-zinc-400"
            placeholder={t('Search or jump to…')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={key}
          />
          <kbd className="rounded border px-1.5 py-0.5 text-[10px] text-zinc-500 dark:text-zinc-400">Esc</kbd>
        </div>
        <div ref={list} className="max-h-[55vh] overflow-y-auto p-1.5">
          {rows.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-zinc-500 dark:text-zinc-400">{t('Nothing found.')}</p>
          )}
          {rows.map((r, i) => {
            const Icon = r.entry ? iconFor(r.entry.icon) : null;
            return (
              <div key={r.key}>
                {(i === 0 || rows[i - 1].group !== r.group) && (
                  <div className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                    {r.group}
                  </div>
                )}
                <button
                  data-at={i === at}
                  onMouseMove={() => setAt(i)}
                  onClick={r.run}
                  className={cx(
                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm',
                    i === at
                      ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300'
                      : 'text-zinc-700 dark:text-zinc-300',
                  )}
                >
                  {r.entry && Icon && (
                    <>
                      <Icon className="size-4 shrink-0" />
                      <span className="flex-1 truncate">{r.entry.label}</span>
                      {r.entry.hint && (
                        <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400">{r.entry.hint}</span>
                      )}
                    </>
                  )}
                  {r.hit && (
                    <>
                      <span className="w-20 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                        {r.hit.ref}
                      </span>
                      <span className="flex-1 truncate">{r.hit.title}</span>
                      <StatusBadge mod={meta.modules.find((m) => m.key === r.hit!.module)} status={r.hit.status} />
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
