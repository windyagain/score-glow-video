"""成片质检：全片闪帧/跳帧扫描。音画同步用 qa_sync.mjs（按音符屏幕位置采样，不受镜头运动影响）。

用法：python qa_render.py <成片.mp4> [--end-skip 10]
- 跳变：相邻两帧平均灰度差 > 14 或整体亮度差 > 4 的帧（片尾拉远段用 --end-skip 秒排除）。
  任何一处都要回去查镜头路径或光照的分段边界，通常是「落定帧」和「所在行判定」差一帧。
"""
import argparse
import subprocess

import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument("mp4")
ap.add_argument("--end-skip", type=float, default=10.0)
ap.add_argument("--fps", type=float, default=30)
a = ap.parse_args()


def frames(args, w, h, fmt="gray", ch=1):
    raw = subprocess.run(["ffmpeg", "-v", "error", *args, "-vf", f"scale={w}:{h},format={fmt}",
                          "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    shape = (-1, h, w) if ch == 1 else (-1, h, w, ch)
    return np.frombuffer(raw, np.uint8).reshape(shape).astype(np.float32)


v = frames(["-i", a.mp4], 160, 90)
d = np.abs(np.diff(v, axis=0)).mean((1, 2))
lum = v.mean((1, 2))
dl = np.abs(np.diff(lum))
limit = (len(v) / a.fps) - a.end_skip
jumps = [(round((i + 1) / a.fps, 2), round(float(d[i]), 1)) for i in range(len(d)) if d[i] > 14 and (i + 1) / a.fps < limit]
ljumps = [round((i + 1) / a.fps, 2) for i in range(len(dl)) if dl[i] > 4 and (i + 1) / a.fps < limit]
print(f"帧数 {len(v)}；运动 p99 {np.percentile(d, 99):.1f}，最大 {d[: int(limit * a.fps)].max():.1f}")
print(f"画面跳变（>14）：{len(jumps)} 处 {jumps[:10]}")
print(f"亮度跳变（>4）：{len(ljumps)} 处 {ljumps[:10]}")
