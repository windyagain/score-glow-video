"""钢琴音频 → MIDI（音符 + 延音踏板）。

用法：python transcribe.py <音频或视频文件> <输出.mid>
依赖：torch librosa piano_transcription_inference（见 SKILL.md「环境」）
模型：~/piano_transcription_inference_data/note_F1=0.9677_pedal_F1=0.9186.pth（约 165 MB）
"""
import sys

import librosa
import torch
from piano_transcription_inference import PianoTranscription, sample_rate

src, out = sys.argv[1], sys.argv[2]
audio, _ = librosa.load(src, sr=sample_rate, mono=True)
dev = "mps" if torch.backends.mps.is_available() else "cpu"
try:
    PianoTranscription(device=dev).transcribe(audio, out)
except Exception as e:  # MPS 偶发不支持的算子，退回 CPU
    print("MPS 失败，改用 CPU：", e)
    PianoTranscription(device="cpu").transcribe(audio, out)
print("写出", out)
