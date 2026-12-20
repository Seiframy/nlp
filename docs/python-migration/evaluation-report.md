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
## Frozen configuration

Both rankers used a minimum cosine score of 0.24 and a minimum margin of 0.08. Development calibration independently tried score values 0.12, 0.18, 0.24, 0.28 and 0.32 against margins 0.02, 0.035, 0.05, 0.08, 0.12 and 0.16 for each representation. Every combination with a score through 0.28 resolved all 75 development templates correctly. Score 0.32 resolved 74/75 for both rankers. The chosen middle score and margin retained 75/75 with stricter acceptance than the initial defaults. Rules resolved 62/75. No held-out predictions were run before these choices were frozen.

The six SHA-256 digests in the results file were independently recalculated after the evaluation and matched their current files (dev/test prompts, NLP, lexicon, garment generator and shared catalog). The source commit and threshold values are stored with the results.

## Measured held-out results

| Method | Correct templates / 96 | Accuracy | Known macro-F1 | All-label macro-F1 | Descriptive / 16 | Joint fields and template / 72 |
|---|---:|---:|---:|---:|---:|---:|
| Legacy JavaScript + Compromise | 62 | 64.6% | 0.746 | 0.705 | 0 | 41 |
| Python rules | 78 | 81.3% | 0.855 | 0.840 | 0 | 56 |
| BoW + cosine | 84 | 87.5% | 0.910 | 0.896 | 6 | 62 |
| TF-IDF + cosine | 84 | 87.5% | 0.912 | 0.898 | 6 | 62 |

On this set, TF-IDF improved final template accuracy by 6.25 percentage points compared with Python rules and 22.9 points over legacy JavaScript. BoW achieved the same final accuracy. TF-IDF had a small macro-F1 advantage of approximately 0.002 over BoW, so the results leave the benefit of IDF weighting uncertain.

### Ranking before the acceptance gate

| Representation and subset | Top-1 | Recall@3 | MRR |
|---|---:|---:|---:|
| BoW, 72 accepted queries | 91.7% | 94.4% | 0.928 |
| TF-IDF, 72 accepted queries | 91.7% | 94.4% | 0.928 |
| BoW, 16 descriptive queries | 75.0% | 87.5% | 0.802 |
| TF-IDF, 16 descriptive queries | 75.0% | 87.5% | 0.802 |

The relevant template ranks first for 12/16 descriptive requests, but the acceptance gate returns the correct template for 6/16. Thresholds and distinctive-word requirements reduce uncertain selections. Both methods also use explicit alias and compatibility rules when resolving queries, so end-to-end results measure the complete hybrid system.

### Rejection

| Method | True rejects / 24 | False rejects / 72 | False accepts / 24 | Precision | Recall | False-accept rate |
|---|---:|---:|---:|---:|---:|---:|
| Legacy | 9 | 15 | 15 | 37.5% | 37.5% | 62.5% |
| Rules | 22 | 15 | 2 | 59.5% | 91.7% | 8.3% |
| BoW | 22 | 10 | 2 | 68.8% | 91.7% | 8.3% |
| TF-IDF | 22 | 10 | 2 | 68.8% | 91.7% | 8.3% |

All three Python methods resolved 8/8 expected ambiguous requests and 8/8 unknown requests as refusals. Unsupported requests were correctly refused in 6/8 cases.

### Specified garment fields

| Field | Legacy | Rules | BoW | TF-IDF |
|---|---:|---:|---:|---:|
| Base color | 43/45 | 45/45 | 45/45 | 45/45 |
| Material | 20/21 | 21/21 | 21/21 | 21/21 |
| Pattern | 18/25 | 25/25 | 25/25 | 25/25 |
| Pattern color | 11/13 | 13/13 | 13/13 | 13/13 |
| Fit measurement | 17/21 | 21/21 | 21/21 | 21/21 |

All Python variants correctly generated the 125 annotated field checks. Sixteen descriptive queries contain no field labels, so perfect field accuracy should be read alongside the lower joint-correctness rate.

### Latency

| Method | Warm p50 (ms) | Warm p95 (ms) |
|---|---:|---:|
| Legacy | 2.287 | 9.584 |
| Rules | 1.546 | 3.274 |
| BoW | 1.320 | 2.884 |
| TF-IDF | 2.914 | 6.567 |

Measured in Windows 11 build 26300, Python 3.14.3, NumPy 2.5.5, scikit-learn 1.10.0, NLTK 3.10.4, Node v22.14.0 and Compromise 14.21.0. Python's import and index initialization took 1393.3 ms, after loading NumPy and scikit-learn's metrics module. The first legacy call took 735.2 ms and included Compromise loading. The relative timings can change with the execution order and machine load. These measurements do not establish HTTP or browser performance.

## Error analysis

All 12 TF-IDF template errors are listed below. The expected label reflects the intended silhouette under the benchmark; several descriptions could reasonably justify additional clarification.

| ID | Prompt | Expected | Observed |
|---|---|---|---|
| test-049 | A casual crewneck with sleeves ending above the elbow | Tee | Clarification |
| test-050 | Round neckline and half sleeves, for warm weather | Tee | Clarification |
| test-052 | An over-the-head garment with a hood attached | Hoodie | Clarification |
| test-053 | Western-style outerwear with metal buttons and chest flaps | Denim jacket | Clarification |
| test-054 | Rigid jean outer layer with button closure | Denim jacket | Clarification |
| test-055 | A feminine collared button-front garment | Blouse | Clarification |
| test-056 | A fluid, draped button-front piece for the office | Blouse | Clarification |
| test-057 | A letterman style outer layer with elastic waistband | Bomber | Clarification |
| test-059 | A single garment reaching from shoulders to calves | Dress | Unknown |
| test-064 | An outer layer with open armholes and cargo pockets | Vest | Clarification |
| test-077 | A silk necktie | Reject | Silk blouse |
| test-078 | A fleece beanie | Reject | Tee |

The last two errors expose missing unsupported-item coverage before the material-only fallback. Both appeared in all Python variants. The remaining ten TF-IDF failures are sparse lexical evidence or ambiguity in descriptions. For example, the shoulders-to-calves description has insufficient matching words to identify a dress. Other descriptions rank a relevant template but fail the acceptance gate. BoW recovered test-050 and missed test-058 (a flight-inspired zip-up with elastic waist), while TF-IDF missed test-050 and recovered test-058. This produced identical accuracy with different predictions.

The legacy comparison also reveals concrete parsing errors. It treated dark green and green as overlapping colors in test-006, substituted silk for explicitly requested cotton after negation in test-069, and applied an excluded striped pattern in test-072. These errors were corrected by all Python variants. The complete set of correct and incorrect predictions, field values, query rankings and confusion matrices is in the results JSON.

The small synthetic benchmark covers a closed eight-type catalog and a finite attribute vocabulary. Prompt descriptions and rejection labels were authored by one evaluator. The results do not establish performance on arbitrary clothing language, multilingual input, or real shoppers. Further development could expand unsupported-item coverage and evaluate a broader set of descriptive prompts, using a fresh test partition for any changes made after seeing these results.

## Regression and integration verification

The following commands were rerun after the backend freeze:

- `.venv/Scripts/python.exe -m pytest backend/test_stylist.py -q` passed 32 tests in 5.63 seconds. Starlette reported one httpx TestClient deprecation warning.
- `node tests/clothSimulation.test.mjs` passed cloth simulation, pose rig and four-view avatar tests, covering all eight garments.
- `node tests/garmentStylist.test.mjs` passed the stylist service-adapter tests.

The live `npm.cmd run test:integration` suite passed through Vite and the actual Uvicorn service. Real camera and projector hardware were unavailable for physical verification. Browser automation could not access the minimized native browser windows in this environment.
