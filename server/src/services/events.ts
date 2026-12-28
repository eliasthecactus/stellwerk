import type { Rec } from './records.js';

export type AppEvent =
  | { type: 'record.created'; record: Rec; actorId: string | null; depth: number; bulk?: boolean }
  | {
      type: 'record.updated';
      record: Rec;
      previous: Rec;
      changes: Record<string, [unknown, unknown]>;
      actorId: string | null;
      depth: number;
      bulk?: boolean;
    }
  | { type: 'record.deleted'; record: Rec; actorId: string | null; depth: number }
  | { type: 'link.changed'; a: Rec; b: Rec; relation: string; depth: number }
  | { type: 'form.submitted'; requestId: string; formId: string; record: Rec | null; depth: number };

type Handler = (e: AppEvent) => void | Promise<void>;
const handlers: Handler[] = [];
let pending: Promise<unknown>[] = [];
let onError: (err: unknown) => void = (err) => console.error(err);

export const subscribe = (h: Handler) => {
  handlers.push(h);
};
export const setEventErrorHandler = (fn: (err: unknown) => void) => {
  onError = fn;
};

/** Events are handled after the current request finished its own work, so a failing workflow never breaks an API call. */
export function emit(e: AppEvent): void {
  for (const h of handlers) {
    const p = Promise.resolve()
      .then(() => h(e))
      .catch(onError);
    pending.push(p);
    void p.finally(() => {
      pending = pending.filter((x) => x !== p);
    });
  }
}

/** Resolves once all event handlers (and the events they caused) have finished. Used by tests and shutdown. */
export async function settle(): Promise<void> {
  while (pending.length) await Promise.all(pending);
}
