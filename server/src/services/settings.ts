import { all, run, parse } from '../db.js';
import { encrypt, decrypt } from '../crypto.js';
import { HttpError } from '../http.js';
import { accessDefaults, normalizeAccess, type Access } from './acl.js';

export type Settings = {
  general: { orgName: string; locale: 'en' | 'de' };
  /**
   * Look of the site, mails and reports. Logos are data URLs, so they travel with the settings and need no file store.
   * `mailLogo` is a PNG the browser renders from the light logo, because mail clients do not show SVG or WebP.
   */
  branding: { name: string; accent: string; logo: string; logoDark: string; mailLogo: string };
  auth: {
    localEnabled: boolean;
    oidc: { enabled: boolean; issuer: string; clientId: string; clientSecret: string; scopes: string; groupsClaim: string; autoProvision: boolean; buttonLabel: string; defaultGroupId: string; domains: string };
  };
  scim: { enabled: boolean };
  mail: {
    transport: 'none' | 'smtp' | 'graph'; from: string;
    smtp: { host: string; port: number; security: 'tls' | 'starttls' | 'none'; user: string; password: string };
    graph: { tenantId: string; clientId: string; clientSecret: string; sender: string };
  };
  /** Password for encrypted backups (empty: backups are not encrypted) and who hears about failed ones. */
  backup: { password: string; notify: string };
  ai: { provider: AiProvider; baseUrl: string; apiKey: string; model: string; shareContext: boolean; foundryApi: 'auto' | 'openai' | 'anthropic' };
  integrations: {
    d3: { enabled: boolean; baseUrl: string; apiKey: string; repositoryId: string };
    topdesk: { enabled: boolean; baseUrl: string; username: string; password: string };
    m365: { enabled: boolean; tenantId: string; clientId: string; clientSecret: string };
  };
  /** Trusted reverse proxies and the rules for who may reach which part of the server. */
  access: Access;
};
export const AI_PROVIDERS = ['none', 'anthropic', 'openai', 'openrouter', 'litellm', 'foundry'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

const defaults: Settings = {
  general: { orgName: '', locale: 'en' },
  branding: { name: '', accent: '', logo: '', logoDark: '', mailLogo: '' },
  auth: {
    localEnabled: true,
    oidc: { enabled: false, issuer: '', clientId: '', clientSecret: '', scopes: 'openid profile email', groupsClaim: 'groups', autoProvision: true, buttonLabel: 'Sign in with Microsoft', defaultGroupId: '', domains: '' },
  },
  scim: { enabled: false },
  mail: {
    transport: 'none', from: '',
    smtp: { host: '', port: 587, security: 'starttls', user: '', password: '' },
    graph: { tenantId: '', clientId: '', clientSecret: '', sender: '' },
  },
  backup: { password: '', notify: '' },
  ai: { provider: 'none', baseUrl: '', apiKey: '', model: '', shareContext: true, foundryApi: 'auto' },
  integrations: {
    d3: { enabled: false, baseUrl: '', apiKey: '', repositoryId: '' },
    topdesk: { enabled: false, baseUrl: '', username: '', password: '' },
    m365: { enabled: false, tenantId: '', clientId: '', clientSecret: '' },
  },
  access: accessDefaults,
};

const SECRET_PATHS = ['backup.password', 'auth.oidc.clientSecret', 'mail.smtp.password', 'mail.graph.clientSecret', 'ai.apiKey', 'integrations.d3.apiKey', 'integrations.topdesk.password', 'integrations.m365.clientSecret'];
export const MASK = '********';
const LOGO = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

const get = (o: any, path: string) => path.split('.').reduce((x, k) => x?.[k], o);
const set = (o: any, path: string, v: unknown) => {
  const keys = path.split('.');
  const last = keys.pop()!;
  const target = keys.reduce((x, k) => x?.[k], o);
  if (target && typeof target === 'object') target[last] = v;
};

/** Merges stored values over defaults, keeping the shape and types of the defaults. */
function merge(base: any, over: any): any {
  // Lists are replaced as a whole. What is in them is checked where they are saved.
  if (Array.isArray(base)) return structuredClone(Array.isArray(over) ? over : base);
  if (typeof base !== 'object' || base === null) return typeof over === typeof base ? over : base;
  const out: any = {};
  for (const k of Object.keys(base)) out[k] = over && k in over ? merge(base[k], over[k]) : structuredClone(base[k]);
  return out;
}

let cache: Settings | null = null;

export function getSettings(): Settings {
  if (cache) return cache;
  const stored: any = {};
  for (const row of all<{ key: string; value: string }>('SELECT key, value FROM settings')) stored[row.key] = parse(row.value, {});
  const s = merge(defaults, stored) as Settings;
  for (const p of SECRET_PATHS) {
    const v = get(s, p);
    if (typeof v === 'string' && v) { try { set(s, p, decrypt(v)); } catch { set(s, p, ''); } }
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
  const next = merge(current, patch) as Settings;
  next.access = normalizeAccess(next.access);
  for (const p of SECRET_PATHS) if (get(next, p) === MASK) set(next, p, get(current, p));
  if (!['none', 'smtp', 'graph'].includes(next.mail.transport)) next.mail.transport = 'none';
  if (!['tls', 'starttls', 'none'].includes(next.mail.smtp.security)) next.mail.smtp.security = 'starttls';
  if (!['en', 'de'].includes(next.general.locale)) next.general.locale = 'en';
  next.branding.accent = next.branding.accent.trim().toLowerCase();
  if (next.branding.accent && !/^#[0-9a-f]{6}$/.test(next.branding.accent)) throw new HttpError(400, 'The accent colour must be a hex colour such as #4f46e5');
  next.branding.name = next.branding.name.replace(/\s+/g, ' ').trim();
  if (next.branding.name.length > 40) throw new HttpError(400, 'The name may have at most 40 characters');
  for (const key of ['logo', 'logoDark'] as const) {
    if (next.branding[key] && !LOGO.test(next.branding[key])) throw new HttpError(400, 'A logo must be a PNG, JPEG, WebP or SVG image');
    if (next.branding[key].length > 400_000) throw new HttpError(400, 'The logo is too large. Use an image below 300 KB.');
  }
  if (!next.branding.logo) next.branding.mailLogo = '';
  if (next.branding.mailLogo && !(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(next.branding.mailLogo) && next.branding.mailLogo.length < 300_000)) next.branding.mailLogo = '';
  next.auth.oidc.issuer = next.auth.oidc.issuer.trim().replace(/\/+$/, '');
  next.backup.notify = next.backup.notify.split(/[\s,;]+/).map((m) => m.trim().toLowerCase()).filter(Boolean).join(', ');
  if (next.backup.notify.split(', ').some((m) => m && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m))) throw new HttpError(400, 'The addresses for backup failures must be email addresses');
  if (next.backup.password && next.backup.password.length < 12) throw new HttpError(400, 'The backup password needs at least 12 characters');
  next.auth.oidc.domains = [...new Set(next.auth.oidc.domains.toLowerCase().split(/[\s,;]+/).map((d) => d.replace(/^@/, '').trim()).filter(Boolean))].join(', ');
  for (const d of ssoDomains(next)) if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)) throw new HttpError(400, `"${d}" is not a domain name`);
  if (!AI_PROVIDERS.includes(next.ai.provider)) next.ai.provider = 'none';
  const url = (v: string) => v.trim().replace(/\/+$/, '');
  next.ai.baseUrl = url(next.ai.baseUrl);
  next.ai.model = next.ai.model.trim();
  if (!['auto', 'openai', 'anthropic'].includes(next.ai.foundryApi)) next.ai.foundryApi = 'auto';
  // For Foundry the address is the resource itself. People often paste it with the path of one of its APIs.
  if (next.ai.provider === 'foundry') next.ai.baseUrl = next.ai.baseUrl.replace(/\/(openai|anthropic|models|api\/projects)(\/.*)?$/i, '');
  next.integrations.m365.tenantId = next.integrations.m365.tenantId.trim();
  next.integrations.m365.clientId = next.integrations.m365.clientId.trim();
  if (next.integrations.m365.tenantId && !/^[\w.-]+$/.test(next.integrations.m365.tenantId)) throw new HttpError(400, 'The Microsoft 365 tenant must be a tenant ID or a domain name');
  next.integrations.d3.baseUrl = url(next.integrations.d3.baseUrl);
  // People paste the address from the browser, which often ends in the API or web path.
  next.integrations.topdesk.baseUrl = url(next.integrations.topdesk.baseUrl).replace(/\/tas(\/api)?$/, '');
  for (const [name, v] of [['AI', next.ai.baseUrl], ['d.3', next.integrations.d3.baseUrl], ['TOPdesk', next.integrations.topdesk.baseUrl]]) {
    if (v && !/^https?:\/\/[^\s/]+/i.test(v)) throw new HttpError(400, `The ${name} address must start with http:// or https://`);
  }
  check?.(next);
  const toStore = structuredClone(next);
  for (const p of SECRET_PATHS) { const v = get(toStore, p); if (v) set(toStore, p, encrypt(v)); }
  for (const key of Object.keys(defaults)) {
    run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify((toStore as any)[key]));
  }
  cache = next;
  return next;
}

export const resetSettingsCache = () => { cache = null; };

/** Mail domains whose people sign in with single sign-on. */
export const ssoDomains = (s: Settings = getSettings()): string[] => s.auth.oidc.domains.split(',').map((d) => d.trim()).filter(Boolean);

/** The name the product shows instead of "Stellwerk", if one is set under Branding. */
export const productName = (): string => getSettings().branding.name || 'Stellwerk';

/** What pages without sign-in may see of the branding. */
export const publicBranding = () => { const b = getSettings().branding; return { name: b.name, accent: b.accent, logo: b.logo, logoDark: b.logoDark }; };
