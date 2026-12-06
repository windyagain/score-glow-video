// 卡农发光乐谱：斜放长谱 + 跟随演奏位置的镜头 + 按音发光的简谱数字
// 画面完全由时间 t 决定：音符时间表、镜头路径都在准备阶段预计算
import * as THREE from 'three';
import { SCORE_SVG, NOTES, PEDALS, GLYPHS } from './score-data.js';

const W = 1920, H = 1080, DUR = 317.6;
const S = 1 / 1000;            // 1 个谱面单位 = 0.001 世界单位
const PAGE_W = 1500;           // 与 tools/build_score.py 的 pageWidth 一致
const TEX_W = 2560;            // 谱面纹理宽度（像素）
const PX = TEX_W / PAGE_W;     // 每谱面单位像素数
const TILE_PX = 4096;
const PAGE_YAW = 0.1;
const DIST = 0.82, ELEV = 0.98, ZOOM_OUT = 0.75;   // 换行时距离放大到 1 + ZOOM_OUT 倍         // 谱面绕竖轴的转角，让谱线向右上倾斜

// ---------- 工具 ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
const lerp = (a, b, k) => a + (b - a) * k;

// ---------- 1. 解析 SVG，取每个符头中心 ----------
function measureNotes() {
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;left:-40000px;top:0;width:2400px;visibility:hidden;';
  box.innerHTML = SCORE_SVG;
  document.body.appendChild(box);
  const root = box.querySelector('svg');
  const vb = root.viewBox.baseVal;
  root.setAttribute('width', vb.width);
  root.setAttribute('height', vb.height);
  const inv = root.getScreenCTM().inverse();
  const pt = root.createSVGPoint();
  const map = (el, x, y) => { pt.x = x; pt.y = y; return pt.matrixTransform(inv.multiply(el.getScreenCTM())); };
  const out = [];
  let headH = 0;
  const sysBottom = new Map(), sysIndex = new Map(), systems = [];
  root.querySelectorAll('g.system').forEach((sys, k) => {
    const staves = sys.querySelectorAll('g.staff');
    const first = staves[0], last = staves[staves.length - 1];
    const bf = first.getBBox(), bl = last.getBBox();
    const top = map(first, bf.x, bf.y).y, bottom = map(last, bl.x, bl.y + bl.height).y;
    let left = Infinity, right = -Infinity;   // 谱表按小节分组，取整行所有谱表的左右范围
    staves.forEach((st) => { const bb = st.getBBox(); left = Math.min(left, map(st, bb.x, bb.y).x); right = Math.max(right, map(st, bb.x + bb.width, bb.y).x); });
    sysBottom.set(sys, bottom); sysIndex.set(sys, k);
    systems.push({ top, bottom, left, right, mid: (top + bottom) / 2 });
  });
  for (const n of NOTES) {
    const el = document.getElementById(n.id);
    const head = el && el.querySelector('.notehead');
    if (!head) { out.push(null); continue; }
    const b = head.getBBox();
    const c = map(head, b.x + b.width / 2, b.y + b.height / 2);
    const top = map(head, b.x, b.y), bot = map(head, b.x, b.y + b.height);
    headH = Math.max(headH, Math.abs(bot.y - top.y));
    const sys = el.closest('g.system');
    out.push({ u: c.x, v: c.y, sb: sysBottom.get(sys), sys: sysIndex.get(sys) });
  }
  // 系统（大谱表）范围，用于画面里只照亮当前所在行附近
  document.body.removeChild(box);
  return { pos: out, headH, pageH: vb.height, systems };
}

// ---------- 1b. 和弦数字去重叠 ----------
// 同一时刻、同一谱表、横向挨着的数字按音高从下往上排，相邻两个至少隔 STEP；
// 数字带高低音点，所以间距按「字高 + 点」算。墨字和发光字共用调整后的位置。
function declutter(pos, fs) {
  const STEP = fs * 1.12, XTOL = fs * 0.75;
  const groups = new Map();
  NOTES.forEach((n, i) => {
    const p = pos[i]; if (!p) return;
    const key = `${Math.round(n.t * 50)}|${n.s}|${p.sys}`;
    (groups.get(key) || groups.set(key, []).get(key)).push(i);
  });
  for (const ids of groups.values()) {
    ids.sort((a, b) => pos[a].u - pos[b].u);
    // 横向聚类
    const clusters = []; let cur = [];
    for (const i of ids) {
      if (cur.length && pos[i].u - pos[cur[0]].u > XTOL) { clusters.push(cur); cur = []; }
      cur.push(i);
    }
    if (cur.length) clusters.push(cur);
    for (const c of clusters) {
      if (c.length < 2) continue;
      c.sort((a, b) => pos[b].v - pos[a].v);      // v 大的在下（低音）
      const ext = (i) => Math.abs(NOTES[i].oct) * fs * 0.22;   // 八度点占用的额外高度
      const vs = c.map((i) => pos[i].v);
      for (let k = 1; k < c.length; k++) {
        const need = STEP + (NOTES[c[k - 1]].oct > 0 ? ext(c[k - 1]) : 0) + (NOTES[c[k]].oct < 0 ? ext(c[k]) : 0);
        if (vs[k - 1] - vs[k] < need) vs[k] = vs[k - 1] - need;
      }
      // 整组以原中心为准居中，不让和弦整体漂移
      const o0 = c.reduce((a, i) => a + pos[i].v, 0) / c.length, o1 = vs.reduce((a, v) => a + v, 0) / c.length;
      c.forEach((i, k) => { pos[i].v = vs[k] + (o0 - o1); });
    }
  }
}

// ---------- 2. 简谱数字的版式 ----------
function drawJianpu(ctx, x, y, fs, deg, oct, fill) {
  const sharp = deg.startsWith('#');
  const d = sharp ? deg.slice(1) : deg;
  ctx.fillStyle = fill;
  ctx.font = `700 ${fs}px CanonDigits`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(d, x, y + fs * 0.36);
  if (sharp) {
    ctx.font = `700 ${fs * 0.55}px CanonDigits`;
    ctx.fillText('#', x - fs * 0.46, y - fs * 0.12);
  }
  const r = fs * 0.085;
  for (let k = 0; k < Math.abs(oct); k++) {
    const dy = oct > 0 ? -(fs * 0.58 + k * fs * 0.22) : fs * 0.56 + k * fs * 0.22;
    ctx.beginPath(); ctx.arc(x, y + dy, r, 0, Math.PI * 2); ctx.fill();
  }
}

// 踏板记号：Leipzig 字形 keyboardPedalUp（✻）+ keyboardPedalPed（Ped.）
const PED = GLYPHS.E650.map((d) => new Path2D(d));
const UP = GLYPHS.E655.map((d) => new Path2D(d));
function drawPedal(ctx, u, v, first, space) {
  const k = (4 * space) / 1000;
  ctx.save(); ctx.fillStyle = '#24211e';
  ctx.translate(u, v); ctx.scale(k, -k);   // 字形 y 轴向上
  if (!first) { ctx.save(); ctx.translate(-470, 0); UP.forEach((p) => ctx.fill(p)); ctx.restore(); }
  PED.forEach((p) => ctx.fill(p));
  ctx.restore();
}

// 每次踩踏板落在最近一个低音谱表音的横坐标上
function placePedals(pos) {
  const out = [];
  PEDALS.forEach((t, k) => {
    let best = -1, bd = 1e9;
    for (let i = 0; i < NOTES.length; i++) {
      const d = Math.abs(NOTES[i].t - t - 0.05);
      if (d < bd && pos[i]) { bd = d; best = i; }
      if (NOTES[i].t > t + 1) break;
    }
    if (best < 0 || bd > 0.6) return;
    const p = { u: pos[best].u - 40, v: pos[best].sb + 105, first: k === 0 };
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.v - p.v) < 1 && p.u - prev.u < 150) return;  // 太密时省略
    out.push(p);
  });
  return out;
}

// 发光字的描边版：只用来把发光覆盖区比墨字略放大一圈，盖住墨字的抗锯齿边
function drawJianpuStroke(ctx, x, y, fs, deg, oct) {
  const d = deg.startsWith('#') ? deg.slice(1) : deg;
  ctx.font = `700 ${fs}px CanonDigits`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.strokeText(d, x, y + fs * 0.36);
}

// ---------- 3. 谱面纹理（分块） ----------
async function buildPageTiles(pos, fs, pageH, pedals) {
  // 内层 definition-scale 没有宽高时会按外层 viewBox 等比缩放，裁块前钉死尺寸
  const hidden = SCORE_SVG.replace('<desc>', '<style>.notehead{display:none}</style><desc>')
    .replace('<svg class="definition-scale"', `<svg class="definition-scale" x="0" y="0" width="${PAGE_W}" height="${pageH}"`);
  const tileUnits = TILE_PX / PX;
  const tiles = [];
  const rnd = mulberry32(7);
  // 纸张纤维噪点
  const grain = document.createElement('canvas'); grain.width = grain.height = 512;
  const gctx = grain.getContext('2d');
  const id = gctx.createImageData(512, 512);
  for (let i = 0; i < id.data.length; i += 4) { const g = 128 + (rnd() - 0.5) * 60; id.data[i] = id.data[i + 1] = id.data[i + 2] = g; id.data[i + 3] = 255; }
  gctx.putImageData(id, 0, 0);
  for (let v0 = 0; v0 < pageH; v0 += tileUnits) {
    const hU = Math.min(tileUnits, pageH - v0);
    const hPx = Math.ceil(hU * PX);
    const cv = document.createElement('canvas'); cv.width = TEX_W; cv.height = hPx;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ebe7df'; ctx.fillRect(0, 0, TEX_W, hPx);
    ctx.globalCompositeOperation = 'overlay'; ctx.globalAlpha = 0.18;
    ctx.fillStyle = ctx.createPattern(grain, 'repeat'); ctx.fillRect(0, 0, TEX_W, hPx);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    const svg = hidden.replace(/<svg viewBox="[^"]+"/, `<svg viewBox="0 ${v0} ${PAGE_W} ${hU}" width="${TEX_W}" height="${hPx}" preserveAspectRatio="none"`);
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    ctx.globalAlpha = 1;
    ctx.drawImage(img, 0, 0, TEX_W, hPx);
    ctx.globalAlpha = 1;
    ctx.save(); ctx.scale(PX, PX); ctx.translate(0, -v0);
    for (let i = 0; i < NOTES.length; i++) {
      const p = pos[i]; if (!p || p.v < v0 - 100 || p.v > v0 + hU + 100) continue;
      drawJianpu(ctx, p.u, p.v, fs, NOTES[i].deg, NOTES[i].oct, '#24211e');
    }
    for (const pd of pedals) {
      if (pd.v < v0 - 150 || pd.v > v0 + hU + 150) continue;
      drawPedal(ctx, pd.u, pd.v, pd.first, fs / 1.6 / 1.08);
    }
    if (v0 === 0) {
      ctx.fillStyle = '#2a2724'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.font = '400 84px CanonSong'; ctx.fillText('卡农', PAGE_W / 2, 170);
      ctx.font = '400 34px CanonSong'; ctx.fillText('Variations on the Kanon', PAGE_W / 2, 230);
      ctx.textAlign = 'right'; ctx.font = '400 28px CanonSong'; ctx.fillText('Johann Pachelbel / George Winston', PAGE_W - 100, 300);
      ctx.textAlign = 'left'; ctx.font = '400 28px CanonSong'; ctx.fillText('固定唱名 1=C', 100, 345);
    }
    ctx.restore();
    tiles.push({ canvas: cv, v0, hU });
  }
  return tiles;
}

// ---------- 4. 发光数字图集 ----------
function buildAtlas(fs) {
  const labels = [...new Set(NOTES.map((n) => `${n.deg}|${n.oct}`))];
  const CELL = 256, N = Math.ceil(Math.sqrt(labels.length));
  const cv = document.createElement('canvas'); cv.width = cv.height = CELL * N;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.globalCompositeOperation = 'lighter';
  const gfs = 100;  // 图集里的字号，单元为 2.46 倍字号
  labels.forEach((lab, i) => {
    const [deg, oct] = lab.split('|');
    const cx = (i % N) * CELL + CELL / 2, cy = Math.floor(i / N) * CELL + CELL / 2;
    ctx.save(); ctx.beginPath(); ctx.rect(cx - CELL / 2, cy - CELL / 2, CELL, CELL); ctx.clip();
    ctx.filter = 'none'; drawJianpu(ctx, cx, cy, gfs, deg, +oct, '#ff0000');
    ctx.lineWidth = 3; ctx.strokeStyle = '#ff0000'; drawJianpuStroke(ctx, cx, cy, gfs, deg, +oct);
    ctx.filter = 'blur(2.5px)'; drawJianpu(ctx, cx, cy, gfs, deg, +oct, '#00ff00');
    ctx.filter = 'blur(7px)'; drawJianpu(ctx, cx, cy, gfs, deg, +oct, '#0000ff');
    ctx.restore();
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  const index = new Map(labels.map((l, i) => [l, i]));
  return { tex, N, index, cellWorld: (CELL / gfs) * fs * S };
}

// ---------- 5. 镜头路径（预计算） ----------
// 照参考片：行内贴近跟随演奏位置连续平移；一行弹完后，在下一行第一个音前 MOVE 秒内
// 拉远并滑到下一行开头，落定时正好赶上第一个音。所有量按 30 fps 预计算，render(t) 只查表。
function buildCameraPath(pos, systems) {
  const MOVE = 0.85, AHEAD = 120, SMOOTH_S = 0.45, EDGE = 430;
  const FPS = 30, n = Math.ceil(DUR * FPS) + 1;
  const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (x * 6 - 15) + 10));
  // 起音组：同一时刻的音取平均横坐标
  const groups = [];
  NOTES.forEach((nt, i) => {
    const p = pos[i]; if (!p || p.sys == null) return;
    const g = groups[groups.length - 1];
    if (g && nt.t - g.t < 0.03 && g.sys === p.sys) { g.su += p.u; g.k++; }
    else groups.push({ t: nt.t, sys: p.sys, su: p.u, k: 1 });
  });
  groups.forEach((g) => { g.u = g.su / g.k; });
  const firstT = []; groups.forEach((g) => { if (firstT[g.sys] == null) firstT[g.sys] = g.t; });
  const rows = systems.map((sy, k) => ({ ...sy, t: firstT[k] })).filter((r) => r.t != null);
  const rowOf = new Map(systems.map((sy, k) => [k, sy]));
  const rowV = (sy) => (sy.top + sy.bottom) / 2 + 50;
  // 1) 每帧演奏位置（相邻起音之间线性插值），以及所在行
  const uP = new Float32Array(n), rowAt = new Int16Array(n);
  let g = 0;
  for (let f = 0; f < n; f++) {
    const t = f / FPS;
    while (g + 1 < groups.length && groups[g + 1].t <= t) g++;
    const a = groups[g], b = groups[g + 1];
    let u = a.u;
    if (t < a.t) u = a.u;
    else if (b && b.sys === a.sys) u = lerp(a.u, b.u, Math.min(1, (t - a.t) / (b.t - a.t)));
    rowAt[f] = t < groups[0].t ? groups[0].sys : a.sys;
    const sy = rowOf.get(rowAt[f]);
    uP[f] = Math.min(sy.right - EDGE, Math.max(sy.left + EDGE, u + AHEAD));   // 画面不越出行的左右端
  }
  // 2) 行内平滑（不跨行）
  const uS = new Float32Array(n), K = Math.round(SMOOTH_S * 2.5 * FPS), sg = SMOOTH_S * FPS;
  for (let f = 0; f < n; f++) {
    let su = 0, sw = 0;
    for (let q = -K; q <= K; q++) {
      const h = f + q; if (h < 0 || h >= n || rowAt[h] !== rowAt[f]) continue;
      const w = Math.exp(-0.5 * (q / sg) ** 2); su += w * uP[h]; sw += w;
    }
    uS[f] = su / sw;
  }
  // 3) 换行过渡：拉远 + 滑到下一行
  const uA = new Float32Array(n), vA = new Float32Array(n), zA = new Float32Array(n);
  for (let f = 0; f < n; f++) { uA[f] = uS[f]; vA[f] = rowV(rowOf.get(rowAt[f])); zA[f] = 0; }
  for (let k = 1; k < rows.length; k++) {
    const t1 = rows[k].t - 0.03, t0 = t1 - MOVE;
    const f0 = Math.max(0, Math.round(t0 * FPS)), f1 = Math.min(n - 1, Math.round(t1 * FPS));
    const ua = uA[f0], va = vA[f0];
    // 落点取新行第一个音那一帧的跟随位置（f1+1 那一帧 rowAt 还是旧行，取它会落回旧行行尾）
    const fb = Math.min(n - 1, Math.ceil(rows[k].t * FPS) + 1), ub = uS[fb], vb = rowV(rows[k]);
    for (let f = f0; f <= f1 + 3 && f < n; f++) {
      const x = Math.min(1, (f - f0) / Math.max(1, f1 - f0)), m = ease(x);
      if (f <= f1) { uA[f] = lerp(ua, ub, m); vA[f] = lerp(va, vb, m); }
      zA[f] = Math.sin(Math.PI * Math.min(1, x)) ** 1.5;
    }
    // 落定后到下一行第一个音之间的几帧仍按旧行算 rowAt，会被拽回上一行（v6 在 78.267 s 闪一帧）：钉在新行
    for (let f = f1 + 1; f < fb; f++) { uA[f] = ub; vA[f] = vb; }
  }
  const bandAt = (t) => {
    let k = 0;
    while (k + 1 < rows.length && rows[k + 1].t - MOVE <= t) k++;
    const pad = 40, cur = rows[k], nx = rows[Math.min(k + 1, rows.length - 1)], pv = rows[Math.max(0, k - 1)];
    const m = k > 0 ? ease((t - (cur.t - MOVE)) / MOVE) : 1;
    return {
      b0: lerp(pv.top - pad, cur.top - pad, m), b1: lerp(pv.bottom + pad, cur.bottom + pad, m),
      // 下一行光带：从本行（切换前它就是「下一行」）移到再下一行，不回退
      n0: lerp(cur.top - pad, nx.top - pad, m), n1: lerp(cur.bottom + pad, nx.bottom + pad, m),
    };
  };
  return (t) => {
    const x = Math.min(n - 1.001, Math.max(0, t * FPS)), f = Math.floor(x), k = x - f;
    return { u: lerp(uA[f], uA[f + 1], k), v: lerp(vA[f], vA[f + 1], k), zoom: lerp(zA[f], zA[f + 1], k), band: bandAt(t) };
  };
}

// ---------- 6. 场景 ----------
const canvas = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#0b0b0a');
const camera = new THREE.PerspectiveCamera(36, W / H, 0.01, 200);
const page = new THREE.Group();
page.rotation.y = PAGE_YAW;
scene.add(page);

const lightUniforms = {
  uPool: { value: new THREE.Vector3() },  // 光池中心（谱面局部坐标）
  uPoolR: { value: 0.95 },
  uBase: { value: 0.4 },
  uPeak: { value: 0.95 },
  uPageInv: { value: new THREE.Matrix4() },
  uBand: { value: new THREE.Vector2(0, 0) },
  uNext: { value: new THREE.Vector2(0, 0) },
  uBandOn: { value: 1 },
};
const LIGHT_GLSL = `
  uniform vec3 uPool; uniform mat4 uPageInv; uniform float uPoolR; uniform float uBase; uniform float uPeak;
  uniform vec2 uBand; uniform vec2 uNext; uniform float uBandOn;
  // 当前行一条横向光带（uBand = 上下边界，谱面单位），下一行半亮，其余压暗；横向带一点渐暗
  float band(float v, vec2 b, float soft) { return smoothstep(b.x - soft, b.x + soft * 0.3, v) * (1.0 - smoothstep(b.y - soft * 0.3, b.y + soft, v)); }
  float poolLight(vec3 p) {
    vec2 d = (p.xz - uPool.xz) / uPoolR;
    float pool = uBase + (uPeak - uBase) * exp(-dot(d, d));
    float v = p.z * 1000.0;
    float hb = band(v, uBand, 70.0), nb = band(v, uNext, 70.0);
    float row = mix(1.0, 0.45 + 0.55 * max(hb, 0.45 * nb), uBandOn);
    return pool * row;
  }
  float tableLight(vec3 p) {
    vec2 d = (p.xz - uPool.xz) / uPoolR;
    return (uBase + (uPeak - uBase) * exp(-dot(d, d))) * mix(1.0, 0.6, uBandOn);
  }`;

function paperMaterial(tex) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: tex }, ...lightUniforms },
    vertexShader: `uniform mat4 uPageInv; varying vec2 vUv; varying vec3 vP;
      void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position,1.0);
        vP = (uPageInv * wp).xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `${LIGHT_GLSL}
      uniform sampler2D map; varying vec2 vUv; varying vec3 vP;
      void main(){ vec3 c = texture2D(map, vUv).rgb; gl_FragColor = vec4(c * poolLight(vP) * vec3(1.0,0.985,0.96), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

async function setup() {
  await document.fonts.load('700 40px CanonDigits');
  await document.fonts.load('400 40px CanonSong');
  const { pos, headH, pageH, systems } = measureNotes();
  const fs = headH * 1.6;             // 数字字号（谱面单位）
  declutter(pos, fs);
  const tiles = await buildPageTiles(pos, fs, pageH, placePedals(pos));
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  // 世界坐标里的谱面：局部 (u*S, 0, v*S)；谱面局部坐标用于光池
  for (const t of tiles) {
    const tex = new THREE.CanvasTexture(t.canvas);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = maxAniso;
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
    const geo = new THREE.PlaneGeometry(PAGE_W * S, t.hU * S); geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, paperMaterial(tex));
    m.material.depthTest = false; m.renderOrder = 2;
    m.position.set(PAGE_W * S / 2, 0, (t.v0 + t.hU / 2) * S);
    page.add(m);
  }
  // 纸张投在桌面上的软阴影
  const sh = document.createElement('canvas'); sh.width = 64; sh.height = 512;
  const sctx = sh.getContext('2d'); sctx.fillStyle = '#000'; sctx.filter = 'blur(6px)'; sctx.fillRect(10, 10, 44, 492);
  const shTex = new THREE.CanvasTexture(sh);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(PAGE_W * S * 1.08, pageH * S * 1.01).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: shTex, transparent: true, opacity: 0.55, depthWrite: false }));
  shadow.material.depthTest = false; shadow.renderOrder = 1;
  shadow.position.set(PAGE_W * S / 2 + 0.02, -0.0015, pageH * S / 2 + 0.015);
  page.add(shadow);
  // 桌面
  const table = new THREE.Mesh(new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: { ...lightUniforms },
    vertexShader: `uniform mat4 uPageInv; varying vec3 vP; void main(){ vP = (uPageInv * modelMatrix * vec4(position,1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `${LIGHT_GLSL} varying vec3 vP;
      void main(){ gl_FragColor = vec4(vec3(0.2,0.195,0.185) * tableLight(vP) * 0.75, 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  table.material.depthTest = false; table.renderOrder = 0;
  table.position.set(PAGE_W * S / 2, -0.003, pageH * S / 2);
  page.add(table);

  // 发光数字（实例化）
  const atlas = buildAtlas(fs);
  const base = new THREE.PlaneGeometry(1, 1); base.rotateX(-Math.PI / 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index; geo.setAttribute('position', base.getAttribute('position')); geo.setAttribute('uv', base.getAttribute('uv'));
  const nI = NOTES.length;
  const iDur = new Float32Array(nI);
  const iPos = new Float32Array(nI * 3), iCell = new Float32Array(nI), iOn = new Float32Array(nI), iCol = new Float32Array(nI * 3), iVel = new Float32Array(nI);
  const palette = ['#ff5d6c', '#ffa04a', '#ffe066', '#7cf29a', '#59e0ff', '#6f8dff', '#c37bff', '#ff7ad9'].map((c) => new THREE.Color(c));
  const rnd = mulberry32(2024);
  NOTES.forEach((n, i) => {
    const p = pos[i] || { u: -9999, v: -9999 };
    iPos[i * 3] = p.u * S; iPos[i * 3 + 1] = 0.0006; iPos[i * 3 + 2] = p.v * S;
    iCell[i] = atlas.index.get(`${n.deg}|${n.oct}`);
    iOn[i] = n.t; iDur[i] = Math.max(0.12, n.d);
    const c = palette[Math.floor(rnd() * palette.length)];
    iCol[i * 3] = c.r; iCol[i * 3 + 1] = c.g; iCol[i * 3 + 2] = c.b;
    iVel[i] = 0.75 + 0.5 * (n.v - 53) / 36;
  });
  geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(iPos, 3));
  geo.setAttribute('iCell', new THREE.InstancedBufferAttribute(iCell, 1));
  geo.setAttribute('iOn', new THREE.InstancedBufferAttribute(iOn, 1));
  geo.setAttribute('iCol', new THREE.InstancedBufferAttribute(iCol, 3));
  geo.setAttribute('iDur', new THREE.InstancedBufferAttribute(iDur, 1));
  geo.setAttribute('iVel', new THREE.InstancedBufferAttribute(iVel, 1));
  geo.instanceCount = nI;
  const glowMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uAtlas: { value: atlas.tex }, uN: { value: atlas.N }, uSize: { value: atlas.cellWorld }, uGain: { value: 1.0 } },
    vertexShader: `
      attribute vec3 iPos; attribute float iCell; attribute float iOn; attribute vec3 iCol; attribute float iVel; attribute float iDur;
      uniform float uTime; uniform float uN; uniform float uSize;
      varying vec2 vUv; varying float vAge; varying vec3 vCol; varying float vVel; varying float vDur;
      void main(){
        vAge = uTime - iOn; vCol = iCol; vVel = iVel; vDur = iDur;
        float pop = 1.0;
        vec3 p = iPos + position * uSize * pop;
        if (vAge < 0.0 || vAge > iDur + 1.2) p = vec3(0.0, -10.0, 0.0);
        float col = mod(iCell, uN), row = floor(iCell / uN);
        vUv = (vec2(col, uN - 1.0 - row) + uv) / uN;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D uAtlas; uniform float uGain;
      varying vec2 vUv; varying float vAge; varying vec3 vCol; varying float vVel; varying float vDur;
      void main(){
        if (vAge < 0.0) discard;
        vec3 a = texture2D(uAtlas, vUv).rgb;
        // 参考片：按住期间一直亮，松开后约 0.2 s 熄灭，回到黑色墨字
        float att = smoothstep(0.0, 0.03, vAge);
        float flash = exp(-vAge / 0.25);
        float rel = max(0.0, vAge - vDur);
        float env = att * (0.82 + 0.18 * flash) * exp(-rel / 0.16) * mix(0.85, 1.0, vVel - 0.75);
        float ca = a.r * smoothstep(0.0, 0.35, env);
        vec3 tint = mix(vCol, vec3(1.0), 0.32);              // 浅彩色，读起来像光而不是彩色墨水
        vec3 coreCol = tint * (1.2 + 0.3 * flash);
        vec3 halo = vCol * (a.g * 0.6 + a.b * (0.22 + 0.3 * flash)) * env * (1.0 - a.r);
        vec3 c = (coreCol * ca + halo) * uGain;
        gl_FragColor = vec4(c, ca);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const glow = new THREE.Mesh(geo, glowMat);
  glow.frustumCulled = false;
  glow.renderOrder = 10;
  page.add(glow);

  const path = buildCameraPath(pos, systems);
  const first = pos[0];
  const center = { u: PAGE_W / 2, v: pageH / 2 };
  const tmpL = new THREE.Vector3(), tmpW = new THREE.Vector3();
  page.updateMatrixWorld(true);
  lightUniforms.uPageInv.value.copy(page.matrixWorld).invert();

  function render(t) {
    const f = path(t);
    // 开场：从标题区推近到首个大谱表
    const kIn = smooth(0.0, 6.0, t);
    let u = lerp(first.u + 250, f.u, smooth(1.2, 6.0, t));
    let v = lerp(first.v - 150, f.v, kIn);
    // 片尾：拉远看整条长谱
    const kOut = smooth(308.5, 316.5, t);
    u = lerp(u, center.u, kOut); v = lerp(v, center.v, kOut);
    let dist = lerp(2.0, DIST, smooth(0.0, 6.5, t)) * (1 + ZOOM_OUT * f.zoom);
    dist = lerp(dist, 17.0, kOut * kOut);
    const elev = lerp(ELEV, 1.3, kOut) + 0.02 * Math.sin(t * 2 * Math.PI / 31);
    const az = 0.06 * Math.sin(t * 2 * Math.PI / 23) + lerp(0, -0.15, kOut);
    tmpL.set(u * S, 0, v * S);
    tmpW.copy(tmpL).applyMatrix4(page.matrixWorld);
    camera.position.set(
      tmpW.x + Math.sin(az) * Math.cos(elev) * dist,
      tmpW.y + Math.sin(elev) * dist,
      tmpW.z + Math.cos(az) * Math.cos(elev) * dist,
    );
    // 注视点略靠近镜头，让演奏位置落在画面中上部
    camera.up.set(0, 1, 0);
    camera.lookAt(tmpW.x, 0, tmpW.z);
    lightUniforms.uPool.value.copy(tmpL);
    lightUniforms.uBand.value.set(f.band.b0, f.band.b1);
    lightUniforms.uNext.value.set(f.band.n0, f.band.n1);
    lightUniforms.uBandOn.value = (1 - kOut) * smooth(0.5, 3.0, t);
    lightUniforms.uPoolR.value = lerp(0.85, 9.0, kOut);
    const dim = lerp(1, 0.45, smooth(309.0, 312.0, t));   // 片尾压暗纸面，让居中字卡可读
    lightUniforms.uBase.value = 0.34 * dim; lightUniforms.uPeak.value = 0.5 * dim;
    glowMat.uniforms.uTime.value = t;
    renderer.render(scene, camera);
  }
  await renderer.compileAsync(scene, camera);
  render(0.001); render(120);
  const px = new Uint8Array(4); const gl = renderer.getContext();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  window.CG.render = render;
  // 质检用：返回第 i 个音在 t 时刻的屏幕坐标（像素），供 kit/qa_sync.mjs 采样
  window.CG.project = (i, t) => {
    render(t);
    const v = new THREE.Vector3(iPos[i * 3], iPos[i * 3 + 1], iPos[i * 3 + 2]).applyMatrix4(page.matrixWorld).project(camera);
    return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H, on: NOTES[i].t };
  };
  window.CG.count = NOTES.length;
  render(window.__cgTime || 0);
}

window.CG = { render: () => {} };
window.CG.ready = setup();
window.CG.ready.then(() => window.__cgResolve(), (e) => { console.error(e); window.__cgResolve(); });
