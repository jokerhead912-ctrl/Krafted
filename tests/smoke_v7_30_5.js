#!/usr/bin/env node
/**
 * smoke_v7_30_5.js — LIVE browser check of the wedged-Chrome-drop diagnostic.
 *
 * USER REPORT (2026-12-29): after many Pinterest image drags plus several mp4
 * drops, EVERY subsequent drag (mp3, folders, anything) arrived with
 * "html 0 / uri 0 / plain 0" and showed the old toast "That drag carried no
 * image URL ... screenshot and paste instead" — misleading the user into
 * thinking mp3 was unsupported. Standard mp3 file drops work fine (proved by
 * probe_mp3.js: 1 item added, no toast). This is Chrome's browser-level DnD
 * state machine wedging (already documented in the v7.0.23 comment).
 *
 * FIX UNDER TEST (v7.30.5): when all three payloads are empty (and no files),
 * the toast keeps the 'no image URL' words (backward-compatible with
 * smoke_v7_5_0) AND names the real cause: Chrome drag-and-drop is wedged,
 * restart Chrome. A non-empty payload with no URL still shows the old hint.
 *
 * USAGE   node Krafted/tests/smoke_v7_30_5.js
 * EXIT    0 all pass · 1 failure · 2 could not run
 */
'use strict';
const path = require('path');
const fs = require('fs');
const puppeteer = require('/Users/kincheung/.workbuddy/binaries/node/workspace/node_modules/puppeteer-core');

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = process.env.KRAFTED_HTML || path.join(__dirname, '..', '..', 'kraftpub-dev.html');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; failures.push(name + (detail ? ' — ' + JSON.stringify(detail) : '')); console.log('  FAIL ' + name + (detail ? ' — ' + JSON.stringify(detail) : '')); }
}

async function main() {
  if (!fs.existsSync(HTML)) { console.log('cannot run: missing ' + HTML); return 2; }
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--disable-gpu'],
    defaultViewport: { width: 1200, height: 800 }
  });
  try {
    const page = await browser.newPage();
    await page.goto('file://' + HTML, { waitUntil: 'domcontentloaded' });

    // Real drop event with an empty DataTransfer (exact signature of a wedged Chrome DnD)
    const emptyToast = await page.evaluate(async () => {
      const dt = new DataTransfer();
      const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: 500, clientY: 400 });
      window.dispatchEvent(ev);
      await new Promise(r => setTimeout(r, 50));
      const el = document.getElementById('toast') || document.querySelector('.toast');
      return el ? el.textContent : '';
    });
    check('empty drop keeps the "no image URL" wording', /no image URL|冇带图片网址/.test(emptyToast), emptyToast);
    check('empty drop names the wedged Chrome DnD and restart', /wedged|Chrome drag-and-drop is wedged|卡死/.test(emptyToast), emptyToast);
    check('empty drop gives restart Chrome as the recovery', /restart Chrome|重启 Chrome/.test(emptyToast), emptyToast);
    check('empty drop shows the 0/0/0 signature', /html 0 \/ uri 0 \/ plain 0/.test(emptyToast), emptyToast);

    // Non-empty payload with no image URL -> must NOT report wedged
    const hintToast = await page.evaluate(async () => {
      const dt = new DataTransfer();
      dt.setData('text/plain', 'hello');
      const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: 500, clientY: 400 });
      window.dispatchEvent(ev);
      await new Promise(r => setTimeout(r, 50));
      const el = document.getElementById('toast') || document.querySelector('.toast');
      return el ? el.textContent : '';
    });
    check('non-empty payload still uses the old screenshot-and-paste hint',
          /screenshot and paste instead|截图再 Cmd+V 最稳/.test(hintToast) && !/wedged|卡死/.test(hintToast), hintToast);

    check('no page errors', !(await page.evaluate(() => window.__errs || [])).length);
  } finally {
    await browser.close();
  }
  console.log('\n' + (fail===0 ? 'ALL PASS' : 'SOME FAILED') + ' — ' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log(failures.join('\n')); return 1; }
  return 0;
}
main().then(c=>process.exit(c)).catch(e=>{console.error(e);process.exit(2);});
