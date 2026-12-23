from concurrent.futures import ThreadPoolExecutor
from threading import Event
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi.testclient import TestClient

from backend import speech
from backend.main import app


client = TestClient(app)
AUDIO_HEADERS = {"content-type": "audio/webm;codecs=opus"}


def test_empty_and_unsupported_audio():
    assert client.post("/api/transcribe", headers=AUDIO_HEADERS, content=b"").status_code == 400
    assert client.post("/api/transcribe", headers={"content-type": "text/plain"}, content=b"text").status_code == 415


def test_concurrent_inference_rejected():
    with speech._inference_lock:
        response = client.post("/api/transcribe", headers=AUDIO_HEADERS, content=b"audio")
    assert response.status_code == 409


def test_invalid_audio():
    pytest.importorskip("faster_whisper")
    response = client.post("/api/transcribe", headers=AUDIO_HEADERS, content=b"not audio")
    assert response.status_code == 422


def test_local_transcript_and_model_failure(monkeypatch):
    audio_module = pytest.importorskip("faster_whisper.audio")
    monkeypatch.setattr(audio_module, "decode_audio", lambda *args, **kwargs: np.ones(16000, dtype=np.float32))

    def transcribe(audio, language, beam_size):
        assert language == "en"
        assert beam_size == 1
        return iter([SimpleNamespace(text=" Blue hoodie.")]), None

    monkeypatch.delenv("ATELIER_WHISPER_BEAM_SIZE", raising=False)
    monkeypatch.setattr(speech, "_model", SimpleNamespace(transcribe=transcribe))
    response = client.post("/api/transcribe", headers=AUDIO_HEADERS, content=b"audio")
    assert response.status_code == 200
    assert response.json()["text"] == "Blue hoodie."
    assert response.json()["duration_seconds"] == 1.0

    def fail(*args, **kwargs):
        raise RuntimeError("inference failure")

    monkeypatch.setattr(speech, "_model", SimpleNamespace(transcribe=fail))
    assert client.post("/api/transcribe", headers=AUDIO_HEADERS, content=b"audio").status_code == 500


def test_health_responds_while_worker_is_active(monkeypatch):
    started = Event()
    release = Event()

    def slow_transcription(payload):
        started.set()
        release.wait(timeout=5)
        return {"text": "Blue hoodie.", "duration_seconds": 1.0, "processing_seconds": 1.0}

    monkeypatch.setattr(speech, "transcribe_audio", slow_transcription)
    with TestClient(app) as api, ThreadPoolExecutor(max_workers=2) as pool:
        request = pool.submit(api.post, "/api/transcribe", headers=AUDIO_HEADERS, content=b"audio")
        try:
            assert started.wait(timeout=3)
            health = pool.submit(api.get, "/api/health")
            assert health.result(timeout=3).status_code == 200
        finally:
            release.set()
        assert request.result(timeout=3).status_code == 200



def test_prepare_and_transcription_share_one_model(monkeypatch, tmp_path):
    whisper = pytest.importorskip("faster_whisper")
    audio_module = pytest.importorskip("faster_whisper.audio")
    for filename in ("model.bin", "config.json", "tokenizer.json", "vocabulary.txt"):
        (tmp_path / filename).touch()
    monkeypatch.setenv("ATELIER_WHISPER_MODEL_PATH", str(tmp_path))
    monkeypatch.delenv("ATELIER_WHISPER_PREPARE", raising=False)
    monkeypatch.delenv("ATELIER_WHISPER_CPU_THREADS", raising=False)
    monkeypatch.delenv("ATELIER_WHISPER_BEAM_SIZE", raising=False)
    monkeypatch.setattr(speech, "_model", None)

    started = Event()
    release = Event()
    decoded = Event()
    calls = []

    def create_model(path, **settings):
        calls.append(settings)
        started.set()
        release.wait(timeout=5)
        return SimpleNamespace(
            transcribe=lambda *args, **kwargs: (iter([SimpleNamespace(text="Blue hoodie.")]), None)
        )

    def decode(*args, **kwargs):
        decoded.set()
        return np.ones(16000, dtype=np.float32)

    monkeypatch.setattr(whisper, "WhisperModel", create_model)
    monkeypatch.setattr(audio_module, "decode_audio", decode)
    with TestClient(app) as api, ThreadPoolExecutor(max_workers=3) as pool:
        prepare = pool.submit(api.post, "/api/transcribe/prepare")
        try:
            assert started.wait(timeout=3)
            request = pool.submit(api.post, "/api/transcribe", headers=AUDIO_HEADERS, content=b"audio")
            assert decoded.wait(timeout=3)
            assert pool.submit(api.get, "/api/health").result(timeout=3).status_code == 200
            assert not request.done()
        finally:
            release.set()
        assert prepare.result(timeout=3).json() == {"status": "ready"}
        assert request.result(timeout=3).json()["text"] == "Blue hoodie."
        assert api.post("/api/transcribe/prepare").status_code == 200
    assert calls == [{"device": "cpu", "compute_type": "int8", "cpu_threads": 2, "local_files_only": True}]



def test_prepare_can_be_disabled(monkeypatch):
    monkeypatch.setenv("ATELIER_WHISPER_PREPARE", "0")

    def unexpected_load():
        pytest.fail("Disabled preparation must not load the model.")

    monkeypatch.setattr(speech, "_get_model", unexpected_load)
    response = client.post("/api/transcribe/prepare")
    assert response.status_code == 200
    assert response.json() == {"status": "disabled"}
