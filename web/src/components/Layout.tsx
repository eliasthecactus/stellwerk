import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, BookOpen, Bug, Building2, Calendar, Cloud, Database, Folder, Gauge, Gavel, GraduationCap, Landmark, Laptop, LibraryBig, LifeBuoy, ListChecks, Lock, MapPin, MessageCircleQuestion, Network, Presentation, Scale, Server, SlidersHorizontal, Stamp, Wrench, Box, CheckSquare, Circle, ClipboardCheck, Code2, FileSignature, FileText, Flame, Inbox, KeyRound, LayoutDashboard, LogOut, Menu, Moon, ScrollText, Search as SearchIcon, SearchX, Settings, ShieldCheck, Siren, Sun, Truck, Users, UsersRound, Workflow, type LucideIcon, Trash2, Target } from 'lucide-react';
import { NotificationBell } from './Notifications';

const Icons = { Trash2, Target, BadgeCheck, BookOpen, Bug, Building2, Calendar, Cloud, Database, Folder, Gauge, Gavel, GraduationCap, Landmark, Laptop, LibraryBig, LifeBuoy, ListChecks, Lock, MapPin, MessageCircleQuestion, Network, Presentation, Scale, Server, SlidersHorizontal, Stamp, Wrench, Box, CheckSquare, Circle, ClipboardCheck, Code2, FileSignature, FileText, Flame, Inbox, KeyRound, LayoutDashboard, LogOut, Menu, Moon, ScrollText, Search: SearchIcon, SearchX, Settings, ShieldCheck, Siren, Sun, Truck, Users, UsersRound, Workflow };
import { api } from '../api';
import { L, t } from '../i18n';
import { can, useApp } from '../app-context';
import { cx } from './ui';
import { Logo, productName } from '../branding';
import { StatusBadge } from './fields';

const iconFor = (name: string) => {
  const key = name.split('-').map((p) => p[0].toUpperCase() + p.slice(1)).join('');
  return ((Icons as any)[key] || Icons.Circle) as LucideIcon;
};

function NavItem({ to, icon: Icon, children, end }: { to: string; icon: LucideIcon; children: ReactNode; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => cx('flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition',
      isActive ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800/70')}>
      <Icon className="size-4 shrink-0" />
      <span className="truncate">{children}</span>
    </NavLink>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="mt-5">
    <div className="mb-1 px-2.5 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">{title}</div>
    <div className="space-y-0.5">{children}</div>
  </div>
);

function Search() {
  const { meta } = useApp();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const { data } = useQuery({ queryKey: ['search', q], queryFn: () => api<any[]>(`/api/search?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2 });
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div ref={ref} className="relative w-full max-w-md">
      <Icons.Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-zinc-400" />
      <input className="input pl-9" placeholder={t('Search records…')} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} />
      {open && q.trim().length >= 2 && data && (
        <div className="card absolute z-40 mt-1.5 max-h-96 w-full overflow-y-auto p-1 shadow-xl">
          {data.length === 0 && <p className="px-3 py-2 text-sm text-zinc-500">{t('Nothing matches these filters.')}</p>}
          {data.map((r) => (
            <button key={r.id} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800"
              onClick={() => { setOpen(false); setQ(''); nav(`/m/${r.module}/${r.id}`); }}>
              <span className="w-20 shrink-0 font-mono text-xs text-zinc-500">{r.ref}</span>
              <span className="flex-1 truncate">{r.title}</span>
              <StatusBadge mod={meta.modules.find((m) => m.key === r.module)} status={r.status} />
            </button>
          ))}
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
    try { localStorage.setItem('theme', next ? 'dark' : 'light'); } catch { /* private mode */ }
    setDark(next);
  };
  return [dark, toggle];
}

export function Layout({ children }: { children: ReactNode }) {
  const { me, meta, orgName, branding } = useApp();
  const qc = useQueryClient();
  const [dark, toggleTheme] = useTheme();
  const [menu, setMenu] = useState(false);
  const visible = meta.modules.filter((m) => can(me, `${m.key}.read`) || can(me, `${m.key}.create`));
  const group = (g: string) => visible.filter((m) => m.group === g);
  // Whoever may delete somewhere finds what was deleted there in the recycle bin.
  const mayDelete = meta.modules.some((m) => can(me, `${m.key}.delete`));
  const admin = can(me, 'admin.users') || can(me, 'admin.settings') || can(me, 'audit.read');
  const logout = async () => { await api('/api/auth/logout', { method: 'POST' }); qc.clear(); window.location.href = '/login'; };

  const sidebar = (
    <nav className="flex h-full flex-col overflow-y-auto px-3 py-4">
      <Link to="/" className="mb-4 flex items-center gap-2.5 px-2">
        <Logo branding={branding} />
        {!branding.logo && <span className="min-w-0">
          <span className="block truncate text-sm leading-tight font-semibold">{productName(branding)}</span>
          <span className="block truncate text-xs leading-tight text-zinc-500">{orgName || 'ISMS'}</span>
        </span>}
      </Link>
      <div className="space-y-0.5">
        <NavItem to="/" end icon={Icons.LayoutDashboard}>{t('Dashboard')}</NavItem>
        <NavItem to="/work" icon={Icons.Inbox}>{t('My work')}</NavItem>
      </div>
      {group('register').length > 0 && <Group title={t('Registers')}>{group('register').map((m) => <NavItem key={m.key} to={`/m/${m.key}`} icon={iconFor(m.icon)}>{L(m.labelPlural)}</NavItem>)}</Group>}
      <Group title={t('Assurance')}>
        {group('assurance').map((m) => <NavItem key={m.key} to={`/m/${m.key}`} icon={iconFor(m.icon)}>{L(m.labelPlural)}</NavItem>)}
        {(can(me, 'frameworks.read') || can(me, 'frameworks.manage')) && <NavItem to="/frameworks" icon={Icons.LibraryBig}>{t('Frameworks')}</NavItem>}
        {(can(me, 'kpis.read') || can(me, 'kpis.manage')) && <NavItem to="/kpis" icon={Icons.Gauge}>{t('KPIs')}</NavItem>}
        {(can(me, 'acknowledgements.read') || can(me, 'acknowledgements.manage')) && <NavItem to="/acknowledgements" icon={Icons.Stamp}>{t('Acknowledgements')}</NavItem>}
        {(can(me, 'campaigns.read') || can(me, 'campaigns.manage')) && <NavItem to="/campaigns" icon={Icons.GraduationCap}>{t('Campaigns')}</NavItem>}
        {(can(me, 'reports.read') || can(me, 'reports.write') || can(me, 'reports.design')) && <NavItem to="/reports" icon={Icons.Presentation}>{t('Reports')}</NavItem>}
        <NavItem to="/gaps" icon={Icons.ListChecks}>{t('Gaps')}</NavItem>
        <NavItem to="/ask" icon={Icons.MessageCircleQuestion}>{t('Ask the ISMS')}</NavItem>
      </Group>
      {(group('work').length > 0 || can(me, 'forms.read') || can(me, 'forms.manage') || can(me, 'workflows.read') || can(me, 'workflows.manage') || mayDelete) && (
        <Group title={t('Work')}>
          {group('work').map((m) => <NavItem key={m.key} to={`/m/${m.key}`} icon={iconFor(m.icon)}>{L(m.labelPlural)}</NavItem>)}
          {(can(me, 'forms.read') || can(me, 'forms.manage')) && <NavItem to="/forms" icon={Icons.FileSignature}>{t('Forms')}</NavItem>}
          {(can(me, 'workflows.read') || can(me, 'workflows.manage')) && <NavItem to="/workflows" icon={Icons.Workflow}>{t('Workflows')}</NavItem>}
          {mayDelete && <NavItem to="/recycle-bin" icon={Icons.Trash2}>{t('Recycle bin')}</NavItem>}
        </Group>
      )}
      {admin && (
        <Group title={t('Administration')}>
          {can(me, 'admin.users') && <NavItem to="/admin/users" icon={Icons.Users}>{t('Users')}</NavItem>}
          {can(me, 'admin.users') && <NavItem to="/admin/groups" icon={Icons.UsersRound}>{t('Groups')}</NavItem>}
          {can(me, 'admin.users') && <NavItem to="/admin/roles" icon={Icons.KeyRound}>{t('Roles')}</NavItem>}
          {can(me, 'audit.read') && <NavItem to="/admin/audit" icon={Icons.ScrollText}>{t('Audit log')}</NavItem>}
          {can(me, 'admin.settings') && <NavItem to="/admin/registers" icon={Icons.SlidersHorizontal}>{t('Registers and fields')}</NavItem>}
          {can(me, 'admin.settings') && <NavItem to="/admin/settings" icon={Icons.Settings}>{t('Settings')}</NavItem>}
        </Group>
      )}
      <div className="mt-auto space-y-0.5 pt-5">
        <NavItem to="/docs" icon={Icons.BookOpen}>{t('Documentation')}</NavItem>
        <NavItem to="/developers" icon={Icons.Code2}>{t('API & MCP')}</NavItem>
        <div className="px-2.5 pt-2 text-[11px] text-zinc-400">v{meta.version}</div>
      </div>
    </nav>
  );

  // The report type editor is a workspace of its own and takes the whole area.
  const wide = useLocation().pathname.startsWith('/reports/types/');
  return (
    <div className="flex min-h-screen">
      {!wide && <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-60 border-r bg-white lg:block dark:bg-zinc-900">{sidebar}</aside>}
      {menu && (
        <div className={cx('fixed inset-0 z-40', !wide && 'lg:hidden')} onClick={() => setMenu(false)}>
          <div className="absolute inset-0 bg-zinc-950/50" />
          <aside className="relative h-full w-64 border-r bg-white dark:bg-zinc-900">{sidebar}</aside>
        </div>
      )}
      <div className={cx('flex min-w-0 flex-1 flex-col', !wide && 'lg:pl-60')}>
        <header className="no-print sticky top-0 z-20 flex h-14 items-center gap-3 border-b bg-white/85 px-4 backdrop-blur sm:px-6 dark:bg-zinc-900/85">
          <button className={cx('rounded-lg p-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800', !wide && 'lg:hidden')} onClick={() => setMenu(true)} aria-label="Menu"><Icons.Menu className="size-5" /></button>
          <Search />
          <div className="ml-auto flex items-center gap-1">
            <NotificationBell />
            <button onClick={toggleTheme} aria-label={dark ? t('Light') : t('Dark')} title={dark ? t('Light') : t('Dark')} className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
              {dark ? <Icons.Sun className="size-4" /> : <Icons.Moon className="size-4" />}
            </button>
            <Link to="/profile" className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <span className="flex size-7 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700 dark:bg-brand-500/20 dark:text-brand-300">{me.name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase()}</span>
              <span className="hidden max-w-40 truncate sm:block">{me.name}</span>
            </Link>
            <button onClick={logout} aria-label={t('Sign out')} title={t('Sign out')} className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"><Icons.LogOut className="size-4" /></button>
          </div>
        </header>
        <main className={wide ? 'min-w-0 flex-1' : 'mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:py-8'}>{children}</main>
      </div>
    </div>
  );
}
