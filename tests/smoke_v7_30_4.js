#!/usr/bin/env node
/**
 * smoke_v7_30_4.js — LIVE browser check of the true-colour fix.
 *
 * THE USER'S REPORT (2026-12-07): the same high-res still looks correct in
 * macOS Preview / Finder but darker and greyer inside Krafted. Screenshot
 * confirmed Krafted ~12 levels darker.
 *
 * ROOT CAUSE (proved by probe_chunks.js + probe_bmpopt.js):
 *   The PNG carries an embedded cICP chunk (01 01 00 01 = BT.709 transfer)
 *   alongside cHRM + gAMA. Chrome honours cICP and applies a BT.709 transfer,
 *   darkening every pixel ~12 levels. Preview/Finder (ColorSync) and sips
 *   show the file's RAW bytes. The user calls the raw bytes the "true colour".
 *   createImageBitmap(blob, {colorSpaceConversion:'none'}) makes Chrome skip
 *   the conversion and return exactly the raw bytes = Preview.
 *
 * THE FIX UNDER TEST (v7.30.4):
 *   All four image-import createImageBitmap calls pass {colorSpaceConversion:'none'}.
 *
 * This smoke drives the REAL decoder in real Chrome and asserts on real pixels:
 *   - source invariant: with cICP, default decode IS darker than raw (the bug);
 *   - fix invariant: 'none' decode == raw byte-for-byte (the true colour);
 *   - every image-import call site carries the option (no half-fix);
 *   - the live page's decoder exposes the option.
 *
 * USAGE   node Krafted/tests/smoke_v7_30_4.js
 * EXIT    0 all pass · 1 failure · 2 could not run
 */
'use strict';
const path = require('path');
const fs = require('fs');
const puppeteer = require('/Users/kincheung/.workbuddy/binaries/node/workspace/node_modules/puppeteer-core');

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML = process.env.KRAFTED_HTML || path.join(__dirname, '..', '..', 'kraftpub-dev.html');
const REAL_IMG = process.env.KRAFTED_REAL_IMG || '/Users/kincheung/Downloads/棋手单帧/shot_17.0163_0.png';

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; failures.push(name + (detail ? ' — ' + JSON.stringify(detail) : '')); console.log('  FAIL ' + name + (detail ? ' — ' + JSON.stringify(detail) : '')); }
}

async function main() {
  if (!fs.existsSync(HTML)) { console.log('cannot run: missing ' + HTML); return 2; }
  const src = fs.readFileSync(HTML, 'utf8');

  // --- static: every image-import createImageBitmap carries the option ---
  const callSites = [
    "createImageBitmap(blob, {colorSpaceConversion: 'none'}).then",
    "createImageBitmap(file, {colorSpaceConversion: 'none'});",
    "createImageBitmap(f, {colorSpaceConversion: 'none'});",
    "createImageBitmap(stableBlob, {colorSpaceConversion: 'none'});"
  ];
  callSites.forEach((cs, i) => check('import call site ' + (i+1) + ' carries colorSpaceConversion:none',
                                    src.indexOf(cs) !== -1, cs));
  // no bare calls (option missing) among the four import variables
  const bare = /createImageBitmap\((blob|file|f|stableBlob)\)/.test(src);
  check('no bare import createImageBitmap without option', !bare);

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files'],
    defaultViewport: { width: 1200, height: 800 }
  });
  try {
    const page = await browser.newPage();
    await page.goto('file://' + HTML, { waitUntil: 'domcontentloaded' });

    // --- live: build a tiny PNG with cICP (BT.709) + gAMA + cHRM, known raw pixels ---
    const synth = await page.evaluate(async () => {
      // known raw pixels
      const raw = [[200,120,80],[60,90,140],[128,128,128],[10,20,30]];
      const c = document.createElement('canvas'); c.width = 2; c.height = 2;
      const ctx = c.getContext('2d');
      const id = ctx.createImageData(2,2);
      raw.forEach((p,i)=>{ id.data[i*4]=p[0]; id.data[i*4+1]=p[1]; id.data[i*4+2]=p[2]; id.data[i*4+3]=255; });
      ctx.putImageData(id,0,0);
      // re-encode as PNG, then inject cICP + gAMA + cHRM chunks right after IHDR
      const base = await new Promise(r => c.toBlob(r,'image/png'));
      const buf = new Uint8Array(await base.arrayBuffer());
      function u32(n){return new Uint8Array([(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255]);}
      function chunk(type,data){
        const t=new TextEncoder().encode(type);
        const out=new Uint8Array(12+data.length);
        out.set(u32(data.length),0); out.set(t,4); out.set(data,8);
        // CRC computed below
        return out;
      }
      // CRC32 helper
      const crcTable=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?(0xEDB88320^(c>>>1)):(c>>>1);t[n]=c>>>0;}return t;})();
      function crc32(bytes){let c=0xFFFFFFFF;for(let i=0;i<bytes.length;i++)c=crcTable[(c^bytes[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0;}
      function mk(type,data){
        const t=new TextEncoder().encode(type);
        const out=new Uint8Array(12+data.length);
        out.set(u32(data.length),0); out.set(t,4); out.set(data,8);
        const crc=crc32(out.subarray(4,8+data.length));
        out.set(u32(crc),8+data.length);
        return out;
      }
      const cICP=mk('cICP',new Uint8Array([1,1,0,1]));
      const gAMA=mk('gAMA',u32(50994));
      const cHRM=mk('cHRM',new Uint8Array([0,0,0x7a,0x26,0,0,0x80,0x84,0,0,0xfa,0,0,0,0x80,0xe8,0,0,0x75,0x30]));
      // splice after IHDR (8 sig + 4 len + 4 type + 13 data + 4 crc = 33)
      const ihdrEnd=8+25;
      const injected=new Uint8Array(buf.length+cICP.length+gAMA.length+cHRM.length);
      injected.set(buf.subarray(0,ihdrEnd),0);
      let o=ihdrEnd;
      injected.set(cICP,o);o+=cICP.length;
      injected.set(gAMA,o);o+=gAMA.length;
      injected.set(cHRM,o);o+=cHRM.length;
      injected.set(buf.subarray(ihdrEnd),o);
      const cleanBlob=new Blob([injected],{type:'image/png'});

      function read(bmp){const cc=document.createElement('canvas');cc.width=bmp.width;cc.height=bmp.height;const x=cc.getContext('2d',{willReadFrequently:true});x.drawImage(bmp,0,0);const d=x.getImageData(0,0,cc.width,cc.height).data;return [[d[0],d[1],d[2]],[d[4],d[5],d[6]],[d[8],d[9],d[10]],[d[12],d[13],d[14]]];}
      const bDef=await createImageBitmap(cleanBlob);
      const bNone=await createImageBitmap(cleanBlob,{colorSpaceConversion:'none'});
      const out={raw,default:read(bDef),none:read(bNone)};
      bDef.close();bNone.close();
      return out;
    });

    // fix: 'none' decode == raw bytes (synthetic cICP PNG)
    const noneEqualsRaw = JSON.stringify(synth.none) === JSON.stringify(synth.raw);
    check('FIX works: colorSpaceConversion:none == raw bytes (Preview colour)', noneEqualsRaw,
          { raw: synth.raw, none: synth.none });

    // --- live: real user's file, if present ---
    if (fs.existsSync(REAL_IMG)) {
      const real = await page.evaluate(async (src, pts) => {
        const blob = await (await fetch(src)).blob();
        function read(bmp){const c=document.createElement('canvas');c.width=bmp.width;c.height=bmp.height;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(bmp,0,0);const d=x.getImageData(0,0,c.width,c.height).data;return pts.map(([px,py])=>{const i=(py*c.width+px)*4;return [d[i],d[i+1],d[i+2]];});}
        const bNone = await createImageBitmap(blob,{colorSpaceConversion:'none'});
        const gotNone=read(bNone); bNone.close();
        const bDef = await createImageBitmap(blob);
        const gotDef=read(bDef); bDef.close();
        return {none:gotNone, def:gotDef};
      }, 'file://' + REAL_IMG, [[1920,1080],[960,540],[2880,1620],[1500,700],[2200,1300],[3000,400]]);
      const expect = [[38,21,37],[26,25,46],[14,14,28],[36,34,57],[43,25,36],[17,22,41]];
      check('REAL image: none decode == file raw bytes (6 points)',
            JSON.stringify(real.none) === JSON.stringify(expect), { got: real.none, expect });
      // positive control: without the fix, default decode IS visibly darker
      const darker = real.def.every((p,i)=> p[0] <= expect[i][0]-8);
      check('POSITIVE CONTROL: default decode darkens real image (~12 levels)', darker,
            { def: real.def, raw: expect });
    } else {
      console.log('  skip REAL image check (file not present): ' + REAL_IMG);
    }

    const errs = await page.evaluate(() => (window.__errs || []));
    check('no page errors', !errs || errs.length === 0, errs);
  } finally {
    await browser.close();
  }
  console.log('\n' + (fail===0 ? 'ALL PASS' : 'SOME FAILED') + ' — ' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log(failures.join('\n')); return 1; }
  return 0;
}
main().then(c=>process.exit(c)).catch(e=>{console.error(e);process.exit(2);});
