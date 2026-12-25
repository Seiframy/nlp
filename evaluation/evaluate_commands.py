"""Evaluate intents, attributes and final commands on a split of the command dataset."""

import argparse
import hashlib
import json
from pathlib import Path
from time import perf_counter

import numpy as np
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score

from backend.intents import DATASET_PATH, INTENTS, load_commands
from backend.stylist import MIN_CONFIDENCE, VETO_CONFIDENCE, run_command

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ("color", "material", "pattern", "fit")


def labels(cell):
    return [value for value in cell.split("|") if value]


def evaluate_case(row, text=None):
    """Compare one command with its labels. A transcript can replace the original text."""
    start = perf_counter()
    result = run_command(text or row["text"])
    milliseconds = (perf_counter() - start) * 1000
    command = result["command"]
    requested, excluded = command["requested"], command["excluded"]

    status_correct = command["status"] == row["outcome"]
    garment_correct = command["garment"] in labels(row["garment"]) if row["garment"] else None
    # Denim inside "denim jacket" is not labeled as a separately requested material.
    fields = {field: [value.lower() for value in requested[field]] == [value.lower() for value in labels(row[field])]
              for field in FIELDS if row["outcome"] == "apply" and labels(row[field])}
    if row["excluded"]:
        field, value = row["excluded"].split("=")
        fields["excluded"] = value.lower() in [item.lower() for item in excluded[field]]

    return {
        "id": row["id"], "text": text or row["text"], "intent": row["intent"], "outcome": row["outcome"],
        "predicted_intent": command["intent"], "confidence": command["confidence"],
        "predicted_outcome": command["status"], "garment": command["garment"], "reason": command["reason"],
        "status_correct": status_correct, "garment_correct": garment_correct, "fields": fields,
        "success": status_correct and garment_correct is not False and all(fields.values()),
        "latency_ms": round(milliseconds, 3),
    }


def count(values):
    values = list(values)
    return {"correct": sum(values), "total": len(values)}


def summarize(cases):
    expected = [case["intent"] for case in cases]
    predicted = [case["predicted_intent"] for case in cases]
    refusals = [case for case in cases if case["outcome"] != "apply"]
    summary = {
        "cases": len(cases),
        "intent_accuracy": round(accuracy_score(expected, predicted), 4),
        "intent_macro_f1": round(f1_score(expected, predicted, labels=INTENTS, average="macro", zero_division=0), 4),
        "confusion_matrix": {"labels": INTENTS,
                             "rows": confusion_matrix(expected, predicted, labels=INTENTS).tolist()},
        "command_success": count(case["success"] for case in cases),
        "success_by_intent": {intent: count(case["success"] for case in cases if case["intent"] == intent)
                              for intent in INTENTS},
        "garment": count(case["garment_correct"] for case in cases if case["garment_correct"] is not None),
        "fields": {field: count(case["fields"][field] for case in cases if field in case["fields"])
                   for field in (*FIELDS, "excluded")},
        "refusal_kept_garment": count(case["predicted_outcome"] != "apply" for case in refusals),
        "refusal_exact_outcome": count(case["status_correct"] for case in refusals),
        "low_confidence": {},
        "latency_ms_p50": round(float(np.percentile([case["latency_ms"] for case in cases], 50)), 2),
        "latency_ms_p95": round(float(np.percentile([case["latency_ms"] for case in cases], 95)), 2),
    }
    for name, group in [("below_0.6", [c for c in cases if c["confidence"] < 0.6]),
                        ("from_0.6", [c for c in cases if c["confidence"] >= 0.6])]:
        summary["low_confidence"][name] = {
            "intent": count(c["intent"] == c["predicted_intent"] for c in group),
            "command": count(c["success"] for c in group)}
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--split", choices=("train", "validation", "test"), default="validation")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()

    cases = [evaluate_case(row) for row in load_commands(args.split)]
    summary = summarize(cases)
    print(json.dumps(summary, indent=2))
    for case in cases:
        if not case["success"]:
            print("FAILED", case["text"], "->", case["predicted_intent"], case["predicted_outcome"], case["garment"], case["fields"])
    if args.output:
        files = [DATASET_PATH, *(ROOT / "backend" / name for name in
                                 ("intents.py", "stylist.py", "styles.py", "nlp.py", "lexicon.py", "garments.py"))]
        result = {"split": args.split, "min_confidence": MIN_CONFIDENCE, "veto_confidence": VETO_CONFIDENCE,
                  "sha256": {file.name: hashlib.sha256(file.read_bytes()).hexdigest() for file in files},
                  "summary": summary, "cases": cases}
        args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
