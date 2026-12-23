"""Local, serialized Whisper inference for short English garment requests."""

import logging
import os
from io import BytesIO
from pathlib import Path
from threading import Lock
from time import perf_counter

logger = logging.getLogger(__name__)
MAX_AUDIO_BYTES = 10 * 1024 * 1024
MAX_AUDIO_SECONDS = 60
SAMPLE_RATE = 16000
AUDIO_TYPES = {
    "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav",
    "audio/x-wav", "audio/m4a", "audio/x-m4a", "audio/aac", "audio/flac",
}

_model = None
_inference_lock = Lock()
_model_lock = Lock()


class SpeechError(Exception):
    def __init__(self, status_code, message):
        super().__init__(message)
        self.status_code = status_code


def _positive_setting(name, default):
    try:
        value = int(os.environ.get(name, default))
        if value > 0:
            return value
    except ValueError:
        pass
    raise SpeechError(503, f"{name} must be a positive integer.")


def _get_model():
    global _model
    with _model_lock:
        if _model is not None:
            return _model

        default_path = Path(__file__).resolve().parents[1] / "models" / "base.en"
        model_path = Path(os.environ.get("ATELIER_WHISPER_MODEL_PATH", default_path)).expanduser()
        required = ("model.bin", "config.json", "tokenizer.json", "vocabulary.txt")
        if not all((model_path / name).is_file() for name in required):
            raise SpeechError(503, "Local Whisper model missing. Set ATELIER_WHISPER_MODEL_PATH to the downloaded model folder.")

        threads = _positive_setting("ATELIER_WHISPER_CPU_THREADS", 2)
        try:
            from faster_whisper import WhisperModel

            _model = WhisperModel(
                str(model_path), device="cpu", compute_type="int8",
                cpu_threads=threads, local_files_only=True,
            )
        except ImportError as error:
            logger.exception("Speech recognition dependencies unavailable")
            raise SpeechError(503, "Speech recognition dependencies unavailable. Install requirements-speech.txt.") from error
        except Exception as error:
            logger.exception("Could not load local Whisper model")
            raise SpeechError(503, "Could not load the local Whisper model.") from error
        return _model


def prepare_model():
    if os.environ.get("ATELIER_WHISPER_PREPARE", "1") == "0":
        return {"status": "disabled"}
    _get_model()
    return {"status": "ready"}


def transcribe_audio(payload):
    if not payload:
        raise SpeechError(400, "Audio recording is empty.")
    if not _inference_lock.acquire(blocking=False):
        raise SpeechError(409, "Another recording is being transcribed. Try again shortly.")

    start = perf_counter()
    try:
        try:
            from faster_whisper.audio import decode_audio
        except ImportError as error:
            logger.exception("Speech recognition dependencies unavailable")
            raise SpeechError(503, "Speech recognition dependencies unavailable. Install requirements-speech.txt.") from error

        try:
            audio = decode_audio(BytesIO(payload), sampling_rate=SAMPLE_RATE)
        except Exception as error:
            logger.warning("Audio decoding failed: %s", error)
            raise SpeechError(422, "Could not decode the audio recording. Try recording again.") from error

        if not audio.size or not audio.any():
            raise SpeechError(422, "Recording has no audible samples. Try recording again.")
        duration = audio.size / SAMPLE_RATE
        if duration > MAX_AUDIO_SECONDS:
            raise SpeechError(413, "Recording is too long. Use a recording of up to 60 seconds.")

        beam_size = _positive_setting("ATELIER_WHISPER_BEAM_SIZE", 1)
        model = _get_model()
        try:
            segments, _ = model.transcribe(audio, language="en", beam_size=beam_size)
            text = " ".join(segment.text.strip() for segment in segments).strip()
        except Exception as error:
            logger.exception("Whisper transcription failed")
            raise SpeechError(500, "Speech transcription failed. Try again.") from error

        if not text:
            raise SpeechError(422, "No speech was recognized. Try speaking again.")

        return {
            "text": text,
            "duration_seconds": round(duration, 3),
            "processing_seconds": round(perf_counter() - start, 3),
        }
    finally:
        _inference_lock.release()
