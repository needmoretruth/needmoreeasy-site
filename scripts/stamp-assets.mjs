/* Names the two WebAssembly files by their contents and writes
 * `site/assets/engine-meta.js`: those names, the exact byte size of each, and
 * which commit of the language the compiler was built from.
 *
 * The names carry a hash of the bytes (`nmerun_bg.3f1c9a0b2d4e.wasm`) so that
 * `_headers` can let the browser keep them for good: a returning visitor
 * fetches neither file and does not even ask whether it changed, and a new
 * build is a new name, so nobody is ever served a stale one. wasm-pack writes
 * the plain name; this renames it, keeps the previous build's file for pages
 * an edge still holds, and removes older ones.
 *
 * The sizes are for a truthful progress bar — the browser only sees the
 * compressed `content-length`, which would make the bar finish at about a
 * quarter of the download.
 *
 * The commit is so that the page can say what it is actually running. A
 * version number is written by hand and can say anything: on 2026-08-22 the
 * footer said 0.7.1 while the compiler on the page was three fixes behind it,
 * and nothing on the page could have told a reader that. The commit is taken
 * from the pin, so it cannot drift.
 *
 * The two playground pages preload both files by these names; this rewrites
 * the names there too.
 *
 * Run this after building either wasm crate. Running it again changes nothing.
 * Scripts that load the engine themselves read the names from engine-meta.js.
 */

import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const ASSETS = join(ROOT, 'site/assets');
const OUT = join(ASSETS, 'engine-meta.js');

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/* `dir/stem.wasm` as wasm-pack wrote it, renamed to `dir/stem.<hash>.wasm`;
 * when there is no fresh build, the one hashed file already there. */
function name(dir, stem) {
  const folder = join(ASSETS, dir);
  const plain = join(folder, `${stem}.wasm`);
  const hashed = (file) => new RegExp(`^${stem}\\.[0-9a-f]{12}\\.wasm$`).test(file);
  if (existsSync(plain)) {
    const bytes = readFileSync(plain);
    const file = `${stem}.${sha256(bytes).slice(0, 12)}.wasm`;
    // The previous build's file stays: for a few minutes after a deploy an
    // edge can still serve the page that asks for it. Older ones go.
    const earlier = readdirSync(folder).filter((one) => hashed(one) && one !== file)
      .sort((a, b) => statSync(join(folder, b)).mtimeMs - statSync(join(folder, a)).mtimeMs);
    for (const old of earlier.slice(1)) rmSync(join(folder, old));
    renameSync(plain, join(folder, file));
    return { path: `${dir}/${file}`, bytes };
  }
  // With no fresh build, the newest hashed file is the current one.
  const found = readdirSync(folder).filter(hashed)
    .sort((a, b) => statSync(join(folder, b)).mtimeMs - statSync(join(folder, a)).mtimeMs);
  if (found.length === 0) throw new Error(`${dir}: ${stem}.wasm도 이름 붙인 파일도 없습니다. 다시 빌드하세요`);
  return { path: `${dir}/${found[0]}`, bytes: readFileSync(join(folder, found[0])) };
}

const engine = name('wasm-run', 'nmerun_bg');
const compiler = name('wasm', 'nme_bg');

const pin = /rev = "([0-9a-f]{40})"/.exec(
  readFileSync(join(ROOT, 'crates/nme-web/Cargo.toml'), 'utf8'),
)?.[1];
if (!pin) throw new Error('crates/nme-web/Cargo.toml에서 고정한 커밋을 찾지 못했습니다');

/* The playground's pages start both downloads from their head, before any
 * script runs (`<link rel="preload">`), so the names there must be these. */
for (const page of ['index.html', 'ko/index.html']) {
  const path = join(ROOT, 'site', page);
  const before = readFileSync(path, 'utf8');
  let found = 0;
  const after = before.replace(/href="\/assets\/(wasm-run\/nmerun_bg|wasm\/nme_bg)\.[0-9a-f]{12}\.wasm"/g, (_, stem) => {
    found += 1;
    return `href="/assets/${stem === 'wasm/nme_bg' ? compiler.path : engine.path}"`;
  });
  if (found !== 2) throw new Error(`site/${page}: 엔진과 컴파일러를 미리 받는 줄이 ${found}개입니다. 2개여야 합니다`);
  if (after !== before) writeFileSync(path, after);
}

writeFileSync(OUT, `/* Written by scripts/stamp-assets.mjs — do not edit by hand. */

export const ENGINE_FILE = '${engine.path}';
export const ENGINE_BYTES = ${engine.bytes.length};
export const COMPILER_FILE = '${compiler.path}';
export const COMPILER_BYTES = ${compiler.bytes.length};
export const COMPILER_COMMIT = '${pin}';
/* The hash of what actually shipped, so that two people comparing what they
 * are running have something exact to compare. */
export const COMPILER_SHA256 = '${sha256(compiler.bytes)}';
`);

console.log(`stamp-assets: engine ${engine.path} ${(engine.bytes.length / 1e6).toFixed(2)} MB, compiler ${compiler.path} ${(compiler.bytes.length / 1e6).toFixed(2)} MB, 커밋 ${pin.slice(0, 7)}`);
