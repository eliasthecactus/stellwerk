import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import type { FastifySchemaCompiler } from 'fastify';
import { badRequest, isEmail } from './http.js';

/**
 * Checks a request against the schema of its route, and says what is wrong in the words the hand-written checks use
 * ("name is required", "email must be text"), so a route that moves to a schema answers as before.
 *
 * Three things hold for every schema:
 *
 * - A property the schema does not name is dropped, not refused. A client that sends more than a route reads keeps
 *   working, and nothing unnamed reaches the code behind the route.
 * - A body is taken as it was sent: a number where text belongs is refused, not turned into text. An address and a
 *   query hold nothing but text, so there `20` counts as the number it stands for.
 * - Only the first problem is reported. Looking for all of them means reading on through input that is already known
 *   to be wrong, however large it is.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_AND_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * Whether the calendar has this day. Reading alone does not say: the 30th of February is read as the 2nd of March,
 * so the day is written out again and compared.
 */
function isDay(day: string): boolean {
  const read = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(read.getTime()) && read.toISOString().slice(0, 10) === day;
}

/** The formats a schema may name. One that is missing here stops the server at its start, so none is ignored unnoticed. */
function withFormats(ajv: Ajv): Ajv {
  // The same check as everywhere else in the server, which reads a long text once (see `isEmail`).
  ajv.addFormat('email', { type: 'string', validate: (s: string) => isEmail(s) });
  ajv.addFormat('date', { type: 'string', validate: (s: string) => DAY.test(s) && isDay(s) });
  ajv.addFormat('date-time', {
    type: 'string',
    validate: (s: string) => DAY_AND_TIME.test(s) && isDay(s.slice(0, 10)) && !Number.isNaN(Date.parse(s)),
  });
  // Says how to show the text, not what it may be: the API reference hides it while it is typed.
  ajv.addFormat('password', true);
  return ajv;
}

const body = withFormats(new Ajv({ coerceTypes: false, useDefaults: true, removeAdditional: 'all', verbose: true }));
const address = withFormats(new Ajv({ coerceTypes: true, useDefaults: true, removeAdditional: 'all', verbose: true }));
// Headers keep what the schema does not name: the rest of the server reads them too.
const headers = withFormats(new Ajv({ coerceTypes: true, useDefaults: true, removeAdditional: false, verbose: true }));

type Part = Record<string, unknown>;
const EVERY_KIND = ['string', 'number', 'integer', 'boolean', 'null', 'array', 'object'];

/** The kinds of value a branch of a choice takes. One that names none takes them all. */
function kindsOf(branch: Part): unknown[] {
  if ('const' in branch) {
    const v = branch.const;
    return [v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v];
  }
  return branch.type === undefined ? EVERY_KIND : [branch.type].flat();
}

/** Whether checking against this part drops something: it names the properties of an object, here or further in. */
const drops = (part: unknown): boolean =>
  !!part && typeof part === 'object' && ('properties' in part || Object.values(part).some(drops));

/**
 * A choice does not go together with dropping what a schema does not name, where two of its branches take the same
 * kind of value and one of them names the properties of an object: the check drops what that branch does not name,
 * finds that the branch does not fit, and hands the next one what is left. So a choice between two objects, between
 * an object and a free-form one, or between two lists of objects stops the server at its start. Say it as one object
 * with the properties of both, and let the handler look at which belong together. A value or nothing is fine: null
 * is not an object. The same holds for objects put together (`Type.Intersect`): say them as one object,
 * `Type.Object({ ...A.properties, ...B.properties })`.
 */
function noChoiceThatDrops(schema: unknown, at: string): void {
  if (!schema || typeof schema !== 'object') return;
  const s = schema as Part;
  for (const choice of [s.anyOf, s.oneOf]) {
    const branches = Array.isArray(choice) ? (choice as Part[]) : [];
    const clash = branches.some(
      (one, i) =>
        drops(one) && branches.some((other, j) => j !== i && kindsOf(other).some((k) => kindsOf(one).includes(k))),
    );
    if (clash) throw new Error(`The schema of ${at} offers a choice between objects, which would lose what they hold`);
  }
  // Parts put together, as `Type.Intersect` does it: each part is handed what the one before left, and an object
  // drops what the others name. Two objects that name nothing required of each other lose everything, and say nothing.
  const together = Array.isArray(s.allOf) ? (s.allOf as Part[]) : [];
  if (together.length > 1 && together.some(drops))
    throw new Error(`The schema of ${at} puts objects together, which would lose what each of them does not name`);
  for (const part of Object.values(s)) noChoiceThatDrops(part, at);
}

export const validatorCompiler: FastifySchemaCompiler<unknown> = ({ schema, httpPart, method, url }) => {
  if (httpPart !== 'headers') noChoiceThatDrops(schema, `${method} ${url}`);
  return (httpPart === 'body' ? body : httpPart === 'headers' ? headers : address).compile(schema as object);
};

/** `steps[0].title`, the way the hand-written checks name a part of a request. */
function nameOf(e: ErrorObject): string {
  const parts = e.instancePath
    .split('/')
    .slice(1)
    .map((p) => p.replaceAll('~1', '/').replaceAll('~0', '~'));
  if (e.keyword === 'required') parts.push(String(e.params.missingProperty));
  return parts.reduce((name, p) => (/^\d+$/.test(p) ? `${name}[${p}]` : name ? `${name}.${p}` : p), '');
}

const KINDS: Record<string, string> = {
  string: 'text',
  number: 'a number',
  integer: 'a whole number',
  boolean: 'true or false',
  array: 'a list',
  object: 'an object',
};
const kinds = (types: unknown[]): string => {
  const named = [...new Set(types.filter((t) => t !== 'null').map((t) => KINDS[String(t)] ?? String(t)))];
  return named.length ? named.join(' or ') : 'empty';
};

type Branch = { const?: unknown; type?: unknown };

/** What says that a value is of another kind than a branch of a choice takes, and nothing about the value beyond that. */
const OTHER_KIND = ['type', 'const', 'enum'];

const isChoice = (e: ErrorObject) => e.keyword === 'anyOf' || e.keyword === 'oneOf';

/**
 * The one problem to report. A choice, such as "a date or nothing", reports every branch that did not fit and then
 * itself. If the value was of the kind one branch takes and failed further in, that says the most: text that is not
 * a date "must be a date", not "must be text". Otherwise the choice stands for all its branches. What failed further
 * in may be a choice again, such as an entry of a list that is "text or an object": then that choice is asked the
 * same way, so its first branch does not speak for all of them.
 */
function worst(errors: ErrorObject[]): ErrorObject {
  const last = errors[errors.length - 1];
  if (!isChoice(last)) return errors[0];
  const further = `${last.instancePath}/`;
  const telling = (x: ErrorObject) =>
    x.instancePath.startsWith(further) || (x.instancePath === last.instancePath && !OTHER_KIND.includes(x.keyword));
  const at = errors.slice(0, -1).findIndex(telling);
  if (at < 0) return last;
  const found = errors[at];
  const within = (x: ErrorObject) =>
    found.instancePath === x.instancePath || found.instancePath.startsWith(`${x.instancePath}/`);
  const inner = errors.findIndex((x, i) => i > at && i < errors.length - 1 && isChoice(x) && within(x));
  return inner < 0 ? found : worst(errors.slice(0, inner + 1));
}

function problemOf(errors: ErrorObject[], where: string): string {
  const e = worst(errors);
  const name = nameOf(e);
  if (!name) {
    // A request without a body is asked for what it lacks first, as the checks in the routes did.
    const required = (e.parentSchema as { required?: string[] } | undefined)?.required;
    if (e.data === null || e.data === undefined) {
      if (required?.length) return `${required[0]} is required`;
    }
    return where === 'body' ? 'The body of the request must be a JSON object' : 'The request is not valid';
  }
  const limit = Number((e.params as { limit?: unknown }).limit);
  switch (e.keyword) {
    case 'required':
      return `${name} is required`;
    case 'type':
      return `${name} must be ${kinds([e.params.type].flat())}`;
    case 'minLength':
      return limit <= 1 ? `${name} is required` : `${name} needs at least ${limit} characters`;
    case 'maxLength':
      return `${name} is too long`;
    case 'format':
      if (e.params.format === 'email') return `${name} must be an email address`;
      if (e.params.format === 'date') return `${name} must be a date (YYYY-MM-DD)`;
      if (e.params.format === 'date-time') return `${name} must be a date and time`;
      return `${name} is not valid`;
    case 'enum':
      return `${name} must be one of ${(e.params.allowedValues as unknown[]).join(', ')}`;
    case 'const':
      return `${name} must be ${String(e.params.allowedValue)}`;
    case 'anyOf':
    case 'oneOf': {
      const branches = (Array.isArray(e.schema) ? e.schema : []) as Branch[];
      // "One of en, de" also where nothing at all is taken too: a list of values is what the reader is after.
      const values = branches.filter((b) => b.type !== 'null');
      if (values.length && values.every((b) => 'const' in b && b.const !== '')) {
        const words = values.map((b) => String(b.const));
        // One value alone is named with what else is taken: "role must be source or null".
        if (words.length === 1)
          return `${name} must be ${words[0]}${values.length < branches.length ? ' or null' : ''}`;
        return `${name} must be one of ${words.join(', ')}`;
      }
      // A branch that takes only `false` is named by that: "a list or false" and not "a list or true or false".
      const types = branches.flatMap((b) => (typeof b.const === 'boolean' ? String(b.const) : (b.type ?? [])));
      return types.length ? `${name} must be ${kinds(types)}` : `${name} is not valid`;
    }
    case 'minimum':
      return `${name} must be at least ${limit}`;
    case 'maximum':
      return `${name} must be at most ${limit}`;
    case 'minItems':
      return limit <= 1 ? `${name} must not be empty` : `${name} needs at least ${limit} entries`;
    case 'maxItems':
      return `${name} has too many entries`;
    case 'pattern':
      // `\S` is how a schema says that text must not be only spaces.
      return e.params.pattern === '\\S' ? `${name} is required` : `${name} is not valid`;
    default:
      return `${name} ${e.message ?? 'is not valid'}`;
  }
}

/** What Fastify calls when a request does not fit the schema of its route. The answer is a 400 with `{ error }`. */
export const schemaError = (errors: unknown[], where: string): Error =>
  badRequest(problemOf(errors as ErrorObject[], where));

/**
 * Whether a body asks for nothing: an object none of whose properties must be there. A request that comes without
 * any body is then read as an empty one, as the routes read it before they had a schema.
 */
export function asksForNothing(schema: unknown): boolean {
  const s = schema as { type?: unknown; required?: unknown } | null | undefined;
  return !!s && s.type === 'object' && !(Array.isArray(s.required) && s.required.length);
}

const checks = new WeakMap<object, ValidateFunction>();

/**
 * The same check for a value whose kind the schema of its route cannot say, because it depends on something next to
 * it: the value of one operation of a SCIM patch is text for a name and a list for the members. The caller puts the
 * value under its name (`{ displayName: value }`) and gets back what is wrong, in the same words, or nothing. What
 * the schema does not name is dropped from the value here too.
 */
export function problemWith(schema: object, value: unknown): string | undefined {
  let check = checks.get(schema);
  if (!check) {
    noChoiceThatDrops(schema, 'a value checked by hand');
    check = body.compile(schema);
    checks.set(schema, check);
  }
  return check(value) ? undefined : problemOf(check.errors ?? [], 'value');
}
