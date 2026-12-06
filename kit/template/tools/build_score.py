"""扒谱 MIDI → 量化 → MusicXML → Verovio SVG + 音符时间表。

用法：python tools/build_score.py
依赖：pretty_midi music21 verovio（见 tools/README.md）
输出：assets/score/score.svg、assets/score/notes.json
"""
import json
import re
from pathlib import Path

import pretty_midi
import music21 as m21
import verovio

ROOT = Path(__file__).resolve().parent.parent
MIDI = ROOT / "assets/score/canon-transcribed.mid"
OUT_XML = ROOT / "assets/score/score.musicxml"
OUT_SVG = ROOT / "assets/score/score.svg"
OUT_JSON = ROOT / "assets/score/notes.json"

T0 = 1.598          # 第一拍的音频时间（秒），由网格拟合得到
BEAT = 0.83335      # 72 BPM 一拍时长
DIV = 8             # 每拍 8 格 = 32 分音符
SPLIT = 60          # >= C4 记在高音谱表
BAR = 4 * DIV

midi = pretty_midi.PrettyMIDI(str(MIDI))
raw = sorted(midi.instruments[0].notes, key=lambda n: (n.start, n.pitch))
g = BEAT / DIV
notes = []
for n in raw:
    q = round((n.start - T0) / g)
    notes.append({"q": q, "pitch": n.pitch, "vel": n.velocity, "t": n.start,
                  "dur": n.end - n.start, "staff": 1 if n.pitch >= SPLIT else 2})
lead = (-min(x["q"] for x in notes)) if min(x["q"] for x in notes) < 0 else 0
for x in notes:
    x["q"] += lead
last_q = max(x["q"] for x in notes)
total_q = (last_q // BAR + 1) * BAR


def jianpu(p):
    pc = p % 12
    deg = {0: "1", 1: "#1", 2: "2", 3: "#2", 4: "3", 5: "4", 6: "#4", 7: "5", 8: "#5", 9: "6", 10: "#6", 11: "7"}[pc]
    octv = p // 12 - 1 - 4   # C4..B4 → 0
    return deg, octv


def build_part(staff):
    part = m21.stream.Part()
    part.insert(0, m21.clef.TrebleClef() if staff == 1 else m21.clef.BassClef())
    part.insert(0, m21.meter.TimeSignature("4/4"))
    part.insert(0, m21.key.KeySignature(0))
    sn = [x for x in notes if x["staff"] == staff]
    onsets = sorted(set(x["q"] for x in sn))
    by = {}
    for x in sn:
        by.setdefault(x["q"], []).append(x)
    # 起始休止
    if onsets and onsets[0] > 0:
        part.insert(0, m21.note.Rest(quarterLength=onsets[0] / DIV))
    for i, q in enumerate(onsets):
        nxt = onsets[i + 1] if i + 1 < len(onsets) else total_q
        gap = nxt - q
        held = max(round(x["dur"] / g) for x in by[q])
        # 不跨小节线，避免过多连音线
        bar_end = (q // BAR + 1) * BAR
        d = min(gap, bar_end - q)
        if held < d * 0.5 and held >= 1:
            d_note = max(1, held)
        else:
            d_note = d
        pitches = sorted(set(x["pitch"] for x in by[q]))
        el = m21.chord.Chord(pitches) if len(pitches) > 1 else m21.note.Note(pitches[0])
        el.quarterLength = d_note / DIV
        part.insert(q / DIV, el)
        if d_note < d:
            part.insert((q + d_note) / DIV, m21.note.Rest(quarterLength=(d - d_note) / DIV))
        if d < gap:  # 跨小节的空隙补休止
            pos = bar_end
            while pos < nxt:
                seg = min(nxt, (pos // BAR + 1) * BAR) - pos
                part.insert(pos / DIV, m21.note.Rest(quarterLength=seg / DIV))
                pos += seg
    return part


score = m21.stream.Score()
score.insert(0, m21.metadata.Metadata())
score.metadata.title = ""
p1, p2 = build_part(1), build_part(2)
score.insert(0, p1)
score.insert(0, p2)
score.insert(0, m21.layout.StaffGroup([p1, p2], symbol="brace"))
score = score.makeNotation()
# C 大调里不显示还原号
for pch in score.recurse().getElementsByClass(m21.note.NotRest):
    for pt in pch.pitches:
        if pt.accidental is not None and pt.accidental.name == "natural":
            pt.accidental = None
score.write("musicxml", fp=str(OUT_XML))

tk = verovio.toolkit()
tk.setOptions({
    "pageWidth": 1500,
    "pageHeight": 60000,
    "adjustPageHeight": True,
    "pageMarginTop": 380,
    "pageMarginBottom": 400,
    "pageMarginLeft": 90,
    "pageMarginRight": 90,
    "scale": 100,
    "header": "none",
    "footer": "none",
    "breaks": "auto",
    "spacingSystem": 16,
    "spacingStaff": 10,
    "svgViewBox": True,
    "svgRemoveXlink": True,
    "mnumInterval": 4,
    "font": "Leipzig",
})
tk.loadFile(str(OUT_XML))
pages = tk.getPageCount()
assert pages == 1, f"pages={pages}"
svg = tk.renderToSVG(1)
OUT_SVG.write_text(svg)

# 时间表：按 (起拍, 音高) 把 SVG 音符 id 对回扒谱音符
tm = tk.renderToTimemap({"includeMeasures": False, "includeRests": False})
if isinstance(tm, str): tm = json.loads(tm)
lookup = {}
for x in notes:
    lookup.setdefault((x["q"], x["pitch"]), x)
out = []
seen = set()
for ev in tm:
    q = round(ev["qstamp"] * DIV)
    for nid in ev.get("on", []):
        p = tk.getMIDIValuesForElement(nid).get("pitch")
        x = lookup.get((q, p))
        if not x or (q, p) in seen:
            continue
        seen.add((q, p))
        deg, octv = jianpu(p)
        out.append({"id": nid, "t": round(x["t"], 4), "p": p, "v": x["vel"], "d": round(x["dur"], 3),
                    "s": x["staff"], "deg": deg, "oct": octv})
out.sort(key=lambda a: (a["t"], a["p"]))
missing = len(notes) - len(out)
OUT_JSON.write_text(json.dumps({"t0": T0, "beat": BEAT, "notes": out}, ensure_ascii=False))
# 踏板：取每次踩下的时刻（过滤 0.15 s 以内的抖动）
cc = sorted([c for c in midi.instruments[0].control_changes if c.number == 64], key=lambda c: c.time)
pedals, down = [], None
for c in cc:
    if c.value >= 64 and down is None:
        down = c.time
    elif c.value < 64 and down is not None:
        if c.time - down > 0.15:
            pedals.append(round(down, 3))
        down = None
# 踏板记号用 Verovio 自带 Leipzig 字形（SMuFL，1 em = 4 个线间距）
vdata = Path(verovio.__file__).parent / "data/Leipzig"
glyphs = {}
for code in ("E650", "E655"):
    glyphs[code] = re.findall(r' d="([^"]+)"', (vdata / f"{code}.xml").read_text())
# 以 ES 模块形式内联，渲染时不发网络请求
(ROOT / "src/score-data.js").write_text(
    "// 由 tools/build_score.py 生成，勿手改\n"
    f"export const SCORE_SVG = {json.dumps(svg)};\n"
    f"export const NOTES = {json.dumps(out, ensure_ascii=False)};\n"
    f"export const PEDALS = {json.dumps(pedals)};\n"
    f"export const GLYPHS = {json.dumps(glyphs)};\n")
print(f"notes={len(notes)} mapped={len(out)} missing={missing} bars={total_q // BAR} svg={len(svg)//1024}KB")
m = re.search(r'viewBox="([^"]+)"', svg)
print("viewBox", m.group(1) if m else None)
