import { describe, expect, it } from 'vitest';
import { createSaver, type SaveState } from './autosave';

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const sent: Record<string, unknown>[] = [];
  const states: SaveState[] = [];
  const errors: unknown[] = [];
  let fail = false;
  let release: (() => void) | null = null;
  const send = async (body: Record<string, unknown>) => {
    sent.push(body);
    if (release === null)
      await new Promise<void>((r) => {
        release = r;
      });
    if (fail) throw new Error('offline');
  };
  const saver = createSaver(
    send,
    (s) => states.push(s),
    (e) => errors.push(e),
    5,
  );
  return {
    saver,
    sent,
    states,
    errors,
    failing: (v: boolean) => {
      fail = v;
    },
    open: () => {
      release?.();
      release = () => undefined;
    },
    hold: () => {
      release = null;
    },
  };
}

describe('report autosave', () => {
  it('waits for a save that is on its way before the next one', async () => {
    const x = setup();
    x.saver.change('a', 1);
    const first = x.saver.flush();
    await tick();
    x.saver.change('b', 2);
    let done = false;
    const second = x.saver.flush().then(() => {
      done = true;
    });
    await tick();
    // The second save has not started: publishing now would miss "b".
    expect(x.sent).toEqual([{ a: 1 }]);
    expect(done).toBe(false);
    x.open();
    await Promise.all([first, second]);
    expect(x.sent).toEqual([{ a: 1 }, { b: 2 }]);
    expect(x.states.at(-1)).toBe('saved');
  });

  it('rejects when saving fails, keeps the changes and sends them again', async () => {
    const x = setup();
    x.open();
    x.failing(true);
    x.saver.change('text', 'final paragraph');
    await expect(x.saver.flush()).rejects.toThrow('offline');
    expect(x.states.at(-1)).toBe('failed');
    expect(x.saver.dirty()).toBe(true);
    x.saver.change('more', 1);
    x.failing(false);
    await x.saver.flush();
    expect(x.sent.at(-1)).toEqual({ text: 'final paragraph', more: 1 });
    expect(x.saver.dirty()).toBe(false);
  });

  it('saves by itself a moment after the last change and reports a failure', async () => {
    const x = setup();
    x.open();
    x.failing(true);
    x.saver.change('a', 1);
    x.saver.change('a', 2);
    await new Promise((r) => setTimeout(r, 30));
    expect(x.sent).toEqual([{ a: 2 }]);
    expect(x.errors).toHaveLength(1);
  });
});
