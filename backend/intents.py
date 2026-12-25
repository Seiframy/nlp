"""Supervised intent classification with TF-IDF features."""

import csv
import re
from pathlib import Path

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline

from .nlp import parse_prompt
from .styles import find_styles

DATASET_PATH = Path(__file__).with_name("command_dataset.csv")
INTENTS = ("wear", "recommend", "unsupported", "other")


def load_commands(split):
    with DATASET_PATH.open(encoding="utf-8", newline="") as file:
        return [row for row in csv.DictReader(file) if row["split"] == split]


def clean_request(text):
    """In "dress me in blue", dress is a verb rather than the garment."""
    return re.sub(r"\bdress me\b", "put me", text, flags=re.IGNORECASE)


def masked_words(text):
    """Replace recognized phrases with their field, e.g. "blue hoodie" -> <color> <type>.

    The classifier then learns the shape of a request instead of every color and garment.
    """
    parsed = parse_prompt(clean_request(text))
    words = [token["word"] for token in parsed["tokens"]]
    styles = {start: end for start, end, _, _ in find_styles(parsed)}
    result = []
    i = 0
    while i < len(words):
        # Matches at one position are sorted longest first.
        match = next((m for m in parsed["matches"] if m["start_token"] == i), None)
        if match:
            result.append(f"<{match['field']}>")
            i = match["end_token"]
        elif i in styles:
            result.append("<style>")
            i = styles[i]
        else:
            if words[i].isalnum():
                result.append(words[i])
            i += 1
    return result


def intent_features(text):
    """Return word unigrams and bigrams of the masked request."""
    words = masked_words(text)
    return words + [f"{first} {second}" for first, second in zip(words, words[1:])]


def train_classifier():
    rows = load_commands("train")
    model = make_pipeline(
        TfidfVectorizer(analyzer=intent_features),
        LogisticRegression(alpha=1 / 3, class_weight="balanced", max_iter=1000),
    )
    return model.fit([row["text"] for row in rows], [row["intent"] for row in rows])


CLASSIFIER = train_classifier()


def predict_intent(text):
    """Return the most likely intent and its probability."""
    probabilities = CLASSIFIER.predict_proba([text])[0]
    best = probabilities.argmax()
    return str(CLASSIFIER.classes_[best]), float(probabilities[best])


def names_unknown_item(text):
    """Find a never-seen word where an item is named, e.g. "a baseball mitt" or "wear mittens"."""
    vocabulary = CLASSIFIER[0].vocabulary_
    words = masked_words(text)
    return any(before in {"a", "an", "the", "some", "any", "of", "for", "wear", "try"} and word not in vocabulary
               for before, word in zip(words, words[1:]))
