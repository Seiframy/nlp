"""Token spans, phrase parsing, and count / TF-IDF garment retrieval."""

import json
import re
from pathlib import Path

from nltk.tokenize import WordPunctTokenizer, wordpunct_tokenize
from sklearn.feature_extraction.text import CountVectorizer, TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from .lexicon import (
    BROAD_TYPES, COLORS, DESCRIPTORS, FABRICS, FITS, PATTERNS, TYPE_ALIASES,
    TYPE_LABELS, UNSUPPORTED_MODIFIERS, UNSUPPORTED_TYPES, WORD_FORMS,
)

CATALOG_PATH = Path(__file__).resolve().parents[1] / "src/clothes/garmentCatalog.json"
with CATALOG_PATH.open(encoding="utf-8") as file:
    CATALOG = json.load(file)["GARMENT_CATALOG"]

TEMPLATE_IDS = [item["id"] for item in CATALOG]
TEMPLATES = {item["id"]: item for item in CATALOG}

# Calibrated on the 75 development prompts before held-out testing.
THRESHOLDS = {"tfidf": (0.24, 0.08), "bow": (0.24, 0.08)}


def tokenize(text):
    """Return normalized words and original character positions."""
    raw = list(WordPunctTokenizer().span_tokenize(text))
    tokens = []
    for start, end in raw:
        word = text[start:end].lower()
        if word in {"-", "–", "—"} and start and end < len(text):
            if text[start - 1].isalnum() and text[end].isalnum():
                continue
        for part in WORD_FORMS.get(word, word).split():
            tokens.append({"word": part, "start": start, "end": end})
    # NLTK splits contracted negatives into three tokens. Preserve their full span.
    normalized = []
    i = 0
    while i < len(tokens):
        words = [token["word"] for token in tokens[i:i + 3]]
        if len(words) == 3 and words[0] in {"don", "doesn", "didn", "isn", "aren", "wasn", "weren", "can", "won", "wouldn", "couldn"} and words[1:] in (["'", "t"], ["’", "t"]):
            normalized.append({"word": "not", "start": tokens[i]["start"], "end": tokens[i + 2]["end"]})
            i += 3
        else:
            normalized.append(tokens[i])
            i += 1
    return normalized


def features(text):
    """Build word unigrams and bigrams without crossing phrase boundaries."""
    result = []
    previous = None
    for token in tokenize(text):
        word = token["word"]
        if not word.isalnum():
            previous = None
            continue
        # The article can form the meaningful bigram "a line", but on its own
        # it is not garment evidence.
        if word != "a":
            result.append(word)
        if previous is not None:
            result.append(f"{previous} {word}")
        previous = word
    return result


def build_phrase_tables():
    tables = {"type": {}, "color": {}, "material": {}, "pattern": {}, "fit": {},
              "unsupported_type": {}, "unsupported_modifier": {}}
    for template_id, aliases in TYPE_ALIASES.items():
        for phrase in aliases.split("|"):
            tables["type"][tuple(phrase.split())] = (TYPE_LABELS[template_id], template_id)
    for field, entries in [("color", COLORS), ("material", FABRICS), ("pattern", PATTERNS), ("fit", FITS)]:
        for aliases, value in entries.items():
            for phrase in aliases.split("|"):
                tables[field][tuple(phrase.split())] = value
    for field, words in [("unsupported_type", UNSUPPORTED_TYPES), ("unsupported_modifier", UNSUPPORTED_MODIFIERS)]:
        for phrase in words:
            tables[field][tuple(phrase.split())] = (phrase, phrase)
    return tables


PHRASES = build_phrase_tables()


def find_matches(prompt, tokens):
    words = [token["word"] for token in tokens]
    matches = []
    for field, phrases in PHRASES.items():
        longest = sorted(phrases, key=len, reverse=True)
        i = 0
        while i < len(words):
            for phrase in longest:
                end = i + len(phrase)
                if tuple(words[i:end]) == phrase:
                    label, value = phrases[phrase]
                    matches.append({"field": field, "label": label, "value": value,
                                    "phrase": " ".join(phrase), "start_token": i, "end_token": end,
                                    "start": tokens[i]["start"], "end": tokens[end - 1]["end"]})
                    i = end
                    break
            else:
                i += 1

    # A valid hexadecimal color is kept as a complete span before feature extraction.
    for match in re.finditer(r"#[0-9a-fA-F]{6}(?![\w-])", prompt):
        indices = [i for i, token in enumerate(tokens)
                   if token["start"] < match.end() and token["end"] > match.start()]
        if indices:
            matches.append({"field": "hex", "label": "Custom", "value": match.group().lower(),
                            "phrase": match.group().lower(), "start_token": indices[0],
                            "end_token": indices[-1] + 1, "start": match.start(), "end": match.end()})

    return sorted(matches, key=lambda m: (m["start_token"], -(m["end_token"] - m["start_token"])))


def parse_prompt(prompt):
    raw_tokens = wordpunct_tokenize(prompt.lower())
    tokens = tokenize(prompt)
    words = [token["word"] for token in tokens]
    matches = find_matches(prompt, tokens)
    by_start = {}
    for match in matches:
        by_start.setdefault(match["start_token"], []).append(match)

    negative = False
    last_field = None
    joined = False
    negated_tokens = set()
    for i, word in enumerate(words):
        if word in {"not", "no", "without", "except", "avoid", "never", "neither"}:
            negative = True
            last_field = None
            joined = False
            negated_tokens.add(i)
        elif word in {"with", "in"} and i and i - 1 in negated_tokens and words[i - 1] in {"not", "never"}:
            pass  # "not in blue" still excludes blue.
        elif word in {"but", "instead", "rather", "however", "with", "in"} or any(p in word for p in ",.!?;"):
            negative = False
            last_field = None
            joined = False
        elif word in {"and", "or", "nor"}:
            joined = True

        current = by_start.get(i, [])
        if current:
            field = current[0]["field"]
            # "no stripes hoodie" negates stripes; "no stripes and dots" negates both.
            if negative and last_field and field != last_field and not joined:
                # A fabric inside a recognized garment type has that type's scope.
                inside = any(m.get("negated") and m["start_token"] < i < m["end_token"] for m in matches)
                if not inside:
                    negative = False
            for match in current:
                match["negated"] = negative
                if negative:
                    negated_tokens.update(range(match["start_token"], match["end_token"]))
            last_field = field
            joined = False
        if negative:
            negated_tokens.add(i)

    positive = {field: [] for field in (*PHRASES, "hex")}
    excluded = {field: [] for field in positive}
    for match in matches:
        field = match["field"]
        values = excluded if match["negated"] else positive
        if match["value"] not in values[field]:
            values[field].append(match["value"])

    # Mask the attributes and negatives while keeping recognized type phrases.
    positive_type_tokens = set()
    masked = set(negated_tokens)
    for match in matches:
        indices = range(match["start_token"], match["end_token"])
        if match["field"] == "type" and not match["negated"]:
            positive_type_tokens.update(indices)
        elif match["field"] != "type":
            masked.update(indices)
    masked = masked - positive_type_tokens
    # Keep word positions apart when a masked attribute appears between them.
    query = " ".join("|" if i in masked else word for i, word in enumerate(words))

    reason = None
    if positive["unsupported_type"]:
        reason = "unsupported_type"
    elif positive["unsupported_modifier"]:
        reason = "unsupported_modifier"
    elif len(re.findall(r"#", prompt)) != len([m for m in matches if m["field"] == "hex"]):
        reason = "invalid_hex"
    elif any(set(positive[field]) & set(excluded[field]) for field in positive):
        reason = "conflicting_attributes"
    elif set(positive["color"] + positive["hex"]) & set(excluded["color"] + excluded["hex"]):
        reason = "conflicting_attributes"
    elif "plain" in excluded["pattern"] and not positive["pattern"]:
        reason = "conflicting_attributes"
    elif any(len(positive[field]) > 1 for field in ("type", "material", "pattern", "hex")):
        reason = "conflicting_attributes"
    elif len(positive["color"]) > 2 or {"cropped", "longline"} <= set(positive["fit"]):
        reason = "conflicting_attributes"
    elif any(words[i:i + 2] in (["not", "only"], ["not", "just"]) for i in range(len(words))):
        reason = "conflicting_attributes"

    for i, word in enumerate(words):
        if word == "or":
            before = any(not m["negated"] and m["end_token"] <= i for m in matches)
            after = any(not m["negated"] and m["start_token"] > i for m in matches)
            if before and after:
                reason = reason or "conflicting_attributes"

    return {"raw_tokens": raw_tokens, "tokens": tokens, "matches": matches,
            "positive": positive, "excluded": excluded, "query": query, "reason": reason}


def descriptor_documents():
    docs = []
    for template_id in TEMPLATE_IDS:
        phrases = TYPE_ALIASES[template_id].split("|") + DESCRIPTORS[template_id].split("|")
        phrases.insert(0, TYPE_LABELS[template_id].lower().replace("-", " "))
        docs.append(" | ".join(dict.fromkeys(phrases)))
    return docs


class GarmentIndex:
    """Fit the two representations on the same fixed catalog documents."""

    def __init__(self):
        self.docs = descriptor_documents()
        self.count_vectorizer = CountVectorizer(analyzer=features)
        self.tfidf_vectorizer = TfidfVectorizer(analyzer=features)
        self.bow = self.count_vectorizer.fit_transform(self.docs)
        self.tfidf = self.tfidf_vectorizer.fit_transform(self.docs)
        self.document_features = [set(features(doc)) for doc in self.docs]
        self.feature_templates = {}
        for template_id, words in zip(TEMPLATE_IDS, self.document_features):
            for word in words:
                self.feature_templates.setdefault(word, set()).add(template_id)

    def scores(self, query, method="tfidf"):
        if method == "bow":
            vectorizer = self.count_vectorizer
            matrix = self.bow
        else:
            vectorizer = self.tfidf_vectorizer
            matrix = self.tfidf
        q = vectorizer.transform([query])
        scores = cosine_similarity(q, matrix)[0]
        ranking = sorted(zip(TEMPLATE_IDS, scores), key=lambda item: -item[1])
        return [{"template_id": template_id, "score": float(score)} for template_id, score in ranking]

    def resolve(self, prompt, method="tfidf", min_score=None, min_margin=None):
        if method not in {"rules", "bow", "tfidf"}:
            raise ValueError(f"Unknown retrieval method: {method}")
        parsed = parse_prompt(prompt)
        positive = parsed["positive"]
        excluded = parsed["excluded"]
        ranking = self.scores(parsed["query"], "bow" if method == "bow" else "tfidf")
        compatible = [row for row in ranking if row["template_id"] not in excluded["type"]]
        type_matches = [m for m in parsed["matches"] if m["field"] == "type" and not m["negated"]]
        precise = [m for m in type_matches if m["phrase"] not in BROAD_TYPES]
        if len(positive["type"]) == 1 and precise:
            compatible = [row for row in compatible if row["template_id"] == precise[0]["value"]]

        query_features = set(features(parsed["query"]))
        broad = set(BROAD_TYPES) | {"sleeve", "long", "short", "coat", "jacket", "top", "shirt",
                                    "layer", "wear", "casual", "formal", "front", "structured", "piece"}
        matched = query_features & self.feature_templates.keys()
        distinctive = {feature for feature in matched - broad if len(self.feature_templates[feature]) == 1}
        result = {**parsed, "ranking": ranking, "compatible_ranking": compatible,
                  "matched_features": sorted(matched), "distinctive_features": sorted(distinctive),
                  "template_id": None, "selection": None}
        if parsed["reason"]:
            return result

        if precise:
            result.update(template_id=precise[0]["value"], selection="alias")
            return result

        if method != "rules" and distinctive and compatible:
            best = compatible[0]
            # Two unique phrases for different silhouettes are conflicting evidence.
            phrase_templates = set()
            for feature in distinctive:
                if " " in feature:
                    phrase_templates.update(self.feature_templates[feature])
            if len(phrase_templates) > 1:
                result["reason"] = "ambiguous_type"
                return result
            runner_up = compatible[1]["score"] if len(compatible) > 1 else 0.0
            score, margin = THRESHOLDS[method]
            score = score if min_score is None else min_score
            margin = margin if min_margin is None else min_margin
            # Require a distinctive phrase or a distinctive term with another shape cue.
            best_features = distinctive & self.document_features[TEMPLATE_IDS.index(best["template_id"])]
            evidence = bool(best_features) and (any(" " in feature for feature in best_features) or len(matched) >= 2)
            if evidence and best["score"] >= score and best["score"] - runner_up >= margin:
                result.update(template_id=best["template_id"], selection=method)
                return result
            result["reason"] = "ambiguous_type"
            return result

        if type_matches:
            result.update(template_id=type_matches[0]["value"], selection="broad_alias")
        elif matched:
            result["reason"] = "ambiguous_type"
        elif positive["material"]:
            template_id = "silk-blouse" if positive["material"][0] == "silk" else "cyber-tee"
            if template_id in excluded["type"]:
                result["reason"] = "excluded_template"
            else:
                result.update(template_id=template_id, selection="fabric_fallback")
        else:
            result["reason"] = "unknown_type"
        return result


INDEX = GarmentIndex()
