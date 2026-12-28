import { describe, expect, it } from 'vitest';
import { diffLines } from './DocumentPanels';

describe('diffLines', () => {
  it('keeps common lines and marks what was removed and added', () => {
    const rows = diffLines(
      ['# Backup', 'Daily backups.', 'Keep 30 days.'],
      ['# Backup', 'Daily backups, one copy offline.', 'Keep 30 days.'],
    );
    expect(rows).toEqual([
      { kind: 'same', text: '# Backup' },
      { kind: 'del', text: 'Daily backups.' },
      { kind: 'add', text: 'Daily backups, one copy offline.' },
      { kind: 'same', text: 'Keep 30 days.' },
    ]);
  });

  it('handles empty texts', () => {
    expect(diffLines([], ['a'])).toEqual([{ kind: 'add', text: 'a' }]);
    expect(diffLines(['a'], [])).toEqual([{ kind: 'del', text: 'a' }]);
  });
});
