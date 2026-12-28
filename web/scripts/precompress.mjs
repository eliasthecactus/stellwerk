#!/usr/bin/env node
// Writes a Brotli and a gzip copy next to every text file of the built web app: `index.js.br` and `index.js.gz` beside
// `index.js`. The server sends the copy a browser accepts (`preCompressed` in server/src/app.ts), so nothing is
// compressed while a request waits, and the copies can be as small as the formats allow.
// Usage: node scripts/precompress.mjs dist
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

/** The files that shrink. Images and fonts are compressed already, and a second pass only costs the browser time. */
export const COMPRESSIBLE = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.svg',
  '.json',
  '.map',
  '.txt',
  '.xml',
  '.webmanifest',
]);

/**
 * A file below this size is left as it is. With the headers of an answer (about 1 kB, most of it the content security
 * policy) it travels in one or two packets either way, so a copy would arrive no sooner.
 */
export const MIN_BYTES = 1024;

const COPIES = [
  {
    ext: '.br',
    pack: (data) =>
      zlib.brotliCompressSync(data, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
          [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length,
        },
      }),
  },
  { ext: '.gz', pack: (data) => zlib.gzipSync(data, { level: zlib.constants.Z_BEST_COMPRESSION }) },
];

/**
 * Compresses the files under `dir` and returns one entry for each file that got a copy, with the sizes in bytes.
 * A copy that is left from an earlier run and no longer wanted is removed: the server would send it in place of the
 * file it was made from.
 */
export function precompress(dir) {
  const done = [];
  const files = fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
  for (const file of files) {
    if (!COMPRESSIBLE.has(path.extname(file).toLowerCase())) continue;
    const data = fs.readFileSync(file);
    const sizes = { file: path.relative(dir, file), size: data.length };
    for (const { ext, pack } of COPIES) {
      const copy = data.length >= MIN_BYTES ? pack(data) : null;
      if (copy && copy.length < data.length) {
        fs.writeFileSync(file + ext, copy);
        sizes[ext.slice(1)] = copy.length;
      } else {
        fs.rmSync(file + ext, { force: true });
      }
    }
    if (sizes.br || sizes.gz) done.push(sizes);
  }
  return done;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir || !fs.existsSync(dir)) {
    console.error('Usage: node scripts/precompress.mjs <folder of the built web app>');
    process.exit(1);
  }
  const done = precompress(dir);
  const kB = (key) => `${(done.reduce((sum, f) => sum + (f[key] ?? f.size), 0) / 1000).toFixed(0)} kB`;
  console.log(
    `${done.length} files compressed: ${kB('size')} as they are, ${kB('gz')} with gzip, ${kB('br')} with Brotli`,
  );
}
