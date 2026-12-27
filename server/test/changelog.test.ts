import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error A plain script of the repository, without types.
import { notesFor } from '../../scripts/release-notes.mjs';

const root = path.join(import.meta.dirname, '..', '..');
const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
const version = (file: string): string => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')).version;

describe('changelog and version', () => {
  it('finds the notes of one version, and nothing for a version without a section', () => {
    const text =
      '# Changelog\n\n## Unreleased\n\n- Soon.\n\n## 1.2.0 - 2026-01-02\n\n- Second.\n- Third.\n\n## [1.1.0] - 2026-01-01\n\n- First.\n';
    expect(notesFor(text, '1.2.0')).toBe('- Second.\n- Third.');
    expect(notesFor(text, '1.1.0')).toBe('- First.');
    expect(notesFor(text, 'Unreleased')).toBe('- Soon.');
    expect(notesFor(text, '1.2')).toBeNull();
    expect(notesFor(text, '9.9.9')).toBeNull();
  });

  it('has a section for the version that is in package.json', () => {
    expect(
      notesFor(changelog, version('package.json')),
      'Write the section of this version in CHANGELOG.md',
    ).toBeTruthy();
  });

  it('has the same version in all three package.json files', () => {
    expect(version('server/package.json')).toBe(version('package.json'));
    expect(version('web/package.json')).toBe(version('package.json'));
  });

  it('lists the versions newest first, each once', () => {
    const headings = [...changelog.matchAll(/^## \[?((\d+)\.(\d+)\.(\d+)[^\]\s]*)/gm)];
    const names = headings.map((m) => m[1]);
    expect(names.length).toBeGreaterThan(10);
    expect(new Set(names).size, 'a version stands twice').toBe(names.length);
    // A pre-release (1.2.3-rc.1) stands under its release (1.2.3): the three numbers never rise on the way down.
    const rank = headings.map((m) => Number(m[2]) * 1e6 + Number(m[3]) * 1e3 + Number(m[4]));
    for (let i = 1; i < rank.length; i++)
      expect(rank[i - 1] >= rank[i], `${names[i - 1]} stands before ${names[i]}`).toBe(true);
  });
});
