import pytest
from fastapi.testclient import TestClient

from backend import speech
from backend.intents import CLASSIFIER, INTENTS, load_commands, masked_words
from backend.main import app
from backend.stylist import run_command
from evaluation import evaluate_voice


@pytest.mark.parametrize("prompt,template,color,pattern", [
    ("Show me a blue hoodie", "charcoal-hoodie", "Blue", None),
    ("White tee with navy dots", "cyber-tee", "White", "dots"),
    ("Blue denim jacket", "indigo-denim", "Blue", None),
    ("Ivory cropped silk blouse", "silk-blouse", "Ivory", None),
    ("Green varsity jacket", "varsity-bomber", "Green", None),
    ("Red midi dress", "floral-dress", "Red", None),
    ("Black tailored blazer", "tailored-trench", "Black", None),
    ("Green ripstop vest", "techwear-vest", "Green", None),
    ("Dress me in a purple blouse.", "silk-blouse", "Purple", None),
])
def test_wear_requirements(prompt, template, color, pattern):
    result = run_command(prompt)
    assert result["command"]["status"] == "apply"
    assert result["command"]["garment"] == template
    assert result["command"]["requested"]["color"][0] == color
    assert result["garment"]["pattern"] == pattern


@pytest.mark.parametrize("prompt,templates", [
    ("Choose something for me", {"cyber-tee"}),
    ("Something nice", {"cyber-tee"}),
    ("Give me something formal", {"tailored-trench"}),
    ("Give me something red", {"cyber-tee"}),
    ("Something not too formal", {"cyber-tee"}),
])
def test_recommendations(prompt, templates):
    first, second = run_command(prompt), run_command(prompt)
    assert first["command"]["intent"] == "recommend"
    assert first["command"]["garment"] in templates
    assert first["command"] == second["command"]
    assert "because it" in first["reply"]
    if "red" in prompt.split():
        assert first["garment"]["palette"]["base"] == "#c94343"


@pytest.mark.parametrize("prompt,status,reply", [
    ("Red or blue hoodie", "clarify", "red or blue"),
    ("Something red or blue", "clarify", "red or blue"),
    ("hoodie or vest", "clarify", "hoodie or vest"),
    ("Black pants", "unsupported", "supports"),
    ("running shoes", "unsupported", "supports"),
    ("a hat", "unsupported", "supports"),
    ("I'm looking for a baseball cap", "unsupported", "supports"),
    ("Hoodie and jeans", "unsupported", "one garment at a time"),
    ("Hoodie and a vest", "unsupported", "one garment at a time"),
    ("What is my real clothing size?", "unsupported", "real size"),
    ("How much does this hoodie cost", "clarify", "clothing request"),
    ("Thanks for watching", "clarify", "clothing request"),
])
def test_refusals_return_no_garment(prompt, status, reply):
    result = run_command(prompt)
    assert result["garment"] is None
    assert result["command"]["garment"] is None
    assert result["command"]["status"] == status
    assert reply in result["reply"]


def test_exclusions():
    command = run_command("A denim jacket but not in blue")
    assert command["command"]["excluded"]["color"] == ["Blue"]
    assert command["garment"]["palette"]["base"] != "#426fa8"


def test_dataset_splits_do_not_leak():
    splits = {name: load_commands(name) for name in ("train", "validation", "test")}
    for name, rows in splits.items():
        assert {row["intent"] for row in rows} == set(INTENTS)
        others = [row for other, group in splits.items() if other != name for row in group]
        assert not {row["family"] for row in rows} & {row["family"] for row in others}
        assert not {row["text"].lower() for row in rows} & {row["text"].lower() for row in others}
    # The project speech recordings influenced model selection and stay in training.
    assert all(row["source"] != "speech_reference" for row in splits["validation"] + splits["test"])


def test_classifier_uses_masked_training_words():
    assert masked_words("Show me a sky blue denim jacket for the gym") == [
        "show", "me", "a", "<color>", "<type>", "for", "the", "<style>"]
    assert "goodbye" not in CLASSIFIER[0].vocabulary_


def test_voice_pipeline(monkeypatch, tmp_path):
    """Connect a stubbed transcript to the real command pipeline and evaluator."""
    monkeypatch.setattr(speech, "transcribe_audio", lambda payload: {
        "text": payload.decode(), "duration_seconds": 1, "processing_seconds": 0})
    client = TestClient(app)
    text = client.post("/api/transcribe", content=b"Show me a blue hoodie.", headers={"content-type": "audio/webm"}).json()["text"]
    assert client.post("/api/stylist", json={"prompt": text}).json()["garment"]["silhouette"] == "hoodie"

    monkeypatch.setattr(evaluate_voice, "transcribe_audio", speech.transcribe_audio)
    manifest = tmp_path / "manifest.csv"
    manifest.write_text("recording_id,audio_path,reference_transcript\n"
                        "R01,a.m4a,Show me a blue hoodie.\nR04,b.m4a,Can you put a black blazer on me?\n")
    (tmp_path / "a.m4a").write_bytes(b"Show me a blue hoodie.")
    (tmp_path / "b.m4a").write_bytes(b"Can you put a black laser on me?")
    right, misheard = evaluate_voice.evaluate_recordings(tmp_path, manifest)
    assert right["success"] and not misheard["success"]
    assert misheard["wrong_garment"] is False
