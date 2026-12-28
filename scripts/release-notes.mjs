#!/usr/bin/env node
// Prints the section of CHANGELOG.md for one version: the notes of its GitHub release.
// Usage: node scripts/release-notes.mjs 1.2.3
// Ends with an error when the version has no section, so a release without notes does not go out.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The lines under the heading of `version`, up to the next version. Null when there is no such heading. */
export function notesFor(changelog, version) {
  const lines = changelog.split('\n');
  const heading = (line) => /^## \[?([^\]\s]+)\]?/.exec(line)?.[1];
  const start = lines.findIndex((line) => heading(line) === version);
  if (start < 0) return null;
  let end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  if (end < 0) end = lines.length;
  return lines
    .slice(start + 1, end)
    .join('\n')
    .trim();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = (process.argv[2] ?? '').replace(/^v/, '');
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'CHANGELOG.md');
  const notes = version ? notesFor(fs.readFileSync(file, 'utf8'), version) : null;
  if (!notes) {
    console.error(
      version
        ? `CHANGELOG.md has no section "## ${version}", or it is empty. Write it before the release.`
        : 'Usage: node scripts/release-notes.mjs <version>',
    );
    process.exit(1);
  }
  console.log(notes);
}
