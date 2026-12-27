import { Ajv, type ErrorObject } from 'ajv';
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

/** The formats a schema may name. One that is missing here stops the server at its start, so none is ignored unnoticed. */
function withFormats(ajv: Ajv): Ajv {
  // The same check as everywhere else in the server, which reads a long text once (see `isEmail`).
  ajv.addFormat('email', { type: 'string', validate: (s: string) => isEmail(s) });
  ajv.addFormat('date', { type: 'string', validate: (s: string) => DAY.test(s) && !Number.isNaN(Date.parse(s)) });
  ajv.addFormat('date-time', {
    type: 'string',
    validate: (s: string) => DAY_AND_TIME.test(s) && !Number.isNaN(Date.parse(s)),
  });
  return ajv;
}

const body = withFormats(new Ajv({ coerceTypes: false, useDefaults: true, removeAdditional: 'all', verbose: true }));
const address = withFormats(new Ajv({ coerceTypes: true, useDefaults: true, removeAdditional: 'all', verbose: true }));
// Headers keep what the schema does not name: the rest of the server reads them too.
const headers = withFormats(new Ajv({ coerceTypes: true, useDefaults: true, removeAdditional: false, verbose: true }));

export const validatorCompiler: FastifySchemaCompiler<unknown> = ({ schema, httpPart }) =>
  (httpPart === 'body' ? body : httpPart === 'headers' ? headers : address).compile(schema as object);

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

function problemOf(errors: ErrorObject[], where: string): string {
  // A choice reports every branch that did not fit and then itself. The last one stands for all of them.
  const last = errors[errors.length - 1];
  const e = last.keyword === 'anyOf' || last.keyword === 'oneOf' ? last : errors[0];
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
      if (branches.length && branches.every((b) => 'const' in b))
        return `${name} must be one of ${branches.map((b) => String(b.const)).join(', ')}`;
      const types = branches.flatMap((b) => b.type ?? []);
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
