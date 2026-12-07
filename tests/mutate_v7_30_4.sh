#!/bin/zsh
# Mutation check for smoke_v7_30_4.js — break the source, confirm the smoke
# goes red, restore. A smoke that cannot fail is not a test.
#
# v7.30.4 promise: every image-import createImageBitmap passes
#   {colorSpaceConversion:'none'} so Chrome shows the file's raw bytes (the
#   same true colour as macOS Preview) instead of darkening a cICP-tagged PNG.
#
# Mutants drop the option from each of the four call sites individually, and
# swap it for 'default'. Each must be caught by the static call-site asserts.
set -u
cd /Users/kincheung/WorkBuddy/2026-07-25-10-53-37 || exit 1
NODE=/Users/kincheung/.workbuddy/binaries/node/versions/22.12.0/bin/node
PY=/Users/kincheung/.workbuddy/binaries/python/versions/3.13.12/bin/python3
TMP=/tmp/krafted-mutate7304
mkdir -p $TMP
cp kraftpub-dev.html $TMP/mut.html

run() {
  local out
  out=$(KRAFTED_HTML=$TMP/mut.html $NODE Krafted/tests/smoke_v7_30_4.js 2>&1)
  judge "$1" "$out"
  tally_judged
}

mutate() { # mutate(label, old, new, [count])
  cp kraftpub-dev.html $TMP/mut.html
  $PY - "$2" "$3" "${4:-1}" <<'PYEOF'
import sys
old, new, want = sys.argv[1], sys.argv[2], int(sys.argv[3])
p = '/tmp/krafted-mutate7304/mut.html'
s = open(p, encoding='utf-8').read()
n = s.count(old)
if n != want:
    print('ANCHOR MISS (count=%d, want=%d): %r' % (n, want, old[:80]))
    sys.exit(2)
open(p, 'w', encoding='utf-8').write(s.replace(old, new))
PYEOF
  if [ $? -ne 0 ]; then
    SKIP=$((SKIP + 1)); ANCHORFAIL=$((ANCHORFAIL + 1))
    echo "SKIPPED (anchor): $1"
    return
  fi
  run "$1"
}

CAUGHT=0; NOTCAUGHT=0; FRAGILE=0; SKIP=0; ANCHORFAIL=0; EQUIV=0
. Krafted/tests/mutlib.sh

# ── drop the option from each import call site ─────────────────────────────
mutate "A1 web-drag decode loses colorSpaceConversion:none" \
  "createImageBitmap(blob, {colorSpaceConversion: 'none'}).then" \
  'createImageBitmap(blob).then'

mutate "A2 file-drop decode loses colorSpaceConversion:none" \
  "createImageBitmap(file, {colorSpaceConversion: 'none'});" \
  'createImageBitmap(file);'

mutate "A3 paste decode loses colorSpaceConversion:none" \
  "createImageBitmap(f, {colorSpaceConversion: 'none'});" \
  'createImageBitmap(f);'

mutate "A4 screenshot decode loses colorSpaceConversion:none" \
  "createImageBitmap(stableBlob, {colorSpaceConversion: 'none'});" \
  'createImageBitmap(stableBlob);'

# ── flip the option to 'default' (explicitly re-enable the bug) ────────────
mutate "B1 option flipped to default on file-drop" \
  "createImageBitmap(file, {colorSpaceConversion: 'none'});" \
  "createImageBitmap(file, {colorSpaceConversion: 'default'});"

cp kraftpub-dev.html $TMP/mut.html
print "MUTVERDICT $([ $NOTCAUGHT -eq 0 ] && [ $ANCHORFAIL -eq 0 ] && echo ok || echo BAD)  holes=$NOTCAUGHT skipped=$ANCHORFAIL caught=$CAUGHT fragile=$FRAGILE"
exit $((NOTCAUGHT + ANCHORFAIL))
