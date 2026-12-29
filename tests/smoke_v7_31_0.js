#!/usr/bin/env node
/**
 * smoke_v7_31_0.js — LIVE browser check of .pptx -> slide images on the board.
 *
 * USER REQUEST (2026-12-29): "when i drag the ppt or .pptx file in, it can make
 * the file show on it or in images on the board."
 *
 * IMPLEMENTATION (v7.31.0): using the already-inlined JSZip + DOMParser +
 * Canvas, render each slide (background, pictures, shapes, text, groups) into a
 * JPEG blob and place them on the board in slide order. Old .ppt (OLE2) gets an
 * honest hint to save as .pptx. Files over 120 MB are rejected with a hint
 * rather than OOMing the tab.
 *
 * This smoke drives the REAL drop handler with a REAL user .pptx in real Chrome
 * and asserts on real board items and real rendered pixels.
 *
 * USAGE   node Krafted/tests/smoke_v7_31_0.js
 * EXIT    0 all pass · 1 failure · 2 could not run
 */
'use strict';
const path = require('path');
const fs = require('fs');
const puppeteer = require('/Users/kincheung/.workbuddy/binaries/node/workspace/node_modules/puppeteer-core');

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = process.env.KRAFTED_HTML || path.join(__dirname, '..', '..', 'kraftpub-dev.html');
const REAL_PPTX = process.env.KRAFTED_PPTX || '/Users/kincheung/Documents/deta_force/she3/she3赛季pv方案.pptx';

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; failures.push(name + (detail ? ' — ' + JSON.stringify(detail) : '')); console.log('  FAIL ' + name + (detail ? ' — ' + JSON.stringify(detail) : '')); }
}

async function main() {
  if (!fs.existsSync(HTML)) { console.log('cannot run: missing ' + HTML); return 2; }
  const src = fs.readFileSync(HTML, 'utf8');
  check('isPptxFile defined', src.indexOf('function isPptxFile(f)') !== -1);
  check('importPptxFiles defined', src.indexOf('async function importPptxFiles(files, posAt)') !== -1);
  check('pptxToSlideBlobs defined', src.indexOf('async function pptxToSlideBlobs(file)') !== -1);
  check('drop handler routes pptx', src.indexOf('const _pptxFiles = files.filter(isPptxFile);') !== -1);
  check('paste handler routes pptx', src.indexOf('else if (isPptxFile(f)) pptxFiles.push(f);') !== -1);
  check('old .ppt gets an honest hint', src.indexOf('save as .pptx and drag again') !== -1);

  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files'],
    defaultViewport: { width: 1400, height: 900 }
  });
  try {
    const page = await browser.newPage();
    await page.goto('file://' + HTML, { waitUntil: 'domcontentloaded' });

    // old .ppt -> no crash, honest hint
    const oldPpt = await page.evaluate(async () => {
      const f = new File([new Uint8Array([0xD0,0xCF,0x11,0xE0])], 'legacy.ppt');
      const before = (state.items || []).length;
      await importPptxFiles([f], function () { return { x: 0, y: 0 }; });
      const el = document.getElementById('toast') || document.querySelector('.toast');
      return { added: (state.items || []).length - before, toast: el ? el.textContent : '' };
    });
    check('legacy .ppt adds no items and explains why',
          oldPpt.added === 0 && /save as \.pptx/.test(oldPpt.toast), oldPpt);

    if (fs.existsSync(REAL_PPTX)) {
      const url = 'file://' + encodeURI(REAL_PPTX);
      const res = await page.evaluate(async (url) => {
        const blob = await (await fetch(url)).blob();
        const file = new File([blob], 'she3赛季pv方案.pptx',
          { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
        const before = (state.items || []).length;
        const dt = new DataTransfer(); dt.items.add(file);
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: 500, clientY: 400 }));
        // wait for import (15 slides)
        let added = 0;
        for (let i = 0; i < 120; i++) {
          await new Promise(r => setTimeout(r, 100));
          added = (state.items || []).length - before;
          if (added >= 15) break;
        }
        const newItems = (state.items || []).slice(before);
        // measure real painted content of rendered slide blobs (not blank)
        const paint = async (blob) => {
          if (!blob) return { nonWhite: 0, total: 0, w: 0, h: 0 };
          const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
          const c = document.createElement('canvas'); c.width = 200; c.height = 112;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(bmp, 0, 0, 200, 112);
          const d = ctx.getImageData(0, 0, 200, 112).data;
          let nonWhite = 0, total = 0;
          for (let k = 0; k < d.length; k += 4) {
            total++;
            if (d[k] < 240 || d[k+1] < 240 || d[k+2] < 240) nonWhite++;
          }
          const w = bmp.width, h = bmp.height;
          bmp.close();
          return { nonWhite, total, w, h };
        };
        const first = newItems[0];
        const firstPaint = await paint(first && first._sourceBlob);
        let maxNonWhite = firstPaint.nonWhite;
        for (let j = 1; j < newItems.length; j++) {
          const p = await paint(newItems[j] && newItems[j]._sourceBlob);
          if (p.nonWhite > maxNonWhite) maxNonWhite = p.nonWhite;
        }
        const allImageItems = newItems.length === 15 && newItems.every(i =>
          !i.isVideo && i.img && i.img.tagName === 'IMG' &&
          i._sourceBlob instanceof Blob && /^image\/jpeg$/.test(i._sourceBlob.type) &&
          i.natW === 640 && i.natH === 360);
        const allFullRes = newItems.every(i => i._sourceBlob instanceof Blob);
        const el = document.getElementById('toast') || document.querySelector('.toast');
        return {
          added, allImageItems, allFullRes,
          firstSize: first && first._sourceBlob && first._sourceBlob.size,
          firstPaint, maxNonWhite, toast: el ? el.textContent : ''
        };
      }, url);
      check('REAL pptx drop adds 15 slide images', res.added === 15, res);
      check('all added items are JPEG image cards (640x360 on board)', res.allImageItems === true,
            { added: res.added, firstSize: res.firstSize });
      check('rendered slide blobs are 1600x900', res.firstPaint.w === 1600 && res.firstPaint.h === 900,
            res.firstPaint);
      check('rendered slides have real painted content (not blank)',
            res.firstPaint.nonWhite > 20 && res.maxNonWhite > 2000 && res.firstPaint.total > 0,
            { firstPaint: res.firstPaint, maxNonWhite: res.maxNonWhite });
      check('toast reports the slide count', /15 slides/.test(res.toast || ''), res.toast);
    } else {
      console.log('  skip REAL pptx check (file not present): ' + REAL_PPTX);
    }

    check('no page errors', !(await page.evaluate(() => window.__errs || [])).length);
  } finally {
    await browser.close();
  }
  console.log('\n' + (fail===0 ? 'ALL PASS' : 'SOME FAILED') + ' — ' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log(failures.join('\n')); return 1; }
  return 0;
}
main().then(c=>process.exit(c)).catch(e=>{console.error(e);process.exit(2);});
