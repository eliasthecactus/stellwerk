/**
 * A place in a value by its dotted path, such as `mail.smtp.host`, and an entry of a list by its number, such as
 * `incidents.deadlines.0.name`. A map with free keys is one place: what is under it has no path.
 */
export type Path<T> = T extends readonly (infer E)[]
  ? `${number}` | `${number}.${Path<E>}`
  : T extends object
    ? string extends keyof T
      ? never
      : { [K in keyof T & string]: K | `${K}.${Path<T[K]>}` }[keyof T & string]
    : never;

/** What a value holds at a path. */
export type At<T, P extends string> = P extends `${infer K}.${infer Rest}`
  ? K extends keyof T
    ? At<T[K], Rest>
    : T extends readonly (infer E)[]
      ? At<E, Rest>
      : never
  : P extends keyof T
    ? T[P]
    : T extends readonly (infer E)[]
      ? E
      : never;

/** The paths that lead to a value of one kind, such as every text of the settings. */
export type PathTo<T, V, P extends Path<T> = Path<T>> = P extends unknown ? (At<T, P> extends V ? P : never) : never;

/** Writes one place of a value: the path says which, and with it what fits there. */
export type Setter<T> = <P extends Path<T>>(path: P, v: At<T, P>) => void;

type Node = Record<string, unknown>;

/** Reads what a value holds at a path. */
export const at = <T, P extends Path<T>>(value: T, path: P): At<T, P> =>
  path.split('.').reduce<unknown>((o, k) => (o as Node)[k], value) as At<T, P>;

/** A copy of a value with one place changed. The value itself stays as it is. */
export const withAt = <T, P extends Path<T>>(value: T, path: P, v: At<T, P>): T => {
  const next = structuredClone(value);
  const keys = path.split('.');
  const last = keys.pop()!;
  (keys.reduce<unknown>((o, k) => (o as Node)[k], next) as Node)[last] = v;
  return next;
};
