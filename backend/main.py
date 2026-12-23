"""FastAPI HTTP boundary for the garment stylist."""

from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, StringConstraints
from typing import Annotated

from . import speech
from .garments import create_garment


class StylistRequest(BaseModel):
    prompt: Annotated[str, StringConstraints(strict=True, strip_whitespace=True, min_length=1, max_length=180)]


app = FastAPI(title="Atelier AR Stylist")


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/stylist")
def stylist(request: StylistRequest):
    return create_garment(request.prompt)


@app.post("/api/transcribe/prepare")
async def prepare_transcription():
    try:
        return await run_in_threadpool(speech.prepare_model)
    except speech.SpeechError as error:
        raise HTTPException(error.status_code, str(error)) from error


@app.post("/api/transcribe")
async def transcribe(request: Request):
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type not in speech.AUDIO_TYPES:
        raise HTTPException(415, "Unsupported audio format.")

    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > speech.MAX_AUDIO_BYTES:
            raise HTTPException(413, "Audio recording exceeds 10 MiB.")
        payload.extend(chunk)

    try:
        return await run_in_threadpool(speech.transcribe_audio, bytes(payload))
    except speech.SpeechError as error:
        raise HTTPException(error.status_code, str(error)) from error


# Serve the Vite production build when it is available; otherwise use Vite's dev proxy.
dist = Path(__file__).resolve().parents[1] / "dist"
if (dist / "index.html").is_file():
    app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
