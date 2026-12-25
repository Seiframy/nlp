from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

import pytest
from fastapi.testclient import TestClient

from backend.garments import create_garment, generate_garment, mix_hex
from backend.main import app
from backend.nlp import INDEX, CATALOG, TEMPLATES, parse_prompt


client = TestClient(app)


def test_original_six_prompts():
    hoodie = create_garment("A cherry red oversized hoodie")["garment"]
    assert hoodie["silhouette"] == "hoodie"
    assert hoodie["fit"]["shoulderScale"] == 1.4
    assert hoodie["palette"]["base"] == "#c94343"

    blouse = create_garment("An ivory cropped silk blouse")["garment"]
    assert blouse["id"].startswith("generated-")
    assert blouse["materialType"] == "silk"
    assert blouse["fit"]["torsoLength"] < TEMPLATES["silk-blouse"]["fit"]["torsoLength"]

    shirt = create_garment("A navy cotton shirt with thin stripes")["garment"]
    assert shirt["silhouette"] == "blouse"
    assert shirt["materialType"] == "cotton"
    assert shirt["pattern"] == "stripes"
    assert shirt["palette"]["base"] == "#23395b"

    tee = create_garment("A white tee with navy polka dots")["garment"]
    assert tee["palette"]["base"] == "#f2f1ec"
    assert tee["pattern"] == "dots"
    assert tee["patternColor"] == "#23395b"
    assert create_garment("black pants")["garment"] is None
    assert create_garment("something nice")["garment"] is None


@pytest.mark.parametrize("prompt,expected", [
    ("short-sleeved crew neck", "cyber-tee"),
    ("hooded pullover", "charcoal-hoodie"),
    ("trucker jacket", "indigo-denim"),
    ("soft drape flowing top", "silk-blouse"),
    ("ribbed cuffs and zip front", "varsity-bomber"),
    ("midi with flared hem", "floral-dress"),
    ("double-breasted notch lapel", "tailored-trench"),
    ("utility layer with buckles", "techwear-vest"),
])
def test_ranked_non_aliases(prompt, expected):
    resolution = INDEX.resolve(prompt)
    assert resolution["template_id"] == expected
    assert resolution["selection"] == "tfidf"
    assert resolution["ranking"][0]["template_id"] == expected


def test_vectorizer_comparison():
    assert INDEX.bow.shape == INDEX.tfidf.shape
    assert INDEX.bow.shape[0] == len(CATALOG) == 8
    assert INDEX.resolve("hooded pullover", "rules")["template_id"] is None
    assert INDEX.resolve("hooded pullover", "bow")["template_id"] == "charcoal-hoodie"
    assert all(row["score"] == 0 for row in INDEX.scores("unrelated") )


def test_ordered_spans_and_hex_override():
    prompt = "White tee with navy-blue polka dots #ABC123"
    parsed = parse_prompt(prompt)
    colors = [m for m in parsed["matches"] if m["field"] == "color"]
    assert len(colors) == 2
    assert prompt[colors[1]["start"]:colors[1]["end"]] == "navy-blue"
    assert colors[1]["value"] == "#23395b"
    garment = create_garment(prompt)["garment"]
    assert garment["palette"]["base"] == "#abc123"
    assert garment["patternColor"] == "#23395b"
    assert mix_hex("#000000", "#050505", 0.5) == "#030303"


def test_negation_and_defaults():
    resolution = INDEX.resolve("not red but blue hoodie without stripes")
    assert resolution["excluded"]["color"] == ["#c94343"]
    assert resolution["excluded"]["pattern"] == ["stripes"]
    assert "red" not in resolution["query"]
    garment = generate_garment(resolution)["garment"]
    assert garment["palette"]["base"] == "#426fa8"
    assert garment["pattern"] is None
    assert create_garment("no denim, a jacket")["garment"]["materialType"] != "denim"
    assert create_garment("hoodie without charcoal")["garment"]["palette"]["base"] != "#343944"
    assert create_garment("not oversized, a hoodie")["garment"]["fit"] == TEMPLATES["charcoal-hoodie"]["fit"]
    assert create_garment("not a hoodie")["garment"] is None


@pytest.mark.parametrize("prompt", [
    "redhoodie", "hoodie or tee", "blue or red hoodie", "cropped longline shirt",
    "silk cotton tee", "striped dotted vest", "tee #xyz", "tee #1234567", "pants in silk",
    "no tee, cotton", "short sleeve with notch lapels",
])
def test_clarification(prompt):
    assert create_garment(prompt)["garment"] is None


def test_fallback_fit_and_catalog_unchanged():
    original = deepcopy(CATALOG)
    assert INDEX.resolve("silk")["template_id"] == "silk-blouse"
    assert INDEX.resolve("cotton")["template_id"] == "cyber-tee"
    dress = create_garment("oversized longline dress")["garment"]
    assert dress["fit"]["torsoLength"] == pytest.approx(1.32)
    assert dress["fit"]["shoulderScale"] == pytest.approx(1.30)
    assert dress["physics"] == TEMPLATES["floral-dress"]["physics"]
    assert CATALOG == original


@pytest.mark.parametrize("payload", [{}, {"prompt": None}, {"prompt": 1}, {"prompt": []},
                                       {"prompt": "  "}, {"prompt": "x" * 181}])
def test_request_validation(payload):
    assert client.post("/api/stylist", json=payload).status_code == 422


def test_api_contract():
    assert client.get("/api/health").json() == {"status": "ok"}
    response = client.post("/api/stylist", json={"prompt": " red hoodie "})
    assert response.status_code == 200
    data = response.json()
    assert set(data) == {"garment", "reply", "command"}
    garment = data["garment"]
    assert set(garment) == set(TEMPLATES["charcoal-hoodie"]) | {"pattern", "patternColor"}
    assert client.post("/api/stylist", json={"prompt": "   pants"}).json()["garment"] is None


def test_unique_generated_ids():
    with ThreadPoolExecutor(max_workers=4) as workers:
        results = list(workers.map(create_garment, ["hoodie"] * 12))
    assert len({result["garment"]["id"] for result in results}) == 12
