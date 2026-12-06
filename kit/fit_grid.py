"""拟合扒谱 MIDI 的节拍网格，判断能否自动量化成乐谱。

用法：python fit_grid.py <扒谱.mid> [--bpm-min 50 --bpm-max 160 --div 8]
输出：最佳 BPM、每拍秒数 BEAT、第一拍时刻 T0，以及起音相对网格的误差。
判定：p95 误差 < 15 ms → MIDI 渲染的音频，可直接量化（build_score.py 的 T0/BEAT 填这里的值）；
      p95 > 40 ms → 真人演奏或速度变化，需要先做变速节拍跟踪或手工校谱，不能直接套固定网格。
"""
import argparse

import numpy as np
import pretty_midi

ap = argparse.ArgumentParser()
ap.add_argument("midi")
ap.add_argument("--bpm-min", type=float, default=50)
ap.add_argument("--bpm-max", type=float, default=160)
ap.add_argument("--div", type=int, default=8, help="每拍细分格数，8 = 32 分音符")
a = ap.parse_args()

m = pretty_midi.PrettyMIDI(a.midi)
on = np.array(sorted(n.start for i in m.instruments for n in i.notes))
first = on[0]


def score(beat, t0):
    g = beat / a.div
    r = (on - t0) / g
    e = np.abs(r - np.round(r)) * g
    return np.percentile(e, 95), np.median(e), e.max()


# 粗搜：BPM 步长 0.25；细搜：在最优附近步长 0.002 BPM、T0 步长 2 ms
best = None
for bpm in np.arange(a.bpm_min, a.bpm_max, 0.25):
    beat = 60 / bpm
    for t0 in np.arange(first - 0.03, first + 0.03, 0.005):
        s = score(beat, t0)
        if best is None or s[0] < best[0]:
            best = (s[0], bpm, t0)
_, bpm0, t00 = best
for bpm in np.arange(bpm0 - 0.3, bpm0 + 0.3, 0.002):
    beat = 60 / bpm
    for t0 in np.arange(t00 - 0.01, t00 + 0.01, 0.002):
        s = score(beat, t0)
        if s[0] < best[0]:
            best = (s[0], bpm, t0)
p95, bpm, t0 = best
_, med, mx = score(60 / bpm, t0)
bars = (on[-1] - t0) / (60 / bpm * 4)
print(f"BPM={bpm:.3f}  BEAT={60 / bpm:.5f}  T0={t0:.3f}  音符={len(on)}  约 {bars:.1f} 小节(4/4)")
print(f"起音误差：中位 {med * 1000:.1f} ms  p95 {p95 * 1000:.1f} ms  最大 {mx * 1000:.1f} ms")
print("结论：", "可直接量化" if p95 < 0.015 else ("勉强，需抽查" if p95 < 0.04 else "不能套固定网格"))
