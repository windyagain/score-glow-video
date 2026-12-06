// 音画同步质检（与镜头运动无关）：逐个音取它的屏幕位置，比较起音前半帧与起音后一帧
// 该位置 9×9 像素的饱和度。成片与浏览器同一时刻逐帧一致，所以这里的结论就是成片的结论。
// 用法：node qa_sync.mjs <puppeteer-core 入口> <chrome 路径> <项目目录> [抽样数=300]
// 前提：src/main.js 暴露 window.CG.project(i, t) 和 window.CG.count（见 SKILL.md）。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';

const [, , pptPath, chrome, dir, nArg] = process.argv;
const N = Number(nArg || 300), FPS = 30;
const puppeteer = (await import(pptPath)).default;
const root = resolve(dir);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.woff2': 'font/woff2', '.m4a': 'audio/mp4' };
const srv = createServer(async (req, res) => {
  try { const p = join(root, decodeURIComponent(req.url.split('?')[0])); res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); res.end(await readFile(p)); }
  catch { res.writeHead(404); res.end(); }
}).listen(0);
const browser = await puppeteer.launch({ executablePath: chrome, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
const vp = await (async () => { const h = await readFile(join(root, 'index.html'), 'utf8'); const m = h.match(/data-width="(\d+)" data-height="(\d+)"/); return { width: +m[1], height: +m[2] }; })();
await page.setViewport(vp);
await page.goto(`http://localhost:${srv.address().port}/index.html`);
await page.waitForFunction(() => window.CG && window.CG.project, { timeout: 120000 });
const res = await page.evaluate(async (N, FPS) => {
  const cv = document.getElementById('stage'), gl = cv.getContext('webgl2') || cv.getContext('webgl');
  const sat = (x, y) => {
    const px = new Uint8Array(9 * 9 * 4); gl.readPixels(Math.round(x) - 4, cv.height - Math.round(y) - 4, 9, 9, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let s = 0; for (let k = 0; k < px.length; k += 4) s += Math.max(px[k], px[k + 1], px[k + 2]) - Math.min(px[k], px[k + 1], px[k + 2]);
    return s / 81;
  };
  const out = { ok: 0, bad: [], skipped: 0 };
  const step = Math.max(1, Math.floor(window.CG.count / N));
  for (let i = 0; i < window.CG.count; i += step) {
    let p = window.CG.project(i, 0);
    const on = p.on; if (on < 7 || on > 300) { out.skipped++; continue; }   // 开场推近、片尾拉远不测
    const fOn = Math.ceil(on * FPS);
    p = window.CG.project(i, (fOn - 1) / FPS); if (p.x < 10 || p.y < 10 || p.x > cv.width - 10 || p.y > cv.height - 10) { out.skipped++; continue; }
    const before = sat(p.x, p.y);
    p = window.CG.project(i, (fOn + 1) / FPS); const after = sat(p.x, p.y);
    if (after - before > 12) out.ok++; else out.bad.push([+on.toFixed(2), +before.toFixed(0), +after.toFixed(0)]);
  }
  return out;
}, N, FPS);
console.log(`测了 ${res.ok + res.bad.length} 个音（跳过 ${res.skipped} 个画外或片头尾）：起音后一帧内亮起 ${res.ok} 个，未检出 ${res.bad.length} 个`);
if (res.bad.length) console.log('未检出（时刻, 前, 后）：', JSON.stringify(res.bad.slice(0, 15)));
await browser.close(); srv.close();
