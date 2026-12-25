#!/usr/bin/env bash
# Regenerate the minified CSS/JS bundles used by index.html and chess.html.
# Sources stay untouched. Requires network access for `npx esbuild`.
set -euo pipefail
cd "$(dirname "$0")/.."
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

rewrite_tentacle_css() {
  sed -E "s#url\('tentacle-(void|sigil)\.(woff2|woff)'\)#url('assets/fonts/tentacle-\1.\2')#g" \
    assets/fonts/tentacle.css
}

# index.html — one stylesheet, one deferred script bundle
{
  rewrite_tentacle_css
  cat styles.css void-scene.css birds.css effects.css
} > "$TMP/site.css"
npx --yes esbuild "$TMP/site.css" --minify --outfile=site.min.css --log-level=warning

# engraved phase motifs + tarot art: one lazily-fetched data bundle (app.js injects
# it on demand), kept out of the page bundles so the shell stays small
cat assets/motifs.js assets/tarot-art.js > "$TMP/art.js"
npx --yes esbuild "$TMP/art.js" --minify --target=es2020 \
  --outfile=assets/art.min.js --log-level=warning

cat birds.js effects.js app.js > "$TMP/site.js"
npx --yes esbuild "$TMP/site.js" --minify --target=es2020 --outfile=site.min.js --log-level=warning

npx --yes esbuild void-scene.js --minify --target=es2020 \
  --outfile=void-scene.min.js --log-level=warning

# chess.html — base CSS + chess CSS, base JS + puzzle data + chess engine
{
  rewrite_tentacle_css
  cat styles.css void-scene.css birds.css effects.css chess.css
} > "$TMP/chess.css"
npx --yes esbuild "$TMP/chess.css" --minify --outfile=chess.min.css --log-level=warning

cat birds.js effects.js app.js chess-puzzles.js chess.js > "$TMP/chess.js"
npx --yes esbuild "$TMP/chess.js" --minify --target=es2020 --outfile=chess.min.js --log-level=warning

# Sanity: every local script src / link href the pages reference must exist on
# disk (query strings stripped); fail the build on a dangling reference.
check_refs() {
  local page="$1" ref file
  while read -r ref; do
    case "$ref" in
      http://*|https://*|//*|data:*|\#*) continue ;;
    esac
    file="${ref%%\?*}"
    if [ ! -f "$file" ]; then
      echo "MISSING asset: $page -> $ref" >&2
      exit 1
    fi
  done < <(grep -oE '<(script|link)[^>]*(src|href)="[^"]+"' "$page" \
    | sed -E 's/.*(src|href)="([^"]+)".*/\2/' || true)
}
for page in index.html chess.html; do check_refs "$page"; done

echo "Built bundles:"
for f in site.min.css site.min.js chess.min.css chess.min.js void-scene.min.js \
  assets/art.min.js; do
  printf '  %-22s %s\n' "$f" "$(du -h "$f" | cut -f1)"
done
