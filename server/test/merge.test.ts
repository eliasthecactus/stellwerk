import { describe, expect, it } from 'vitest';
import { mergeText } from '../src/services/merge.js';

const text = (...lines: string[]) => lines.join('\n');
const merge = (base: string, mine: string, theirs: string) => mergeText(base, mine, theirs)!;

describe('two changes to the same text', () => {
  const base = text('### First', '', '1. Lock the account', '2. Call [[name]]', '3. Write it down', '', 'End');

  it('come together when they are in different places', () => {
    const mine = base.replace('[[name]]', 'Anna, 079 000 00 00');
    const theirs = base.replace('End', 'End of the plan');
    expect(merge(base, mine, theirs)).toEqual({
      text: mine.replace('End', 'End of the plan'),
      conflicts: [],
    });
  });

  it('change nothing where only one of them, or both in the same way, changed something', () => {
    const changed = base.replace('End', 'The end');
    expect(merge(base, changed, base)).toEqual({ text: changed, conflicts: [] });
    expect(merge(base, base, changed)).toEqual({ text: changed, conflicts: [] });
    expect(merge(base, changed, changed)).toEqual({ text: changed, conflicts: [] });
  });

  it('keep what the people wrote where both changed a line, and say so', () => {
    const mine = base.replace('Call [[name]]', 'Call Anna');
    const theirs = base.replace('Call [[name]]', 'Call [[name, phone]] at once');
    expect(merge(base, mine, theirs)).toEqual({
      text: mine,
      conflicts: [{ mine: 'Call Anna', theirs: 'Call [[name, phone]] at once' }],
    });
  });

  it('number the steps again when one is added, without calling every step after it changed', () => {
    const mine = base.replace('3. Write it down', '3. Write it down in Stellwerk');
    const theirs = text(
      '### First',
      '',
      '1. Lock the account',
      '2. End all sessions',
      '3. Call [[name]]',
      '4. Write it down',
      '',
      'End',
    );
    expect(merge(base, mine, theirs)).toEqual({
      text: text(
        '### First',
        '',
        '1. Lock the account',
        '2. End all sessions',
        '3. Call [[name]]',
        '4. Write it down in Stellwerk',
        '',
        'End',
      ),
      conflicts: [],
    });
  });

  it('leave numbers alone that somebody set in their own way', () => {
    const mine = text('5. Five', '7. Seven', 'x');
    const got = merge(text('5. Five', '7. Seven'), mine, text('5. Five', '7. Seven', '8. Eight'));
    expect(got.text.startsWith('5. Five\n7. Seven')).toBe(true);
    // Two lists that each begin at 1 stay two lists.
    const two = text('1. a', '2. b', '', '1. c', '2. d');
    expect(merge(two, `${two}\nmine`, two.replace('a', 'A')).text).toBe(
      text('1. A', '2. b', '', '1. c', '2. d', 'mine'),
    );
  });

  it('take a deleted line out, unless the other one worked on it', () => {
    const without = base.replace('3. Write it down\n', '');
    expect(merge(base, base.replace('End', 'Ende'), without).text).toBe(without.replace('End', 'Ende'));
    const worked = base.replace('Write it down', 'Write it down with the time');
    expect(merge(base, worked, without)).toMatchObject({ text: worked, conflicts: [{ theirs: '' }] });
  });

  it('give up on texts that would take too long to compare', () => {
    const long = (w: string) => Array.from({ length: 3000 }, (_, i) => `${w} ${i}`).join('\n');
    expect(mergeText(long('a'), long('b'), long('c'))).toBeNull();
    // What they have in common does not count.
    expect(mergeText(long('a'), `${long('a')}\nmine`, `theirs\n${long('a')}`)?.conflicts).toEqual([]);
  });

  it('read the line breaks of Windows like any other', () => {
    expect(merge('a\nb', 'a\r\nb', 'a\nc')).toEqual({ text: 'a\nc', conflicts: [] });
  });
});
