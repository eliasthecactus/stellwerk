/**
 * Who a campaign goes to: members of groups (also groups synced from Entra ID), single users, and people outside the
 * organisation by name and email. Shared by acknowledgement campaigns and the campaign engine (training, access reviews).
 */
import { all, one } from '../db.js';
import { badRequest, isEmail } from '../http.js';
import type { UserRow } from '../rows.js';

export type Person = { user_id: string | null; name: string; email: string; external: boolean; locale?: string | null };
export type Audience = { groups: string[]; users: string[]; externals: { name: string; email: string }[] };

/** An audience as a request names it. Nothing in it is checked yet. */
export type AudienceInput = { groups?: unknown; users?: unknown; externals?: unknown };
type External = { name?: unknown; email?: unknown } | null;
type Found = Pick<UserRow, 'id' | 'name' | 'email' | 'locale'>;

export function cleanAudience(input: AudienceInput): Audience {
  const ids = (v: unknown) =>
    Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : [];
  const externals: Audience['externals'] = [];
  for (const raw of Array.isArray(input?.externals) ? (input.externals as External[]) : []) {
    const email = String(raw?.email ?? '')
      .trim()
      .toLowerCase();
    if (!email) continue;
    if (!isEmail(email)) throw badRequest(`"${email}" is not an email address`);
    if (!externals.some((x) => x.email === email))
      externals.push({
        name: String(raw?.name ?? '')
          .trim()
          .slice(0, 200),
        email,
      });
  }
  if (externals.length > 2000) throw badRequest('At most 2000 external recipients per campaign');
  return { groups: ids(input?.groups), users: ids(input?.users), externals };
}

/** Turns groups, users and external addresses into one list of people, each address once. */
export function resolve(a: Audience): Person[] {
  const people = new Map<string, Person>();
  const add = (p: Person) => {
    const k = p.email.toLowerCase();
    if (!people.has(k) || (people.get(k)!.external && !p.external)) people.set(k, p);
  };
  const marks = (xs: string[]) => xs.map(() => '?').join(',');
  if (a.groups.length) {
    for (const u of all<Found>(
      `SELECT DISTINCT u.id, u.name, u.email, u.locale FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id IN (${marks(a.groups)}) AND u.active = 1`,
      ...a.groups,
    )) {
      add({ user_id: u.id, name: u.name, email: u.email, external: false, locale: u.locale });
    }
  }
  if (a.users.length) {
    for (const u of all<Found>(
      `SELECT id, name, email, locale FROM users WHERE id IN (${marks(a.users)}) AND active = 1`,
      ...a.users,
    ))
      add({ user_id: u.id, name: u.name, email: u.email, external: false, locale: u.locale });
  }
  for (const x of a.externals) {
    // An address that belongs to a user is that user, so they can also confirm after signing in.
    const u = one<Found>('SELECT id, name, email, locale FROM users WHERE email = ? AND active = 1', x.email);
    add(
      u
        ? { user_id: u.id, name: u.name, email: u.email, external: false, locale: u.locale }
        : { user_id: null, name: x.name, email: x.email, external: true },
    );
  }
  return [...people.values()];
}
