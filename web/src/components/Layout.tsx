import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { NotificationBell } from './Notifications';
import { api } from '../api';
import { t } from '../i18n';
import { forgetKept, useApp } from '../app-context';
import { cx } from './ui';
import { Logo, productName } from '../branding';
import { Icons, activeEntry, buildNav, iconFor, readKept, writeKept, type NavEntry } from '../nav';
import { CommandPalette } from './CommandPalette';
import { ErrorBoundary } from './ErrorBoundary';
import { useIntegrations } from './AiAssist';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function NavItem({
  entry,
  active,
  pinned,
  onPin,
}: {
  entry: NavEntry;
  active: boolean;
  pinned?: boolean;
  onPin?: () => void;
}) {
  const Icon = iconFor(entry.icon);
  return (
    <div className="group/item relative">
      <Link
        to={entry.to}
        title={entry.label}
        aria-current={active ? 'page' : undefined}
        className={cx(
          'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition',
          onPin && 'pr-8',
          active
            ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300'
            : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800/70',
        )}
      >
        <Icon className="size-4 shrink-0" />
        <span className="truncate">{entry.label}</span>
      </Link>
      {onPin && (
        <button
          onClick={onPin}
          title={pinned ? t('Unpin') : t('Pin to the top')}
          aria-label={`${pinned ? t('Unpin') : t('Pin to the top')}: ${entry.label}`}
          className="absolute top-1 right-1 rounded-md p-1 text-zinc-400 opacity-0 transition group-hover/item:opacity-100 [@media(hover:none)]:opacity-60 hover:bg-zinc-200 hover:text-zinc-700 focus-visible:opacity-100 dark:hover:bg-zinc-700 dark:hover:text-zinc-200"
        >
          {pinned ? <Icons.PinOff className="size-3.5" /> : <Icons.Pin className="size-3.5" />}
        </button>
      )}
    </div>
  );
}

function Section({
  title,
  count,
  open,
  onToggle,
  children,
}: {
  title: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="mt-1">
      <button
        onClick={onToggle}
        title={title}
        aria-expanded={open}
        className={cx(
          'flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-semibold tracking-wider uppercase hover:bg-zinc-100 dark:hover:bg-zinc-800/70',
          open ? 'text-zinc-800 dark:text-zinc-200' : 'text-zinc-500 dark:text-zinc-400',
        )}
      >
        <Icons.ChevronRight className={cx('size-3.5 shrink-0 transition-transform', open && 'rotate-90')} />
        <span className="flex-1 truncate">{title}</span>
        {!open && <span className="font-normal tracking-normal text-zinc-500 dark:text-zinc-400">{count}</span>}
      </button>
      {/* The line and the indent tie the entries to the section they belong to. */}
      {open && (
        <div className="mt-0.5 mb-2 ml-[15px] space-y-0.5 border-l border-zinc-200 pl-1.5 dark:border-zinc-800">
          {children}
        </div>
      )}
    </div>
  );
}

/** Profile, help and sign out, behind the name in the header. */
function UserMenu({ entries, onLogout }: { entries: NavEntry[]; onLogout: () => void }) {
  const { me } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
      >
        <span className="flex size-7 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700 dark:bg-brand-500/20 dark:text-brand-300">
          {me.name
            .split(' ')
            .map((p) => p[0])
            .slice(0, 2)
            .join('')
            .toUpperCase()}
        </span>
        <span className="hidden max-w-40 truncate sm:block">{me.name}</span>
      </button>
      {open && (
        <div role="menu" className="card absolute right-0 z-40 mt-1.5 w-56 p-1 shadow-xl">
          <div className="truncate px-2.5 py-1.5 text-xs text-zinc-500 dark:text-zinc-400">{me.email}</div>
          {entries.map((e) => {
            const Icon = iconFor(e.icon);
            return (
              <Link
                key={e.id}
                role="menuitem"
                to={e.to}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <Icon className="size-4 shrink-0" />
                {e.label}
              </Link>
            );
          })}
          <div className="my-1 border-t" />
          <button
            role="menuitem"
            onClick={onLogout}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <Icons.LogOut className="size-4 shrink-0" />
            {t('Sign out')}
          </button>
        </div>
      )}
    </div>
  );
}

export function useTheme(): [boolean, () => void] {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('theme', next ? 'dark' : 'light');
    } catch {
      /* private mode */
    }
    setDark(next);
  };
  return [dark, toggle];
}

export function Layout({ children }: { children: ReactNode }) {
  const { me, meta, orgName, branding } = useApp();
  const qc = useQueryClient();
  const [dark, toggleTheme] = useTheme();
  const [menu, setMenu] = useState(false);
  const [palette, setPalette] = useState(false);
  const { pathname, search } = useLocation();
  const chat = !!useIntegrations()?.ai.chat;
  const nav = useMemo(() => buildNav(me, meta, chat), [me, meta, chat]);
  // The conversation with the assistant and the unsaved record forms of this person go with them.
  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    forgetKept(me.id);
    qc.clear();
    window.location.href = '/login';
  };

  const inAdmin = pathname.startsWith('/admin');
  const pinnable = useMemo(() => nav.sections.flatMap((s) => s.items), [nav]);
  const active = activeEntry([...nav.top, ...pinnable, ...nav.admin], pathname, search);
  const activeSection = nav.sections.find((s) => s.items.some((i) => i.id === active?.id))?.key;

  // Pins and open sections are kept per person in this browser.
  const pinsKey = `nav:pins:${me.id}`;
  const openKey = `nav:open:${me.id}`;
  const [pins, setPins] = useState(() => readKept(pinsKey));
  const [kept, setKept] = useState(() => readKept(openKey));
  // The section of the current page is open without being kept, until it is closed by hand.
  const [hidden, setHidden] = useState<string | null>(null);
  const togglePin = (id: string) => {
    const next = pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id];
    setPins(next);
    writeKept(pinsKey, next);
  };
  const isOpen = (key: string) => kept.includes(key) || (key === activeSection && hidden !== key);
  const toggle = (key: string) => {
    const open = isOpen(key);
    const next = open ? kept.filter((k) => k !== key) : [...kept, key];
    setKept(next);
    writeKept(openKey, next);
    // Only the section of the current page can be hidden. Opening another one must not bring a closed one back.
    if (key === activeSection) setHidden(open ? key : null);
  };
  useEffect(() => {
    setHidden(null);
  }, [activeSection]);
  useEffect(() => {
    setMenu(false);
  }, [pathname, search]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const pinned = pins.map((id) => pinnable.find((e) => e.id === id)).filter((e): e is NavEntry => !!e);
  const palettePages = useMemo(
    () => [
      ...nav.top,
      ...nav.sections.flatMap((s) => s.items.map((i) => ({ ...i, hint: s.title }))),
      ...nav.admin.map((i) => ({ ...i, hint: t('Administration') })),
      ...nav.account,
    ],
    [nav],
  );

  const brand = (
    <Link to="/" className="mb-4 flex items-center gap-2.5 px-2">
      <Logo branding={branding} />
      {!branding.logo && (
        <span className="min-w-0">
          <span className="block truncate text-sm leading-tight font-semibold">{productName(branding)}</span>
          <span className="block truncate text-xs leading-tight text-zinc-500 dark:text-zinc-400">
            {orgName || 'ISMS'}
          </span>
        </span>
      )}
    </Link>
  );
  const sidebar = inAdmin ? (
    <nav className="flex h-full flex-col overflow-y-auto px-3 py-4">
      {brand}
      <Link
        to="/"
        className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800/70"
      >
        <Icons.ArrowLeft className="size-4 shrink-0" />
        {t('Back to the ISMS')}
      </Link>
      <div className="mt-4 mb-1 px-2.5 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
        {t('Administration')}
      </div>
      <div className="space-y-0.5">
        {nav.admin.map((e) => (
          <NavItem key={e.id} entry={e} active={active?.id === e.id} />
        ))}
      </div>
      <div className="mt-auto px-2.5 pt-5 text-[11px] text-zinc-500 dark:text-zinc-400">v{meta.version}</div>
    </nav>
  ) : (
    <nav className="flex h-full flex-col overflow-y-auto px-3 py-4">
      {brand}
      <div className="space-y-0.5">
        {nav.top.map((e) => (
          <NavItem key={e.id} entry={e} active={active?.id === e.id} />
        ))}
      </div>
      {pinned.length > 0 && (
        <div className="mt-4">
          <div className="mb-1 px-2.5 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
            {t('Pinned')}
          </div>
          <div className="space-y-0.5">
            {pinned.map((e) => (
              <NavItem key={e.id} entry={e} active={active?.id === e.id} pinned onPin={() => togglePin(e.id)} />
            ))}
          </div>
        </div>
      )}
      <div className="mt-4">
        {nav.sections.map((s) => (
          <Section
            key={s.key}
            title={s.title}
            count={s.items.length}
            open={isOpen(s.key)}
            onToggle={() => toggle(s.key)}
          >
            {s.items.map((e) => (
              <NavItem
                key={e.id}
                entry={e}
                active={active?.id === e.id}
                pinned={pins.includes(e.id)}
                onPin={() => togglePin(e.id)}
              />
            ))}
          </Section>
        ))}
      </div>
      <div className="mt-auto space-y-0.5 pt-5">
        {nav.admin.length > 0 && (
          <NavItem
            entry={{ id: 'admin', to: nav.admin[0].to, label: t('Administration'), icon: 'settings' }}
            active={false}
          />
        )}
        <div className="px-2.5 pt-2 text-[11px] text-zinc-500 dark:text-zinc-400">v{meta.version}</div>
      </div>
    </nav>
  );

  // The report type editor is a workspace of its own and takes the whole area.
  const wide = pathname.startsWith('/reports/types/');
  return (
    <div className="flex min-h-screen">
      {!wide && (
        <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-60 border-r bg-white lg:block dark:bg-zinc-900">
          {sidebar}
        </aside>
      )}
      {menu && (
        <div className={cx('fixed inset-0 z-40', !wide && 'lg:hidden')} onClick={() => setMenu(false)}>
          <div className="absolute inset-0 bg-zinc-950/50" />
          <aside
            className="relative h-full w-64 border-r bg-white dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebar}
          </aside>
        </div>
      )}
      <div className={cx('flex min-w-0 flex-1 flex-col', !wide && 'lg:pl-60')}>
        <header className="no-print sticky top-0 z-20 flex h-14 items-center gap-3 border-b bg-white/85 px-4 backdrop-blur sm:px-6 dark:bg-zinc-900/85">
          <button
            className={cx('rounded-lg p-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800', !wide && 'lg:hidden')}
            onClick={() => setMenu(true)}
            aria-label={t('Menu')}
          >
            <Icons.Menu className="size-5" />
          </button>
          <button
            onClick={() => setPalette(true)}
            className="input flex w-full max-w-md items-center gap-2.5 text-left text-zinc-500 dark:text-zinc-400"
          >
            <Icons.Search className="size-4 shrink-0" />
            <span className="flex-1 truncate">{t('Search or jump to…')}</span>
            <kbd className="hidden rounded border px-1.5 py-0.5 text-[10px] sm:block">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
          </button>
          <div className="ml-auto flex items-center gap-1">
            <NotificationBell />
            <button
              onClick={toggleTheme}
              aria-label={dark ? t('Light') : t('Dark')}
              title={dark ? t('Light') : t('Dark')}
              className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              {dark ? <Icons.Sun className="size-4" /> : <Icons.Moon className="size-4" />}
            </button>
            <UserMenu entries={nav.account} onLogout={logout} />
          </div>
        </header>
        {/* A page that fails to render leaves the sidebar and the header in place, and going to another page clears the error. */}
        <main className={wide ? 'min-w-0 flex-1' : 'mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:py-8'}>
          <ErrorBoundary resetKey={pathname + search}>{children}</ErrorBoundary>
        </main>
      </div>
      {palette && <CommandPalette pages={palettePages} create={nav.create} onClose={() => setPalette(false)} />}
    </div>
  );
}
