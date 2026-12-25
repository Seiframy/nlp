"""Turn a typed or spoken request into one validated command and garment.

The classifier suggests the intent. The parser and catalog rules decide whether a
command is valid, so a request with a conflict or unsupported item never changes
the current garment.
"""

from typing import Literal

from pydantic import BaseModel

from .garments import (
    COLOR_NAMES, DEFAULT_COLOR_NAMES, FIT_NAMES, MATERIAL_NAMES, PATTERN_NAMES, REPLIES, generate_garment,
)
from .intents import clean_request, names_unknown_item, predict_intent
from .lexicon import TYPE_LABELS
from .nlp import INDEX, TEMPLATE_IDS, TEMPLATES
from .styles import STYLES, find_styles

# Calibrated on the validation split.
MIN_CONFIDENCE = 0.4
VETO_CONFIDENCE = 0.5

COMMAND_REPLIES = {
    "multiple_garments": "I can fit one garment at a time. Outfits are not available yet, so please ask for a single garment.",
    "deferred_request": "I can't measure your real size, edit the current garment or style items outside the catalog yet. Ask for a tee, hoodie, denim jacket, blouse, bomber, dress, blazer or vest.",
    "not_a_command": "I didn't catch a clothing request. Try \"show me a blue hoodie\" or \"choose something for me\".",
    "no_match": "Nothing in the catalog matches those limits. Try removing one of them.",
}


class Attributes(BaseModel):
    garment: list[Literal[tuple(TEMPLATE_IDS)]] = []
    color: list[str] = []
    material: list[Literal[tuple(MATERIAL_NAMES)]] = []
    pattern: list[Literal[tuple(PATTERN_NAMES)]] = []
    fit: list[Literal[tuple(FIT_NAMES)]] = []
    style: list[Literal[tuple(STYLES)]] = []


class StylistCommand(BaseModel):
    intent: Literal["wear", "recommend", "unsupported", "other"]
    confidence: float
    status: Literal["apply", "clarify", "unsupported"]
    reason: str | None = None
    garment: Literal[tuple(TEMPLATE_IDS)] | None = None
    requested: Attributes
    excluded: Attributes


def read_attributes(values, styles):
    return Attributes(
        garment=values["type"], material=values["material"], pattern=values["pattern"],
        fit=values["fit"], style=styles,
        color=[COLOR_NAMES[color] for color in values["color"]] + values["hex"],
    )


def recommend(requested, excluded):
    """Rank the catalog by requested style, then usual material and color.

    Style gives 3, 2 or 1 points by position in its list. A garment that normally
    comes in the requested material or color gets 1 point each. Ties follow the
    catalog order.
    """
    ranking = []
    for template_id in TEMPLATE_IDS:
        if template_id in excluded.garment:
            continue
        if any(template_id in STYLES[style][1] for style in excluded.style):
            continue
        score = 0
        reasons = []
        for style in requested.style:
            suited = STYLES[style][1]
            if template_id in suited:
                score += len(suited) - suited.index(template_id)
                reasons.append(f"suits a {style} look")
        if TEMPLATES[template_id]["materialType"] in requested.material:
            score += 1
            reasons.append(f"is usually made of {requested.material[0]}")
        if DEFAULT_COLOR_NAMES[template_id] & set(requested.color):
            score += 1
            reasons.append(f"normally comes in {requested.color[0].lower()}")
        ranking.append({"template_id": template_id, "score": score, "reasons": reasons})
    return sorted(ranking, key=lambda row: -row["score"])


def choice_question(resolution):
    """Name the options in requests such as "red or blue hoodie"."""
    if not any(token["word"] == "or" for token in resolution["tokens"]):
        return None
    labels = {"type": TYPE_LABELS, "color": COLOR_NAMES, "material": MATERIAL_NAMES, "pattern": PATTERN_NAMES}
    for field, names in labels.items():
        values = resolution["positive"][field]
        if len(values) > 1:
            options = " or ".join(names[value].lower() for value in values)
            return f"Would you like {options}? Please ask again with one choice."
    return None


def create_command(prompt):
    """Return the validated command, its parser resolution and the reply for a refusal."""
    intent, confidence = predict_intent(prompt)
    resolution = INDEX.resolve(clean_request(prompt))
    positive = resolution["positive"]
    styles = find_styles(resolution)
    command = StylistCommand(
        intent=intent, confidence=round(confidence, 3), status="clarify",
        requested=read_attributes(positive, list(dict.fromkeys(s for _, _, s, no in styles if not no))),
        excluded=read_attributes(resolution["excluded"], list(dict.fromkeys(s for _, _, s, no in styles if no))),
    )

    def refuse(status, reason, reply=None):
        command.status = status
        command.reason = reason
        return command, resolution, reply or COMMAND_REPLIES.get(reason) or REPLIES[reason]

    # Parser rules come first because they identify exact unsupported or conflicting words.
    has_choice = any(token["word"] in {"or", "either"} for token in resolution["tokens"])
    garments = len(positive["type"]) + len(positive["unsupported_type"])
    if garments > 1 and not has_choice:
        return refuse("unsupported", "multiple_garments")
    if resolution["reason"] in {"unsupported_type", "unsupported_modifier"}:
        return refuse("unsupported", resolution["reason"])
    if resolution["reason"] in {"conflicting_attributes", "invalid_hex"}:
        return refuse("clarify", resolution["reason"], choice_question(resolution))

    # "How much is this hoodie?" names a garment without asking to wear it.
    if intent in {"other", "unsupported"} and (confidence >= VETO_CONFIDENCE or not resolution["template_id"]):
        if intent == "unsupported" and confidence >= MIN_CONFIDENCE:
            return refuse("unsupported", "deferred_request")
        return refuse("clarify", "not_a_command")

    # Without this check an unlisted item ("a baseball mitt") would quietly become the
    # default recommendation.
    if intent == "recommend" and names_unknown_item(prompt) and not resolution["template_id"]:
        if not any(command.requested.model_dump().values()):
            return refuse("clarify", "not_a_command")

    named_garment = resolution["template_id"] and resolution["selection"] != "fabric_fallback"
    if intent == "recommend" and confidence >= MIN_CONFIDENCE and not named_garment:
        ranking = recommend(command.requested, command.excluded)
        if not ranking:
            return refuse("clarify", "no_match")
        resolution.update(template_id=ranking[0]["template_id"], selection="recommendation",
                          reason=None, recommendation=ranking)

    if not resolution["template_id"]:
        return refuse("clarify", resolution["reason"], generate_garment(resolution)["reply"])
    command.status = "apply"
    command.garment = resolution["template_id"]
    return command, resolution, None


def run_command(prompt):
    command, resolution, reply = create_command(prompt)
    if command.status != "apply":
        return {"garment": None, "reply": reply, "command": command.model_dump()}

    result = generate_garment(resolution)
    if result["garment"] is None:
        command.status = "clarify"
        command.reason = "conflicting_attributes"
        command.garment = None
    elif resolution["selection"] == "recommendation":
        reasons = resolution["recommendation"][0]["reasons"]
        rationale = " and ".join(reasons) if reasons else "is the most versatile piece in the catalog"
        label = TYPE_LABELS[command.garment].lower()
        result["reply"] = f"I chose the {label} because it {rationale}. {result['garment']['name']} is ready and applied."
    return {**result, "command": command.model_dump()}
