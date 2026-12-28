import { describe, expect, it } from 'vitest';

// Every source file of the web app, as text.
const sources = import.meta.glob<string>(['./**/*.ts', './**/*.tsx', '!./**/*.test.ts'], {
  eager: true,
  query: '?raw',
  import: 'default',
});

/** The pages that are part of the first download. `App.tsx` fetches every other page when somebody opens it. */
const ALWAYS_LOADED = [
  './pages/Dashboard.tsx',
  './pages/Login.tsx',
  './pages/ModuleList.tsx',
  './pages/MyWork.tsx',
  './pages/RecordDetail.tsx',
];

/**
 * What a source file imports for use at run time, as written: `./pages/Kpis`. Left out are `import type` and a list
 * in which every name is a type, because the build removes them, and `import()`, because that is fetched later.
 */
export function importsOf(source: string): string[] {
  const found: string[] = [];
  const statement = /^(?:import|export)\s+(type\s+)?(?:([^'";]*?)\sfrom\s+)?['"]([^'"]+)['"]/gm;
  for (let m = statement.exec(source); m; m = statement.exec(source)) {
    const [, typeOnly, names = '', from] = m;
    const list = /^\{([\s\S]*)\}$/.exec(names.trim());
    const onlyTypes =
      list !== null &&
      list[1]
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean)
        .every((n) => n.startsWith('type '));
    if (!typeOnly && !onlyTypes) found.push(from);
  }
  return found;
}

/** `./pages/Kpis` as imported by `./components/KpiTile.tsx` is the file `./pages/Kpis.tsx`, if the web app has it. */
function fileOf(from: string, importer: string): string | undefined {
  if (!from.startsWith('.')) return undefined;
  const parts = importer.split('/').slice(0, -1);
  for (const part of from.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  const path = parts.join('/');
  return [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`].find((p) => p in sources);
}

/** Every file the browser fetches before it can show anything, with the file that pulled it in. */
function firstDownload(): Map<string, string> {
  const reached = new Map<string, string>([['./main.tsx', '']]);
  const queue = ['./main.tsx'];
  for (let file = queue.shift(); file; file = queue.shift()) {
    for (const from of importsOf(sources[file])) {
      const next = fileOf(from, file);
      if (next && !reached.has(next)) {
        reached.set(next, file);
        queue.push(next);
      }
    }
  }
  return reached;
}

describe('The first download', () => {
  it('reads the imports of a file from its code', () => {
    expect(importsOf("import { useState } from 'react';\nimport { t } from '../i18n';")).toEqual(['react', '../i18n']);
    expect(importsOf("import {\n  Badge,\n  type Tone,\n} from './ui';\nexport { cx } from './cx';")).toEqual([
      './ui',
      './cx',
    ]);
    expect(importsOf("import './index.css';\nimport Docs from './pages/Docs';")).toEqual([
      './index.css',
      './pages/Docs',
    ]);
    // Gone after the build, or fetched later.
    expect(
      importsOf(
        "import type { Kpi } from '../pages/Kpis';\nimport { type A, type B } from './x';\nexport type { C } from './y';\nconst Docs = lazy(() => import('./pages/Docs'));",
      ),
    ).toEqual([]);
  });

  it('holds no page that is meant to be fetched when it is opened', () => {
    const reached = firstDownload();
    // The files were found and followed: without this, a glob or a pattern that matches nothing would pass.
    expect(reached.size).toBeGreaterThan(20);
    expect(ALWAYS_LOADED.filter((page) => !reached.has(page))).toEqual([]);
    // A page that shows up here was imported by a file that is always loaded, and its whole file comes along with it.
    // Move the piece both need to `components/`, or import it with `lazy()`. A type is imported with `import type`.
    expect(
      [...reached]
        .filter(([file]) => file.startsWith('./pages/') && !ALWAYS_LOADED.includes(file))
        .map(([file, importer]) => `${file}, imported by ${importer}`)
        .sort(),
    ).toEqual([]);
  });
});
