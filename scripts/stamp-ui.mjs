/* Writes the shared look of the NMT sites into site/, and the four hand-written
 * pages with it.
 *
 * The header, footer, colours, type and parts are the ones every NMT product
 * shares (owner 12-12: the top left goes to needmoretruth.com and the name
 * beside it to this product's front page, everywhere). They are not kept in
 * this repository: ui.lock names the commit of the shared look this site is
 * built from, and the shared look's own tool (NMT_UI_DIR, ~/nmt/ui by default)
 * writes that commit's files into site/assets/ui/, site/src/ui/ and
 * site/assets/fonts/, which git ignores. Moving ui.lock is how the site takes a
 * newer look; a deploy records it, because ui.lock is in the commit it ships.
 *
 * A static page cannot include a file, and the drawings have to sit inline to
 * follow the page's ink, so the pages are written from pages/ into site/ with a
 * copy between two markers:
 *
 *   <!-- ui:chrome-start --> ... <!-- /ui:chrome-start -->   the lockup and the product's name
 *   <!-- ui:theme-icon --> ... <!-- /ui:theme-icon -->       the light and dark switch
 *   <!-- ui:chrome-foot --> ... <!-- /ui:chrome-foot -->     the footer, with the compiler's version at its end
 *
 * and the two preloads of the front pages name the engine and the compiler as
 * site/assets/engine-meta.js does (scripts/stamp-assets.mjs writes it).
 *
 *   node scripts/stamp-ui.mjs           the shared look, then the pages
 *   node scripts/stamp-ui.mjs --pages   the pages only
 *
 * deploy.sh, serve.mjs and `npm run build` / `npm run typecheck` run it, so a
 * fresh checkout needs no step of its own. The generated guide pages read the
 * same files in build-docs.py.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');

if (!process.argv.includes('--pages')) {
  const tool = join(process.env.NMT_UI_DIR ?? join(homedir(), 'nmt/ui'), 'bin/ui.mjs');
  if (!existsSync(tool)) {
    console.error(`stamp-ui: the shared look's tool is not at ${tool}. It is not part of this repository; on a machine of NMT's, ` +
      'node ~/nmt/ui/bin/ui.mjs send <this host> brings it (or set NMT_UI_DIR).');
    process.exit(1);
  }
  const built = spawnSync(process.execPath, [tool, 'build', '--product', 'nme', '--root', ROOT], { stdio: 'inherit' });
  if (built.status !== 0) process.exit(built.status ?? 1);
}
// The compiler the site is built against, from the pin (check-site-version.mjs reads it back off the front pages).
const VERSION = /^version = "([^"]+)"/m.exec(readFileSync(join(ROOT, 'Cargo.toml'), 'utf8'))?.[1];
if (!VERSION) throw new Error('Cargo.toml: no version');

// The footer is the same everywhere; its end holds this product's own cells in the shared footer's look (owner 12-12
// review: one footer, a product's facts as its cells): where to report a problem, the licence, and on the front
// pages the compiler the site runs (scripts/build-docs.py gives the guides the same links).
const OWN = JSON.parse(readFileSync(join(ROOT, 'scripts/foot-own.json'), 'utf8'));
const links = (lang) => OWN.links.map(([href, word]) => `<li><a href="${href}">${word[lang]}</a></li>`).join('');
const version = (lang) => `<li class="nmt-version">${OWN.compiler[lang]} ${VERSION}<span class="foot-build" id="foot-build"></span></li>`;
const PAGES = {
  'index.html': { lang: 'en', own: links('en') + version('en'), engine: true },
  'ko/index.html': { lang: 'ko', own: links('ko') + version('ko'), engine: true },
  '404.html': { lang: 'en', own: links('en') },
  'ko/404.html': { lang: 'ko', own: links('ko') },
};

// The engine and the compiler as the last build named them (scripts/stamp-assets.mjs): the front pages start both
// downloads from their head, before any script runs (`<link rel="preload">`), so the names there must be these.
const META = readFileSync(join(ROOT, 'site/assets/engine-meta.js'), 'utf8');
const named = (key) => {
  const file = new RegExp(`${key} = '([^']+)'`).exec(META)?.[1];
  if (!file) throw new Error(`site/assets/engine-meta.js: no ${key}`);
  return file;
};
const ENGINE = { 'wasm-run/nmerun_bg': named('ENGINE_FILE'), 'wasm/nme_bg': named('COMPILER_FILE') };

const part = (path) => readFileSync(join(ROOT, path), 'utf8').trim();
const END = '<!--nmt:foot-end-->';

/** The shared drawings for one page: the header start and footer in its language, the switch. */
function parts(lang, own) {
  const foot = part(`site/assets/ui/chrome/${lang}/foot.html`);
  if (!foot.includes(END)) throw new Error(`site/assets/ui/chrome/${lang}/foot.html: no ${END}`);
  return {
    'chrome-start': part(`site/assets/ui/chrome/${lang}/start.html`),
    'theme-icon': part('site/assets/ui/theme-icon.svg'),
    'chrome-foot': foot.replace(END, own + END),
  };
}

let written = 0;
for (const [page, { lang, own, engine }] of Object.entries(PAGES)) {
  let html = readFileSync(join(ROOT, 'pages', page), 'utf8');
  for (const [name, drawing] of Object.entries(parts(lang, own))) {
    const marker = new RegExp(`(<!-- ui:${name} -->)[\\s\\S]*?(<!-- /ui:${name} -->)`, 'g');
    if (!marker.test(html)) throw new Error(`pages/${page}: no <!-- ui:${name} --> marker`);
    html = html.replace(marker, (_, open, close) => open + drawing + close);
  }
  if (engine) {
    let found = 0;
    html = html.replace(/href="\/assets\/(wasm-run\/nmerun_bg|wasm\/nme_bg)\.[0-9a-f]{12}\.wasm"/g, (_, stem) => {
      found += 1;
      return `href="/assets/${ENGINE[stem]}"`;
    });
    if (found !== 2) throw new Error(`pages/${page}: 엔진과 컴파일러를 미리 받는 줄이 ${found}개입니다. 2개여야 합니다`);
  }
  const out = join(ROOT, 'site', page);
  mkdirSync(dirname(out), { recursive: true });
  if (existsSync(out) && readFileSync(out, 'utf8') === html) continue;
  writeFileSync(out, html);
  written += 1;
}
console.log(`stamp-ui: ${written} of ${Object.keys(PAGES).length} pages written from pages/`);
