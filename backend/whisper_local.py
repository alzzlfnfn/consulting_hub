"""Turn one recording into Korean text with faster-whisper on this machine's processor, and print the text.

The server runs this in a process of its own (AX_TRANSCRIBE=server), so the model's memory is given back when it ends.
  AX_WHISPER_MODEL    model name or folder, default large-v3-turbo (good Korean, about 1.6 GB, downloaded on first use)
  AX_WHISPER_THREADS  processor threads to use, default half of them, so the rest of the server stays responsive
  HF_HOME             where downloaded models are kept (a volume in Docker, so they are not downloaded again)
"""
import os
import re
import sys


def main():
    if len(sys.argv) != 2:
        sys.exit("사용법: python whisper_local.py 녹음파일")
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        sys.exit("faster-whisper가 설치되어 있지 않습니다. pip install -r requirements-whisper.txt")
    threads = int(os.environ.get("AX_WHISPER_THREADS") or max(1, (os.cpu_count() or 2) // 2))
    model = WhisperModel(os.environ.get("AX_WHISPER_MODEL") or "large-v3-turbo",
                         device="cpu", compute_type="int8", cpu_threads=threads)
    # The voice-activity filter skips silence, which is where the model otherwise invents or repeats sentences.
    segments, _info = model.transcribe(sys.argv[1], language="ko", vad_filter=True, beam_size=5,
                                       condition_on_previous_text=False)
    lines = [re.sub(r"\s+", " ", segment.text).strip() for segment in segments]
    text = "\n".join(line for line in lines if line)
    if not text:
        sys.exit("녹음에서 말소리를 찾지 못했습니다.")
    print(text)


if __name__ == "__main__":
    main()
