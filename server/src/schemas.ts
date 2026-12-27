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
 * - Answers get no schema: the server would silently drop every property the schema does not name. What a route
 *   answers with can be said for the reader of the API reference alone, in `answers`.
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
