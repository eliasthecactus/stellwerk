import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifySchema,
  RawReplyDefaultExpression,
  RawRequestDefaultExpression,
  RawServerDefault,
} from 'fastify';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type, type TSchema } from 'typebox';

/**
 * What a route expects, said once: in the `schema` of the route. The server checks a request against it before the
 * handler runs (`validation.ts`), the handler gets the types of `req.body`, `req.query` and `req.params` from it, and
 * the API reference is written from it (`openapi.ts`). This file holds the pieces more than one route uses.
 *
 *     app.post('/api/views', { schema: { summary: 'Save a list view', body: NewView } }, async (req) => {
 *       req.body.name; // text, checked
 *     });
 *
 * - `summary` is what the API reference lists the route under, and marks the route as described by its schema.
 * - A route for everybody, signed in or not, says `security: []`. Every other route whose schema names a body, a
 *   query or parameters answers 401 to somebody who is not signed in, before the request is looked at. Provisioning
 *   (`routes/scim.ts`) is apart from both: it asks for a token of its own, in a hook of its own.
 * - A request without any body is read as an empty one where the body of the route requires nothing (`auth.ts`), so
 *   a call that only says "do it" needs no `{}`. Where the body requires a property, the answer names the first.
 * - Answers get no schema: the server would silently drop every property the schema does not name. What a route
 *   answers with can be said for the reader of the API reference alone, in `answers`.
 * - A route that takes a file names no body, which a schema would not check. It says
 *   `consumes: ['multipart/form-data']`, and the API reference shows the form with its part `file`.
 */

/** What a route answers with under a status: a few words, and the shape if it is worth showing. */
export type Answer = string | { description: string; schema?: object };

declare module 'fastify' {
  interface FastifySchema {
    /**
     * What the route answers with, by status, for the API reference alone: `{ 302: 'Redirect' }`. The server neither
     * checks an answer against it nor cuts anything from one. Left out, the reference says "Result" under 200.
     */
    answers?: Record<number, Answer>;
    /**
     * Parts of the body that are shaped as something the API reference describes once, by the name of the property:
     * `{ access: 'Access' }`. For the API reference alone, which then shows that shape under the property. The server
     * checks the property as the schema of the route says it: any object, where the code behind the route reads it
     * in its own way and says in its own words what does not hold.
     */
    shapes?: Record<string, string>;
  }
}

/** The server as a file of routes takes it, so that a schema types the request of its handler. */
export type App = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  TypeBoxTypeProvider
>;

/** A route as it was registered, with the schema it gave. The API reference is written from these. */
export type RouteEntry = { method: string; url: string; schema?: FastifySchema };

/**
 * Text that must be there: at most `max` characters, and not only spaces. Spaces around it are the handler's to cut
 * off with `trim()`, which a schema cannot do.
 */
export const Text = (max = 500, description?: string) =>
  Type.String({ minLength: 1, maxLength: max, pattern: '\\S', ...(description ? { description } : {}) });

/** The id of something: of a record also its reference, such as RSK-0001. */
export const Id = Type.String({ minLength: 1, maxLength: 100 });
/** The `:id` of an address. */
export const IdParams = Type.Object({ id: Id });
/** An id, with what it is the id of: the API reference shows the words next to it. */
export const IdOf = (description: string) => Type.String({ minLength: 1, maxLength: 100, description });
/** The `:module` of an address: the key of a register. The API reference lists the registers there are under it. */
export const ModuleParams = Type.Object({ module: IdOf('The key of the register, such as risks') });
/** The `:module` and `:id` of an address: a record of a register. */
export const RecordParams = Type.Object({
  module: IdOf('The key of the register, such as risks'),
  id: IdOf('The id of the record, or its reference such as RSK-0001'),
});
/** The `:token` of a personal link: the link is the secret, so a route that takes it is one for everybody. */
export const TokenParams = Type.Object({
  token: Type.String({ minLength: 1, maxLength: 100, description: 'The secret part of the personal link' }),
});
/** What a route for everybody says under `security`: none is needed. */
export const everybody = [] as const;

export const Email = Type.String({ format: 'email', maxLength: 320 });
/** A day, as `2026-12-27`. */
export const IsoDate = Type.String({ format: 'date' });

/** Where a route also takes `null`, as the web app sends it for a field somebody emptied. */
export const Nullable = <T extends TSchema>(schema: T, description?: string) =>
  Type.Union([schema, Type.Null()], description ? { description } : {});
/** Where empty text empties a field as well as `null` does, as the routes took it before they had a schema. */
export const Emptyable = <T extends TSchema>(schema: T, description?: string) =>
  Type.Union([schema, Type.Null(), Type.Literal('')], description ? { description } : {});

/** One of these words. */
export const OneOf = <const T extends readonly string[]>(words: T, description: string) =>
  Type.Union(
    words.map((w: T[number]) => Type.Literal(w)),
    { description },
  );

/** Text that may be left out, and where null says the same as leaving it out. */
export const Loose = (description?: string) => Type.Optional(Nullable(Type.String(), description));
/** A list of ids. */
export const Ids = (description: string) => Type.Array(Id, { description });

/**
 * A password as somebody typed it: there, and at most 1000 characters. `format` tells the API reference to hide it
 * while it is typed, and checks nothing.
 */
export const Password = (description?: string) =>
  Type.String({
    minLength: 1,
    maxLength: 1000,
    pattern: '\\S',
    format: 'password',
    ...(description ? { description } : {}),
  });

/** The part of a list to answer with. A route sets its own bounds on top of this. */
export const Paging = Type.Object({
  limit: Type.Optional(Type.Integer({ minimum: 1, description: 'How many entries to answer with' })),
  offset: Type.Optional(Type.Integer({ minimum: 0, description: 'How many entries to skip' })),
});

/**
 * Who something goes to: the members of groups, single users, and people outside the organisation. The properties
 * of a body that names an audience, to be put among its own: `Type.Object({ ...audience, message: Loose() })`.
 * `cleanAudience` reads it and says in its own words when an address is none.
 */
export const audience = {
  groups: Type.Optional(Nullable(Type.Array(Id), 'Groups, by id: every active member of each')),
  users: Type.Optional(Nullable(Type.Array(Id), 'Single users, by id')),
  externals: Type.Optional(
    Nullable(
      Type.Array(Type.Object({ name: Loose(), email: Loose('An entry without an address is left out') })),
      'People outside the organisation, by name and email address. At most 2000',
    ),
  ),
};

/**
 * Something in another system that a record points to: a d.3 document, a TOPdesk asset or incident, a Tenable
 * finding. `resolveRef` reads it and says in its own words when a source, a kind or an address does not hold.
 */
export const Reference = Type.Object({
  source: Type.String({ description: 'd3, topdesk or tenable' }),
  kind: Type.String({ description: 'What the source holds: document, asset, incident or vulnerability' }),
  lookup: Loose(
    'An id, a number or a pasted link, at most 500 characters. The object is fetched from the other system, so the title and the link are the real ones',
  ),
  external_id: Loose('Without lookup: the id in the other system, at most 200 characters'),
  title: Loose('Without lookup: the title, at most 300 characters'),
  url: Loose('Without lookup: an http or https address'),
  meta: Type.Optional(
    Nullable(Type.Record(Type.String(), Type.Unknown()), 'Without lookup: up to 12 short texts to keep with it'),
  ),
});

/**
 * Under `answers`, for the API reference: a shape that `openapi.ts` describes once for all routes, such as `Record`,
 * the record of a register with the fields of every register.
 */
export const shape = (name: string) => ({ $ref: `#/components/schemas/${name}` });

/** Under `answers`, for the API reference: what a route that makes something answers with. */
export const created = (description = 'Created') => ({ 201: description });
