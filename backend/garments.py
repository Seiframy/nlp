"""Build the same compatible garment object as the original client stylist."""

from copy import deepcopy
from math import floor
from uuid import uuid4

from .lexicon import BROAD_LABELS, COLORS, FABRICS, FITS, PATTERNS, TYPE_LABELS
from .nlp import INDEX, TEMPLATES


COLOR_NAMES = {hex_color: name for name, hex_color in COLORS.values()}
MATERIAL_NAMES = {value: name for name, value in FABRICS.values()}
PATTERN_NAMES = {value: name for name, value in PATTERNS.values()}
FIT_NAMES = {value: name for name, value in FITS.values()}

# Match common color names to the canonical defaults as well as to exact hex codes.
DEFAULT_COLOR_NAMES = {
    "cyber-tee": {"White", "Ivory"}, "charcoal-hoodie": {"Charcoal", "Gray", "Black"},
    "indigo-denim": {"Blue", "Navy"}, "silk-blouse": {"Blush", "Pink"},
    "varsity-bomber": {"Forest Green", "Emerald", "Green"}, "floral-dress": {"Terracotta"},
    "tailored-trench": {"Camel", "Beige", "Brown"}, "techwear-vest": {"Black", "Charcoal"},
}

REPLIES = {
    "unsupported_type": "This try-on studio supports tops, hoodies, jackets, vests, blazers, and dresses. Try describing one of those.",
    "unsupported_modifier": "That material or pattern is unavailable. Try cotton, silk, denim, fleece, wool, chiffon or ripstop, with stripes, dots, checks or a plain finish.",
    "invalid_hex": "Please use a six-digit hexadecimal color, such as #78b9e8.",
    "conflicting_attributes": "There are competing design choices in your description. Please describe one garment with compatible material, colors, pattern and fit.",
    "ambiguous_type": "Please specify the clothing shape more clearly, such as a hoodie, tee, blouse, jacket, vest, blazer or dress.",
    "excluded_template": "The description excludes the matching garment. Please choose a different clothing shape.",
    "unknown_type": "Tell me the clothing shape you want, such as a hoodie, tee, jacket, blouse, vest, blazer or dress.",
}


def mix_hex(hex_color, target, amount):
    source_rgb = [int(hex_color[i:i + 2], 16) for i in (1, 3, 5)]
    target_rgb = [int(target[i:i + 2], 16) for i in (1, 3, 5)]
    # JavaScript Math.round rounds positive ties up, unlike Python round.
    channels = [floor(a + (b - a) * amount + 0.5) for a, b in zip(source_rgb, target_rgb)]
    return "#" + "".join(f"{channel:02x}" for channel in channels)


def make_palette(template, color):
    return {**template["palette"], "base": color,
            "secondary": mix_hex(color, "#111827", 0.22),
            "trim": mix_hex(color, "#ffffff", 0.2),
            "stitch": mix_hex(color, "#111827", 0.34)}


def generate_garment(resolution):
    template_id = resolution["template_id"]
    if not template_id:
        reply = REPLIES[resolution["reason"]]
        if resolution["reason"] == "ambiguous_type":
            candidates = [TYPE_LABELS[row["template_id"]] for row in resolution["compatible_ranking"][:2]
                          if row["score"] >= 0.1]
            if len(candidates) == 2:
                reply = f"I found clues for a {candidates[0].lower()} or {candidates[1].lower()}. Which shape do you want?"
        return {"garment": None, "reply": reply}

    template = TEMPLATES[template_id]
    garment = deepcopy(template)
    positive = resolution["positive"]
    excluded = resolution["excluded"]

    color = positive["color"][0] if positive["color"] else template["palette"]["base"]
    color_name = COLOR_NAMES.get(color, "") if positive["color"] else ""
    if positive["hex"]:
        color = positive["hex"][0]
        color_name = "Custom"

    forbidden_colors = set(excluded["color"] + excluded["hex"])
    forbidden_names = {COLOR_NAMES.get(color) for color in forbidden_colors}
    default_forbidden = DEFAULT_COLOR_NAMES[template_id] & forbidden_names
    if color in forbidden_colors or (not positive["color"] and not positive["hex"] and default_forbidden):
        if positive["color"] or positive["hex"]:
            return {"garment": None, "reply": REPLIES["conflicting_attributes"]}
        color = next((value for value in COLOR_NAMES if value not in forbidden_colors), None)
        if color is None:
            return {"garment": None, "reply": REPLIES["conflicting_attributes"]}
        color_name = COLOR_NAMES[color]

    material = positive["material"][0] if positive["material"] else template["materialType"]
    material_name = MATERIAL_NAMES[material] if positive["material"] else template["tag"]
    if material in excluded["material"]:
        material = next((value for value in ("cotton", *MATERIAL_NAMES) if value not in excluded["material"]), None)
        if material is None:
            return {"garment": None, "reply": REPLIES["conflicting_attributes"]}
        material_name = MATERIAL_NAMES[material]

    pattern = positive["pattern"][0] if positive["pattern"] else "plain"
    if pattern in excluded["pattern"]:
        return {"garment": None, "reply": REPLIES["conflicting_attributes"]}
    pattern_label = PATTERN_NAMES[pattern] if pattern != "plain" else ""
    pattern_color = positive["color"][1] if len(positive["color"]) > 1 else "#f2f1ec"
    if pattern_color in forbidden_colors:
        pattern_color = next((value for value in COLOR_NAMES if value not in forbidden_colors), None)
        if pattern_color is None:
            return {"garment": None, "reply": REPLIES["conflicting_attributes"]}

    fit = garment["fit"]
    if "oversized" in positive["fit"]:
        fit["shoulderScale"] = min(fit["shoulderScale"] + 0.1, 1.4)
    if "cropped" in positive["fit"]:
        fit["torsoLength"] = max(fit["torsoLength"] - 0.16, 0.86)
    if "longline" in positive["fit"]:
        fit["torsoLength"] = min(fit["torsoLength"] + 0.14, 1.35)

    label = TYPE_LABELS[template_id]
    if resolution["selection"] == "broad_alias":
        phrase = next(m["phrase"] for m in resolution["matches"] if m["field"] == "type" and not m["negated"])
        label = BROAD_LABELS[phrase]
    fit_words = [FIT_NAMES[value] for value in positive["fit"]]
    name = " ".join(word for word in [color_name, *fit_words, pattern_label, label] if word)
    details = " · ".join(word for word in [material_name, pattern_label] if word)

    garment.update(id=f"generated-{uuid4()}", name=name, subtitle=f"Generated from your description · {details}",
                   tag=material_name, swatch=[color, pattern_color if pattern_label else template["palette"]["accent"]],
                   palette=make_palette(template, color), materialType=material,
                   pattern=None if pattern == "plain" else pattern, patternColor=pattern_color)
    reply = f"{name} is ready and applied. I interpreted the garment and design details from your description."
    if len(positive["color"]) > 1 and pattern == "plain":
        reply += " A second color can be shown when you select stripes, dots or checks."
    return {"garment": garment, "reply": reply}


def create_garment(prompt, method="tfidf"):
    resolution = INDEX.resolve(prompt, method)
    return generate_garment(resolution)
