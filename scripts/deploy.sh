#!/usr/bin/env bash
# Builds both WebAssembly modules and publishes site/ to Cloudflare Pages.
#
#   bash scripts/deploy.sh
#
# Everything Cloudflare needs comes from one file outside the repository,
# ~/.config/nme/cloudflare.env unless NME_ENV_FILE names another:
# CLOUDFLARE_API_TOKEN (the deploy's own token), CLOUDFLARE_ACCOUNT_ID and
# CLOUDFLARE_ZONE_ID. The two ids are not secrets on their own, but they name a
# real account, and this repository is meant to be readable by anyone.
#
# The guides are published from the language repository, expected next to this
# one (../needmoreeasy) unless NME_REPO names another.
#
# Both cargo builds go through the machine-wide heavy-work lock, because a
# parallel heavy build once froze this box hard enough to need a power cycle.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${NME_ENV_FILE:-${XDG_CONFIG_HOME:-$HOME/.config}/nme/cloudflare.env}"
PROJECT=needmoreeasy

[ -f "$ENV_FILE" ] || { echo "no .env at $ENV_FILE" >&2; exit 1; }

# The browser checks open the English pages, and the site forwards a browser
# that asks for Korean to the Korean page. On a machine whose own language is
# Korean every English check would quietly measure the Korean page instead, so
# the browsers they start are told English. (`check-live.mjs` asks for Korean
# itself where that forwarding is what it tests.)
export LANG=en_US.UTF-8 LANGUAGE=en

cd "$REPO_ROOT"

echo "== 싣고 나갈 컴파일러가 저장소의 그 커밋인가 =="
# The site does not contain the compiler; it pins a commit and builds from it.
# A fix that was made but not pushed cannot reach the web however many times
# this runs — which is exactly what happened on 2026-08-22 — so the pin is
# checked against the language repository before anything is built.
node scripts/check-compiler-pin.mjs

echo "== 1/3  컴파일러 wasm 빌드 =="
( cd crates/nme-web && flock -w 3600 /tmp/big-heavy.lock -c \
    "wasm-pack build --release --target web --out-dir ../../site/assets/wasm --out-name nme" )

echo "== 2/3  파이썬 실행기 wasm 빌드 =="
# getrandom needs telling, per target, that the browser provides the entropy.
( cd crates/nme-run && flock -w 3600 /tmp/big-heavy.lock -c \
    "RUSTFLAGS='--cfg getrandom_backend=\"wasm_js\"' wasm-pack build --release --target web --out-dir ../../site/assets/wasm-run --out-name nmerun" )

rm -f site/assets/wasm/package.json site/assets/wasm-run/package.json \
      site/assets/wasm/*.d.ts site/assets/wasm-run/*.d.ts

echo "== 엔진에 넣지 않은 표준 라이브러리 =="
# The engine carries the modules NME programs use (crates/nme-stdlib/core.txt);
# every other module is published here, one file per top-level name, under the
# name of the cut the engine was built with. Same split, same bytes.
flock -w 3600 /tmp/big-heavy.lock -c "cargo run --release --locked -q -p nme-stdlib -- site/assets/stdlib"

echo "== 내용으로 이름 붙이기, 진행률용 크기 기록 =="
node scripts/stamp-assets.mjs

echo "== 공용 디자인과 페이지 =="
# The shared look of the NMT sites is not in this repository: ui.lock names the
# commit it is built from, and stamp-ui writes that commit's files and the four
# pages from pages/ (with the engine names stamp-assets just wrote). The deploy
# then holds the look to it: the copies are that commit's and none is in git, the
# commit is on the shared look's main line (no unmerged look reaches the web), and
# the site's own CSS and pages draw no part the shared catalogue has and write no
# colour, spacing, corner or shadow a variable holds, beyond what ui-move.json
# lists (a list that only shrinks; the editor and the terminal pass from
# ui-lint.json). NMT_UI_DIR names another copy of the tool.
node scripts/stamp-ui.mjs
node "${NMT_UI_DIR:-$HOME/nmt/ui}/bin/ui.mjs" gate --deploy --product nme --root "$REPO_ROOT"
echo "  공용 디자인 $(head -c 12 ui.lock)"

echo "== 바닥글 판번호 =="
node scripts/check-site-version.mjs

echo "== 문서 안의 프로그램 전수 시험 =="
# The guides and prompts are written in the language repository and published
# from here, so this is the last place their code can be checked before it
# reaches a reader. Nothing else in this deploy compiles their ```nme blocks.
NME_REPO="${NME_REPO:-$REPO_ROOT/../needmoreeasy}"
if [ -d "$NME_REPO/scripts" ]; then
  ( cd "$NME_REPO" \
    && python3 scripts/check-guide-code.py \
    && python3 scripts/check-guide-output.py \
    && python3 scripts/check-guide-silent.py \
    && python3 scripts/check-guide-index.py )
else
  echo "  언어 저장소를 찾지 못해 건너뜁니다: $NME_REPO" >&2
  exit 1
fi

echo "== 가이드·문법·프롬프트 문서 페이지 생성 =="
python3 scripts/build-docs.py

echo "== 브라우저 스크립트 타입 검사·컴파일 =="
# The page's scripts are TypeScript in site/src/. A static host cannot compile
# anything, so it happens here — and the type check is part of the gate, before
# any of the checks below run against the compiled files.
node scripts/build-scripts.mjs

echo "== 첫 화면에 실린 프로그램 전수 시험 =="
node scripts/check-site-code.mjs

echo "== 예제 회귀 시험 =="
node scripts/check-examples.mjs

# The layout check needs a server with the same cross-origin headers Pages
# sends, so it starts one, checks every page at five widths in both themes,
# and stops it again. A layout that overflows a phone must not reach the web.
echo "== 내부 링크 전수 시험 =="
node scripts/check-site-links.mjs

echo "== 화면 폭·테마 회귀 시험 =="
node scripts/serve.mjs 8788 >/dev/null 2>&1 &
SERVE_PID=$!
trap 'kill "$SERVE_PID" 2>/dev/null || true' EXIT
sleep 1
# `set -e` does not watch a background job, so a preview server that never came
# up would leave the checks below failing for the wrong reason — or, worse,
# passing vacuously. Ask it for a page before trusting it.
curl -fsS -o /dev/null --max-time 10 http://127.0.0.1:8788/ || {
  echo "미리보기 서버가 뜨지 않았습니다" >&2
  exit 1
}
node scripts/check-site-layout.mjs http://127.0.0.1:8788
# Colour is measured rather than eyeballed. Both tiers: the tokens on every
# surface they can land on, and every element on the page against the backdrop
# it really has. A comment in the stylesheet once claimed a control's edge
# cleared 3:1 while the value it named gave 1.93:1, and nothing caught it.
node scripts/check-site-contrast.mjs http://127.0.0.1:8788
node scripts/check-site-playground.mjs http://127.0.0.1:8788
# Typing in the biggest example the site offers, watched with a longtask
# observer. Compiling used to happen on the page's own thread and froze the tab
# for 3,966 ms per keystroke; a check that polls with setTimeout cannot see
# that, because the freeze stops the poll too.
node scripts/check-site-speed.mjs http://127.0.0.1:8788
node scripts/check-site-structure.mjs http://127.0.0.1:8788
# What a visitor sees when a download never arrives, and when the engine is
# slow — the two paths that are invisible until they go wrong.
node scripts/check-site-boot-failures.mjs http://127.0.0.1:8788
node scripts/check-site-slow-engine.mjs http://127.0.0.1:8788
node scripts/check-site-docs.mjs http://127.0.0.1:8788
# The three files are a promise that nothing but the visitor writes to them.
node scripts/check-site-files.mjs http://127.0.0.1:8788
# A phone, driven by real taps, with the keyboard taking half the screen. The
# width sweep above cannot see any of that: it never touches and never types.
node scripts/check-site-mobile.mjs http://127.0.0.1:8788
kill "$SERVE_PID" 2>/dev/null || true
trap - EXIT

echo "== 3/3  Cloudflare Pages 배포 =="
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
for needed in CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_ZONE_ID; do
  [ -n "${!needed:-}" ] || { echo "$needed is missing from $ENV_FILE" >&2; exit 1; }
done
# The deploy's own token (Pages deploy and this zone's purge, nothing else). It
# works only from the home line and the server; when the home address changes,
# Cloudflare refuses it until ~/host/bin/cf-tokens home re-points it.
unset CLOUDFLARE_EMAIL CLOUDFLARE_API_KEY
export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID
npx --yes wrangler@4 pages deploy site --project-name "$PROJECT" --branch main --commit-dirty=true || {
  echo "Pages 배포 실패. 'Cannot use the access token from location'이면 집 IP가 바뀐 것: ~/host/bin/cf-tokens home" >&2
  exit 1
}

echo "== 가장자리 캐시 비우기 =="
# Pages serves each deployment immediately, but Cloudflare's edge may still be
# holding the previous copy of an asset; without this a fixed stylesheet can
# stay invisible for as long as its cache lifetime. The header goes in on stdin
# so the token is never a command argument.
purge=$(printf 'Authorization: Bearer %s\n' "$CLOUDFLARE_API_TOKEN" |
  curl -sS -X POST "https://api.cloudflare.com/client/v4/zones/${CLOUDFLARE_ZONE_ID}/purge_cache" -H @- \
    -H "Content-Type: application/json" --data '{"purge_everything":true}' -w "\n%{http_code}")
echo "  purge -> HTTP ${purge##*$'\n'}"
case $purge in *"from location"*)
  echo "Cloudflare refused this address for the token (the home IP changed?): run ~/host/bin/cf-tokens home" >&2 ;;
esac

# Cloudflare keeps every file and page of this site at the edge until the next
# deploy (~/host edge/cache.json `wholeHosts`), so the purge above is what makes
# a deploy visible. Then, in the background and never waited for: the edge is
# filled again from here (Tokyo, Osaka, Hong Kong, where Korea lands), and the
# ecosystem's speed check measures these pages against their own recent runs
# (~/host README 17; a regression shows failing in the flow watch).
if [ -x "$HOME/host/bin/edge-cache" ] && [ -x "$HOME/host/edge/speed/run.sh" ]; then
  mkdir -p "$HOME/.local/state/host-deploy"
  # The fill waits until every data centre serves this build (the front page's hash): Pages reaches each data
  # centre a little after the deploy returns, and an earlier fill put the old page back for minutes (12-07).
  setsid nohup sh -c '"$0" warm --release "needmoreeasy.com=sha256:$2" needmoreeasy.com; exec "$1" --hosts needmoreeasy.com --quiet' \
    "$HOME/host/bin/edge-cache" "$HOME/host/edge/speed/run.sh" "$(sha256sum site/index.html | cut -d' ' -f1)" \
    >>"$HOME/.local/state/host-deploy/edge-warm.log" 2>&1 </dev/null &
  echo "  edge fill and speed check started in the background (~/.local/state/host-deploy/edge-warm.log)"
fi

echo "== 외부에서 실제 확인 =="
for url in https://needmoreeasy.com/ https://needmoreeasy.com/ko/; do
  code=$(curl -sS -o /dev/null --max-time 40 --retry 4 --retry-delay 5 --retry-all-errors -w '%{http_code}' "$url")
  echo "  $url -> $code"
  [ "$code" = "200" ] || { echo "배포 후 확인 실패: $url" >&2; exit 1; }
done
# www is an alias: Cloudflare sends it to the same path on the bare name with a 301 (the
# ecosystem's product list writes that rule), so one address is the one search engines keep.
www=$(curl -sS -o /dev/null --max-time 40 --retry 4 --retry-delay 5 --retry-all-errors \
  -w '%{http_code} %{redirect_url}' https://www.needmoreeasy.com/ko/)
echo "  https://www.needmoreeasy.com/ko/ -> $www"
[ "$www" = "301 https://needmoreeasy.com/ko/" ] || { echo "배포 후 확인 실패: www가 같은 주소로 옮기지 않습니다" >&2; exit 1; }
echo "== 배포된 사이트를 밖에서 열어 확인 =="
# Pages reaches each data centre a little after the deploy returns. On 12-08 the
# check ran in that gap, met the earlier build and failed a compiler check that
# passed on the same build minutes later. So it waits until the front page this
# machine is served is the one just built (the same mark the edge fill waits for).
want=$(sha256sum site/index.html | cut -d' ' -f1)
for i in $(seq 1 60); do
  got=$(curl -sS --max-time 20 https://needmoreeasy.com/ 2>/dev/null | sha256sum | cut -d' ' -f1)
  [ "$got" = "$want" ] && break
  [ "$i" = 60 ] && { echo "배포 후 5분이 지나도 새 첫 화면이 나오지 않습니다" >&2; exit 1; }
  sleep 5
done
echo "  새 첫 화면이 나옵니다 (${i}번째 확인)"
node scripts/check-live.mjs https://needmoreeasy.com

echo "배포 완료."
