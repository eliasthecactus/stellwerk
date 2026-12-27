import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// The documentation is shown in the web app and on GitHub Pages. Both read docs/nav.json and the same files.
const root = path.resolve(import.meta.dirname, '../../docs');
const nav = JSON.parse(fs.readFileSync(path.join(root, 'nav.json'), 'utf8')) as { title: string; pages: string[] }[];
const listed = nav.flatMap((s) => s.pages);
const files = (fs.readdirSync(root, { recursive: true }) as string[])
  .map((f) => f.split(path.sep).join('/'))
  .filter((f) => f.endsWith('.md') && !f.startsWith('.vitepress/') && !f.includes('node_modules/'))
  .map((f) => f.slice(0, -3));
const read = (page: string) => fs.readFileSync(path.join(root, `${page}.md`), 'utf8');
/** The text outside code: fenced blocks and inline code are taken out. */
const prose = (md: string) => md.replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '');

describe('documentation', () => {
  it('lists every page once in the navigation, and only pages that exist', () => {
    expect([...listed].sort()).toEqual([...files].sort());
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('gives every page one title', () => {
    for (const page of listed) expect(read(page).match(/^# .+$/gm)?.length, page).toBe(1);
  });

  it('links only to pages and images that exist', () => {
    const broken: string[] = [];
    for (const page of listed) {
      for (const [, target] of prose(read(page)).matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) continue;
        const file = path.join(root, path.dirname(page), target.split('#')[0]);
        if (!fs.existsSync(file)) broken.push(`${page}: ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('keeps to what both renderers show the same way', () => {
    const odd: string[] = [];
    for (const page of listed) {
      const text = prose(read(page));
      if (/\{\{|\}\}/.test(text)) odd.push(`${page}: {{ }} outside code`);
      if (/<\/?[a-z][^>\n]*>/i.test(text.replace(/<https?:[^>\s]+>/g, '')))
        odd.push(`${page}: HTML or <…> outside code`);
      if (/^---\n[\s\S]*?\n---\n/.test(read(page))) odd.push(`${page}: front matter`);
    }
    expect(odd).toEqual([]);
  });
});
