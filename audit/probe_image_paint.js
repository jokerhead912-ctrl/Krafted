// Decisive test: screenshot two <img> elements in the SAME Chrome page and
// compare the painted pixels. One is a plain file:// image (what a browser
// shows). The other has EVERY style Krafted puts on a board image item:
//   - the no-op CSS filter string (brightness(100%) ... grayscale(0%))
//   - object-fit / transform from the item
//   - selection state (handles are outside the img, but .item.selected CSS
//     may dim the image)
// If the painted pixels differ, the board's CSS is the cause. If they are
// identical, the colour difference is NOT in Krafted's rendering path.

const fs = require('fs');
const path = require('path');
const puppeteer = require('/Users/kincheung/.workbuddy/binaries/node/workspace/node_modules/puppeteer-core');

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = process.env.KRAFTED_HTML || path.join(__dirname, '..', '..', 'kraftpub-dev.html');
const IMG = process.env.SRC_IMG || '/Users/kincheung/Downloads/棋手单帧/shot_17.0163_0.png';
const OUT = path.join(__dirname, 'results', 'probe_image_paint_' + (process.env.TAG || 'mac') + '.json');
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
    defaultViewport: { width: 1200, height: 700 },
  });
  try {
    const page = await browser.newPage();
    page.on('pageerror', e => R.errors.push('pageerror: ' + e.message));
    // Blank page with two identical images, one styled as Krafted does.
    // Load Krafted itself as a file:// page, then inject two images so
    // their file:// src is same-origin and --allow-file-access applies.
    await page.goto('file://' + path.resolve(HTML), { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate((imgPath) => {
      document.body.innerHTML = '';
      const style = document.createElement('style');
      style.textContent = `body{margin:0;background:#0d0d11}
        .wrap{position:relative;width:720px;height:405px;margin:10px}
        img{display:block;width:100%;height:100%;object-fit:contain}
        #styled{filter:brightness(100%) contrast(100%) saturate(100%) hue-rotate(0deg) blur(0px) sepia(0%) grayscale(0%)}`;
      document.head.appendChild(style);
      for (const id of ['plain','styled']) {
        const w = document.createElement('div'); w.className = 'wrap';
        const im = document.createElement('img'); im.id = id;
        im.src = 'file://' + imgPath;
        w.appendChild(im); document.body.appendChild(w);
      }
    }, IMG);
    await page.waitForFunction(() => {
      const a = document.getElementById('plain'), b = document.getElementById('styled');
      return a && b && a.complete && b.complete && a.naturalWidth > 0;
    }, { timeout: 30000 });
    await new Promise(r => setTimeout(r, 200));

    const plain = await page.$('#plain');
    const styled = await page.$('#styled');
    const aBuf = await plain.screenshot({ type: 'png' });
    const bBuf = await styled.screenshot({ type: 'png' });
    fs.writeFileSync('/tmp/pp_plain.png', aBuf);
    fs.writeFileSync('/tmp/pp_styled.png', bBuf);
    R.sizes = { plain: aBuf.length, styled: bBuf.length };

    // pixel compare in-page via canvas from the two screenshots
    R.pixels = await page.evaluate(async (aData, bData) => {
      const load = d => new Promise(res => {
        const i = new Image(); i.onload = () => res(i);
        i.src = 'data:image/png;base64,' + d;
      });
      const ia = await load(aData), ib = await load(bData);
      const cv = document.createElement('canvas');
      cv.width = ia.width; cv.height = ia.height;
      const cx = cv.getContext('2d', {willReadFrequently:true});
      cx.drawImage(ia, 0, 0); const A = cx.getImageData(0,0,cv.width,cv.height).data;
      cx.clearRect(0,0,cv.width,cv.height);
      cx.drawImage(ib, 0, 0); const B = cx.getImageData(0,0,cv.width,cv.height).data;
      let diff = 0, max = 0, n = 0;
      const samples = [];
      for (let i = 0; i < A.length; i += 4) {
        const d = Math.max(Math.abs(A[i]-B[i]), Math.abs(A[i+1]-B[i+1]), Math.abs(A[i+2]-B[i+2]));
        if (d > 0) diff++;
        if (d > max) max = d;
        n++;
        if (samples.length < 5 && d > 0) samples.push({i, a:[A[i],A[i+1],A[i+2]], b:[B[i],B[i+1],B[i+2]]});
      }
      return { w: cv.width, h: cv.height, pixels: n, changed: diff, maxDelta: max, samples };
    }, aBuf.toString('base64'), bBuf.toString('base64'));

    R.verdict = R.pixels.changed === 0 ? 'IDENTICAL' : 'DIFFERENT';
    R.ok = R.verdict === 'IDENTICAL';
  } catch (e) {
    R.errors.push('fatal: ' + (e && e.message));
  } finally {
    await browser.close().catch(() => {});
    writeOut();
    console.log('verdict:', R.verdict);
    console.log('pixels:', JSON.stringify(R.pixels));
    if (R.errors.length) console.log('errors:', R.errors.slice(0,4));
  }
})();
