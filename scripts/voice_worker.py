import json
import os
import subprocess
import sys
import time

import numpy as np

# Force UTF-8 on Windows stdio so accented Portuguese text never corrupts
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8")


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def decode_audio_to_float32(input_path: str) -> np.ndarray:
    """Decode any audio container (webm/opus/ogg/wav/mp4) to 16kHz mono float32 PCM via ffmpeg."""
    proc = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-loglevel",
            "error",
            "-i",
            input_path,
            "-f",
            "f32le",
            "-ac",
            "1",
            "-acodec",
            "pcm_f32le",
            "-ar",
            "16000",
            "-",
        ],
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
    )
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def main() -> None:
    model_name = os.environ.get("JEN_WHISPER_MODEL", "base")
    model_dir = os.environ.get("JEN_MODEL_DIR", os.path.join(os.getcwd(), "data", "models"))
    os.makedirs(model_dir, exist_ok=True)

    emit({"type": "status", "ready": False, "stage": "loading_model", "model": model_name})

    try:
        from faster_whisper import WhisperModel

        model = WhisperModel(
            model_name,
            device="cpu",
            compute_type="int8",
            download_root=model_dir,
        )
    except Exception as exc:
        emit(
            {
                "type": "status",
                "ready": False,
                "stage": "error",
                "model": model_name,
                "error": str(exc),
            }
        )
        sys.exit(1)

    emit({"type": "status", "ready": True, "stage": "ready", "model": model_name, "device": "cpu"})

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue

        req_id = "unknown"
        try:
            req = json.loads(line)
            req_id = str(req.get("id", "unknown"))
            audio_path = str(req.get("audioPath", ""))
            language = str(req.get("language", "pt"))

            if not audio_path or not os.path.exists(audio_path):
                emit({"id": req_id, "ok": False, "error": "Arquivo de áudio não encontrado."})
                continue

            started = time.perf_counter()
            audio_pcm = decode_audio_to_float32(audio_path)
            if audio_pcm.size < 1600:
                emit({"id": req_id, "ok": True, "text": "", "durationMs": 0})
                continue

            segments, _info = model.transcribe(
                audio_pcm,
                language=language,
                beam_size=2,
                vad_filter=True,
                condition_on_previous_text=False,
                initial_prompt=(
                    "Jen, comece uma missão de 5 minutos chamada Pokémon, pausar missão, "
                    "concluir missão, criar pasta de projeto de design, resumo da equipe, "
                    "dinheiro na mesa, veterinária, presença digital, Valheim."
                ),
            )
            text = " ".join(seg.text.strip() for seg in segments).strip()

            duration_ms = int((time.perf_counter() - started) * 1000)
            emit({"id": req_id, "ok": True, "text": text, "durationMs": duration_ms})
        except Exception as exc:
            emit({"id": req_id, "ok": False, "error": str(exc)})


if __name__ == "__main__":
    main()
