/* Runs before the page paints, so the chosen theme never flashes.
 *
 * It is a separate classic script rather than a line inside the page because
 * the site's Content-Security-Policy has no `unsafe-inline`: an inline script
 * would simply be blocked. Keep it tiny — it is on the critical path.
 *
 * The system setting is the default: a choice is only ever written to the
 * document once the visitor pressed the switch, so `prefers-color-scheme` stays
 * in charge for everyone else.
 *
 * The build compiles this file on its own with esbuild's `iife` format, which
 * wraps the body in the same function this file used to write by hand. The
 * empty `export {}` is what makes TypeScript read the file as a module rather
 * than as a pile of globals; nothing is exported and nothing is imported, so
 * the emitted file is still a plain classic script.
 */

export {};

const root = document.documentElement;
root.classList.add('js');
try {
  const choice = localStorage.getItem('nme-theme');
  if (choice === 'dark' || choice === 'light') root.setAttribute('data-theme', choice);
} catch {
  /* private mode: the system setting decides, which is the default anyway */
}

/* A visitor whose browser asks for Korean, and who has never chosen a language
 * here, is forwarded once to the Korean twin of the page they opened: the one
 * the page names in its `hreflang="ko"` link, which stands in the head above
 * this script. A shared link to an English guide used to land such a visitor
 * on the Korean home page instead, losing the guide. A page with no Korean twin
 * (the 404 page) does not forward. Anyone who clicks "EN" stays (site.ts writes
 * the choice under the same key).
 *
 * Here and not in site.js (2026-12-07): site.js is a module that runs once the
 * whole English page has loaded, so a Korean visitor first waited for the
 * English page, its stylesheets and fonts (about 1.2 s on a Galaxy A32), saw
 * it, and then waited for the Korean one. From the head the English page is
 * left before anything else of it is asked for. */
if (root.lang !== 'ko') {
  try {
    const wantsKorean = !localStorage.getItem('nme-lang') &&
      (navigator.languages || [navigator.language || '']).some((tag) => String(tag).toLowerCase().startsWith('ko'));
    const twin = document.querySelector('link[rel="alternate"][hreflang="ko"]');
    const href = twin instanceof HTMLLinkElement ? twin.getAttribute('href') : null;
    if (wantsKorean && href) {
      const target = new URL(href, location.href);
      location.replace(target.pathname + location.search + location.hash);
    }
  } catch {
    /* storage refused: no forward, as before */
  }
}
