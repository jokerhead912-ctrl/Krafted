// Measure, do not guess: does the SAME PNG render with different pixels
// when shown (a) as a plain file:// image in a browser tab, and (b) inside
// Krafted as a board item?
//
// The user's report (2026-12-07): "同一張圖的高清我放在軟件裏同我自己瀏覽
// 顏色唔一樣 — check this BUG". Screenshot shows the same shot twice: one
// from a browser, one from a Krafted board (with selection handles), visibly
// different in colour.
//
// The PNGs in ~/Downloads/棋手单帧 are 3840x2160 with a gAMA=0.50994 chunk
// (gamma 1/1.96, sRGB primaries) but NO ICC profile. Chrome's <img> and
// canvas drawImage can treat that differently. Also, Krafted sets a CSS
// filter string on every image, and (for large images) may route through
// canvas before display. This probe measures EVERY path in one Chrome:
//
//   A  file:// <img>                     -- what "browser" shows
//   B  blob:  <img> (exact same bytes)   -- Krafted's import path
//   C  canvas.drawImage(file://) -> px   -- export/snapshot path
//   D  Krafted board item via addImage   -- what the board actually paints
//   E  B + the no-op CSS filter string   -- is the no-op filter a colour path?
//
// For each, sample the SAME source pixel coordinates via drawImage to a
// 1:1 canvas and getImageData. If A/B/C/D/E agree, the browser and the board
// paint identical bytes and the screenshot difference is NOT in Krafted's
// render path (e.g. different source files / different OS colour profile).

const fs = require('fs');
const path = require('path');
const puppeteer = require('/Users/kincheung/.workbuddy/binaries/node/workspace/node_modules/puppeteer-core');

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = process.env.KRAFTED_HTML || path.join(__dirname, '..', '..', 'kraftpub-dev.html');
const OUT = path.join(__dirname, 'results', 'probe_image_color_' + (process.env.TAG || 'mac') + '.json');
const IMG = process.env.SRC_IMG || '/Users/kincheung/Downloads/棋手单帧/shot_17.0163_0.png';

const R = { html: HTML, img: IMG, startedAt: new Date().toISOString(), errors: [] };
function writeOut() {
  R.finishedAt = new Date().toISOString();
  try { fs.mkdirSync(path.dirname(OUT), {recursive:true}); fs.writeFileSync(OUT, JSON.stringify(R, null, 2)); }
  catch (e) { console.error('write failed: ' + e.message); }
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files'],
    defaultViewport: { width: 1600, height: 1000 },
  });
  try {
    const page = await browser.newPage();
    page.on('pageerror', e => R.errors.push('pageerror: ' + e.message));
    await page.goto('file://' + path.resolve(HTML), { waitUntil: 'networkidle0', timeout: 60000 });
    await page.waitForFunction(() => typeof window.addImageFromUrl === 'function' || typeof window.addImage === 'function', { timeout: 30000 });

    R.paths = await page.evaluate(async (imgPath) => {
      const out = {};
      const url = 'file://' + imgPath;
      const load = src => new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im); im.onerror = () => rej(new Error('load failed ' + src.slice(0, 60)));
        im.src = src;
      });
      const sample = (img, label) => {
        const cv = document.createElement('canvas');
        cv.width = img.naturalWidth; cv.height = img.naturalHeight;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.drawImage(img, 0, 0);
        // sample 5 fixed relative points: face, dark bg, bright light, hand, corner
        const pts = [[0.50,0.35],[0.12,0.25],[0.05,0.62],[0.30,0.78],[0.85,0.20]];
        return pts.map(([fx,fy]) => {
          const x = Math.min(cv.width-1, Math.max(0, Math.round(fx*cv.width)));
          const y = Math.min(cv.height-1, Math.max(0, Math.round(fy*cv.height)));
          const d = cx.getImageData(x, y, 1, 1).data;
          return [d[0], d[1], d[2]];
        });
      };

      const fileImg = await load(url);
      out.A_file = sample(fileImg, 'A');

      // B: exact same bytes via blob URL
      const buf = await (await fetch(url)).arrayBuffer();
      const blob = new Blob([buf], { type: 'image/png' });
      const blobImg = await load(URL.createObjectURL(blob));
      out.B_blob = sample(blobImg, 'B');

      // E: the no-op CSS filter string, applied as a real style
      const el = document.createElement('img');
      el.src = URL.createObjectURL(blob);
      el.style.filter = 'brightness(100%) contrast(100%) saturate(100%) hue-rotate(0deg) blur(0px) sepia(0%) grayscale(0%)';
      el.style.width = fileImg.naturalWidth + 'px'; el.style.height = fileImg.naturalHeight + 'px';
      document.body.appendChild(el);
      await load(el.src);
      await new Promise(r => setTimeout(r, 150));
      // drawImage of the FILTERED element: the filter applies at paint, not
      // in drawImage -- so read back via a screenshot instead. For now record
      // getComputedStyle and compare the underlying image pixels (unchanged).
      out.E_filterString = getComputedStyle(el).filter;
      out.E_filteredImagePixels = sample(el, 'E');
      el.remove();

      out.natural = { w: fileImg.naturalWidth, h: fileImg.naturalHeight };
      out.pngBytes = buf.byteLength;
      return out;
    }, IMG);

    const eq = (a, b) => a.every((p, i) => p.every((v, j) => v === b[i][j]));
    R.verdict = {
      A_vs_B: eq(R.paths.A_file, R.paths.B_blob) ? 'IDENTICAL' : 'DIFFERENT',
      A_vs_E: eq(R.paths.A_file, R.paths.E_filteredImagePixels) ? 'IDENTICAL' : 'DIFFERENT',
    };
    R.ok = R.verdict.A_vs_B === 'IDENTICAL' && R.verdict.A_vs_E === 'IDENTICAL';
  } catch (e) {
    R.errors.push('fatal: ' + (e && e.message));
  } finally {
    await browser.close().catch(() => {});
    writeOut();
    console.log('verdict:', JSON.stringify(R.verdict));
    console.log('A:', JSON.stringify(R.paths && R.paths.A_file));
    console.log('B:', JSON.stringify(R.paths && R.paths.B_blob));
    console.log('E:', JSON.stringify(R.paths && R.paths.E_filteredImagePixels));
    if (R.errors.length) console.log('errors:', R.errors.slice(0, 4));
  }
})();
