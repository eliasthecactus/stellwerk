export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: string[],
    public data?: unknown,
  ) {
    super(message);
  }

  /**
   * What the server said besides the message, where that is an object: the sign-in says there that a code is wanted,
   * and a record that somebody else has changed it. Empty for every other refusal, also for one that lists what is
   * wrong (those lines are in `details`).
   */
  get refusal(): Record<string, unknown> {
    const said = this.data && typeof this.data === 'object' ? (this.data as { details?: unknown }).details : undefined;
    return said && typeof said === 'object' && !Array.isArray(said) ? (said as Record<string, unknown>) : {};
  }
}

type Opts = { method?: string; body?: unknown; form?: FormData };

export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'stellwerk' };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, {
    method: opts.method || (body ? 'POST' : 'GET'),
    headers,
    body,
    credentials: 'same-origin',
  });
  if (res.status === 204 || res.status === 202) return undefined as T;
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* plain text */
  }
  if (!res.ok) {
    // A refusal says why in `error`, and a record that does not validate lists what is wrong in `details`.
    const said: { error?: unknown; details?: unknown } = data && typeof data === 'object' ? data : {};
    throw new ApiError(
      res.status,
      (typeof said.error === 'string' && said.error) || `Request failed (${res.status})`,
      Array.isArray(said.details) ? said.details.filter((d): d is string => typeof d === 'string') : undefined,
      data,
    );
  }
  return data as T;
}

/** Where to go after signing in: a path inside this application, never another site. */
export const safeNext = (v: unknown): string =>
  typeof v === 'string' &&
  v.length <= 2000 &&
  /^\/(?![/\\])/.test(v) &&
  !/[\\\x00-\x1f]/.test(v) &&
  !v.startsWith('/login') &&
  !v.startsWith('/api/')
    ? v
    : '/';

export const errorText = (e: unknown): string => {
  if (e instanceof ApiError) return e.details?.length ? `${e.message}: ${e.details.join('; ')}` : e.message;
  return e instanceof Error ? e.message : String(e);
};

export type Label = { en: string; de: string };
export type Option = { value: string; label: Label; color?: string };
export type Field = {
  key: string;
  label: Label;
  type: string;
  options?: Option[];
  required?: boolean;
  list?: boolean;
  computed?: boolean;
  section?: Label;
  help?: Label;
  custom?: boolean;
  scale?: 'likelihood' | 'impact' | 'protection';
  people?: boolean;
};
export type ModuleDef = {
  key: string;
  prefix: string;
  label: Label;
  labelPlural: Label;
  icon: string;
  area: string;
  description: Label;
  statuses: Option[];
  closedStatuses: string[];
  fields: Field[];
  custom?: boolean;
  guard?: { statuses: string[] };
  controlled?: { contentFields: string[]; versionField: string; approvedOnField: string; typeField?: string };
};
/** The statuses a person may pick: those set only by an approval are left out, unless the record has one already. */
// A controlled document keeps its status in the form of an existing record: it changes through the document actions.
export const pickableStatuses = (mod: ModuleDef, current?: string) =>
  mod.statuses.filter(
    (s) => s.value === current || (!mod.guard?.statuses.includes(s.value) && !(mod.controlled && current)),
  );
export type Meta = {
  version: string;
  modules: ModuleDef[];
  areas: { key: string; label: Label }[];
  permissions: { key: string; label: Label }[];
  relations: string[];
  risk: import('../../server/src/shared').RiskMeta;
};
export type Me = {
  id: string;
  email: string;
  name: string;
  locale: string | null;
  permissions: string[];
  groups: string[];
  hasPassword: boolean;
  notifyAssigned?: boolean;
  notifyDue?: boolean;
  absence?: import('../../server/src/shared').Absence;
  totpEnabled?: boolean;
  recoveryCodesLeft?: number;
};
export type Rec = {
  id: string;
  module: string;
  ref: string;
  title: string;
  status: string;
  owner_id: string | null;
  owner: { id: string; name: string } | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  restricted_to?: string[] | null;
};
/**
 * A record of which a page reads fields by name. `Rec` leaves the data open, because the fields of a register are set
 * at run time. A card that is only drawn for one register says with `D` which of its fields it reads, and as what.
 */
export type RecOf<D> = Omit<Rec, 'data'> & { data: Record<string, unknown> & Partial<D> };
/**
 * Reads a record as one with these fields. This says so to the compiler and checks nothing: the server checks every
 * value against the kind of its field before it stores it.
 */
export const recOf = <D>(rec: Rec): RecOf<D> => rec as RecOf<D>;
export type Directory = {
  users: { id: string; name: string; email: string }[];
  groups: { id: string; name: string }[];
};
