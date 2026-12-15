"""Turns an interview-review script into an MP3 with local text-to-speech (kokoro-onnx).

Script format, one paragraph per line:
    QUESTION: <an interview question, read in English by one voice>
    ANSWER:   <a suggested answer, read in English by a second voice>
    <any other line: narration in Spanish by a third voice>

Setup:
    pip install kokoro-onnx soundfile
    # model files from https://github.com/thewh1teagle/kokoro-onnx/releases (model-files-v1.0)
    #   kokoro-v1.0.int8.onnx (or kokoro-v1.0.onnx) and voices-v1.0.bin, next to this script
    # ffmpeg on PATH

Usage:
    python generate_audio.py sample_script.txt review.mp3
"""
import os, subprocess, sys, tempfile
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

HERE = os.path.dirname(os.path.abspath(__file__))
VOICES = {  # (voice, language)
    "narration": ("em_alex", "es"),
    "question": ("am_michael", "en-us"),
    "answer": ("af_heart", "en-us"),
}
PAUSE_S = 0.7


def model_path():
    for name in ("kokoro-v1.0.onnx", "kokoro-v1.0.int8.onnx"):
        p = os.path.join(HERE, name)
        if os.path.exists(p):
            return p
    sys.exit("Model not found: download kokoro-v1.0(.int8).onnx next to this script.")


def segments(path):
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if not line:
            continue
        if line.startswith("QUESTION:"):
            yield "question", "Question. " + line[9:].strip()
        elif line.startswith("ANSWER:"):
            yield "answer", line[7:].strip()
        else:
            yield "narration", line


def main(src, out):
    tts = Kokoro(model_path(), os.path.join(HERE, "voices-v1.0.bin"))
    chunks, rate = [], 24000
    segs = list(segments(src))
    for i, (kind, text) in enumerate(segs, 1):
        voice, lang = VOICES[kind]
        audio, rate = tts.create(text, voice=voice, speed=0.95, lang=lang)
        chunks += [audio, np.zeros(int(rate * PAUSE_S), dtype=audio.dtype)]
        print(f"{i}/{len(segs)}")
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "out.wav")
        sf.write(wav, np.concatenate(chunks), rate)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-ac", "1", "-b:a", "96k", out], check=True)
    print("Done:", out)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
