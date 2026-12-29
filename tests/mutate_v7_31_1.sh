#!/bin/zsh
# Mutation check for smoke_v7_31_1.js — break each of the three folder/save/
# Append fixes, confirm the smoke goes red, restore. A smoke that cannot fail
# is not a test.
set -u
cd /Users/kincheung/WorkBuddy/2026-07-25-10-53-37 || exit 1
NODE=/Users/kincheung/.workbuddy/binaries/node/versions/22.12.0/bin/node
PY=/Users/kincheung/.workbuddy/binaries/python/versions/3.13.12/bin/python3
TMP=/tmp/krafted-mutate7311
mkdir -p $TMP
cp kraftpub-dev.html $TMP/mut.html

run() {
  local out
  out=$(KRAFTED_HTML=$TMP/mut.html $NODE Krafted/tests/smoke_v7_31_1.js 2>&1)
  judge "$1" "$out"
  tally_judged
}

mutate() {
  cp kraftpub-dev.html $TMP/mut.html
  $PY - "$2" "$3" "${4:-1}" <<'PYEOF'
import sys
old, new, want = sys.argv[1], sys.argv[2], int(sys.argv[3])
p = '/tmp/krafted-mutate7311/mut.html'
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

mutate "M1 _handleEntryDrop stops flagging folder drops" \
  "const _isFolderDrop = entries.some(function(en) { return !!en.isDirectory; });" \
  "const _isFolderDrop = false;"

mutate "M2 _finishFolderImport opens .zip inside a folder again" \
  "if (isFolderDrop) {" \
  "if (false) {"

mutate "M3 direct .kpak drop no longer opens" \
  "const _kpakIdx = allFiles.findIndex(f => /\\.(kpak|zip)\$/i.test((f && f.name) || ''));" \
  "const _kpakIdx = -1;"

mutate "M4 loadBoardFile reverts to OK = Append" \
  "doAppend = !confirm(" \
  "doAppend = confirm("

mutate "M5 Append same-board guard disabled" \
  "if (doAppend && _looksLikeSameBoard(data)) {" \
  "if (false) {"

mutate "M6 save pre-materialize drops blob: src recovery" \
  "(it.src && it.src.indexOf('blob:') === 0))" \
  "false)"

mutate "M7 save blob registry lookup disabled" \
  "const _rm = _resolveSnapshotMedia(it.src);" \
  "const _rm = null;"

cp kraftpub-dev.html $TMP/mut.html
print "MUTVERDICT $([ $NOTCAUGHT -eq 0 ] && [ $ANCHORFAIL -eq 0 ] && echo ok || echo BAD)  holes=$NOTCAUGHT skipped=$ANCHORFAIL caught=$CAUGHT fragile=$FRAGILE"
exit $((NOTCAUGHT + ANCHORFAIL))
