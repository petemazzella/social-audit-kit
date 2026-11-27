"""Batch transcription with mlx-whisper: the model loads once for the whole run.

Usage: python3 transcribe_batch.py <model>   (reads JSON lines {"id","wav"} on stdin,
writes JSON lines {"id","text","hook","speech"} on stdout as each file finishes)
"""
import json
import sys

import mlx_whisper


def main() -> None:
    model = sys.argv[1]
    for line in sys.stdin:
        job = json.loads(line)
        try:
            r = mlx_whisper.transcribe(job["wav"], path_or_hf_repo=model, word_timestamps=True,
                                       condition_on_previous_text=False, language="en")
            segs = r.get("segments", [])
            # Treat as speech only when Whisper is fairly sure someone is talking (music beds hallucinate).
            spoken = [s for s in segs if s.get("no_speech_prob", 0) < 0.5 and s.get("avg_logprob", -9) > -1.0]
            text = " ".join(s["text"].strip() for s in spoken).strip()
            hook = []
            for s in spoken:
                for w in s.get("words", []):
                    if w["start"] < 3.0:
                        hook.append(w["word"].strip())
            out = {"id": job["id"], "text": text, "hook": " ".join(hook), "speech": int(len(text.split()) >= 5)}
        except Exception as e:  # noqa: BLE001
            out = {"id": job["id"], "error": str(e)[:300]}
        print(json.dumps(out), flush=True)


if __name__ == "__main__":
    main()
