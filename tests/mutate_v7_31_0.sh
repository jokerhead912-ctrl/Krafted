#!/bin/zsh
# Mutation check for smoke_v7_31_0.js — break the PPTX importer, confirm the
# smoke goes red, restore. A smoke that cannot fail is not a test.
set -u
cd /Users/kincheung/WorkBuddy/2026-07-25-10-53-37 || exit 1
NODE=/Users/kincheung/.workbuddy/binaries/node/versions/22.12.0/bin/node
PY=/Users/kincheung/.workbuddy/binaries/python/versions/3.13.12/bin/python3
TMP=/tmp/krafted-mutate7310
mkdir -p $TMP
cp kraftpub-dev.html $TMP/mut.html

run() {
  local out
  out=$(KRAFTED_HTML=$TMP/mut.html $NODE Krafted/tests/smoke_v7_31_0.js 2>&1)
  judge "$1" "$out"
  tally_judged
}

mutate() {
  cp kraftpub-dev.html $TMP/mut.html
  $PY - "$2" "$3" "${4:-1}" <<'PYEOF'
import sys
old, new, want = sys.argv[1], sys.argv[2], int(sys.argv[3])
p = '/tmp/krafted-mutate7310/mut.html'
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

mutate "M1 drop handler stops routing .pptx" \
  "const _pptxFiles = files.filter(isPptxFile);" \
  "const _pptxFiles = [];"

mutate "M2 paste handler stops routing .pptx" \
  "else if (isPptxFile(f)) pptxFiles.push(f);" \
  "else if (false) pptxFiles.push(f);"

mutate "M3 legacy .ppt loses its honest hint" \
  "save as .pptx and drag again" \
  "unsupported legacy format"

mutate "M4 toast reports wrong slide count" \
  "'Imported ' + blobs.length + ' slides from '" \
  "'Imported ' + (blobs.length - 1) + ' slides from '"

mutate "M5 only the first slide is rendered" \
  "for (let i = 0; i < sldIds.length; i++) {" \
  "for (let i = 0; i < Math.min(1, sldIds.length); i++) {"

mutate "M6 slide shapes/text/images are never drawn" \
  "if (spTree) drawNode(spTree, { ox: 0, oy: 0, sx: scale, sy: scale });" \
  "if (false) drawNode(spTree, { ox: 0, oy: 0, sx: scale, sy: scale });"

mutate "M7 rendered slide resolution downgraded" \
  "const PPTX_MAX_EDGE = 1600;" \
  "const PPTX_MAX_EDGE = 400;"

cp kraftpub-dev.html $TMP/mut.html
print "MUTVERDICT $([ $NOTCAUGHT -eq 0 ] && [ $ANCHORFAIL -eq 0 ] && echo ok || echo BAD)  holes=$NOTCAUGHT skipped=$ANCHORFAIL caught=$CAUGHT fragile=$FRAGILE"
exit $((NOTCAUGHT + ANCHORFAIL))
