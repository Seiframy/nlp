"""Measure audio -> transcript -> command on local recordings.

The recordings stay private. Pass the folder that holds the audio_path files of
docs/speech-dataset/development-manifest.csv. Needs the speech requirements and model.
"""

import argparse
import csv
import json
from pathlib import Path
from time import perf_counter

import numpy as np

from backend.intents import load_commands
from backend.speech import SpeechError, prepare_model, transcribe_audio
from evaluation.evaluate_commands import count, evaluate_case

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "docs/speech-dataset/development-manifest.csv"


def evaluate_recordings(audio_root, manifest=MANIFEST):
    # The command labels of the 20 recordings are stored under their recording ID.
    labels = {row["id"].removeprefix("train-"): row for row in load_commands("train")
              if row["source"] == "speech_reference"}
    with Path(manifest).open(encoding="utf-8-sig", newline="") as file:
        recordings = list(csv.DictReader(file))

    cases = []
    for recording in recordings:
        payload = (Path(audio_root) / recording["audio_path"]).read_bytes()
        start = perf_counter()
        try:
            text = transcribe_audio(payload)["text"]
        except SpeechError as error:
            cases.append({"id": recording["recording_id"], "text": "", "success": False,
                          "wrong_garment": False, "error": str(error)})
            continue
        case = evaluate_case(labels[recording["recording_id"]], text)
        case["id"] = recording["recording_id"]
        case["reference"] = recording["reference_transcript"]
        case["wrong_garment"] = case["predicted_outcome"] == "apply" and not case["garment_correct"]
        case["total_ms"] = round((perf_counter() - start) * 1000, 1)
        cases.append(case)
    return cases


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio_root", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()

    prepare_model()
    cases = evaluate_recordings(args.audio_root)
    times = [case["total_ms"] for case in cases if "total_ms" in case]
    summary = {
        "note": "Development recordings; not an independent held-out result.",
        "command_success": count(case["success"] for case in cases),
        "wrong_garment_applied": sum(case["wrong_garment"] for case in cases),
        "total_ms_p50": round(float(np.percentile(times, 50)), 1) if times else None,
        "total_ms_p95": round(float(np.percentile(times, 95)), 1) if times else None,
    }
    print(json.dumps(summary, indent=2))
    for case in cases:
        if not case["success"]:
            print("FAILED", case["id"], case.get("reference"), "->", case["text"] or case["error"])
    if args.output:
        args.output.write_text(json.dumps({"summary": summary, "cases": cases}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
