import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api';

export type SaveState = 'idle' | 'pending' | 'saved' | 'failed';
type Values = Record<string, unknown>;

/**
 * Collects changes and sends them a moment after the last one. Saves run strictly one after another, so `flush`
 * always waits for a save that is already on its way, and it rejects when the changes did not reach the server.
 * Whoever publishes or exports must not continue then. Changes that could not be saved are kept and sent again.
 */
export function createSaver(
  send: (body: Values) => Promise<void>,
  onState: (s: SaveState) => void,
  onError: (e: unknown) => void,
  delay = 800,
) {
  let pending: Values = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chain: Promise<void> = Promise.resolve();
  const save = async () => {
    const body = pending;
    if (!Object.keys(body).length) return;
    pending = {};
    try {
      await send(body);
      onState(Object.keys(pending).length ? 'pending' : 'saved');
    } catch (e) {
      pending = { ...body, ...pending };
      onState('failed');
      throw e;
    }
  };
  const flush = (): Promise<void> => {
    clearTimeout(timer);
    const mine = chain.then(save);
    chain = mine.catch(() => undefined);
    return mine;
  };
  const change = (key: string, value: unknown) => {
    pending[key] = value;
    onState('pending');
    clearTimeout(timer);
    timer = setTimeout(() => {
      flush().catch(onError);
    }, delay);
  };
  return { change, flush, dirty: () => Object.keys(pending).length > 0 };
}

/** The autosave of one report. */
export function useReportAutosave(id: string, onError: (e: unknown) => void) {
  const qc = useQueryClient();
  const [saving, setSaving] = useState<SaveState>('idle');
  const report = useRef(onError);
  report.current = onError;
  const saver = useMemo(
    () =>
      createSaver(
        async (values) => {
          await api(`/api/reports/${id}`, { method: 'PATCH', body: { values } });
          await qc.invalidateQueries({ queryKey: ['report', id] });
        },
        setSaving,
        (e) => report.current(e),
      ),
    [id, qc],
  );
  // Leaving the report sends what is still waiting.
  useEffect(() => {
    setSaving('idle');
    return () => {
      saver.flush().catch((e) => report.current(e));
    };
  }, [saver]);
  // Closing the tab while something is unsaved asks first.
  useEffect(() => {
    if (saving !== 'pending' && saving !== 'failed') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saving]);
  return { saving, change: saver.change, flush: saver.flush };
}
