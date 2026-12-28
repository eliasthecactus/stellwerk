import { all, run, parse } from '../db.js';
import { encrypt, decrypt } from '../crypto.js';
import { HttpError, isEmail, noTrailingSlash } from '../http.js';
import { accessDefaults, normalizeAccess, type Access } from './acl.js';
import type { RiskMethod, ScaleLevel } from '../shared.js';
import { DEFAULT_METHOD, DEFAULT_PROTECTION } from './riskDefaults.js';

export type People = { users: string[]; groups: string[] };
/** Approvers of a document type. With `all`, every user and one member of every group must approve before it is published. */
export type Approvers = People & { all?: boolean };
export type Settings = {
  general: { orgName: string; locale: 'en' | 'de' };
  /**
   * Look of the site, mails and reports. Logos are data URLs, so they travel with the settings and need no file store.
   * `mailLogo` is a PNG the browser renders from the light logo, because mail clients do not show SVG or WebP.
   */
  branding: { name: string; accent: string; logo: string; logoDark: string; mailLogo: string };
  auth: {
    localEnabled: boolean;
    oidc: {
      enabled: boolean;
      issuer: string;
      clientId: string;
      clientSecret: string;
      scopes: string;
      groupsClaim: string;
      autoProvision: boolean;
      buttonLabel: string;
      defaultGroupId: string;
      domains: string;
    };
  };
  scim: { enabled: boolean };
  mail: {
    transport: 'none' | 'smtp' | 'graph';
    from: string;
    smtp: { host: string; port: number; security: 'tls' | 'starttls' | 'none'; user: string; password: string };
    graph: { tenantId: string; clientId: string; clientSecret: string; sender: string };
  };
  /** Password for encrypted backups (empty: backups are not encrypted) and who hears about failed ones. */
  backup: { password: string; notify: string };
  ai: {
    provider: AiProvider;
    baseUrl: string;
    apiKey: string;
    model: string;
    shareContext: boolean;
    foundryApi: 'auto' | 'openai' | 'anthropic';
  };
  integrations: {
    d3: { enabled: boolean; baseUrl: string; apiKey: string; repositoryId: string };
    topdesk: {
      enabled: boolean;
      baseUrl: string;
      username: string;
      password: string;
      /** Keeps the asset register in line with TOPdesk asset management. */
    };
    m365: { enabled: boolean; tenantId: string; clientId: string; clientSecret: string };
    /** Tenable Vulnerability Management (cloud) or Tenable Security Center (on premises): searched to link its vulnerabilities and assets, read only. */
    tenable: { enabled: boolean; product: 'vm' | 'sc'; baseUrl: string; accessKey: string; secretKey: string };
  };
  /** Trusted reverse proxies and the rules for who may reach which part of the server. */
  access: Access;
  /** Mails about what is due: one when a date comes close or passes, and a summary once a week. */
  notifications: {
    reminders: boolean;
    reminderDays: number;
    digest: boolean;
    digestWeekday: number;
    digestHour: number;
  };
  /** The highest risk score that needs no formal acceptance. 0: no appetite is set. The method is saved through services/riskMethod.ts. */
  risk: { appetite: number; method: RiskMethod; protection: ScaleLevel[] };
  /** Exceptions to policies and controls: the longest an exception may run, and whether its requester or owner may approve it (small teams). */
  exceptions: { maxMonths: number; selfApproval: boolean };
  /**
   * Protection needs that flow (services/protection.ts): which level of the protection scale a business process asks
   * for availability (by criticality and RTO), and a processing activity for confidentiality and integrity. 0: none.
   */
  protectionFlow: {
    criticality: { low: number; medium: number; high: number; critical: number };
    rto: { hours: number; level: number }[];
    sensitive: number;
    personal: number;
    integrity: number;
  };
  /** Data protection: the data protection advisor (DSG Art. 10), shown on DPIAs and in the register. */
  privacy: { advisorName: string; advisorEmail: string };
  /** Training: below this completion a campaign is a gap. Per-person phishing results only where a staff agreement allows them. */
  training: { completionThreshold: number; phishingPerPerson: boolean };
  /**
   * Vulnerability management: the deadlines for fixing by severity (shorter when listed as known exploited, or when an
   * affected asset is reachable from the internet), who owns a record when no asset says so, and the public sources of
   * CVE data. The sources are off until an administrator allows the server to reach them; only CVE IDs are sent.
   */
  vulnerabilities: {
    sla: {
      critical: number;
      high: number;
      medium: number;
      low: number;
      kevDays: number;
      internetFacingFactor: number;
      from: 'first_seen' | 'record_created';
    };
    defaultOwnerId: string;
    feeds: { nvd: { enabled: boolean; apiKey: string }; kev: { enabled: boolean }; epss: { enabled: boolean } };
  };
  /**
   * Document control. Per document type (or '*' for every type): who reviews and who may approve, in addition to the
   * permission <register>.approve. Empty: nobody reviews, everyone with the permission approves.
   */
  documents: {
    reviewers: Record<string, People>;
    approvers: Record<string, Approvers>;
    selfApproval: boolean;
    freezeSource: boolean;
    checkSource: boolean;
    /** The d.3 states that count as released, compared without regard to case. */
    releasedStates: string[];
  };
  /** Deadlines for reporting an incident to an authority, counted from the moment it was detected. */
  incidents: { deadlines: IncidentDeadline[] };
};
export type IncidentDeadline = {
  id: string;
  name: string;
  hours: number;
  enabled: boolean;
  /** Which incidents the deadline is for. */
  applies: 'all' | 'severe' | 'personal_data' | 'security_severe';
};
export const AI_PROVIDERS = ['none', 'anthropic', 'openai', 'openrouter', 'litellm', 'foundry'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

const defaults: Settings = {
  general: { orgName: '', locale: 'en' },
  branding: { name: '', accent: '', logo: '', logoDark: '', mailLogo: '' },
  auth: {
    localEnabled: true,
    oidc: {
      enabled: false,
      issuer: '',
      clientId: '',
      clientSecret: '',
      scopes: 'openid profile email',
      groupsClaim: 'groups',
      autoProvision: true,
      buttonLabel: 'Sign in with Microsoft',
      defaultGroupId: '',
      domains: '',
    },
  },
  scim: { enabled: false },
  mail: {
    transport: 'none',
    from: '',
    smtp: { host: '', port: 587, security: 'starttls', user: '', password: '' },
    graph: { tenantId: '', clientId: '', clientSecret: '', sender: '' },
  },
  backup: { password: '', notify: '' },
  ai: { provider: 'none', baseUrl: '', apiKey: '', model: '', shareContext: true, foundryApi: 'auto' },
  integrations: {
    d3: { enabled: false, baseUrl: '', apiKey: '', repositoryId: '' },
    topdesk: { enabled: false, baseUrl: '', username: '', password: '' },
    m365: { enabled: false, tenantId: '', clientId: '', clientSecret: '' },
    tenable: { enabled: false, product: 'vm', baseUrl: 'https://cloud.tenable.com', accessKey: '', secretKey: '' },
  },
  access: accessDefaults,
  notifications: { reminders: true, reminderDays: 7, digest: true, digestWeekday: 1, digestHour: 7 },
  risk: { appetite: 0, method: DEFAULT_METHOD, protection: DEFAULT_PROTECTION },
  exceptions: { maxMonths: 12, selfApproval: false },
  protectionFlow: {
    criticality: { low: 0, medium: 2, high: 4, critical: 5 },
    rto: [
      { hours: 4, level: 5 },
      { hours: 24, level: 4 },
      { hours: 72, level: 3 },
    ],
    sensitive: 4,
    personal: 3,
    integrity: 2,
  },
  privacy: { advisorName: '', advisorEmail: '' },
  training: { completionThreshold: 90, phishingPerPerson: false },
  vulnerabilities: {
    sla: { critical: 15, high: 30, medium: 90, low: 180, kevDays: 14, internetFacingFactor: 0.5, from: 'first_seen' },
    defaultOwnerId: '',
    feeds: { nvd: { enabled: false, apiKey: '' }, kev: { enabled: false }, epss: { enabled: false } },
  },
  documents: {
    reviewers: {},
    approvers: {},
    selfApproval: false,
    freezeSource: false,
    checkSource: true,
    releasedStates: ['Freigabe', 'Freigegeben', 'FR', 'Released'],
  },
  // Switched off until an administrator decides which duties apply to the organisation.
  incidents: {
    deadlines: [
      {
        id: 'ch-isg',
        name: 'Cyberattack on critical infrastructure: report to the BACS (Swiss Information Security Act)',
        hours: 24,
        enabled: false,
        applies: 'security_severe',
      },
      {
        id: 'nis2-early',
        name: 'NIS 2: early warning to the CSIRT or authority',
        hours: 24,
        enabled: false,
        applies: 'severe',
      },
      { id: 'nis2-notification', name: 'NIS 2: incident notification', hours: 72, enabled: false, applies: 'severe' },
      {
        id: 'gdpr-breach',
        name: 'GDPR: personal data breach to the supervisory authority',
        hours: 72,
        enabled: false,
        applies: 'personal_data',
      },
    ],
  },
};
export const DEADLINE_APPLIES = ['all', 'severe', 'personal_data', 'security_severe'] as const;

const SECRET_PATHS = [
  'backup.password',
  'auth.oidc.clientSecret',
  'mail.smtp.password',
  'mail.graph.clientSecret',
  'ai.apiKey',
  'integrations.d3.apiKey',
  'integrations.topdesk.password',
  'integrations.m365.clientSecret',
  'integrations.tenable.accessKey',
  'integrations.tenable.secretKey',
  'vulnerabilities.feeds.nvd.apiKey',
];
export const MASK = '********';
/** No address is longer. A browser takes about this many characters. */
const MAX_ADDRESS = 2000;
const LOGO = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

/** A group of settings, where one is expected. The code checks what really stands there. */
type Node = Record<string, unknown> | null | undefined;
const get = (o: unknown, path: string) => path.split('.').reduce<unknown>((x, k) => (x as Node)?.[k], o);
const set = (o: unknown, path: string, v: unknown) => {
  const keys = path.split('.');
  const last = keys.pop()!;
  const target = keys.reduce<unknown>((x, k) => (x as Node)?.[k], o);
  if (target && typeof target === 'object') (target as Record<string, unknown>)[last] = v;
};

/** Merges stored values over defaults, keeping the shape and types of the defaults. */
function merge(base: Node, over: Node): unknown {
  // Lists are replaced as a whole. What is in them is checked where they are saved.
  if (Array.isArray(base)) return structuredClone(Array.isArray(over) ? over : base);
  if (typeof base !== 'object' || base === null) return typeof over === typeof base ? over : base;
  const out: Record<string, unknown> = {};
  // Text or a number where a group of settings belongs is not taken, like any other value of the wrong kind.
  const given = typeof over === 'object' ? over : null;
  for (const k of Object.keys(base))
    out[k] = given && k in given ? merge(base[k] as Node, given[k] as Node) : structuredClone(base[k]);
  return out;
}

/** The parts of a change that are read as they were sent, next to the merged settings. Nothing in them is checked yet. */
type Sent = {
  access?: Partial<Record<keyof Access, unknown>> | null;
  documents?: { reviewers?: unknown; approvers?: unknown; releasedStates?: unknown };
  integrations?: { tenable?: { accessKey?: unknown; secretKey?: unknown } };
  protectionFlow?: { rto?: unknown };
} | null;

let cache: Settings | null = null;

export function getSettings(): Settings {
  if (cache) return cache;
  const stored: Record<string, unknown> & Pick<NonNullable<Sent>, 'documents'> = {};
  for (const row of all<{ key: string; value: string }>('SELECT key, value FROM settings'))
    stored[row.key] = parse(row.value, {});
  const s = merge(defaults, stored) as Settings;
  // Maps keyed by document type have no keys in the defaults, so the merge leaves them empty. They are taken as saved.
  for (const k of ['reviewers', 'approvers'] as const) {
    const v = stored.documents?.[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) (s.documents as Record<typeof k, unknown>)[k] = v;
  }
  for (const p of SECRET_PATHS) {
    const v = get(s, p);
    if (typeof v === 'string' && v) {
      try {
        set(s, p, decrypt(v));
      } catch {
        set(s, p, '');
      }
    }
  }
  cache = s;
  return s;
}

/** Settings as shown to administrators: secrets are replaced by a mask. */
export function maskedSettings(): Settings {
  const s = structuredClone(getSettings());
  for (const p of SECRET_PATHS) if (get(s, p)) set(s, p, MASK);
  return s;
}

/** `check` sees the settings as they would be saved and may refuse them by throwing. */
export function updateSettings(patch: unknown, check?: (next: Settings) => void): Settings {
  const current = getSettings();
  const next = merge(current, patch as Node) as Settings;
  // Maps keyed by document type are replaced as a whole: merging would keep only the keys there were before.
  for (const k of ['reviewers', 'approvers', 'releasedStates'] as const) {
    const v = (patch as Sent)?.documents?.[k];
    if (v !== undefined) (next.documents as Record<typeof k, unknown>)[k] = v;
  }
  // The risk method changes only with a mapping of the ratings: PUT /api/admin/risk-method.
  next.risk.method = current.risk.method;
  next.risk.protection = current.risk.protection;
  // The access rules are read as they were sent. The merge keeps the stored value where one of another kind is sent:
  // rules that somebody meant to switch on with "true" would stay off, a rule sent without the brackets of its list
  // would not be saved, and the answer would not say so. Left out or null, the stored value stays.
  const sent = (patch as Sent)?.access;
  const access: Record<string, unknown> = { ...next.access };
  for (const k of Object.keys(accessDefaults) as (keyof Access)[]) if (sent?.[k] != null) access[k] = sent[k];
  next.access = normalizeAccess(access);
  for (const p of SECRET_PATHS) if (get(next, p) === MASK) set(next, p, get(current, p));
  const ten = next.integrations.tenable,
    tenWas = current.integrations.tenable;
  // Before anything reads them: the patterns that tidy an address are only quick on a text of the length of one.
  for (const [name, v] of [
    ['single sign-on', next.auth.oidc.issuer],
    ['AI', next.ai.baseUrl],
    ['d.3', next.integrations.d3.baseUrl],
    ['TOPdesk', next.integrations.topdesk.baseUrl],
    ['Tenable', ten.baseUrl],
  ]) {
    if (String(v ?? '').length > MAX_ADDRESS)
      throw new HttpError(400, `The ${name} address may have at most ${MAX_ADDRESS} characters`);
  }
  // The Tenable keys only ever go to the address they were entered for: a new address needs them entered again.
  ten.baseUrl = noTrailingSlash(String(ten.baseUrl ?? '').trim()).replace(/\/(rest|vulns|tio)(\/.*)?$/i, '');
  if (ten.baseUrl !== tenWas.baseUrl || ten.product !== tenWas.product) {
    if (
      (patch as Sent)?.integrations?.tenable?.accessKey === MASK ||
      (patch as Sent)?.integrations?.tenable?.accessKey === undefined
    )
      ten.accessKey = '';
    if (
      (patch as Sent)?.integrations?.tenable?.secretKey === MASK ||
      (patch as Sent)?.integrations?.tenable?.secretKey === undefined
    )
      ten.secretKey = '';
  }
  if (!['none', 'smtp', 'graph'].includes(next.mail.transport)) next.mail.transport = 'none';
  if (!['tls', 'starttls', 'none'].includes(next.mail.smtp.security)) next.mail.smtp.security = 'starttls';
  if (!['en', 'de'].includes(next.general.locale)) next.general.locale = 'en';
  next.branding.accent = next.branding.accent.trim().toLowerCase();
  if (next.branding.accent && !/^#[0-9a-f]{6}$/.test(next.branding.accent))
    throw new HttpError(400, 'The accent colour must be a hex colour such as #4f46e5');
  next.branding.name = next.branding.name.replace(/\s+/g, ' ').trim();
  if (next.branding.name.length > 40) throw new HttpError(400, 'The name may have at most 40 characters');
  for (const key of ['logo', 'logoDark'] as const) {
    if (next.branding[key] && !LOGO.test(next.branding[key]))
      throw new HttpError(400, 'A logo must be a PNG, JPEG, WebP or SVG image');
    if (next.branding[key].length > 400_000)
      throw new HttpError(400, 'The logo is too large. Use an image below 300 KB.');
  }
  if (!next.branding.logo) next.branding.mailLogo = '';
  if (
    next.branding.mailLogo &&
    !(
      /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(next.branding.mailLogo) && next.branding.mailLogo.length < 300_000
    )
  )
    next.branding.mailLogo = '';
  next.auth.oidc.issuer = noTrailingSlash(next.auth.oidc.issuer.trim());
  next.backup.notify = next.backup.notify
    .split(/[\s,;]+/)
    .map((m) => m.trim().toLowerCase())
    .filter(Boolean)
    .join(', ');
  if (next.backup.notify.split(', ').some((m) => m && !isEmail(m)))
    throw new HttpError(400, 'The addresses for backup failures must be email addresses');
  if (next.backup.password && next.backup.password.length < 12)
    throw new HttpError(400, 'The backup password needs at least 12 characters');
  next.auth.oidc.domains = [
    ...new Set(
      next.auth.oidc.domains
        .toLowerCase()
        .split(/[\s,;]+/)
        .map((d) => d.replace(/^@/, '').trim())
        .filter(Boolean),
    ),
  ].join(', ');
  for (const d of ssoDomains(next))
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d))
      throw new HttpError(400, `"${d}" is not a domain name`);
  if (!AI_PROVIDERS.includes(next.ai.provider)) next.ai.provider = 'none';
  const url = (v: string) => noTrailingSlash(v.trim());
  next.ai.baseUrl = url(next.ai.baseUrl);
  next.ai.model = next.ai.model.trim();
  if (!['auto', 'openai', 'anthropic'].includes(next.ai.foundryApi)) next.ai.foundryApi = 'auto';
  // For Foundry the address is the resource itself. People often paste it with the path of one of its APIs.
  if (next.ai.provider === 'foundry')
    next.ai.baseUrl = next.ai.baseUrl.replace(/\/(openai|anthropic|models|api\/projects)(\/.*)?$/i, '');
  next.integrations.m365.tenantId = next.integrations.m365.tenantId.trim();
  next.integrations.m365.clientId = next.integrations.m365.clientId.trim();
  if (next.integrations.m365.tenantId && !/^[\w.-]+$/.test(next.integrations.m365.tenantId))
    throw new HttpError(400, 'The Microsoft 365 tenant must be a tenant ID or a domain name');
  next.integrations.d3.baseUrl = url(next.integrations.d3.baseUrl);
  // People paste the address from the browser, which often ends in the API or web path.
  next.integrations.topdesk.baseUrl = url(next.integrations.topdesk.baseUrl).replace(/\/tas(\/api)?$/, '');
  for (const [name, v] of [
    ['AI', next.ai.baseUrl],
    ['d.3', next.integrations.d3.baseUrl],
    ['TOPdesk', next.integrations.topdesk.baseUrl],
  ]) {
    if (v && !/^https?:\/\/[^\s/]+/i.test(v))
      throw new HttpError(400, `The ${name} address must start with http:// or https://`);
  }
  const int = (v: unknown, min: number, max: number, fallback: number) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : fallback;
  next.notifications.reminderDays = int(next.notifications.reminderDays, 1, 60, 7);
  next.notifications.digestWeekday = int(next.notifications.digestWeekday, 0, 6, 1);
  next.notifications.digestHour = int(next.notifications.digestHour, 0, 23, 7);
  const maxScore = next.risk.method.likelihood.length * next.risk.method.impact.length;
  if (!Number.isInteger(next.risk.appetite) || next.risk.appetite < 0 || next.risk.appetite > maxScore)
    throw new HttpError(400, `The risk appetite is a score from 1 to ${maxScore}, or 0 for none`);
  next.exceptions.maxMonths = int(next.exceptions.maxMonths, 1, 60, 12);
  next.exceptions.selfApproval = next.exceptions.selfApproval === true;
  // The rule list is replaced as a whole, like the reviewers above.
  if (Array.isArray((patch as Sent)?.protectionFlow?.rto))
    next.protectionFlow.rto = (patch as Sent)!.protectionFlow!.rto as Settings['protectionFlow']['rto'];
  const levelsMax = next.risk.protection.length;
  // A level above the scale becomes its highest level, so a smaller scale keeps the rules meaningful.
  const lvl = (v: unknown, _fallback: number) =>
    Number.isInteger(v) ? Math.max(0, Math.min(levelsMax, v as number)) : 0;
  const pf = next.protectionFlow;
  for (const k of ['low', 'medium', 'high', 'critical'] as const) pf.criticality[k] = lvl(pf.criticality[k], 0);
  if (!Array.isArray(pf.rto) || pf.rto.length > 8) throw new HttpError(400, 'At most 8 RTO thresholds');
  pf.rto = pf.rto
    .map((t: { hours?: unknown; level?: unknown } | null) => {
      const hours = Number(t?.hours);
      if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365)
        throw new HttpError(400, 'An RTO threshold is a number of hours');
      return { hours, level: lvl(t?.level, 0) };
    })
    .filter((t) => t.level > 0)
    .sort((a, b) => a.hours - b.hours);
  for (const k of ['sensitive', 'personal', 'integrity'] as const) pf[k] = lvl(pf[k], 0);
  next.privacy.advisorName = String(next.privacy.advisorName ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  next.privacy.advisorEmail = String(next.privacy.advisorEmail ?? '')
    .trim()
    .slice(0, 200);
  if (next.privacy.advisorEmail && !isEmail(next.privacy.advisorEmail))
    throw new HttpError(400, 'The address of the data protection advisor must be an email address');
  const threshold = Number(next.training.completionThreshold);
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100)
    throw new HttpError(400, 'The completion threshold must be a whole number from 1 to 100');
  next.training.completionThreshold = threshold;
  next.training.phishingPerPerson = next.training.phishingPerPerson === true;
  const sla = next.vulnerabilities.sla;
  for (const k of ['critical', 'high', 'medium', 'low', 'kevDays'] as const) {
    if (!Number.isInteger(sla[k]) || sla[k] < 1 || sla[k] > 730)
      throw new HttpError(400, 'A deadline for vulnerabilities is a whole number of days from 1 to 730');
  }
  if (typeof sla.internetFacingFactor !== 'number' || !(sla.internetFacingFactor > 0 && sla.internetFacingFactor <= 1))
    throw new HttpError(400, 'The factor for assets reachable from the internet is a number above 0 and at most 1');
  if (!['first_seen', 'record_created'].includes(sla.from)) sla.from = 'first_seen';
  next.vulnerabilities.defaultOwnerId = String(next.vulnerabilities.defaultOwnerId ?? '').trim();
  next.vulnerabilities.feeds.nvd.apiKey = next.vulnerabilities.feeds.nvd.apiKey.trim();
  if (!['vm', 'sc'].includes(ten.product)) ten.product = 'vm';
  if (ten.baseUrl && !/^https?:\/\/[^\s/]+/i.test(ten.baseUrl))
    throw new HttpError(400, 'The Tenable address must start with http:// or https://');
  ten.accessKey = ten.accessKey.trim();
  ten.secretKey = ten.secretKey.trim();
  type SentPeople = { users?: unknown; groups?: unknown; all?: unknown } | null | undefined;
  const people = (v: SentPeople): People => ({
    users: (Array.isArray(v?.users) ? v.users : []).filter((x: unknown) => typeof x === 'string').slice(0, 50),
    groups: (Array.isArray(v?.groups) ? v.groups : []).filter((x: unknown) => typeof x === 'string').slice(0, 50),
  });
  const perType = (v: Record<string, SentPeople> | null | undefined, withAll = false): Record<string, Approvers> =>
    Object.fromEntries(
      Object.entries(v && typeof v === 'object' ? v : {})
        .filter(([k]) => /^[\w*-]{1,40}$/.test(k))
        .slice(0, 40)
        .map(([k, x]) => [k, { ...people(x), ...(withAll && x?.all === true ? { all: true } : {}) }])
        .filter(([, x]) => (x as People).users.length || (x as People).groups.length),
    );
  const states = Array.isArray(next.documents?.releasedStates)
    ? next.documents.releasedStates
    : defaults.documents.releasedStates;
  const released = [
    ...new Set(
      states
        .filter((x: unknown) => typeof x === 'string')
        .map((x: string) => x.trim())
        .filter(Boolean),
    ),
  ].slice(0, 20);
  if (!released.length) throw new HttpError(400, 'Name at least one d.3 state that counts as released');
  if (released.some((x) => x.length > 60)) throw new HttpError(400, 'A d.3 state has at most 60 characters');
  next.documents = {
    reviewers: perType(next.documents?.reviewers),
    approvers: perType(next.documents?.approvers, true),
    selfApproval: next.documents?.selfApproval === true,
    freezeSource: next.documents?.freezeSource === true,
    checkSource: next.documents?.checkSource !== false,
    releasedStates: released,
  };
  if (!Array.isArray(next.incidents.deadlines) || next.incidents.deadlines.length > 20)
    throw new HttpError(400, 'At most 20 reporting deadlines');
  type Applies = IncidentDeadline['applies'];
  const seen = new Set<string>();
  next.incidents.deadlines = next.incidents.deadlines.map((d: { [K in keyof IncidentDeadline]?: unknown } | null) => {
    const name = String(d?.name ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!name || name.length > 160)
      throw new HttpError(400, 'Every reporting deadline needs a name of at most 160 characters');
    const hours = Number(d?.hours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365)
      throw new HttpError(400, `"${name}": the deadline is a number of hours`);
    let id =
      typeof d?.id === 'string' && /^[\w-]{1,40}$/.test(d.id)
        ? d.id
        : `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    while (seen.has(id)) id += 'x';
    seen.add(id);
    return {
      id,
      name,
      hours,
      enabled: d?.enabled === true,
      applies: (DEADLINE_APPLIES as readonly unknown[]).includes(d?.applies) ? (d!.applies as Applies) : 'all',
    };
  });
  check?.(next);
  const toStore = structuredClone(next);
  for (const p of SECRET_PATHS) {
    const v = get(toStore, p);
    if (v) set(toStore, p, encrypt(v as string));
  }
  for (const key of Object.keys(defaults)) {
    run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      JSON.stringify(toStore[key as keyof Settings]),
    );
  }
  cache = next;
  return next;
}

export const resetSettingsCache = () => {
  cache = null;
};

/** Stores the risk settings as checked by services/riskMethod.ts. */
export function storeRisk(risk: Settings['risk']): void {
  const next = { ...getSettings(), risk };
  run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    'risk',
    JSON.stringify(risk),
  );
  cache = next;
}

/** Mail domains whose people sign in with single sign-on. */
export const ssoDomains = (s: Settings = getSettings()): string[] =>
  s.auth.oidc.domains
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean);

/** The name the product shows instead of "Stellwerk", if one is set under Branding. */
export const productName = (): string => getSettings().branding.name || 'Stellwerk';

/** What pages without sign-in may see of the branding. */
export const publicBranding = () => {
  const b = getSettings().branding;
  return { name: b.name, accent: b.accent, logo: b.logo, logoDark: b.logoDark };
};
