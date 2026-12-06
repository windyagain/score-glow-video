---
name: score-glow-video
description: 在 video-studio 工作区把一段钢琴音频做成「发光乐谱」视频：扒谱得到每个音的时间，自动排成五线谱×简谱长谱，斜放在暗场里，弹到哪个音哪个数字发彩光，镜头贴近跟随、换行时拉远滑到下一行。适用于钢琴曲（或钢琴为主的曲子）的乐谱可视化、复刻抖音同类「卡农发光谱」视频。不适用于多声部乐队、人声为主的歌曲或技术讲解视频。
---

# 发光乐谱视频

从 `kit/template/` 复制工程骨架，配置你的音频、MIDI、曲名、镜头和片尾时间。先阅读 [HyperFrames 官方文档](https://hyperframes.heygen.com/) 中的确定性时间轴与媒体规范。下面的卡农实测数据用于解释参数。公开仓库只提供代码模板，项目所需音频、第三方库与字体请自行准备。

## 先问清楚

- **用途和授权**：曲子本身可能已进公有领域，但改编版和录音通常不是。只做本地学习时在项目 README 写明「不要公开发布」；要发布就换授权音频或自己用 MIDI 渲染。
- **画幅**：投 B 站默认 1920×1080（与本工作区课程一致）；抖音竖屏 1080×1440 或 1080×1920 需要重调镜头距离，见「画幅」。
- **先做 20 秒样片还是直接全片**：全片 5 分钟在 M5 上渲染约 3–4 分钟，可以直接全片；但第一次做新曲子先渲 `--end 20` 测同步。

## 流程

1. **扒谱**：`kit/transcribe.py <音频> <out.mid>`，得到音符和延音踏板（CC64）。
2. **判断能否自动量化**：`kit/fit_grid.py <out.mid>`。p95 < 15 ms 说明是 MIDI 渲染的音频，把输出的 `T0`、`BEAT` 填进 `tools/build_score.py`；p95 > 40 ms 是真人演奏或变速，停下来告诉用户：需要变速节拍跟踪或手工校谱，固定网格会排出错乱的谱。
3. **建项目**：`npx hyperframes@<锁定版本> init <项目> --skip-skills`，再从 `kit/template/` 复制 `index.html`、`src/main.js`、`tools/`；将 Three.js r170 和 GSAP 放到 `assets/lib/`，文件名和导入方式按模板的 `index.html`；音频放 `assets/audio/`，MIDI 放 `assets/score/`；三个字体文件放进 `assets/fonts/`（见「换曲子要改的地方」表格的「字体」行）。
4. **生成谱面**：`python tools/build_score.py` → `assets/score/score.svg` + `src/score-data.js`（SVG 字符串、音符时间表、踏板、踏板字形，全部内联，渲染时不发网络请求）。检查输出 `mapped == notes`、`missing=0`。
5. **调画面**：`node tools/debug-frame.mjs <puppeteer-core 入口> <chrome> /tmp/x.png 20,98,160` 截任意时刻，比 `hyperframes snapshot` 快。先调一帧行内跟随、一次换行（取 `rows` 里任一行首时刻前后 1 s）、开场 3 s、片尾 312 s。
6. **检查和渲染**：`npm run check` → `render --end 20` 样片 → 全片 `render`。
7. **质检**（见「交付前必须做」），通过后汇报。

## 画面做法（为什么这样做）

| 项 | 做法 | 依据 |
| --- | --- | --- |
| 谱面 | Verovio 排五线谱，隐藏符头，在符头中心画简谱数字和高低音点；`pageWidth 1500` ≈ 每行 2 小节 | 参考片「五线谱 × 简谱，固定唱名 1=C」；行太宽镜头贴近时看不全 |
| 纸面 | SVG 按 4096 px 高分块光栅化成纹理，`TEX_W 2560` | 整条长谱 1.5 万单位高，单张纹理放不下 |
| 发光 | 每个音一个实例化面片，图集里三通道：r=字形本体（略加粗描边）、g=2.5 px 模糊、b=7 px 模糊；预乘混合，alpha 盖住墨字，rgb 叠加浅彩色 | 纯加法混合在亮纸上会冲白、和墨字重影 |
| 亮灭 | 按住期间亮（时长取扒谱 `dur`），松开 0.16 s 内灭；颜色按音符随机取 8 色之一，与白色 32% 混成浅色 | 参考片逐帧看：只有正在发声的音是彩色，弹过的立刻回黑字 |
| 和弦 | `declutter()`：同时刻、同谱表、横向相近的数字按字高 + 八度点上下撑开，墨字和发光字共用位置 | 卡农原谱里约 22% 的同时音对间距不到一个字高，会糊成一团 |
| 光照 | 镜头中心一个大光池 × 当前行横向光带（当前行 100%，下一行约 70%，其余约 45%）；光带只照纸，不照桌面 | 突出「音乐抵达的那一行」；照到桌面会出现横条纹 |
| 镜头 | 行内贴近（`DIST 0.82`），跟随演奏位置并超前 120 单位，按行首行尾夹住；下一行第一个音前 `MOVE 0.85 s` 拉远到 1.75 倍、五次平滑曲线滑到下一行开头，第一个音前约 30 ms 落定 | 参考片 23.4–26 s：贴近平移，行尾拉远快速滑到下一行 |
| 开场/片尾 | 0–6 s 从标题区推近；308.5 s 起拉远看整条长谱，纸面压暗到 45%，居中叠「曲名 / 作曲 / 五线谱 × 简谱 / 固定唱名」 | 参考片首尾结构 |

全部画面只由时间 t 决定：镜头路径、光带、亮度在准备阶段按 30 fps 预计算成数组，`render(t)` 只查表插值（HyperFrames 会乱序 seek）。

## 需要注意的问题（每条都踩过）

**环境**
- PyPI 直连在本机会卡住 15 分钟无输出；用 `--index-url https://mirrors.aliyun.com/pypi/simple/`。Python 用 3.11（`uv venv -p 3.11`），系统的 3.15 装不上 torch。
- 扒谱模型从 zenodo 下载会中途断；用 `curl -C - -m 300` 循环续传，最终约 172 MB。
- 本机 ffmpeg 没有 `drawtext`；拼联系表用 `tile`，输出单张图要加 `-update 1`。
- 读图工具会对同名文件返回缓存；每次截图换新文件名。

**谱面生成**
- Verovio 参数有上限：`pageMarginTop ≤ 500`，`systemMaxPerPage ≤ 24`；超了会报错但继续用默认值。`renderToTimemap` 在 Python 里直接返回 list，不要再 `json.loads`。
- music21 `makeNotation()` 会给 C 大调的音加还原号，要遍历删掉 `natural`，否则谱面全是 ♮。
- 分块裁 SVG 时，内层 `<svg class="definition-scale">` 没有宽高会按外层 viewBox 等比缩放，整页缩成中间一条；裁之前给它钉 `x=0 y=0 width height`。
- 行的左右范围要取该行**所有**谱表（Verovio 按小节分组），只取第一个谱表会得到第一小节的宽度。
- 踏板记号用 Verovio 自带的 Leipzig 字形（E650 Ped.、E655 ✻），手画的星号很难看；太密（同一行横向间隔 < 150 单位）时省略。

**渲染与合成**
- 全屏黑场遮罩：只在内层 div 上设 `background`，外层 `.clip` 不要设底色，否则黑场淡出后外层仍是黑的，整片全黑（`check` 不会报）。
- 纸面、阴影、桌面三层贴得太近，拉远时 z-fighting 闪烁成马赛克；关掉 `depthTest`，用 `renderOrder` 定顺序。
- 发光面片不要做「弹出放大」，放大后和墨字错位，看起来就是糊。
- 亮度先按参考片校准，但参考片本身很暗（纸面中心 60–68/255）；用户嫌暗时纸面中心约 70、当前行光带 100% 是可读的折中。

**镜头和换行**
- 换行的**落定帧**必须钉在新行：落定后到新行第一个音之间的几帧，「所在行」仍按上一行判定，会被拽回上一行行尾，每次换行闪一帧（v6 全片 64 处）。落点取新行第一个音之后一帧的跟随位置，并把中间帧钉住。
- 光带切换时「下一行」不能先退回上一行再移动，否则换行时亮度跳一下。
- 镜头横向跟随要按行首行尾夹住，不然行首会拍到纸外的桌面。

**质检方法**
- 不要用「画面彩色像素数的增量」测同步：镜头一直在动时它会把运动当成亮起，测出 54% 这种假结果。用 `kit/qa_sync.mjs`：逐个音投影到屏幕位置，比较起音前半帧与后一帧该处的饱和度。前提是 `src/main.js` 暴露 `window.CG.project(i, t)` 和 `window.CG.count`（模板已带）。
- 浏览器截图和成片同一时刻逐帧一致（实测平均灰度差 0.7），所以浏览器里测的同步就是成片的同步。

## 交付前必须做

1. `npm run check` 无错误（`timeline_track_too_dense`、`nested_structure_needs_subcomposition`、角标字号低于 28 px 的提示是已知项）。
2. `python kit/qa_render.py <成片.mp4>`：画面跳变（>14）和亮度跳变（>4）都必须是 0 处，片尾拉远段默认排除最后 10 s。
3. `node kit/qa_sync.mjs <puppeteer-core 入口> <chrome> <项目目录> 300`：卡农参考值 283 个音中 282 个在起音后一帧内亮起。
4. 从成片抽首帧、一次换行逐帧（每秒 10 帧）、最密段、片尾字卡，实际看过。
5. 汇报：成片路径、SHA-256、上述三项数字、未试听的范围。

puppeteer-core 入口和 chrome 路径：`find ~/.npm/_npx -path "*puppeteer-core/lib/puppeteer/puppeteer-core.js"`；`npx hyperframes browser path`。

## 换曲子要改的地方

| 位置 | 改什么 |
| --- | --- |
| `tools/build_score.py` | `MIDI` 路径、`T0`、`BEAT`（来自 `fit_grid.py`）、`DIV`、拍号（默认 4/4）、`SPLIT`（左右手分界，默认 C4=60）；调式不是 C 大调时改 `KeySignature` 和 `jianpu()` 的主音 |
| `src/main.js` | `DUR`；谱首标题文字（`v0 === 0` 那段）；`PAGE_W` 必须等于 `pageWidth` |
| `index.html` | 根 `data-duration` 与所有 clip 时长、`tl.set({}, {}, D)`、角标和片尾字卡文字、音频路径；片尾字卡出现时刻（默认 309 s）跟着曲长改 |
| 字体 | 模板引用三个文件，缺一个就回退成系统字体（数字缺了连发光字形都会变）。用已有许可的本地字体生成模板引用的三个文件，例如：<br>`T='实际用到的全部汉字和英文'`<br>`pyftsubset /System/Library/Fonts/Supplemental/Songti.ttc --font-number=6 --text="$T" --flavor=woff2 --output-file=assets/fonts/songti-sub.woff2`<br>`pyftsubset /System/Library/Fonts/Supplemental/Songti.ttc --font-number=3 --text="$T" --flavor=woff2 --output-file=assets/fonts/songti-light-sub.woff2`<br>`pyftsubset "/System/Library/Fonts/Supplemental/Arial Bold.ttf" --text="0123456789#." --flavor=woff2 --output-file=assets/fonts/digits-bold.woff2` |

## 画幅

- **1920×1080**（默认）：`DIST 0.82`、`ELEV 0.98`、FOV 36、每行约 2 小节。
- **竖屏**：同一行在竖屏里只能放下约 1 小节，`pageWidth` 降到约 1000，FOV 42，`DIST` 重新调到行内看得到 1–2 拍之后的音；换行拉远倍数可加到 2。
