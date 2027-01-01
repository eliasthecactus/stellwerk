import { describe, expect, it } from 'vitest';
import { diffLines } from './components/DocumentPanels';

describe('comparing two texts line by line', () => {
  const kinds = (rows: { kind: string; text: string }[]) => rows.map((r) => `${r.kind} ${r.text}`);

  it('calls a step with another number changed', () => {
    expect(kinds(diffLines(['1. a', '2. b'], ['1. a', '2. x', '3. b']))).toEqual([
      'same 1. a',
      'del 2. b',
      'add 2. x',
      'add 3. b',
    ]);
  });

  it('can look past the numbers, and then shows the new ones', () => {
    const bare = (l: string) => l.replace(/^\d+\. /, '');
    expect(kinds(diffLines(['1. a', '2. b'], ['1. a', '2. x', '3. b'], bare))).toEqual([
      'same 1. a',
      'add 2. x',
      'same 3. b',
    ]);
  });
});
