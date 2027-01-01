import {
  ArrowLeft,
  BadgeCheck,
  BookOpen,
  Box,
  Bug,
  Building2,
  Calendar,
  CheckSquare,
  ChevronRight,
  Circle,
  ClipboardCheck,
  Cloud,
  Code2,
  Database,
  FilePlus2,
  FileSignature,
  FileText,
  Flame,
  Folder,
  Gauge,
  Gavel,
  GraduationCap,
  Inbox,
  KeyRound,
  Landmark,
  Laptop,
  LayoutDashboard,
  LibraryBig,
  LifeBuoy,
  ListChecks,
  Lock,
  LogOut,
  MapPin,
  Menu,
  MessageCircleQuestion,
  Moon,
  Network,
  Pin,
  PinOff,
  Plus,
  Presentation,
  Scale,
  ScrollText,
  Search,
  SearchX,
  Server,
  Settings,
  ShieldCheck,
  Siren,
  SlidersHorizontal,
  Stamp,
  Sun,
  Target,
  Trash2,
  Truck,
  User,
  UserCheck,
  Users,
  UsersRound,
  Workflow,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { Me, Meta } from './api';
import { L, t } from './i18n';
import { can } from './app-context';

export const Icons = {
  ArrowLeft,
  BadgeCheck,
  BookOpen,
  Box,
  Bug,
  Building2,
  Calendar,
  CheckSquare,
  ChevronRight,
  Circle,
  ClipboardCheck,
  Cloud,
  Code2,
  Database,
  FilePlus2,
  FileSignature,
  FileText,
  Flame,
  Folder,
  Gauge,
  Gavel,
  GraduationCap,
  Inbox,
  KeyRound,
  Landmark,
  Laptop,
  LayoutDashboard,
  LibraryBig,
  LifeBuoy,
  ListChecks,
  Lock,
  LogOut,
  MapPin,
  Menu,
  MessageCircleQuestion,
  Moon,
  Network,
  Pin,
  PinOff,
  Plus,
  Presentation,
  Scale,
  ScrollText,
  Search,
  SearchX,
  Server,
  Settings,
  ShieldCheck,
  Siren,
  SlidersHorizontal,
  Stamp,
  Sun,
  Target,
  Trash2,
  Truck,
  User,
  UserCheck,
  Users,
  UsersRound,
  Workflow,
  Wrench,
};

/** Icons are named as in the register definitions: 'shield-check'. */
export const iconFor = (name: string) => {
  const key = name
    .split('-')
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join('');
  return (Icons as Record<string, LucideIcon | undefined>)[key] || Icons.Circle;
};

export type NavEntry = { id: string; to: string; label: string; icon: string };
export type NavSection = { key: string; title: string; items: NavEntry[] };
export type Nav = {
  top: NavEntry[];
  sections: NavSection[];
  admin: NavEntry[];
  account: NavEntry[];
  create: NavEntry[];
};

/** `perms`: one of these is needed. `show`: a condition that is no single permission. */
type Page = {
  id: string;
  to: string;
  label: string;
  icon: string;
  perms?: string[];
  show?: (me: Me, meta: Meta) => boolean;
};
const P = {
  // Who may make a plan or a policy finds something to start from.
  templates: {
    id: 'templates',
    to: '/templates',
    label: 'Templates',
    icon: 'file-plus2',
    show: (me, meta) => meta.modules.some((m) => m.controlled && can(me, `${m.key}.create`)),
  },
  frameworks: {
    id: 'frameworks',
    to: '/frameworks',
    label: 'Frameworks',
    icon: 'library-big',
    perms: ['frameworks.read', 'frameworks.manage'],
  },
  // The gap check looks at the registers a person may read. Without one it has nothing to say.
  gaps: {
    id: 'gaps',
    to: '/gaps',
    label: 'Gaps',
    icon: 'list-checks',
    show: (me, meta) => meta.modules.some((m) => can(me, `${m.key}.read`)),
  },
  accessReviews: {
    id: 'access-reviews',
    to: '/access-reviews',
    label: 'Access reviews',
    icon: 'user-check',
    perms: ['access_reviews.read', 'access_reviews.manage'],
  },
  campaigns: {
    id: 'campaigns',
    to: '/training-campaigns',
    label: 'Training campaigns',
    icon: 'graduation-cap',
    perms: ['campaigns.read', 'campaigns.manage'],
  },
  acknowledgements: {
    id: 'acknowledgements',
    to: '/acknowledgements',
    label: 'Acknowledgements',
    icon: 'stamp',
    perms: ['acknowledgements.read', 'acknowledgements.manage'],
  },
  kpis: { id: 'kpis', to: '/kpis', label: 'KPIs', icon: 'gauge', perms: ['kpis.read', 'kpis.manage'] },
  reports: {
    id: 'reports',
    to: '/reports',
    label: 'Reports',
    icon: 'presentation',
    perms: ['reports.read', 'reports.write', 'reports.design'],
  },
  forms: { id: 'forms', to: '/forms', label: 'Forms', icon: 'file-signature', perms: ['forms.read', 'forms.manage'] },
  workflows: {
    id: 'workflows',
    to: '/workflows',
    label: 'Workflows',
    icon: 'workflow',
    perms: ['workflows.read', 'workflows.manage'],
  },
} satisfies Record<string, Page>;

/** The pages of an area that are not registers. They come after its registers. The areas themselves and the area of a register come from the server. */
const PAGES: Record<string, Page[]> = {
  governance: [P.templates],
  compliance: [P.frameworks, P.gaps],
  operations: [P.accessReviews],
  awareness: [P.campaigns, P.acknowledgements],
  reporting: [P.kpis, P.reports],
  work: [P.forms, P.workflows],
};

/** The built-in registers in the order they are read in a section: context before rules, plan before audit. Own registers follow. */
const ORDER = [
  'context_issues',
  'interested_parties',
  'obligations',
  'objectives',
  'policies',
  'exceptions',
  'assets',
  'risks',
  'threats',
  'vulnerabilities',
  'controls',
  'evidence',
  'incidents',
  'suppliers',
  'trainings',
  'bia',
  'bc_plans',
  'bc_exercises',
  'processing_activities',
  'dpias',
  'audit_programme',
  'audits',
  'findings',
  'corrective_actions',
  'tasks',
];
const rank = (key: string) => {
  const i = ORDER.indexOf(key);
  return i < 0 ? ORDER.length : i;
};

/** `chat` says whether the AI chat is set up and switched on for this person. Without it the entry is left out. */
export function buildNav(me: Me, meta: Meta, chat = false): Nav {
  const visible = meta.modules
    .filter((m) => can(me, `${m.key}.read`) || can(me, `${m.key}.create`))
    .sort((a, b) => rank(a.key) - rank(b.key));
  const sections = meta.areas
    .map((area) => ({
      key: area.key,
      title: L(area.label),
      items: [
        ...visible
          .filter((m) => (meta.areas.some((a) => a.key === m.area) ? m.area : 'more') === area.key)
          .map((m) => ({ id: `m:${m.key}`, to: `/m/${m.key}`, label: L(m.labelPlural), icon: m.icon })),
        ...(PAGES[area.key] ?? [])
          .filter((p: Page) => (!p.perms || p.perms.some((x) => can(me, x))) && (!p.show || p.show(me, meta)))
          .map((p) => ({ id: p.id, to: p.to, label: t(p.label), icon: p.icon })),
      ],
    }))
    .filter((s) => s.items.length);

  const admin: NavEntry[] = [];
  if (can(me, 'admin.users'))
    admin.push(
      { id: 'admin:users', to: '/admin/users', label: t('Users'), icon: 'users' },
      { id: 'admin:groups', to: '/admin/groups', label: t('Groups'), icon: 'users-round' },
      { id: 'admin:roles', to: '/admin/roles', label: t('Roles'), icon: 'key-round' },
    );
  if (can(me, 'audit.read'))
    admin.push({ id: 'admin:audit', to: '/admin/audit', label: t('Audit log'), icon: 'scroll-text' });
  if (can(me, 'admin.settings'))
    admin.push(
      { id: 'admin:registers', to: '/admin/registers', label: t('Registers and fields'), icon: 'sliders-horizontal' },
      { id: 'admin:settings', to: '/admin/settings', label: t('Settings'), icon: 'settings' },
    );

  const account: NavEntry[] = [
    { id: 'profile', to: '/profile', label: t('Profile'), icon: 'user' },
    { id: 'docs', to: '/docs', label: t('Documentation'), icon: 'book-open' },
    { id: 'developers', to: '/developers', label: t('API & MCP'), icon: 'code2' },
  ];
  // Whoever may delete somewhere finds what was deleted there in the recycle bin.
  if (meta.modules.some((m) => can(me, `${m.key}.delete`)))
    account.push({ id: 'recycle-bin', to: '/recycle-bin', label: t('Recycle bin'), icon: 'trash2' });

  const create = meta.modules
    .filter((m) => can(me, `${m.key}.create`))
    .map((m) => ({ id: `new:${m.key}`, to: `/m/${m.key}`, label: `${t('New')}: ${L(m.label)}`, icon: 'plus' }));
  const top: NavEntry[] = [
    { id: 'dashboard', to: '/', label: t('Dashboard'), icon: 'layout-dashboard' },
    { id: 'work', to: '/work', label: t('My work'), icon: 'inbox' },
    ...(chat ? [{ id: 'ask', to: '/ask', label: t('Ask the ISMS'), icon: 'message-circle-question' }] : []),
  ];
  return { top, sections, admin, account, create };
}

/** The entry the address belongs to. Of two entries on one page (an entry may carry a query) the one whose query fits wins. */
export function activeEntry(entries: NavEntry[], pathname: string, search: string): NavEntry | null {
  const have = new URLSearchParams(search);
  let best: NavEntry | null = null;
  let bestScore = -1;
  for (const e of entries) {
    const [path, query] = e.to.split('?');
    if (!(path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`))) continue;
    let score = path.length * 2;
    if (query) {
      if (![...new URLSearchParams(query)].every(([k, v]) => have.get(k) === v)) continue;
      score += 1;
    }
    if (score > bestScore) {
      best = e;
      bestScore = score;
    }
  }
  return best;
}

/** A list of keys a person keeps in this browser: pinned entries, open sections. */
export function readKept(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
export function writeKept(key: string, value: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
}
