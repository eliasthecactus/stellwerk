/**
 * Access reviews (ISO/IEC 27001 A.5.18, A.5.15, A.8.2; NIS 2 Art. 21 para. 2 i), on the campaign engine. A review
 * freezes the accounts of a system as items when it is sent; reviewers decide each one: keep, remove, change, or not
 * sure (it goes to the campaign owner). Every decision is sealed. Removals and changes become tasks for the owner of
 * the system: Stellwerk does not remove accounts itself. Closing makes evidence and sets the next review date.
 *
 * Accounts come from an Entra ID group or enterprise application (Microsoft 365 connection), any API through an HTTP
 * connection, a CSV, or a copy of the last review. A review by manager covers several systems and sends each line
 * manager the accounts of their own people.
 */
import { addDays, addMonths, dayOf, today } from '../day.js';
import { all, one, parse, run, tx } from '../db.js';
import { config } from '../config.js';
import { now, sha256, uuid } from '../crypto.js';
import {
  HttpError,
  badRequest,
  forbidden,
  isEmail,
  notFound,
  systemActor,
  type Actor,
  type AuthUser,
} from '../http.js';
import { recordEvidence } from './assurance.js';
import { audit } from './audit.js';
import {
  MONTHS,
  attachFile,
  handlerOf,
  createCampaign,
  csvOf,
  getCampaign,
  itemsOf,
  linkOf,
  linkedControls,
  localeOf,
  notifyTargets,
  optionsOf,
  registerKind,
  reviewerToken,
  sendCampaign,
  swissDate,
  type CampaignRow,
  type ItemRow,
  type ReviewerRow,
  type Target,
} from './campaigns.js';
import { recordDecision } from './decisions.js';
import { subscribe } from './events.js';
import { graphItems } from './kpis.js';
import { createRecord, getRecord, linkRecords, type Rec, type RecData } from './records.js';
import { cleanRequest, fetchItems, pick } from './requests.js';
import { readTable } from './training.js';
import { getSettings } from './settings.js';

export type Subject = {
  asset: { id: string; ref: string; title: string };
  account: string;
  display_name?: string;
  entitlement?: string;
  privileged?: boolean;
  last_sign_in?: string | null;
  enabled?: boolean;
  source_id?: string;
  previous?: { decision: string; note?: string } | null;
};
type Result = {
  decision?: string;
  note?: string;
  decided_by?: string;
  decided_at?: string;
  method?: string;
  escalated?: { by: string; note: string; at: string }[];
};
const subjectOf = (i: Pick<ItemRow, 'subject'>) =>
  parse<Subject>(i.subject, { asset: { id: '', ref: '', title: '' }, account: '' });
const resultOf = (i: Pick<ItemRow, 'result'>) => parse<Result>(i.result, {});
const isDay = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
const DECISIONS = ['keep', 'remove', 'change', 'not_sure'] as const;
type DecisionKey = (typeof DECISIONS)[number];

/** The systems a review covers. A review by manager names them in its options, with the record it was started from among them. */
export const assetsOf = (c: CampaignRow): string[] => {
  const o = optionsOf(c);
  const listed = Array.isArray(o.assets) ? o.assets : [];
  if (o.byManager && listed.length) return c.record_id ? [...new Set([c.record_id, ...listed])] : listed;
  return c.record_id ? [c.record_id] : listed;
};

// ----- the kind -----

registerKind('access_review', {
  module: 'assets',
  prepare(input, record) {
    const byManager = input.byManager === true;
    let assets: string[] = [];
    if (byManager) {
      assets = Array.isArray(input.assets)
        ? [...new Set(input.assets.filter((x: unknown): x is string => typeof x === 'string'))]
        : [];
      if (record) assets = [...new Set([record.id, ...assets])];
      if (!assets.length) throw badRequest('Choose the systems whose access the managers review');
      for (const a of assets) getRecord(a, 'assets');
    } else if (!record) throw badRequest('Choose the system to review');
    const reviewerEmail =
      typeof input.reviewerEmail === 'string' && input.reviewerEmail.trim()
        ? input.reviewerEmail.trim().toLowerCase()
        : null;
    if (reviewerEmail && !isEmail(reviewerEmail)) throw badRequest('The reviewer must be an email address');
    const de = getSettings().general.locale === 'de';
    const title = byManager
      ? `${de ? 'Zugriffsüberprüfung durch Vorgesetzte' : 'Access review by manager'} ${today()}`
      : `${de ? 'Zugriffsüberprüfung' : 'Access review'} ${getRecord(record!.id).title} ${today()}`;
    return {
      title,
      options: {
        byManager,
        ...(byManager ? { assets } : {}),
        reviewerEmail,
        externalReviewers: input.externalReviewers === true,
        privileged: input.privileged === true,
        ...(input.http && typeof input.http === 'object' ? { http: input.http } : {}),
      },
    };
  },
  usesAudience: () => false,
  targets(c, onlyOpen) {
    return all<ReviewerRow & { locale: string | null; active: number | null; pending: number }>(
      `SELECT rv.*, u.locale, u.active, (SELECT COUNT(*) FROM campaign_items i WHERE i.reviewer_id = rv.id AND i.status = 'pending') AS pending
       FROM campaign_reviewers rv LEFT JOIN users u ON u.id = rv.user_id WHERE rv.campaign_id = ?`,
      c.id,
    )
      .filter((r) => (!onlyOpen || r.pending > 0) && (r.user_id === null || r.active === 1))
      .map((r): Target => ({
        id: r.id,
        name: r.name,
        email: r.email,
        user_id: r.user_id,
        locale: localeOf(r.locale),
        external: !r.user_id,
        link: r.user_id ? `${config.baseUrl}/access-reviews/${c.id}/review` : linkOf(reviewerToken(r.id)),
      }));
  },
  mail(c, t, reminder, org) {
    const n =
      one<{ n: number }>("SELECT COUNT(*) AS n FROM campaign_items WHERE reviewer_id = ? AND status = 'pending'", t.id)
        ?.n ?? 0;
    const systems = assetsOf(c)
      .map((a) => one<{ title: string }>('SELECT title FROM records WHERE id = ?', a)?.title)
      .filter(Boolean)
      .join(', ');
    if (t.locale === 'de')
      return {
        subject: `${reminder ? 'Erinnerung: ' : ''}Zugriffsüberprüfung ${systems}`.slice(0, 200),
        lines: [
          t.name ? `Guten Tag ${t.name}` : 'Guten Tag',
          reminder
            ? `${n} Zugriffe warten noch auf Ihren Entscheid.`
            : `${org} bittet Sie zu bestätigen, wer auf ${systems} Zugriff hat: ${n} Zugriffe. Entscheiden Sie pro Zugriff, ob er bleibt, entfernt oder geändert wird.`,
          c.message,
          c.due_date ? `Bitte entscheiden Sie bis am ${swissDate(c.due_date)}.` : '',
          t.external ? 'Der Link ist persönlich. Bitte leiten Sie ihn nicht weiter.' : '',
          `Freundliche Grüsse\n${org}`,
        ],
        button: 'Zugriffe überprüfen',
      };
    return {
      subject: `${reminder ? 'Reminder: ' : ''}Access review ${systems}`.slice(0, 200),
      lines: [
        t.name ? `Hello ${t.name},` : 'Hello,',
        reminder
          ? `${n} accesses are still waiting for your decision.`
          : `${org} asks you to confirm who has access to ${systems}: ${n} accesses. Decide for each one whether it stays, is removed or is changed.`,
        c.message,
        c.due_date ? `Please decide by ${c.due_date}.` : '',
        t.external ? 'The link is personal. Please do not forward it.' : '',
        `Kind regards\n${org}`,
      ],
      button: 'Review the accesses',
    };
  },
  beforeSend(c) {
    assignReviewers(c);
  },
  shapeItem(c, i) {
    const s = subjectOf(i);
    const r = resultOf(i);
    const reviewer = i.reviewer_id
      ? one<{ name: string; email: string }>('SELECT name, email FROM campaign_reviewers WHERE id = ?', i.reviewer_id)
      : null;
    const task = i.task_id
      ? one<{ id: string; ref: string; status: string }>(
          'SELECT id, ref, status FROM records WHERE id = ? AND deleted_at IS NULL',
          i.task_id,
        )
      : null;
    return {
      id: i.id,
      account: s.account,
      display_name: s.display_name ?? i.name,
      entitlement: s.entitlement ?? null,
      privileged: !!s.privileged,
      last_sign_in: s.last_sign_in ?? null,
      enabled: s.enabled ?? null,
      asset: s.asset,
      previous: s.previous ?? null,
      user_id: i.user_id,
      status: i.status,
      decision: r.decision ?? null,
      note: r.note ?? null,
      decided_by: r.decided_by ?? null,
      decided_at: r.decided_at ?? null,
      method: r.method ?? null,
      escalated: r.escalated ?? [],
      sealed: !!i.decision_id,
      reviewer,
      task,
    };
  },
  counts(c) {
    const items = itemsOf(c.id);
    const r = items.map(resultOf);
    const tasks = items
      .filter((i) => i.task_id)
      .map(
        (i) =>
          one<{ status: string }>('SELECT status FROM records WHERE id = ? AND deleted_at IS NULL', i.task_id)?.status,
      );
    return {
      total: items.length,
      decided: items.filter((i) => i.status === 'decided').length,
      pending: items.filter((i) => i.status === 'pending').length,
      keep: r.filter((x) => x.decision === 'keep').length,
      remove: r.filter((x) => x.decision === 'remove').length,
      change: r.filter((x) => x.decision === 'change').length,
      privileged: items.filter((i) => subjectOf(i).privileged).length,
      removalsOpen: tasks.filter((s) => s && !['done', 'cancelled'].includes(s)).length,
    };
  },
  openWork(c) {
    const out: { en: string; de: string }[] = [];
    const pending = one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM campaign_items WHERE campaign_id = ? AND status = 'pending'",
      c.id,
    )!.n;
    if (pending) out.push({ en: `${pending} access(es) not decided`, de: `${pending} Zugriffe nicht entschieden` });
    const tasks = all<{ status: string }>(
      'SELECT r.status FROM campaign_items i JOIN records r ON r.id = i.task_id WHERE i.campaign_id = ? AND r.deleted_at IS NULL',
      c.id,
    ).filter((t) => !['done', 'cancelled'].includes(t.status)).length;
    if (tasks)
      out.push({
        en: `${tasks} removal or change task(s) not done`,
        de: `${tasks} Aufgaben für Entzug oder Änderung nicht erledigt`,
      });
    return out;
  },
  close(c, actor) {
    const items = itemsOf(c.id);
    const h = handlerOf('access_review');
    const open = h.openWork(c);
    const counts = h.counts(c) as Record<string, number>;
    const results: Record<string, unknown> = { counts, evidence: [] as string[] };
    const list = csvOf(
      [
        'system',
        'account',
        'name',
        'entitlement',
        'privileged',
        'decision',
        'note',
        'decided_by',
        'decided_at',
        'sealed',
        'task',
        'task_status',
      ],
      items.map((i) => {
        const s = subjectOf(i),
          r = resultOf(i);
        const task = i.task_id
          ? one<{ ref: string; status: string }>('SELECT ref, status FROM records WHERE id = ?', i.task_id)
          : null;
        return [
          s.asset.ref,
          s.account,
          s.display_name,
          s.entitlement,
          s.privileged ? 'yes' : '',
          r.decision ?? 'not decided',
          r.note,
          r.decided_by,
          r.decided_at,
          i.decision_id ? 'yes' : '',
          task?.ref,
          task?.status,
        ];
      }),
    );
    const controls = new Set<string>();
    for (const a of assetsOf(c)) for (const x of linkedControls(a)) controls.add(x);
    for (const x of all<{ id: string }>(
      "SELECT id FROM records WHERE module = 'controls' AND deleted_at IS NULL AND json_extract(data, '$.control_id') IN ('A.5.18', '5.18')",
    ))
      controls.add(x.id);
    const systems = assetsOf(c)
      .map((a) =>
        one<{ ref: string; title: string; data: string }>('SELECT ref, title, data FROM records WHERE id = ?', a),
      )
      .filter(Boolean) as { ref: string; title: string; data: string }[];
    const months = Math.min(
      ...systems.map((s) => MONTHS[String(parse<{ access_review?: string }>(s.data, {}).access_review)] ?? 12),
      12,
    );
    const description = `Access review "${c.title}" of ${systems.map((s) => `${s.ref} ${s.title}`).join(', ')}: ${counts.total} accesses, ${counts.keep} kept, ${counts.remove} removed, ${counts.change} changed, ${counts.pending} not decided; ${counts.removalsOpen} removal or change task(s) open at closing.`;
    for (const controlId of controls) {
      const ev = recordEvidence(
        controlId,
        {
          title: `${c.title}`.slice(0, 300),
          result: open.length ? 'partial' : 'pass',
          method: 'inspection',
          collected_on: today(),
          valid_until: addMonths(today(), months),
          description,
        },
        actor,
      );
      attachFile(ev.id, `${c.title}.csv`, 'text/csv', list, actor.id);
      (results.evidence as string[]).push(ev.id);
    }
    for (const a of assetsOf(c)) refreshAccessFields(a);
    return results;
  },
  daily() {
    for (const a of all<{ id: string }>("SELECT id FROM records WHERE module = 'assets' AND deleted_at IS NULL"))
      refreshAccessFields(a.id);
  },
});

// ----- loading the accounts -----

export type LoadInput = {
  source?: unknown;
  ref?: unknown;
  csv?: unknown;
  request?: unknown;
  itemsPath?: unknown;
  nextPath?: unknown;
  map?: unknown;
};
type Account = Omit<Subject, 'asset'>;
/** What is read of the answers of Microsoft Graph. A member of a group can also be a device or another group. */
type GraphMember = {
  '@odata.type'?: string;
  id: string;
  displayName?: string | null;
  userPrincipalName?: string | null;
  mail?: string | null;
  accountEnabled?: boolean | null;
};
type GraphAppRole = { id: string; displayName?: string | null; value?: string | null };
type GraphAssignment = {
  appRoleId: string;
  principalId: string;
  principalType: string;
  principalDisplayName?: string | null;
};

/** The accounts of a system, from the source given or the one set on the asset. */
async function accountsOf(asset: Rec, input: LoadInput, c: CampaignRow): Promise<Account[]> {
  const source = String(input.source ?? asset.data.access_source ?? '');
  const ref = String(input.ref ?? asset.data.access_source_ref ?? '').trim();
  const privileged = !!optionsOf(c).privileged;
  if (source === 'entra_group') {
    if (!/^[\w-]{8,64}$/.test(ref))
      throw badRequest(`${asset.ref}: the object ID of the Entra ID group is missing or not valid`);
    const group = (await graphItems(`/v1.0/groups/${ref}?$select=displayName`, 'a group'))[0];
    const members = await graphItems<GraphMember>(
      `/v1.0/groups/${ref}/transitiveMembers?$select=id,displayName,userPrincipalName,mail,accountEnabled`,
      'a group',
    );
    return members
      .filter((m: GraphMember) => m.userPrincipalName || m['@odata.type'] === '#microsoft.graph.user')
      .map((m: GraphMember) => ({
        account: String(m.userPrincipalName ?? m.mail ?? m.id),
        display_name: String(m.displayName ?? ''),
        entitlement: `Member of ${group?.displayName ?? ref}`,
        privileged,
        enabled: m.accountEnabled === undefined ? undefined : !!m.accountEnabled,
        source_id: String(m.id),
      }));
  }
  if (source === 'entra_app') {
    if (!/^[\w-]{8,64}$/.test(ref))
      throw badRequest(`${asset.ref}: the object ID of the enterprise application is missing or not valid`);
    const sp =
      (await graphItems(`/v1.0/servicePrincipals/${ref}?$select=displayName,appRoles`, 'an application'))[0] ?? {};
    const roles = new Map<string, string>(
      (Array.isArray(sp.appRoles) ? sp.appRoles : []).map((r: GraphAppRole) => [
        String(r.id),
        String(r.displayName ?? r.value ?? r.id),
      ]),
    );
    const assignments = await graphItems<GraphAssignment>(
      `/v1.0/servicePrincipals/${ref}/appRoleAssignedTo`,
      'an application',
    );
    const userIds = [
      ...new Set(assignments.filter((a) => a.principalType === 'User').map((a) => String(a.principalId))),
    ];
    const users = new Map<string, GraphMember>();
    for (let n = 0; n < userIds.length; n += 15) {
      const ids = userIds
        .slice(n, n + 15)
        .map((x) => `'${x.replace(/[^\w-]/g, '')}'`)
        .join(',');
      for (const u of await graphItems<GraphMember>(
        `/v1.0/users?$filter=id in (${ids})&$select=id,displayName,userPrincipalName,mail,accountEnabled`,
        'an application',
      ))
        users.set(String(u.id), u);
    }
    return assignments.map((a) => {
      const u = users.get(String(a.principalId));
      const role =
        roles.get(String(a.appRoleId)) ??
        (a.appRoleId === '00000000-0000-0000-0000-000000000000' ? 'Default access' : String(a.appRoleId));
      return {
        account: String(u?.userPrincipalName ?? a.principalDisplayName ?? a.principalId),
        display_name: String(u?.displayName ?? a.principalDisplayName ?? ''),
        entitlement:
          a.principalType === 'User'
            ? role
            : `${role} (${String(a.principalType).toLowerCase()} ${a.principalDisplayName})`,
        privileged: privileged || /admin|owner|privileg/i.test(role),
        enabled: u?.accountEnabled === undefined ? undefined : !!u.accountEnabled,
        source_id: String(a.principalId),
      };
    });
  }
  if (source === 'http') {
    const cfg = (input.request ? input : (optionsOf(c).http ?? previousHttp(asset.id))) as LoadInput | undefined;
    if (!cfg?.request) throw badRequest(`${asset.ref}: set up the request of the HTTP connection on the first review`);
    const spec = cleanRequest(cfg.request, 'The access source');
    const map = (cfg.map && typeof cfg.map === 'object' ? cfg.map : {}) as Record<string, string>;
    if (!map.account) throw badRequest('Say where the account name is in each item (map.account)');
    const items = await fetchItems(
      spec,
      typeof cfg.itemsPath === 'string' ? cfg.itemsPath : undefined,
      typeof cfg.nextPath === 'string' ? cfg.nextPath : undefined,
    );
    const text = (x: unknown, k: string) => (map[k] ? pick(x, map[k]) : undefined);
    run(
      'UPDATE campaigns SET options = ? WHERE id = ?',
      JSON.stringify({
        ...optionsOf(c),
        http: { request: spec, itemsPath: cfg.itemsPath ?? null, nextPath: cfg.nextPath ?? null, map },
      }),
      c.id,
    );
    return items
      .map((x) => ({
        account: String(text(x, 'account') ?? ''),
        display_name: text(x, 'display_name') === undefined ? undefined : String(text(x, 'display_name')),
        entitlement: text(x, 'entitlement') === undefined ? undefined : String(text(x, 'entitlement')),
        privileged: privileged || /^(1|true|yes)$/i.test(String(text(x, 'privileged') ?? '')),
        last_sign_in: text(x, 'last_sign_in') === undefined ? null : String(text(x, 'last_sign_in')),
      }))
      .filter((x) => x.account);
  }
  if (source === 'copy') {
    const last = one<CampaignRow>(
      "SELECT * FROM campaigns WHERE kind = 'access_review' AND status = 'closed' AND (record_id = ? OR EXISTS (SELECT 1 FROM json_each(json_extract(options, '$.assets')) WHERE value = ?)) ORDER BY closed_at DESC",
      asset.id,
      asset.id,
    );
    if (!last) throw badRequest(`${asset.ref}: there is no earlier review to copy`);
    return itemsOf(last.id)
      .filter((i) => subjectOf(i).asset.id === asset.id)
      .map((i) => {
        const { asset: _a, previous: _p, ...rest } = subjectOf(i);
        const r = resultOf(i);
        return { ...rest, previous: r.decision ? { decision: r.decision, note: r.note } : null };
      })
      .filter((x) => x.previous?.decision !== 'remove');
  }
  if (source === 'csv' || source === 'manual' || input.csv) {
    if (!input.csv) throw badRequest(`${asset.ref}: upload the list of accounts as CSV`);
    const t = readTableOf(input.csv);
    return t;
  }
  throw badRequest(`${asset.ref}: say where the accounts come from (field "Accounts come from" on the asset)`);
}

function previousHttp(assetId: string): LoadInput | undefined {
  const last = one<CampaignRow>(
    "SELECT * FROM campaigns WHERE kind = 'access_review' AND record_id = ? AND json_extract(options, '$.http') IS NOT NULL ORDER BY created_at DESC",
    assetId,
  );
  return last ? optionsOf(last).http : undefined;
}

/** A CSV of accounts: account (or email, UPN), name, entitlement (role, group, right), privileged, last sign-in. */
function readTableOf(csv: unknown): Account[] {
  const { head, rows } = readTable(csv);
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const account = col('account', 'email', 'upn', 'userprincipalname', 'user', 'login', 'konto', 'benutzer');
  if (account < 0) throw badRequest('The CSV needs a column "account"');
  const name = col('name', 'display name', 'displayname');
  const ent = col('entitlement', 'role', 'group', 'right', 'rolle', 'gruppe', 'recht');
  const priv = col('privileged', 'admin', 'privilegiert');
  const last = col('last sign-in', 'last sign in', 'last login', 'letzte anmeldung');
  const cell = (r: string[], i: number) => (i < 0 ? undefined : (r[i] ?? '').trim() || undefined);
  return rows
    .map((r) => ({
      account: cell(r, account) ?? '',
      display_name: cell(r, name),
      entitlement: cell(r, ent),
      privileged: /^(1|true|yes|ja|x)$/i.test(cell(r, priv) ?? ''),
      last_sign_in: cell(r, last) ?? null,
    }))
    .filter((x) => x.account);
}

/** Loads the accounts of a draft review and freezes them as items. Earlier items of the draft are replaced. */
export async function loadAccounts(campaignId: string, input: LoadInput, actor: Actor) {
  const c = getCampaign(campaignId);
  if (c.kind !== 'access_review') throw badRequest('Accounts are loaded into an access review');
  if (c.status !== 'draft') throw new HttpError(409, 'The accounts of a review that was sent are frozen');
  const assets = assetsOf(c).map((a) => getRecord(a, 'assets'));
  if (input.csv && assets.length > 1) throw badRequest('A CSV is loaded into a review of one system');
  const loaded: { asset: Rec; accounts: Account[] }[] = [];
  for (const a of assets) loaded.push({ asset: a, accounts: await accountsOf(a, input, getCampaign(campaignId)) });
  return storeAccounts(campaignId, loaded, String(input.source ?? 'the asset source'), actor);
}

/** A CSV needs no network, so it is loaded at once: the import route and the demo use this. */
export function loadCsvAccounts(campaignId: string, csv: unknown, actor: Actor) {
  const c = getCampaign(campaignId);
  if (c.kind !== 'access_review') throw badRequest('Accounts are loaded into an access review');
  if (c.status !== 'draft') throw new HttpError(409, 'The accounts of a review that was sent are frozen');
  const assets = assetsOf(c).map((a) => getRecord(a, 'assets'));
  if (assets.length !== 1) throw badRequest('A CSV is loaded into a review of one system');
  return storeAccounts(campaignId, [{ asset: assets[0], accounts: readTableOf(csv) }], 'csv', actor);
}

function storeAccounts(
  campaignId: string,
  loaded: { asset: Rec; accounts: Account[] }[],
  source: string,
  actor: Actor,
) {
  const total = loaded.reduce((s, x) => s + x.accounts.length, 0);
  if (total > 20_000) throw badRequest('More than 20000 accounts: split the review');
  tx(() => {
    if (getCampaign(campaignId).status !== 'draft') throw new HttpError(409, 'The review was sent meanwhile');
    run('DELETE FROM campaign_items WHERE campaign_id = ?', campaignId);
    for (const { asset, accounts } of loaded) {
      const seen = new Set<string>();
      for (const x of accounts) {
        const key = `${x.account.toLowerCase()}|${(x.entitlement ?? '').toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const email = isEmail(x.account) ? x.account.toLowerCase() : null;
        const u = one<{ id: string; name: string }>(
          'SELECT id, name FROM users WHERE email = ? OR (external_id IS NOT NULL AND external_id = ?)',
          email ?? '',
          x.source_id ?? '',
        );
        run(
          "INSERT INTO campaign_items (id, campaign_id, user_id, name, email, subject, status) VALUES (?,?,?,?,?,?,'pending')",
          uuid(),
          campaignId,
          u?.id ?? null,
          x.display_name || u?.name || x.account,
          email,
          JSON.stringify({ ...x, asset: { id: asset.id, ref: asset.ref, title: asset.title } }),
        );
      }
    }
  });
  audit({
    actor,
    action: 'access_review.loaded',
    entityType: 'campaigns',
    entityId: campaignId,
    summary: `${total} account(s) from ${source}`,
  });
  return { loaded: itemsOf(campaignId).length };
}

// ----- reviewers -----

type Who = { user_id: string | null; name: string; email: string };
const userWho = (id: string | null | undefined): Who | null => {
  if (!id) return null;
  const u = one<{ id: string; name: string; email: string; active: number }>(
    'SELECT id, name, email, active FROM users WHERE id = ?',
    id,
  );
  return u && u.active ? { user_id: u.id, name: u.name, email: u.email } : null;
};

/** Whether an item is this person's own account. */
const isOwn = (i: ItemRow, w: Who) =>
  (!!i.user_id && w.user_id === i.user_id) || (!!i.email && w.email.toLowerCase() === i.email.toLowerCase());

/** Who reviews each item. Nobody reviews their own account: that item goes to the campaign owner, else to the asset owner. */
function assignReviewers(c: CampaignRow): void {
  const o = optionsOf(c);
  const items = itemsOf(c.id);
  if (!items.length) throw badRequest('Load the accounts first');
  const creator = userWho(c.created_by);
  const rows = new Map<string, string>();
  const rowFor = (w: Who) => {
    const k = w.email.toLowerCase();
    if (rows.has(k)) return rows.get(k)!;
    const existing = one<{ id: string }>(
      'SELECT id FROM campaign_reviewers WHERE campaign_id = ? AND email = ?',
      c.id,
      k,
    );
    const id = existing?.id ?? uuid();
    if (!existing)
      run(
        'INSERT INTO campaign_reviewers (id, campaign_id, user_id, name, email, token_hash) VALUES (?,?,?,?,?,?)',
        id,
        c.id,
        w.user_id,
        w.name,
        k,
        w.user_id ? null : sha256(reviewerToken(id)),
      );
    rows.set(k, id);
    return id;
  };
  const named = (email: string | null | undefined): Who | null => {
    if (!email) return null;
    const u = one<{ id: string; name: string; email: string }>(
      'SELECT id, name, email FROM users WHERE email = ? AND active = 1',
      email,
    );
    if (u) return { user_id: u.id, name: u.name, email: u.email };
    if (!o.externalReviewers)
      throw badRequest(
        `${email} has no account here. Allow reviewers outside the organisation on the campaign to send them a personal link.`,
      );
    return { user_id: null, name: '', email };
  };
  for (const i of items) {
    const s = subjectOf(i);
    const asset = one<{ owner_id: string | null; data: string }>(
      'SELECT owner_id, data FROM records WHERE id = ?',
      s.asset.id,
    );
    const candidates: (Who | null)[] = o.byManager
      ? [
          userWho(
            i.user_id
              ? one<{ manager_id: string | null }>('SELECT manager_id FROM users WHERE id = ?', i.user_id)?.manager_id
              : null,
          ),
          userWho(asset?.owner_id),
          creator,
        ]
      : [
          named(o.reviewerEmail ?? parse<{ access_reviewer?: string }>(asset?.data ?? '{}', {}).access_reviewer),
          userWho(asset?.owner_id),
          creator,
        ];
    const who = candidates.find((w): w is Who => !!w && !isOwn(i, w));
    if (!who)
      throw new HttpError(
        409,
        `Nobody but ${s.display_name ?? s.account} could review their own access to ${s.asset.title}. Set a reviewer on the campaign.`,
      );
    run('UPDATE campaign_items SET reviewer_id = ? WHERE id = ?', rowFor(who), i.id);
  }
}

/** The reviewer rows of the signed-in user in a campaign. */
const reviewerRowsOf = (campaignId: string, userId: string) =>
  all<ReviewerRow>('SELECT * FROM campaign_reviewers WHERE campaign_id = ? AND user_id = ?', campaignId, userId);

/** What one reviewer sees: their accounts, open first. */
export function reviewView(c: CampaignRow, reviewerIds: string[]) {
  const shape = (i: ItemRow) => handlerOf('access_review').shapeItem(c, i, false);
  const items = reviewerIds.length
    ? all<ItemRow>(
        `SELECT * FROM campaign_items WHERE reviewer_id IN (${reviewerIds.map(() => '?').join(',')}) ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, name, email`,
        ...reviewerIds,
      )
    : [];
  return {
    kind: 'access_review' as const,
    id: c.id,
    title: c.title,
    message: c.message,
    due: c.due_date,
    closed: c.status !== 'active',
    orgName: getSettings().general.orgName,
    locale: getSettings().general.locale,
    systems: assetsOf(c)
      .map((a) => one<{ id: string; ref: string; title: string }>('SELECT id, ref, title FROM records WHERE id = ?', a))
      .filter(Boolean),
    items: items.map(shape),
  };
}

export function myReview(campaignId: string, user: AuthUser) {
  const c = getCampaign(campaignId);
  if (c.kind !== 'access_review') throw notFound('Not found');
  const rows = reviewerRowsOf(c.id, user.id);
  if (!rows.length) throw forbidden();
  return reviewView(
    c,
    rows.map((r) => r.id),
  );
}

// ----- deciding -----

export type DecisionInput = { id?: unknown; decision?: unknown; note?: unknown };
type By = { user_id: string | null; name: string; method: 'session' | 'link'; ip: string; userAgent: string };

/** Decides items of one or more reviewer rows. Each decision is sealed; removals and changes become tasks. */
export function decide(campaignId: string, reviewerIds: string[], decisions: DecisionInput[], by: By) {
  const c = getCampaign(campaignId);
  if (c.kind !== 'access_review') throw notFound('Not found');
  if (c.status !== 'active')
    throw new HttpError(
      c.status === 'closed' ? 410 : 409,
      c.status === 'closed' ? 'This review has been closed' : 'This review has not been sent',
    );
  if (!Array.isArray(decisions) || !decisions.length) throw badRequest('Nothing to decide');
  if (decisions.length > 5000) throw badRequest('At most 5000 decisions at a time');
  const mine = new Set(reviewerIds);
  const done: string[] = [];
  const handedOn = new Set<string>();
  tx(() => {
    for (const d of decisions) {
      const i = one<ItemRow>('SELECT * FROM campaign_items WHERE id = ? AND campaign_id = ?', String(d.id ?? ''), c.id);
      if (!i || !i.reviewer_id || !mine.has(i.reviewer_id)) throw forbidden('This access is not yours to review');
      if (i.status !== 'pending') throw new HttpError(409, `${subjectOf(i).account} is already decided`);
      if (by.user_id && i.user_id === by.user_id) throw forbidden('Nobody reviews their own access');
      const decision = String(d.decision ?? '') as DecisionKey;
      if (!DECISIONS.includes(decision)) throw badRequest('The decision must be keep, remove, change or not_sure');
      const note = typeof d.note === 'string' ? d.note.trim().slice(0, 1000) : '';
      if ((decision === 'change' || decision === 'not_sure') && !note)
        throw badRequest(decision === 'change' ? 'Say what is to change' : 'Say what is unclear');
      const next = decideOne(c, i, decision, note, by);
      if (next) handedOn.add(next);
      done.push(i.id);
    }
  });
  // Whoever an unclear access was handed on to hears of it now, not with the first reminder.
  if (handedOn.size) notifyTargets(c, [...handedOn]);
  audit({
    actor: { id: by.user_id, label: by.method === 'link' ? `${by.name} (personal link)` : by.name, ip: by.ip },
    action: 'access_review.decided',
    entityType: 'campaigns',
    entityId: c.id,
    summary: `${done.length} decision(s)`,
  });
  return { decided: done.length };
}

/** Returns the reviewer row an unclear access was handed on to, if it was. */
function decideOne(c: CampaignRow, i: ItemRow, decision: DecisionKey, note: string, by: By): string | null {
  const s = subjectOf(i);
  // The system may have been deleted since the review was sent. Its accounts are still decided.
  const stored = one<{ id: string; ref: string; title: string; owner_id: string | null; deleted_at: string | null }>(
    'SELECT id, ref, title, owner_id, deleted_at FROM records WHERE id = ?',
    s.asset.id,
  );
  const asset = stored ?? { ...s.asset, owner_id: null, deleted_at: now() };
  const sealed = recordDecision({
    kind: 'access_review.item',
    recordId: stored?.id ?? null,
    subjectId: i.id,
    outcome: decision,
    reason: note,
    by: { id: by.user_id, name: by.name },
    statement: {
      campaign: c.id,
      item: i.id,
      asset: asset.ref,
      account: s.account,
      display_name: s.display_name ?? null,
      entitlement: s.entitlement ?? null,
      privileged: !!s.privileged,
      method: by.method,
      ip: by.ip,
      user_agent: by.userAgent.slice(0, 300),
    },
  });
  const r = resultOf(i);
  if (decision === 'not_sure') {
    // The question goes to whoever started the review; the earlier reviewer's note stays with the item.
    // Nobody is asked about their own access, so the owner of the system is next.
    const reviewer = one<{ email: string }>(
      'SELECT email FROM campaign_reviewers WHERE id = ?',
      i.reviewer_id,
    )?.email.toLowerCase();
    const owner = [userWho(c.created_by), userWho(asset.owner_id)].find(
      (w) => w && !isOwn(i, w) && w.user_id !== by.user_id && w.email.toLowerCase() !== reviewer,
    );
    if (!owner) throw badRequest('There is nobody else to ask. Decide keep, remove or change.');
    let row = one<{ id: string }>(
      'SELECT id FROM campaign_reviewers WHERE campaign_id = ? AND email = ?',
      c.id,
      owner.email.toLowerCase(),
    );
    if (!row) {
      const id = uuid();
      run(
        'INSERT INTO campaign_reviewers (id, campaign_id, user_id, name, email, sent_at) VALUES (?,?,?,?,?,?)',
        id,
        c.id,
        owner.user_id,
        owner.name,
        owner.email.toLowerCase(),
        now(),
      );
      row = { id };
    }
    run(
      'UPDATE campaign_items SET reviewer_id = ?, result = ? WHERE id = ?',
      row.id,
      JSON.stringify({ ...r, escalated: [...(r.escalated ?? []), { by: by.name, note, at: now() }] }),
      i.id,
    );
    return row.id;
  }
  let taskId: string | null = null;
  if (decision === 'remove' || decision === 'change') {
    const verb = decision === 'remove' ? 'Remove access' : 'Change access';
    const task = createRecord(
      'tasks',
      {
        title:
          `${verb}: ${s.display_name || s.account}${s.entitlement ? ` (${s.entitlement})` : ''} in ${asset.title}`.slice(
            0,
            300,
          ),
        owner_id: asset.owner_id ?? c.created_by ?? undefined,
        data: {
          due_date: c.due_date && c.due_date >= today() ? c.due_date : addDays(today(), 14),
          priority: s.privileged ? 'high' : 'medium',
          description: `${by.name} decided in the access review "${c.title}": ${decision === 'remove' ? 'remove' : 'change'} the access of ${s.account}${s.entitlement ? ` (${s.entitlement})` : ''}.${note ? `\n\n${note}` : ''}\n\nMark the task as done when the change is made in ${asset.title}.`,
        },
      },
      systemActor,
      { depth: 99 },
    );
    if (!asset.deleted_at) linkRecords(task.id, asset.id, 'related', systemActor);
    taskId = task.id;
  }
  run(
    "UPDATE campaign_items SET status = 'decided', result = ?, decision_id = ?, task_id = COALESCE(?, task_id), done_at = ? WHERE id = ?",
    JSON.stringify({
      ...r,
      decision,
      note: note || undefined,
      decided_by: by.name,
      decided_at: now(),
      method: by.method,
    }),
    sealed.id,
    taskId,
    now(),
    i.id,
  );
  return null;
}

export function decideSession(
  campaignId: string,
  user: AuthUser,
  decisions: DecisionInput[],
  meta: { ip: string; userAgent: string },
) {
  const rows = reviewerRowsOf(campaignId, user.id);
  if (!rows.length) throw forbidden();
  return decide(
    campaignId,
    rows.map((r) => r.id),
    decisions,
    { user_id: user.id, name: user.name, method: 'session', ...meta },
  );
}

/** "Keep all remaining": every open item of these reviewer rows is kept. */
export function keepRemaining(campaignId: string, reviewerIds: string[], by: By) {
  const open = reviewerIds.length
    ? all<{ id: string; user_id: string | null }>(
        `SELECT id, user_id FROM campaign_items WHERE campaign_id = ? AND status = 'pending' AND reviewer_id IN (${reviewerIds.map(() => '?').join(',')})`,
        campaignId,
        ...reviewerIds,
      )
    : [];
  const own = open.filter((i) => by.user_id && i.user_id === by.user_id);
  if (!open.length) return { decided: 0 };
  return decide(
    campaignId,
    reviewerIds,
    open.filter((i) => !own.includes(i)).map((i) => ({ id: i.id, decision: 'keep' })),
    by,
  );
}

// ----- dates on the asset -----

/** Last review, next review, and the removals not done, on the asset. */
export function refreshAccessFields(assetId: string): void {
  const rec = one<{ data: string; created_at: string; deleted_at: string | null }>(
    "SELECT data, created_at, deleted_at FROM records WHERE id = ? AND module = 'assets'",
    assetId,
  );
  if (!rec || rec.deleted_at) return;
  const data = parse<RecData>(rec.data, {});
  const months = MONTHS[String(data.access_review)];
  const closed = one<{ at: string | null }>(
    `SELECT MAX(closed_at) AS at FROM campaigns WHERE kind = 'access_review' AND status = 'closed'
    AND (record_id = ? OR EXISTS (SELECT 1 FROM json_each(json_extract(options, '$.assets')) WHERE value = ?))`,
    assetId,
    assetId,
  )!.at;
  const last = closed && dayOf(closed);
  const open = one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM campaign_items i JOIN campaigns c ON c.id = i.campaign_id JOIN records t ON t.id = i.task_id
    WHERE c.kind = 'access_review' AND json_extract(i.subject, '$.asset.id') = ? AND t.deleted_at IS NULL AND t.status NOT IN ('done', 'cancelled')`,
    assetId,
  )!.n;
  const patch = {
    last_access_review: last, // Never reviewed: due from the day the cycle was set, not from the day the asset was created.
    next_access_review: months
      ? last
        ? addMonths(last, months)
        : isDay(data.next_access_review)
          ? data.next_access_review
          : today()
      : null,
    access_removals_open: open || (months || last ? 0 : null),
  };
  if (Object.entries(patch).every(([k, v]) => (data[k] ?? null) === v)) return;
  run('UPDATE records SET data = ? WHERE id = ?', JSON.stringify({ ...data, ...patch }), assetId);
}

/**
 * 14 days before an asset's next review a campaign starts by itself: accounts are loaded from the asset's source and
 * the review is sent. When the source is a list to upload, or loading fails, the draft stays and the owner gets a task.
 */
export async function startDueReviews(): Promise<number> {
  let started = 0;
  const due = all<{ id: string }>(
    `SELECT id FROM records WHERE module = 'assets' AND deleted_at IS NULL AND status != 'retired'
    AND json_extract(data, '$.access_review') IN ('quarterly', 'half_yearly', 'yearly') AND json_extract(data, '$.next_access_review') <= ?
    AND NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.kind = 'access_review' AND c.status IN ('draft', 'active')
      AND (c.record_id = records.id OR EXISTS (SELECT 1 FROM json_each(json_extract(c.options, '$.assets')) a WHERE a.value = records.id)))`,
    addDays(today(), 14),
  );
  for (const { id } of due) {
    const asset = getRecord<{ next_access_review?: string }>(id);
    const starter = { id: asset.owner_id ?? '', name: 'Stellwerk' } as AuthUser;
    const c = createCampaign(
      {
        kind: 'access_review',
        recordId: id,
        // Without a date the comparison is false, and the review is due in two weeks.
        dueDate: asset.data.next_access_review! > today() ? asset.data.next_access_review : addDays(today(), 14),
        options: { http: previousHttp(id) },
      },
      starter,
      systemActor,
    );
    run('UPDATE campaigns SET created_by = ? WHERE id = ?', asset.owner_id, c.id);
    try {
      if (asset.data.access_source === 'manual' || !asset.data.access_source)
        throw new Error('The accounts are uploaded as a list.');
      await loadAccounts(c.id, {}, systemActor);
      sendCampaign(c.id, systemActor);
      started++;
    } catch (e) {
      const task = createRecord(
        'tasks',
        {
          title: `Start the access review of ${asset.title}`.slice(0, 300),
          owner_id: asset.owner_id ?? undefined,
          data: {
            due_date: addDays(today(), 7),
            priority: 'medium',
            description: `The access review of ${asset.ref} is due. A draft is ready under Campaigns, Access reviews: load the accounts and send it.\n\n${(e as Error).message}`,
          },
        },
        systemActor,
        { depth: 99 },
      );
      linkRecords(task.id, id, 'related', systemActor);
    }
  }
  return started;
}

/** For the AI overview, checks and report figures: the share of assets with a cycle whose review is not overdue. */
export function accessReviewSummary() {
  const rows = all<{ next: string | null }>(
    "SELECT json_extract(data, '$.next_access_review') AS next FROM records WHERE module = 'assets' AND deleted_at IS NULL AND status != 'retired' AND json_extract(data, '$.access_review') IN ('quarterly', 'half_yearly', 'yearly')",
  );
  const onTime = rows.filter((r) => r.next && r.next >= today()).length;
  const running = one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM campaigns WHERE kind = 'access_review' AND status = 'active'",
  )!.n;
  const removalsOpen =
    one<{ n: number | null }>(
      "SELECT SUM(json_extract(data, '$.access_removals_open')) AS n FROM records WHERE module = 'assets' AND deleted_at IS NULL",
    )!.n ?? 0;
  return {
    withCycle: rows.length,
    onTime,
    onTimeRate: rows.length ? Math.round((1000 * onTime) / rows.length) / 10 : null,
    running,
    removalsOpen,
  };
}

export function initAccessReviews(): void {
  // A removal task that is done changes the asset's count of open removals.
  subscribe((e) => {
    if ((e.type === 'record.updated' || e.type === 'record.deleted') && e.record.module === 'tasks') {
      const item = one<{ subject: string }>('SELECT subject FROM campaign_items WHERE task_id = ?', e.record.id);
      if (item) refreshAccessFields(subjectOf(item).asset.id);
    }
    if (e.type === 'record.updated' && e.record.module === 'assets' && e.changes && 'access_review' in e.changes)
      refreshAccessFields(e.record.id);
    if (e.type === 'record.created' && e.record.module === 'assets' && e.record.data.access_review)
      refreshAccessFields(e.record.id);
  });
}
