import net from 'node:net';
import crypto from 'node:crypto';
import { HttpError } from '../http.js';

/**
 * Network access rules: which addresses, through which reverse proxy, may reach which part of the server.
 * This file is pure: it knows the shape of the rules, checks them and decides. Reading the settings and
 * answering requests happens in ../access.ts.
 */

/** The parts of the server a rule can open or close. */
export const AREAS = ['portal', 'api', 'mcp', 'scim', 'docs', 'public', 'health'] as const;
export type Area = (typeof AREAS)[number];

/** A reverse proxy in front of the server, known by the addresses its connections come from. */
export type AccessProxy = { id: string; name: string; addresses: string[] };
/** A named set of client addresses. */
export type AccessNetwork = { id: string; name: string; ranges: string[] };
export type AccessRule = {
  id: string;
  name: string;
  enabled: boolean;
  action: 'allow' | 'deny';
  /** How the request arrived: `direct` or the id of a proxy. Empty means any way. */
  via: string[];
  /** Ids of networks the client address must be in. Empty means any address. */
  from: string[];
  /** Areas the rule covers. Empty means all of them. */
  areas: Area[];
};
export type Access = {
  enabled: boolean;
  /** What happens to a request no rule matches. */
  defaultAction: 'allow' | 'deny';
  proxies: AccessProxy[];
  networks: AccessNetwork[];
  rules: AccessRule[];
};

export const DIRECT = 'direct';
export const accessDefaults: Access = { enabled: false, defaultAction: 'allow', proxies: [], networks: [], rules: [] };

const bad = (m: string) => new HttpError(400, m);

/** Brings an address into one spelling: no zone, no brackets, IPv4 instead of IPv4-mapped IPv6. */
export function normalizeAddress(address: string): string {
  let a = String(address ?? '')
    .trim()
    .replace(/^\[|\]$/g, '')
    .split('%')[0];
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a);
  if (mapped) a = mapped[1];
  return a.toLowerCase();
}

/** Reads `10.0.0.0/8`, `192.168.1.20` or `2001:db8::/32`. Throws a readable error for anything else. */
export function parseRange(input: string): { address: string; prefix: number; family: 'ipv4' | 'ipv6'; text: string } {
  const raw = String(input ?? '').trim();
  const [addr, len, ...rest] = raw.split('/');
  const address = normalizeAddress(addr);
  const version = net.isIP(address);
  if (!version || rest.length) throw bad(`"${raw}" is not an IP address or a range such as 10.0.0.0/8`);
  const max = version === 4 ? 32 : 128;
  const prefix = len === undefined ? max : Number(len);
  if (!/^\d+$/.test(len ?? String(max)) || prefix > max) throw bad(`"${raw}" has no valid prefix length (0 to ${max})`);
  return {
    address,
    prefix,
    family: version === 4 ? 'ipv4' : 'ipv6',
    text: prefix === max ? address : `${address}/${prefix}`,
  };
}

function blockList(ranges: string[]): net.BlockList {
  const list = new net.BlockList();
  for (const r of ranges) {
    const p = parseRange(r);
    list.addSubnet(p.address, p.prefix, p.family);
  }
  return list;
}

type Compiled = { proxies: { id: string; list: net.BlockList }[]; networks: Map<string, net.BlockList> };
const compiled = new WeakMap<Access, Compiled>();

function compile(access: Access): Compiled {
  let c = compiled.get(access);
  if (!c) {
    c = {
      proxies: access.proxies.map((p) => ({ id: p.id, list: blockList(p.addresses) })),
      networks: new Map(access.networks.map((n) => [n.id, blockList(n.ranges)])),
    };
    compiled.set(access, c);
  }
  return c;
}

const inList = (list: net.BlockList, address: string): boolean => {
  const a = normalizeAddress(address);
  const v = net.isIP(a);
  return v !== 0 && list.check(a, v === 4 ? 'ipv4' : 'ipv6');
};

/** The proxy a connection from this address belongs to, or `direct`. */
export function viaOf(access: Access, peer: string): string {
  return compile(access).proxies.find((p) => inList(p.list, peer))?.id ?? DIRECT;
}

/**
 * The address of the client. Forwarding headers count only as far as they were written by known proxies:
 * going back from the connection, the first address that is not a proxy is the client.
 * `trustAll` is the old TRUST_PROXY=true behaviour and applies while no proxy is defined.
 */
export function clientAddress(
  access: Access,
  peer: string,
  forwardedFor: string | string[] | undefined,
  trustAll = false,
): string {
  const chain = [
    peer,
    ...String(Array.isArray(forwardedFor) ? forwardedFor.join(',') : (forwardedFor ?? ''))
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .reverse(),
  ].map(normalizeAddress);
  const trusted = (a: string) => (access.proxies.length ? viaOf(access, a) !== DIRECT : trustAll);
  for (const a of chain) if (!trusted(a)) return a;
  return chain[chain.length - 1];
}

export type Decision = { action: 'allow' | 'deny'; rule: { id: string; name: string } | null };

/** The first enabled rule that matches decides. Without a match the default applies. */
export function decide(access: Access, ctx: { ip: string; via: string; area: Area }): Decision {
  const c = compile(access);
  for (const r of access.rules) {
    if (!r.enabled) continue;
    if (r.areas.length && !r.areas.includes(ctx.area)) continue;
    if (r.via.length && !r.via.includes(ctx.via)) continue;
    if (
      r.from.length &&
      !r.from.some((id) => {
        const l = c.networks.get(id);
        return !!l && inList(l, ctx.ip);
      })
    )
      continue;
    return { action: r.action, rule: { id: r.id, name: r.name } };
  }
  return { action: access.defaultAction, rule: null };
}

const name = (v: unknown, what: string): string => {
  const s = String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) throw bad(`Every ${what} needs a name`);
  if (s.length > 60) throw bad(`The name "${s.slice(0, 20)}…" is too long (60 characters at most)`);
  return s;
};
const id = (v: unknown): string =>
  typeof v === 'string' && /^[\w-]{1,64}$/.test(v) && v !== DIRECT ? v : crypto.randomUUID();
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,;]+/) : []);
/** A value that is refused, short enough for a message. Text stands in quotes: "true" is not true. */
const shown = (v: unknown): string => {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
};
const leftOut = (v: unknown): v is null | undefined => v === undefined || v === null;
/**
 * `allow` or `deny`. Left out or null it is `allow`. Any other value is refused and not read as `allow`: somebody who
 * writes "Deny" or "block" means a rule that refuses.
 */
const action = (v: unknown, complaint: string): 'allow' | 'deny' => {
  if (leftOut(v)) return 'allow';
  if (v === 'allow' || v === 'deny') return v;
  throw bad(`${complaint}: ${shown(v)} (allow or deny)`);
};
/** `true` or `false`. Left out or null it is what `otherwise` says. Text such as "no" is refused, not read as either. */
const onOff = (v: unknown, otherwise: boolean, needs: string): boolean => {
  if (leftOut(v)) return otherwise;
  if (v === true || v === false) return v;
  throw bad(`${needs} true or false for enabled, not ${shown(v)}`);
};
/**
 * A list, or text with commas or spaces. Left out or null it is empty. A value of another kind, such as a number or
 * one rule without the brackets around it, is refused and not read as an empty list: that would drop every rule, or
 * open a rule to everything.
 */
const listed = (v: unknown, needs: string, key: string): unknown[] => {
  if (!leftOut(v) && !Array.isArray(v) && typeof v !== 'string')
    throw bad(`${needs} a list for ${key}, not ${shown(v)}`);
  return list(v);
};
/** What a rule names under `via`, `from` or `areas`. Nothing named means any way in, any address or every area. */
const named = (v: unknown, rule: string, key: 'via' | 'from' | 'areas'): string[] => [
  ...new Set(listed(v, `The rule "${rule}" needs`, key).map(String)),
];
const ranges = (v: unknown, owner: string): string[] => {
  const out = [
    ...new Set(
      list(v)
        .map((x) => String(x).trim())
        .filter(Boolean)
        .map((x) => parseRange(x).text),
    ),
  ];
  if (!out.length) throw bad(`"${owner}" needs at least one address or range`);
  if (out.length > 200) throw bad(`"${owner}" has too many ranges (200 at most)`);
  return out;
};
function unique<T extends { id: string; name: string }>(items: T[], what: string): T[] {
  const ids = new Set<string>(),
    names = new Set<string>();
  for (const i of items) {
    if (ids.has(i.id)) i.id = crypto.randomUUID();
    ids.add(i.id);
    if (names.has(i.name.toLowerCase())) throw bad(`Two ${what} are named "${i.name}"`);
    names.add(i.name.toLowerCase());
  }
  return items;
}

type AccessInput = {
  enabled?: unknown;
  defaultAction?: unknown;
  proxies?: unknown;
  networks?: unknown;
  rules?: unknown;
};
type ProxyInput = { id?: unknown; name?: unknown; addresses?: unknown };
type NetworkInput = { id?: unknown; name?: unknown; ranges?: unknown };
type RuleInput = {
  id?: unknown;
  name?: unknown;
  enabled?: unknown;
  action?: unknown;
  via?: unknown;
  from?: unknown;
  areas?: unknown;
};

/** How a message about the rules as a whole begins, where one about a rule begins with its name. */
const WHOLE = 'The access rules need';

/**
 * Checks rules that came from the interface or the API and returns them in their stored form. A value it cannot read
 * is refused, never replaced by one that lets more through. Left out or null, a rule allows and is switched on, the
 * rules as a whole are off and a request no rule matches is allowed.
 */
export function normalizeAccess(input: unknown): Access {
  const a = (input && typeof input === 'object' ? input : {}) as AccessInput;
  const enabled = onOff(a.enabled, false, WHOLE);
  const defaultAction = action(a.defaultAction, 'The default action is unknown');
  const proxies = unique(
    (listed(a.proxies, WHOLE, 'proxies') as (ProxyInput | null)[]).map((p) => {
      const n = name(p?.name, 'proxy');
      return { id: id(p?.id), name: n, addresses: ranges(p?.addresses, n) };
    }),
    'proxies',
  );
  const networks = unique(
    (listed(a.networks, WHOLE, 'networks') as (NetworkInput | null)[]).map((n) => {
      const nm = name(n?.name, 'network');
      return { id: id(n?.id), name: nm, ranges: ranges(n?.ranges, nm) };
    }),
    'networks',
  );
  if (proxies.length > 50) throw bad('At most 50 proxies');
  if (networks.length > 100) throw bad('At most 100 networks');
  const proxyIds = new Set(proxies.map((p) => p.id)),
    networkIds = new Set(networks.map((n) => n.id));
  const rules = unique(
    (listed(a.rules, WHOLE, 'rules') as (RuleInput | null)[]).map((r): AccessRule => {
      const nm = name(r?.name, 'rule');
      const does = action(r?.action, `The rule "${nm}" has an unknown action`);
      const on = onOff(r?.enabled, true, `The rule "${nm}" needs`);
      const via = named(r?.via, nm, 'via');
      const from = named(r?.from, nm, 'from');
      const areas = named(r?.areas, nm, 'areas');
      for (const v of via)
        if (v !== DIRECT && !proxyIds.has(v)) throw bad(`The rule "${nm}" names a proxy that does not exist`);
      for (const f of from) if (!networkIds.has(f)) throw bad(`The rule "${nm}" names a network that does not exist`);
      for (const x of areas) if (!AREAS.includes(x as Area)) throw bad(`The rule "${nm}" names an unknown area: ${x}`);
      return {
        id: id(r?.id),
        name: nm,
        enabled: on,
        action: does,
        via,
        from,
        areas: areas as Area[],
      };
    }),
    'rules',
  );
  if (rules.length > 200) throw bad('At most 200 rules');
  return { enabled, defaultAction, proxies, networks, rules };
}
