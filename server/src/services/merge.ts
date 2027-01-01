/**
 * Brings two changes to the same text together, line by line: what a template changed since it was used, and what
 * people changed in their document since. Only where both changed the same lines somebody has to decide, and until
 * then the text of the document stays.
 */
import type { MergeConflict } from '../shared.js';

/** Above this many pairs of lines the comparison takes too long, and the texts are not merged. */
const MAX_PAIRS = 4_000_000;

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** For every line of `a` the line of `b` it is, or -1: the longest common subsequence. Null if the texts are too long. */
function matches(a: string[], b: string[]): Int32Array | null {
  const found = new Int32Array(a.length).fill(-1);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) found[start] = start++;
  let endA = a.length,
    endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) found[--endA] = --endB;
  const n = endA - start,
    m = endB - start;
  if (n * m > MAX_PAIRS) return null;
  const width = m + 1;
  const length = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      length[i * width + j] =
        a[start + i] === b[start + j]
          ? length[(i + 1) * width + j + 1] + 1
          : Math.max(length[(i + 1) * width + j], length[i * width + j + 1]);
  for (let i = 0, j = 0; i < n && j < m;)
    if (a[start + i] === b[start + j]) found[start + i++] = start + j++;
    else if (length[(i + 1) * width + j] >= length[i * width + j + 1]) i++;
    else j++;
  return found;
}

// A new step in the middle moves the numbers of all that follow. For the comparison a step has no number, only whether
// it begins a list, and the numbers are written again afterwards.
const NUMBER = /^(\d+)([.)]) /;
const bare = (line: string) => line.replace(NUMBER, (_, n: string, mark: string) => `${n === '1' ? '1' : '#'}${mark} `);
function numbered(lines: string[]): string[] {
  let last = 0;
  return lines.map((line) =>
    line.replace(/^([1#])([.)]) /, (_, n: string, mark: string) => `${(last = n === '1' ? 1 : last + 1)}${mark} `),
  );
}

export function mergeText(
  base: string,
  mine: string,
  theirs: string,
): { text: string; conflicts: MergeConflict[] } | null {
  const lines = (s: string) => s.replace(/\r\n/g, '\n').split('\n');
  let [o, a, b] = [lines(base), lines(mine), lines(theirs)];
  // Numbers that somebody set in their own way are left as they are.
  const renumber = [o, a, b].every((t) => same(numbered(t.map(bare)), t));
  if (renumber) [o, a, b] = [o, a, b].map((t) => t.map(bare));
  const toA = matches(o, a),
    toB = matches(o, b);
  if (!toA || !toB) return null;

  const out: string[] = [];
  const conflicts: MergeConflict[] = [];
  let i = 0,
    ia = 0,
    ib = 0;
  for (;;) {
    // The next line that both still have. What stands before it was changed by one of them, by both or by nobody.
    let next = i;
    while (next < o.length && (toA[next] < 0 || toB[next] < 0)) next++;
    const end = next === o.length;
    const was = o.slice(i, next),
      left = a.slice(ia, end ? a.length : toA[next]),
      right = b.slice(ib, end ? b.length : toB[next]);
    if (same(left, was)) out.push(...right);
    else {
      out.push(...left);
      if (!same(right, was) && !same(left, right)) {
        const plain = (t: string[]) =>
          t
            .join('\n')
            .replace(/^#([.)]) /gm, '')
            .trim();
        conflicts.push({ mine: plain(left), theirs: plain(right) });
      }
    }
    if (end) break;
    out.push(o[next]);
    i = next + 1;
    ia = toA[next] + 1;
    ib = toB[next] + 1;
  }
  return { text: (renumber ? numbered(out) : out).join('\n'), conflicts };
}
