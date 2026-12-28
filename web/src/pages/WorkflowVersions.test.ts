import { describe, expect, it } from 'vitest';
import { diffLines } from './WorkflowVersions';

describe('diffLines', () => {
  it('marks what only one side has and keeps the order', () => {
    expect(diffLines(['a', 'b', 'c'], ['a', 'x', 'c', 'd']).map((l) => `${l.kind[0]}${l.text}`)).toEqual([
      'sa',
      'rb',
      'ax',
      'sc',
      'ad',
    ]);
  });
  it('handles empty sides and equal texts', () => {
    expect(diffLines([], ['a'])).toEqual([{ kind: 'added', text: 'a' }]);
    expect(diffLines(['a'], [])).toEqual([{ kind: 'removed', text: 'a' }]);
    expect(diffLines(['a', 'b'], ['a', 'b']).every((l) => l.kind === 'same')).toBe(true);
  });
});
