# 发光乐谱制作 Skill

从 `SKILL.md` 开始。将这个目录放入支持 SKILL.md 的工作区，或直接阅读说明与源码。

- `kit/template/` 包含 HTML 入口、Three.js 镜头和发光组件、Verovio 排谱脚本。
- `kit/transcribe.py` 用于音频扒谱。已有 MIDI 时，可以从排谱开始。
- `kit/fit_grid.py` 检查起音能否落到固定节拍网格，`kit/qa_render.py` 和 `kit/qa_sync.mjs` 用于输出检查。

模板依赖 HyperFrames、Three.js、GSAP 和本地字体。请按 Skill 的相对路径准备依赖，并将模板里的示例曲名、音频文件名、BPM、时长和片尾时间改为自己的曲目。模板含示例配置，需先完成上述替换再渲染。包内无示例音乐、字体和成片。
