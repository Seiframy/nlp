# Stylist evaluation

## Data and reproduction

The development set contains 75 synthetic prompts authored before tuning. The independent test set contains 96 synthetic prompts, labeled by expected user intent before running the frozen pipeline. There are no exact prompt duplicates across the two sets. This is a modest English-language benchmark of designed scenarios, without real shopper transcripts or independent inter-annotator agreement.

| Held-out group | Count |
|---|---:|
| Explicit template and attributes (six per silhouette) | 48 |
| Descriptive lexical retrieval (two per silhouette) | 16 |
| Negation | 6 |
| Fabric-only fallback | 2 |
| Unsupported | 8 |
| Unknown | 8 |
| Ambiguous | 8 |
| Total | 96 |

There are 72 accepted prompts and 24 expected rejections. Accepted counts by template are 10 tee, 9 hoodie, 8 denim, 10 blouse, 8 bomber, 9 dress, 9 blazer and 9 vest. Descriptive retrieval prompts lack a precise garment alias, with some retaining broad type words or a material cue. Their labels assume the closest silhouette in this eight-template catalog; in real conversations, some users might reasonably want clarification. Prompt labels specify demanded attributes and fit modifiers where clear. They do not separately label every implicit default.

Run from the repository root in the prepared Python virtual environment:

```powershell
.venv/Scripts/python.exe -m evaluation.evaluate
```

After a clean npm install without the former Compromise dependency, the evaluator installs Compromise 14.21.0 in a temporary isolated folder under evaluation and loads source files directly from the historical Git commit. Force this isolated dependency install using:

```powershell
.venv/Scripts/python.exe -m evaluation.evaluate --isolated-legacy
```

This requires Node, npm and the original Git commit to be available. No production dependency changes or branch checkouts are needed. The script removes the temporary evaluation package after the run. It saves configuration hashes, per-case results, metrics and environment details to `evaluation/results.json`.

The legacy stylist is the unmodified source at `fe65d9beb78e27e19c7974d12c60e1bdffdbeebf`. Rules, BoW and TF-IDF share the Python parser and garment generator. BoW and TF-IDF use the fixed catalog descriptor documents and separately calibrated acceptance thresholds. All four methods see the same test prompts.

## Metric definitions

- Exact template accuracy includes correct rejection. The generated silhouette identifies the canonical template.
- Macro-F1 across the eight known labels includes false positives on rejected prompts and false negatives when accepted prompts are rejected. The report also gives nine-label macro-F1 including rejection.
- Descriptive-only accuracy measures the final selection on 16 retrieval prompts. Pre-gate Top-1, Recall@3 and mean reciprocal rank use the ranked compatible candidates with strictly positive cosine scores, excluding zero-evidence ties. A missing relevant template contributes zero. Rules and legacy are unranked.
- Rejection precision is true rejections divided by predicted rejections. Rejection recall is true rejections divided by expected rejections. False-accept rate is the proportion of expected rejections that create a garment.
- Field accuracy measures each specified garment field across all accepted examples where it is labeled, counting an absent garment as incorrect. Fit measurements use the expected template's canonical fit and the documented modifier calculations. Joint correctness requires both the expected template and all specified fields or fit measurements.
- Warm latency measures each local parser and garment-generation call in milliseconds. It excludes HTTP, browser rendering, setup and media processing. Python's rules method shares the index implementation and computes diagnostic rankings even when selection uses only rules. These are single-run observations and include local system variability. The cold measurements are a Python import/index build and a legacy first call, with differing initialization scopes.
