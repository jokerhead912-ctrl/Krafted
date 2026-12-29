#!/usr/bin/env node
/**
 * smoke_v7_31_1.js — LIVE Chrome check of the three folder/save/Append fixes.
 *
 * USER REPORT (2026-12-29): "我有一啲 foler 擺咗落去，再保存嘅時候佢話有啲
 * 部署唔到，然之後打開我文件夾佢哋會自動打造，然之後將一啲本身冇打造嘅嘢
 * 會重複咗打咗落個組度個文件會變得混亂啲檢查係邊一度出錯"
 *
 * Confirmed root causes:
 *   1. _finishFolderImport() treated ANY .zip inside a dropped folder as a
 *      Krafted package and called loadBoardFromFile() -> Append/Replace
 *      confirm mid-import (oil19 contains 3 .zip style/handoff archives).
 *   2. loadBoardFile() OK = Append, so reopening the saved .kpak stacked a
 *      second copy of every card and every folder group on top of the first.
 *   3. buildKpakV6() resolved blob: src without _sourceBlob via fetch(src)
 *      at pack time; a revoked/stale URL produced "已保存，但 N 個媒體檔案
 *      寫唔到". saveBoardV6() now recovers the bytes from _mediaBlobByUrl
 *      before opening any destination handle.
 *
 * USAGE   node Krafted/tests/smoke_v7_31_1.js
 * EXIT    0 all pass · 1 failure · 2 could not run
 */
'use strict';
const fs = require('fs');
const path = require('path');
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
  const src = fs.readFileSync(HTML, 'utf8');
  const count = (s, t) => s.split(t).length - 1;
  check('isFolderDrop computed in _handleEntryDrop',
        src.indexOf('const _isFolderDrop = entries.some(function(en) { return !!en.isDirectory; });') !== -1);
  check('_finishFolderImport accepts isFolderDrop',
        src.indexOf('function _finishFolderImport(e, allFiles, isFolderDrop)') !== -1);
  check('direct .kpak branch still exists',
        src.indexOf('const _kpakIdx = allFiles.findIndex(f => /\\.(kpak|zip)$/i.test((f && f.name) || \'\'));') !== -1);
  check('same-board detector defined once', count(src, 'function _looksLikeSameBoard(data)') === 1);
  check('Replace is the OK default',
        src.indexOf('doAppend = !confirm(') !== -1 &&
        src.indexOf('OK = Replace (open this file cleanly)') !== -1);
  check('Append same-board guard wired', src.indexOf('if (doAppend && _looksLikeSameBoard(data))') !== -1);
  check('save pre-materialize includes blob: src',
        src.indexOf("(it.src && it.src.indexOf('blob:') === 0))") !== -1);
  check('save pre-materialize resolves blob registry',
        src.indexOf('const _rm = _resolveSnapshotMedia(it.src);') !== -1);

  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files'],
    defaultViewport: { width: 1400, height: 900 }
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    const logs = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning' || /SAVE V6|KPAKv6/.test(m.text())) logs.push(m.type() + ': ' + m.text()); });
    await page.goto('file://' + HTML, { waitUntil: 'domcontentloaded' });

    // 1. _handleEntryDrop with a DIRECTORY entry containing a .zip + a .png
    const dropRes = await page.evaluate(async () => {
      const toasts = [], confirms = [];
      const origToast = window.toast;
      window.toast = function (m) { toasts.push(String(m)); try { return origToast.apply(this, arguments); } catch (e) {} };
      window.confirm = function (m) { confirms.push(String(m)); return true; };
      let opened = 0;
      const origLoad = window.loadBoardFromFile;
      window.loadBoardFromFile = function () { opened++; return Promise.resolve(); };

      const pngBlob = new Blob([new Uint8Array([137,80,78,71,13,10,26,10])], { type: 'image/png' });
      // A tiny valid PNG so createImageBitmap succeeds
      const c = document.createElement('canvas'); c.width = 8; c.height = 8;
      const png = await new Promise(r => c.toBlob(r, 'image/png'));
      const zipFile = new File([pngBlob], 'STYLEPACK_winter_oil_v1.zip', { type: 'application/zip' });
      const imgFile = new File([png], 'shot01.png', { type: 'image/png' });

      function fileEntry(f, path) {
        return { isFile: true, isDirectory: false, name: f.name,
                 file: function (ok) { const x = new File([f], f.name, { type: f.type }); x._kraftedPath = path; ok(x); } };
      }
      const dirEntry = {
        isFile: false, isDirectory: true, name: 'Refs',
        createReader: function () {
          let sent = false;
          return { readEntries: function (ok) {
            if (sent) { ok([]); return; }
            sent = true;
            ok([fileEntry(zipFile, 'Refs'), fileEntry(imgFile, 'Refs')]);
          } };
        }
      };
      _handleEntryDrop({ clientX: 400, clientY: 300 }, [dirEntry]);
      for (let i = 0; i < 60; i++) {
        await new Promise(r => setTimeout(r, 50));
        if (state.items.length >= 1 && !_folderTidy.active) break;
      }
      window.loadBoardFromFile = origLoad;
      return {
        opened, confirms, toasts,
        items: state.items.length,
        groups: state.groups.map(g => ({ name: g.name, n: g.memberIds.size }))
      };
    });
    check('folder .zip is NOT opened as a board', dropRes.opened === 0 && dropRes.confirms.length === 0, dropRes);
    check('folder .zip gets a clear skip toast', dropRes.toasts.some(t => /Skipped 1 archive/.test(t)), dropRes.toasts);
    check('folder image still imports into its group',
          dropRes.items === 1 && dropRes.groups.some(g => g.name === 'Refs' && g.n === 1), dropRes);

    // 2. Direct .kpak drop still opens a board (no isFolderDrop)
    const directRes = await page.evaluate(async () => {
      let opened = 0;
      const origLoad = window.loadBoardFromFile;
      window.loadBoardFromFile = function () { opened++; return Promise.resolve(); };
      const f = new File([new Uint8Array([1,2,3])], 'board.kpak');
      _handleEntryDrop({ clientX: 400, clientY: 300 }, [{ isFile: true, isDirectory: false, name: f.name, file: function (ok) { ok(f); } }]);
      await new Promise(r => setTimeout(r, 100));
      window.loadBoardFromFile = origLoad;
      return opened;
    });
    check('direct .kpak drop still opens', directRes === 1, directRes);

    // 3. loadBoardFile: OK = Replace, Cancel = Append, same-board guard stops self-duplication
    const loadRes = await page.evaluate(async () => {
      const toasts = [];
      const origToast = window.toast;
      window.toast = function (m) { toasts.push(String(m)); try { return origToast.apply(this, arguments); } catch (e) {} };
      // Build a board with 3 named items + 1 folder group
      const mk = (name, x) => {
        const c = document.createElement('canvas'); c.width = 16; c.height = 16;
        const it = addImage('', 16, 16, x, 10, false, undefined, 0, false, null);
        it.filename = name; it.natW = 16; it.natH = 16;
        return it;
      };
      const a = mk('shot_A.png', 0), b = mk('shot_B.png', 40), c = mk('shot_C.png', 80);
      a.tags = ['Refs']; b.tags = ['Refs']; c.tags = ['Refs'];
      addItemToFolderGroup(a, 'Refs'); addItemToFolderGroup(b, 'Refs'); addItemToFolderGroup(c, 'Refs');
      const pack = await buildKpakV6(null, null, 0);
      const kpakFile = new File([pack.blob], 'same.kpak');
      const pre = { items: state.items.length, groups: state.groups.length };
      let answer = true;
      window.confirm = () => answer;
      // OK = Replace
      await loadBoardFromFile(new File([pack.blob], 'same.kpak'));
      const afterOk = { items: state.items.length, groups: state.groups.length };
      // Cancel = Append, but same-board guard must still Replace
      answer = false;
      await loadBoardFromFile(new File([pack.blob], 'same.kpak'));
      const afterCancel = { items: state.items.length, groups: state.groups.length, toasts };
      return { pre, afterOk, afterCancel };
    });
    check('OK replaces instead of duplicating',
          loadRes.afterOk.items === loadRes.pre.items && loadRes.afterOk.groups === 1, loadRes);
    check('same-board Append guard prevents self-duplication',
          loadRes.afterCancel.items === loadRes.pre.items && loadRes.afterCancel.groups === 1, loadRes);

    // 4. saveBoardV6 recovers blob: src without _sourceBlob from _mediaBlobByUrl
    const saveRes = await page.evaluate(async () => {
      const origClick = HTMLAnchorElement.prototype.click;
      const origPicker = window.showSaveFilePicker;
      HTMLAnchorElement.prototype.click = function () {};
      window.showSaveFilePicker = undefined; // force the verified blob-download path
      try {
        const c = document.createElement('canvas'); c.width = 24; c.height = 24;
        const blob = await new Promise(r => c.toBlob(r, 'image/png'));
        const url = URL.createObjectURL(blob);
        const it = addImage(url, 24, 24, 200, 200, false, undefined, blob.size, false, null);
        it._sourceBlob = null;
        _mediaBlobByUrl.set(url, blob);
        const before = { hasBlob: it._sourceBlob instanceof Blob, size: it._fileSize || 0 };
        await saveBoardV6({ forceNew: true });
        const after = { hasBlob: it._sourceBlob instanceof Blob,
                        size: it._sourceBlob ? it._sourceBlob.size : 0,
                        goodBlob: !!(_lastGoodSaveBlob && _lastGoodSaveBlob.blob.size > 0) };
        return { before, after, inState: state.items.indexOf(it) >= 0, saving: state._saving };
      } finally {
        HTMLAnchorElement.prototype.click = origClick;
        window.showSaveFilePicker = origPicker;
      }
    });
    check('blob: src item lacking _sourceBlob is recovered before save',
          saveRes.before.hasBlob === false && saveRes.after.hasBlob === true && saveRes.after.size > 0, saveRes);
    check('save still produces a valid package', saveRes.after.goodBlob === true, saveRes);

    check('no uncaught page errors', errors.length === 0, errors);
    if (fail) console.log('--- LOGS ---\n' + logs.slice(-30).join('\n'));
  } finally {
    await browser.close();
  }
  console.log('\n' + pass + '/' + (pass + fail) + (fail ? ' FAILED\n' + failures.join('\n') : ' ALL PASS'));
  return fail ? 1 : 0;
}
main().then(c => process.exit(c)).catch(e => { console.error(e); process.exit(2); });
