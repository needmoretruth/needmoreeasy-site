/* Writes the shared header and footer into the hand-written pages.
 *
 * The header and footer are the ones every NMT product shares (~/nmt/ui, owner
 * 12-12: the top left goes to needmoretruth.com and the name beside it to this
 * product's front page, everywhere). They arrive in site/assets/ui/ with the
 * rest of that shared look, one copy per language. A static page cannot include
 * a file, and the drawings have to sit inline to follow the page's ink, so each
 * page carries a copy between two markers:
 *
 *   <!-- ui:chrome-start --> ... <!-- /ui:chrome-start -->   the lockup and the product's name
 *   <!-- ui:theme-icon --> ... <!-- /ui:theme-icon -->       the light and dark switch
 *   <!-- ui:chrome-foot --> ... <!-- /ui:chrome-foot -->     the footer, with the compiler's version at its end
 *
 *   node scripts/stamp-ui.mjs           rewrite the copies
 *   node scripts/stamp-ui.mjs --check   fail if a copy differs (deploy runs this)
 *
 * The generated guide pages read the same files in build-docs.py.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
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
  'site/index.html': { lang: 'en', own: links('en') + version('en') },
  'site/ko/index.html': { lang: 'ko', own: links('ko') + version('ko') },
  'site/404.html': { lang: 'en', own: links('en') },
  'site/ko/404.html': { lang: 'ko', own: links('ko') },
};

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

const check = process.argv.includes('--check');
let stale = 0;
for (const [page, { lang, own }] of Object.entries(PAGES)) {
  const path = join(ROOT, page);
  const before = readFileSync(path, 'utf8');
  let after = before;
  for (const [name, drawing] of Object.entries(parts(lang, own))) {
    const marker = new RegExp(`(<!-- ui:${name} -->)[\\s\\S]*?(<!-- /ui:${name} -->)`, 'g');
    if (!marker.test(after)) throw new Error(`${page}: no <!-- ui:${name} --> marker`);
    after = after.replace(marker, (_, open, close) => open + drawing + close);
  }
  if (after === before) continue;
  stale += 1;
  if (check) console.log(`${page}: the shared header or footer differs from site/assets/ui (run node scripts/stamp-ui.mjs)`);
  else writeFileSync(path, after);
}
if (check && stale) process.exit(1);
console.log(check ? 'stamp-ui: every page carries the current header and footer' : `stamp-ui: ${stale} page(s) rewritten`);
