"""FastAPI HTTP boundary for the garment stylist."""

from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, StringConstraints
from typing import Annotated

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


# Serve the Vite production build when it is available; otherwise use Vite's dev proxy.
dist = Path(__file__).resolve().parents[1] / "dist"
if (dist / "index.html").is_file():
    app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
