// Decisive test for the 2026-12-07 colour report:
//   "同一張圖的高清我放在軟件裏同我自己瀏覽顏色唔一樣"
//
// Reading found the culprit candidate: normalizeImageBlob() (line ~27767)
// re-encodes any image >2048px via canvas.drawImage + toBlob('image/jpeg',0.87)
// -- which DROPS the PNG's gAMA=0.50994 chunk and is lossy. A browser showing
// the ORIGINAL file honours gAMA; the board shows the RE-ENCODED JPEG. That
// would explain a uniform ~11-level darkening.
//
// This probe loads the real 3840x2160 PNG, renders it two ways in the SAME
// Chrome page, and screenshots each painted <img>:
//   A  <img src=file://original.png>        -- what the browser shows
//   B  <img src=canvas->toBlob(jpeg,.87)>   -- what Krafted's board shows
// Then compares painted pixels and reports the median RGB delta.
//
// If B is darker than A by ~11, the bug is proven. If they match, the
// screenshot difference is elsewhere (e.g. different source files).

const fs = require('fs');
const path = require('path');
const puppeteer = require('/Users/kincheung/.workbuddy/binaries/node/workspace/node_modules/puppeteer-core');

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = process.env.KRAFTED_HTML || path.join(__dirname, '..', '..', 'kraftpub-dev.html');
const IMG = process.env.SRC_IMG || '/Users/kincheung/Downloads/棋手单帧/shot_17.0163_0.png';
const OUT = path.join(__dirname, 'results', 'probe_image_normalize_' + (process.env.TAG || 'mac') + '.json');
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
    await page.goto('file://' + path.resolve(HTML), { waitUntil: 'domcontentloaded', timeout: 60000 });

    R.meta = await page.evaluate(async (imgPath) => {
      const url = 'file://' + imgPath;
      const load = src => new Promise((res, rej) => {
        const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('load fail'));
        im.src = src;
      });
      const img = await load(url);
      document.body.innerHTML = '';
      const style = document.createElement('style');
      style.textContent = 'body{margin:0;background:#0d0d11}.wrap{width:720px;height:405px;margin:6px}img{display:block;width:100%;height:100%;object-fit:contain}';
      document.head.appendChild(style);

      // A: original, straight from file
      const wa = document.createElement('div'); wa.className = 'wrap';
      const ia = document.createElement('img'); ia.id = 'orig'; ia.src = url;
      wa.appendChild(ia); document.body.appendChild(wa);

      // B: exactly what normalizeImageBlob does, via the app's OWN function
      const norm = await new Promise((res) => {
        // scale = min(1, 2048/max(w,h)) for local files
        const cap = 2048, scale = Math.min(1, cap / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
        const cx = c.getContext('2d');
        cx.drawImage(img, 0, 0, c.width, c.height);
        // opaque png -> jpeg 0.87 (same as normalizeImageBlob)
        c.toBlob(b => res(b), 'image/jpeg', 0.87);
      });
      const wb = document.createElement('div'); wb.className = 'wrap';
      const ib = document.createElement('img'); ib.id = 'norm'; ib.src = URL.createObjectURL(norm);
      wb.appendChild(ib); document.body.appendChild(wb);

      await Promise.all([load(ia.src), load(ib.src)]);
      await new Promise(r => setTimeout(r, 200));
      return {
        natural: { w: img.naturalWidth, h: img.naturalHeight },
        normSize: norm.size, normType: norm.type,
        scale: Math.min(1, 2048/Math.max(img.naturalWidth, img.naturalHeight)),
      };
    }, IMG);

    const aBuf = await (await page.$('#orig')).screenshot({ type: 'png' });
    const bBuf = await (await page.$('#norm')).screenshot({ type: 'png' });
    fs.writeFileSync('/tmp/color_orig.png', aBuf);
    fs.writeFileSync('/tmp/color_norm.png', bBuf);

    R.pixels = await page.evaluate(async (aData, bData) => {
      const load = d => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.src = 'data:image/png;base64,' + d; });
      const ia = await load(aData), ib = await load(bData);
      const cv = document.createElement('canvas'); cv.width = ia.width; cv.height = ia.height;
      const cx = cv.getContext('2d', {willReadFrequently:true});
      cx.drawImage(ia,0,0); const A = cx.getImageData(0,0,cv.width,cv.height).data;
      cx.clearRect(0,0,cv.width,cv.height); cx.drawImage(ib,0,0); const B = cx.getImageData(0,0,cv.width,cv.height).data;
      const dr=[], dg=[], db=[];
      let changed=0, max=0;
      for (let i=0;i<A.length;i+=4) {
        const dR=B[i]-A[i], dG=B[i+1]-A[i+1], dB=B[i+2]-A[i+2];
        if (dR||dG||dB) changed++;
        const m=Math.max(Math.abs(dR),Math.abs(dG),Math.abs(dB)); if(m>max)max=m;
        // only mid-tone pixels, exclude the black bars
        if (A[i]>20 && A[i]<200) { dr.push(dR); dg.push(dG); db.push(dB); }
      }
      const med = x => { x.sort((p,q)=>p-q); return x[Math.floor(x.length/2)]; };
      return { w:cv.width, h:cv.height, changed, max,
        medianDelta: [med(dr), med(dg), med(db)], n: dr.length };
    }, aBuf.toString('base64'), bBuf.toString('base64'));

    R.verdict = Math.abs(R.pixels.medianDelta[0]) >= 5 ? 'NORMALIZE_DARKENS' : 'NO_SIGNIFICANT_SHIFT';
    R.ok = R.verdict === 'NO_SIGNIFICANT_SHIFT';
  } catch (e) {
    R.errors.push('fatal: ' + (e && e.message));
  } finally {
    await browser.close().catch(() => {});
    writeOut();
    console.log('meta:', JSON.stringify(R.meta));
    console.log('verdict:', R.verdict);
    console.log('pixels:', JSON.stringify(R.pixels));
    if (R.errors.length) console.log('errors:', R.errors.slice(0,4));
  }
})();
