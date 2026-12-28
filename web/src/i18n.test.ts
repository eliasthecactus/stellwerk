import { describe, expect, it } from 'vitest';
import { german } from './i18n';

// Every source file of the web app, as text.
const sources = import.meta.glob<string>(['./**/*.ts', './**/*.tsx', '!./**/*.test.ts'], {
  eager: true,
  query: '?raw',
  import: 'default',
});

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };
/** The text of a string literal, the way JavaScript reads what stands between its quotes. */
const unquote = (body: string) =>
  body.replace(/\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([\s\S]))/g, (_, point, u4, x2, c) =>
    point || u4 || x2 ? String.fromCodePoint(parseInt(point || u4 || x2, 16)) : (ESCAPES[c] ?? c),
  );

const COMPARED_BEFORE = /(?:===|!==|==|!=)\s*$/,
  COMPARED_AFTER = /^\s*(?:===|!==|==|!=)/,
  JOINED_BEFORE = /\+\s*$/,
  JOINED_AFTER = /^\s*\+/;

/**
 * The texts a source file hands to `t()` as they stand in the code: `t('Save')`, and both ends of
 * `t(done ? 'Closed' : 'Open')`. Left out is what cannot be read from the code: a variable, a text put together
 * with `+` or `${}`, a value that is only compared (`status === 'done'`), and what is passed on to another function.
 */
export function textsOf(source: string): string[] {
  const found: string[] = [];
  const call = /(?<![\w$.])t\(/g;
  for (let m = call.exec(source); m; m = call.exec(source)) {
    const start = m.index + m[0].length;
    let depth = 0;
    for (let i = start; i < source.length; i++) {
      const c = source[i];
      if (c === "'" || c === '"' || c === '`') {
        let end = i + 1;
        while (end < source.length && source[end] !== c) end += source[end] === '\\' ? 2 : 1;
        const body = source.slice(i + 1, end),
          before = source.slice(start, i),
          after = source.slice(end + 1, end + 12);
        const fixed = !(c === '`' && body.includes('${')) && !JOINED_BEFORE.test(before) && !JOINED_AFTER.test(after);
        const compared = COMPARED_BEFORE.test(before) || COMPARED_AFTER.test(after);
        if (depth === 0 && fixed && !compared) found.push(unquote(body));
        i = end;
      } else if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') {
        if (depth === 0) break;
        depth--;
      }
    }
  }
  return found;
}

describe('German texts', () => {
  it('reads the texts of t() calls from the code', () => {
    expect(textsOf("<Button>{t('Save')}</Button>")).toEqual(['Save']);
    expect(textsOf('t(done ? \'Closed\' : "Open")')).toEqual(['Closed', 'Open']);
    expect(textsOf("t(status === 'done' ? 'Closed' : kind !== 'x' ? 'Open' : `Other`)")).toEqual([
      'Closed',
      'Open',
      'Other',
    ]);
    expect(textsOf("t('It\\'s done') + t('A\\u2026')")).toEqual(["It's done", 'A…']);
    expect(textsOf("t(label) + t('Risk ' + n) + t(`${n} risks`) + t(names.includes('x') ? a : b)")).toEqual([]);
    expect(
      textsOf("const first = (x) => x.at(0) + format('Not a text') + x.t('Nor this') + t(on ? 'Yes' : '')"),
    ).toEqual(['Yes', '']);
  });

  it('has a German text for every text the pages show', () => {
    const where = new Map<string, string>();
    let texts = 0;
    for (const [file, source] of Object.entries(sources)) {
      for (const text of textsOf(source)) {
        texts++;
        // The empty text stands for "nothing to say" in one arm of a condition.
        if (text && german(text) === undefined && !where.has(text)) where.set(text, file);
      }
    }
    // A text that reads the same in German is listed too ('Dashboard': 'Dashboard'): that says it was looked at.
    expect([...where].map(([text, file]) => `${file}: ${text}`).sort()).toEqual([]);
    // The files were found and read: without this, a glob that matches nothing would pass.
    expect(texts).toBeGreaterThan(2000);
  });
});
