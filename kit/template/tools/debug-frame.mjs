// 调试用：在无头 Chrome 中直接打开 index.html，打印控制台错误并截图指定时刻
// 用法：node tools/debug-frame.mjs <puppeteer-core 路径> <chrome 路径> <输出png> <t1,t2,...>
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';

const [, , pptPath, chrome, out, times] = process.argv;
const puppeteer = (await import(pptPath)).default;
const root = resolve(new URL('..', import.meta.url).pathname);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.woff2': 'font/woff2', '.m4a': 'audio/mp4' };
const srv = createServer(async (req, res) => {
  try {
    const p = join(root, decodeURIComponent(req.url.split('?')[0]));
    const buf = await readFile(p.endsWith('/') ? p + 'index.html' : p);
    res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); res.end(buf);
  } catch { res.writeHead(404); res.end(); }
}).listen(0);
const port = srv.address().port;
const browser = await puppeteer.launch({ executablePath: chrome, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1920, height: 1080 });
page.on('console', (m) => console.log('[console]', m.type(), m.text()));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(`http://localhost:${port}/index.html`);
const t0 = Date.now();
await new Promise(r=>setTimeout(r,3000)); console.log(await page.evaluate(async()=>{ try{ await import("./src/main.js"); return "imported, CG="+typeof window.CG; }catch(e){ return "ERR "+e.message; } }));
await page.evaluate(() => window.CG.ready);
console.log(await page.evaluate(async()=>{ const {SCORE_SVG}=await import('./src/score-data.js'); const out=[];
 for (const [name,h,style,par] of [['plain',3840,false,false],['style',3840,true,false],['par',3840,false,true],['both',3840,true,true]]) {
 let src=style?SCORE_SVG.replace('<desc>','<style>.notehead{display:none}</style><desc>'):SCORE_SVG;
 src=src.replace(/<svg viewBox="[^"]+"/, `<svg viewBox="0 0 2400 ${h}" width="2560" height="4096"`+(par?' preserveAspectRatio="none"':''));
 const img=new Image(); img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(src); let ok='ok'; try{await img.decode();}catch(e){ok='fail '+e.message}
 const c=document.createElement('canvas'); c.width=2560;c.height=4096; const x=c.getContext('2d'); try{x.drawImage(img,0,0,2560,4096);}catch(e){ok+=' draw '+e.message} const d=x.getImageData(0,0,2560,4096).data; let n=0; for(let i=3;i<d.length;i+=4) if(d[i]>0) n++; out.push(name+':'+ok+':'+n);} return 'TILES '+out.join(' | '); }));
console.log('ready in', Date.now() - t0, 'ms');


for (const t of times.split(',').map(Number)) {
  await page.evaluate((t) => { window.__timelines.main.seek(t); window.CG.render(t); }, t);
  console.log(await page.evaluate(()=>JSON.stringify({black:getComputedStyle(document.getElementById('blackInner')).opacity, gsap:typeof gsap, tl:!!(window.__timelines&&window.__timelines.main), dur: window.__timelines.main.duration(), time: window.__timelines.main.time(), hud:getComputedStyle(document.getElementById('hud')).display})));
  await page.screenshot({ path: out.replace('.png', `-${t}.png`) });
}
await browser.close(); srv.close();
