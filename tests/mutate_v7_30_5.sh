#!/bin/zsh
# Mutation check for smoke_v7_30_5.js — break the diagnostic, confirm the smoke
# goes red, restore. A smoke that cannot fail is not a test.
set -u
cd /Users/kincheung/WorkBuddy/2026-07-25-10-53-37 || exit 1
NODE=/Users/kincheung/.workbuddy/binaries/node/versions/22.12.0/bin/node
PY=/Users/kincheung/.workbuddy/binaries/python/versions/3.13.12/bin/python3
TMP=/tmp/krafted-mutate7305
mkdir -p $TMP
cp kraftpub-dev.html $TMP/mut.html

run() {
  local out
  out=$(KRAFTED_HTML=$TMP/mut.html $NODE Krafted/tests/smoke_v7_30_5.js 2>&1)
  judge "$1" "$out"
  tally_judged
}

mutate() {
  cp kraftpub-dev.html $TMP/mut.html
  $PY - "$2" "$3" "${4:-1}" <<'PYEOF'
import sys
old, new, want = sys.argv[1], sys.argv[2], int(sys.argv[3])
p = '/tmp/krafted-mutate7305/mut.html'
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

mutate "A1 empty-drop detector always false (old misleading toast returns)" \
  "const _emptyDrop = !_rawHtml.length && !_rawUri.length && !_rawPlain.length;" \
  'const _emptyDrop = false;'

mutate "A2 toast loses the restart Chrome recovery" \
  "Chrome drag-and-drop is wedged, restart Chrome (or screenshot and paste)" \
  "Chrome drag-and-drop is wedged (or screenshot and paste)"

mutate "A3 toast loses the wedged diagnosis" \
  "- all payloads empty: Chrome drag-and-drop is wedged, restart Chrome (or screenshot and paste)" \
  "- screenshot and paste instead"

mutate "A4 non-empty payload wrongly reports wedged" \
  "const _emptyDrop = !_rawHtml.length && !_rawUri.length && !_rawPlain.length;" \
  'const _emptyDrop = true;'

cp kraftpub-dev.html $TMP/mut.html
print "MUTVERDICT $([ $NOTCAUGHT -eq 0 ] && [ $ANCHORFAIL -eq 0 ] && echo ok || echo BAD)  holes=$NOTCAUGHT skipped=$ANCHORFAIL caught=$CAUGHT fragile=$FRAGILE"
exit $((NOTCAUGHT + ANCHORFAIL))
