#!/bin/zsh
# Mutation check for smoke_v7_30_3.js — deliberately break the source, confirm
# the LIVE-BROWSER smoke goes red, restore. A suite that cannot fail is not a
# suite, and a smoke that cannot fail is a screenshot.
#
# v7.30.3 promises:
#   1. a locked text card no longer disables the quick bar silently — the bar
#      says "Card locked" and offers Unlock;
#   2. the Label/highlight BACKGROUND colour is pickable from the quick bar;
#   3. both pickers share one sync helper.
#
# The mutants aim at each promise (A: the note, B: the unlock, C: the BG
# picker, D: the disable flag). Every judgement runs the REAL Chrome smoke,
# so each mutant costs a browser launch — that is the price of evidence.
set -u
cd /Users/kincheung/WorkBuddy/2026-07-25-10-53-37 || exit 1
NODE=/Users/kincheung/.workbuddy/binaries/node/versions/22.12.0/bin/node
PY=/Users/kincheung/.workbuddy/binaries/python/versions/3.13.12/bin/python3
TMP=/tmp/krafted-mutate7303
mkdir -p $TMP
cp kraftpub-dev.html $TMP/mut.html

run() {   # run(label)
  local out
  out=$(KRAFTED_HTML=$TMP/mut.html $NODE Krafted/tests/smoke_v7_30_3.js 2>&1)
  judge "$1" "$out"
  tally_judged
}

mutate() { # mutate(label, old, new, [count])
  cp kraftpub-dev.html $TMP/mut.html
  $PY - "$2" "$3" "${4:-1}" <<'PYEOF'
import sys
old, new, want = sys.argv[1], sys.argv[2], int(sys.argv[3])
p = '/tmp/krafted-mutate7303/mut.html'
s = open(p, encoding='utf-8').read()
n = s.count(old)
if n != want:
    print('ANCHOR MISS (count=%d, want=%d): %r' % (n, want, old[:70]))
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

# ── group A: the lock note must appear and be honest ─────────────────────
mutate "A1 the lock note hides exactly when it should show" \
  'lockNote.hidden = !(disabled && texts.length > 0);' \
  'lockNote.hidden = (disabled && texts.length > 0);'

# ── group B: Unlock has to actually unlock ────────────────────────────────
mutate "B2 the Unlock button is a decoration" \
  'onclick="unlockSelectedBoardTexts()"' \
  'onclick="void(0)"'

mutate "B3 unlock runs but never clears the lock" \
  'texts.forEach(function (tx) { tx.locked = false; updateItemStyle(tx); });' \
  'texts.forEach(function (tx) { updateItemStyle(tx); });'

# ── group C: the BG picker must be wired and synced ───────────────────────
mutate "C1 the BG picker writes the text colour instead of the background" \
  'onchange="setTextProp('"'"'highlightColor'"'"',this.value)"' \
  'onchange="setTextProp('"'"'color'"'"',this.value)"'

mutate "C2 the sync helper never updates the picker swatch" \
  'setBoardControlValue(picker, hex);' \
  '/* dropped */'

mutate "C3 the BG picker is dropped from the sync entirely" \
  "syncBoardColorControl(document.getElementById('tqb-hl-color'), 'tqb-hl-mixed', hlColor);" \
  'syncBoardColorControl(null, "tqb-hl-mixed", hlColor);'

# ── group D: the disable flag must still be real ──────────────────────────
mutate "D1 nothing ever disables the bar (locked state lost)" \
  'el.disabled = disabled;' \
  'el.disabled = false;' \
  2

cp kraftpub-dev.html $TMP/mut.html
print "MUTVERDICT $([ $NOTCAUGHT -eq 0 ] && [ $ANCHORFAIL -eq 0 ] && echo ok || echo BAD)  holes=$NOTCAUGHT skipped=$ANCHORFAIL caught=$CAUGHT fragile=$FRAGILE"
exit $((NOTCAUGHT + ANCHORFAIL))
