/* Writes the two shared header drawings into the hand-written pages.
 *
 * The header and footer are the ones every NMT site shares, and their two
 * drawings (the mark with its name, and the light and dark switch) arrive in
 * site/assets/ui/ with the rest of that shared look. A static page cannot
 * include a file, and the drawings have to sit inline to follow the page's
 * ink, so each page carries a copy between two markers:
 *
 *   <!-- ui:lockup --> ... <!-- /ui:lockup -->
 *   <!-- ui:theme-icon --> ... <!-- /ui:theme-icon -->
 *
 *   node scripts/stamp-ui.mjs           rewrite the copies
 *   node scripts/stamp-ui.mjs --check   fail if a copy differs (deploy runs this)
 *
 * The generated guide pages read the same two files in build-docs.py.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const PAGES = ['site/index.html', 'site/ko/index.html', 'site/404.html'];
const PARTS = {
  lockup: 'site/assets/ui/lockup.svg',
  'theme-icon': 'site/assets/ui/theme-icon.svg',
};

const check = process.argv.includes('--check');
let stale = 0;
for (const page of PAGES) {
  const path = join(ROOT, page);
  const before = readFileSync(path, 'utf8');
  let after = before;
  for (const [name, source] of Object.entries(PARTS)) {
    const drawing = readFileSync(join(ROOT, source), 'utf8').trim();
    const marker = new RegExp(`(<!-- ui:${name} -->)[\\s\\S]*?(<!-- /ui:${name} -->)`, 'g');
    if (!marker.test(after)) throw new Error(`${page}: no <!-- ui:${name} --> marker`);
    after = after.replace(marker, (_, open, close) => open + drawing + close);
  }
  if (after === before) continue;
  stale += 1;
  if (check) console.log(`${page}: the shared drawings differ from site/assets/ui (run node scripts/stamp-ui.mjs)`);
  else writeFileSync(path, after);
}
if (check && stale) process.exit(1);
console.log(check ? 'stamp-ui: every page carries the current drawings' : `stamp-ui: ${stale} page(s) rewritten`);
