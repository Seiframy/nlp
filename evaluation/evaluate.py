"""Compare the frozen stylist with the source branch on independent labeled prompts."""

import argparse
import hashlib
import json
from importlib.metadata import version
import platform
import subprocess
import tempfile
from pathlib import Path
from time import perf_counter

import numpy as np
from sklearn.metrics import confusion_matrix, f1_score


ROOT = Path(__file__).resolve().parents[1]
TEST_PATH = ROOT / "evaluation/test_prompts.json"
SOURCE_REF = "fe65d9beb78e27e19c7974d12c60e1bdffdbeebf"
METHODS = ("legacy", "rules", "bow", "tfidf")


def load_prompts(path=TEST_PATH):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def legacy_results(prompts, isolated_install=False):
    # Keep historical sources in an isolated ES module package. When available,
    # Node resolves the already installed historical dependency in the parent.
    with tempfile.TemporaryDirectory(prefix="legacy-eval-", dir=ROOT / "evaluation") as folder:
        folder = Path(folder)
        (folder / "package.json").write_text('{"type":"module"}', encoding="utf-8")
        for name in ("garmentStylist.js", "garmentCatalog.js"):
            source = subprocess.check_output(
                ["git", "-c", f"safe.directory={ROOT.as_posix()}", "show",
                 f"{SOURCE_REF}:src/clothes/{name}"], cwd=ROOT
            )
            (folder / name).write_bytes(source)
        if isolated_install or not (ROOT / "node_modules/compromise").exists():
            npm = "npm.cmd" if platform.system() == "Windows" else "npm"
            subprocess.run([npm, "install", "--prefix", str(folder), "--ignore-scripts",
                            "--no-audit", "--no-fund", "compromise@14.21.0"], check=True)
        runner = """
import { createGarmentFromPrompt } from './garmentStylist.js';
import { GARMENT_CATALOG } from './garmentCatalog.js';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
const require = createRequire(import.meta.url);
const manifest = resolve(dirname(require.resolve('compromise')), '../../package.json');
const version = JSON.parse(readFileSync(manifest, 'utf8')).version;
if (version !== '14.21.0') throw Error('Expected Compromise 14.21.0');
const cases = JSON.parse(readFileSync(0, 'utf8'));
const coldStart = performance.now();
await createGarmentFromPrompt('a tee', GARMENT_CATALOG);
const cold = performance.now() - coldStart;
const results = [];
for (const row of cases) {
  const start = performance.now();
  const result = await createGarmentFromPrompt(row.prompt, GARMENT_CATALOG);
  results.push({ garment: result.garment, ms: performance.now() - start });
}
console.log(JSON.stringify({ version, cold, results }));
"""
        (folder / "runner.mjs").write_text(runner, encoding="utf-8")
        output = subprocess.run(["node", str(folder / "runner.mjs")], input=json.dumps(prompts),
                                encoding="utf-8", capture_output=True, check=True)
        return json.loads(output.stdout)


def field_value(garment, path):
    if garment is None:
        return None
    value = garment
    for key in path.split("."):
        value = value.get(key)
    return value


def expected_fields(row, templates):
    fields = row["expected_fields"].copy()
    fit = row["fit_modifiers"]
    if row["expected_template"] is None:
        return fields
    base = templates[row["expected_template"]]["fit"]
    if "oversized" in fit:
        fields["fit.shoulderScale"] = min(base["shoulderScale"] + 0.1, 1.4)
    if "cropped" in fit:
        fields["fit.torsoLength"] = max(base["torsoLength"] - 0.16, 0.86)
    if "longline" in fit:
        fields["fit.torsoLength"] = min(base["torsoLength"] + 0.14, 1.35)
    return fields


def case_result(row, garment, ms, templates, ranking=None, reason=None, selection=None):
    silhouette_ids = {template["silhouette"]: name for name, template in templates.items()}
    prediction = silhouette_ids[garment["silhouette"]] if garment else None
    expected = row["expected_template"]
    fields = expected_fields(row, templates)
    checks = {}
    for path, value in fields.items():
        actual = field_value(garment, path)
        checks[path] = {"expected": value, "actual": actual,
                        "correct": garment is not None and actual == value}
    ranks = [item["template_id"] for item in ranking or [] if item["score"] > 0]
    rank = ranks.index(expected) + 1 if expected in ranks else None
    return {**row, "prediction": prediction, "template_correct": prediction == expected,
            "fields": checks, "joint_correct": prediction == expected and all(
                check["correct"] for check in checks.values()),
            "rank": rank, "ranking": ranking, "reason": reason,
            "selection": selection, "latency_ms": ms}


def rank_metrics(cases):
    return {
        "n": len(cases),
        "top1": np.mean([row["rank"] == 1 for row in cases]).item(),
        "recall_at_3": np.mean([row["rank"] is not None and row["rank"] <= 3 for row in cases]).item(),
        "mrr": np.mean([1 / row["rank"] if row["rank"] else 0 for row in cases]).item(),
    }


def summarize(cases, template_ids, has_ranking):
    known = [row for row in cases if row["expected_template"] is not None]
    rejected = [row for row in cases if row["expected_template"] is None]
    retrieval = [row for row in known if row["group"] == "retrieval"]
    true_reject = sum(row["prediction"] is None for row in rejected)
    false_reject = sum(row["prediction"] is None for row in known)
    labels = template_ids + ["reject"]
    y = [row["expected_template"] or "reject" for row in cases]
    predicted = [row["prediction"] or "reject" for row in cases]
    field_checks = {}
    for row in known:
        for path, check in row["fields"].items():
            group = "fit" if path.startswith("fit.") else path
            field_checks.setdefault(group, []).append(check["correct"])
    latencies = [row["latency_ms"] for row in cases]
    groups = sorted({row["group"] for row in cases})
    by_group = {}
    for group in groups:
        subset = [row for row in cases if row["group"] == group]
        by_group[group] = {"n": len(subset), "correct": sum(row["template_correct"] for row in subset)}
    return {
        "n": len(cases),
        "groups": by_group,
        "accuracy": np.mean([row["template_correct"] for row in cases]).item(),
        "macro_f1_known": f1_score(y, predicted, labels=template_ids, average="macro", zero_division=0),
        "macro_f1_all": f1_score(y, predicted, labels=labels, average="macro", zero_division=0),
        "retrieval_only_accuracy": np.mean([row["template_correct"] for row in retrieval]).item(),
        "ranking_known": rank_metrics(known) if has_ranking else None,
        "ranking_retrieval": rank_metrics(retrieval) if has_ranking else None,
        "reject": {"true_reject": true_reject, "false_reject": false_reject,
                   "false_accept": len(rejected) - true_reject,
                   "precision": true_reject / (true_reject + false_reject) if true_reject + false_reject else 0,
                   "recall": true_reject / len(rejected),
                   "false_accept_rate": (len(rejected) - true_reject) / len(rejected)},
        "field_accuracy": {path: {"correct": sum(checks), "n": len(checks),
                                  "accuracy": sum(checks) / len(checks)}
                           for path, checks in field_checks.items()},
        "joint_correct": np.mean([row["joint_correct"] for row in known]).item(),
        "latency_ms": {"p50": np.percentile(latencies, 50).item(),
                       "p95": np.percentile(latencies, 95).item()},
        "labels": labels,
        "confusion_matrix": confusion_matrix(y, predicted, labels=labels).tolist(),
    }


def evaluate(isolated_install=False, path=TEST_PATH):
    cold_start = perf_counter()
    from backend.nlp import INDEX, TEMPLATES, THRESHOLDS
    from backend.garments import generate_garment
    cold_ms = (perf_counter() - cold_start) * 1000
    prompts = load_prompts(path)
    legacy = legacy_results(prompts, isolated_install)
    all_cases = {"legacy": [case_result(row, result["garment"], result["ms"], TEMPLATES)
                            for row, result in zip(prompts, legacy["results"])]}
    for method in METHODS[1:]:
        all_cases[method] = []
        generate_garment(INDEX.resolve("a tee", method))
        for row in prompts:
            start = perf_counter()
            resolved = INDEX.resolve(row["prompt"], method)
            result = generate_garment(resolved)
            ms = (perf_counter() - start) * 1000
            ranking = resolved["compatible_ranking"] if method != "rules" else None
            case = case_result(row, result["garment"], ms, TEMPLATES, ranking,
                               resolved["reason"], resolved["selection"])
            all_cases[method].append(case)
    summaries = {method: summarize(cases, list(TEMPLATES), method in ("bow", "tfidf"))
                 for method, cases in all_cases.items()}
    frozen_files = [Path(path).resolve(), ROOT / "evaluation/dev_prompts.json",
                    ROOT / "backend/nlp.py", ROOT / "backend/lexicon.py",
                    ROOT / "backend/garments.py", ROOT / "src/clothes/garmentCatalog.json"]
    return {"summary": summaries, "cases": all_cases,
            "configuration": {"thresholds": THRESHOLDS, "legacy_ref": SOURCE_REF,
                              "sha256": {str(file.relative_to(ROOT)): hashlib.sha256(file.read_bytes()).hexdigest()
                                         for file in frozen_files}},
            "environment": {"python": platform.python_version(), "platform": platform.platform(),
                            "node": subprocess.check_output(["node", "--version"], text=True).strip(),
                            "compromise": legacy["version"],
                            "numpy": version("numpy"), "scikit-learn": version("scikit-learn"),
                            "nltk": version("nltk"),
                            "python_import_and_index_ms": cold_ms, "legacy_first_call_ms": legacy["cold"]}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--isolated-legacy", action="store_true",
                        help="Install pinned legacy Compromise in a temporary directory.")
    parser.add_argument("--output", type=Path, default=ROOT / "evaluation/results.json")
    args = parser.parse_args()
    result = evaluate(args.isolated_legacy)
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    for method, summary in result["summary"].items():
        print(f"{method:8} accuracy={summary['accuracy']:.3f} "
              f"known F1={summary['macro_f1_known']:.3f} "
              f"retrieval accuracy={summary['retrieval_only_accuracy']:.3f}")
    print(f"Saved {args.output}")


if __name__ == "__main__":
    main()
