# Stylist commands (Issues #7-#12)

Status: implemented, awaiting project-lead review. Closing criteria that need a person are listed at the end.

```
audio -> Whisper transcript -> intent + attributes -> validated command -> garment -> existing virtual fit
typed text ----------------------^
```

## Command schema (#7)

`POST /api/stylist` keeps `garment` and `reply` and adds `command` (`backend/stylist.py`).

| Field | Values |
|---|---|
| intent | wear, recommend, unsupported, other |
| confidence | Classifier probability of that intent |
| status | apply, clarify, unsupported. Only `apply` returns a garment |
| reason | Why a request was refused |
| garment | One of the eight template IDs |
| requested / excluded | garment, color, material, pattern, fit, style |

| Request | Intent | Status |
|---|---|---|
| White tee with navy dots | wear | apply |
| Give me something formal | recommend | apply (blazer) |
| Red or blue hoodie | wear | clarify |
| Black pants, Hoodie and jeans | unsupported | unsupported |
| What is my real clothing size? | unsupported | unsupported |
| How much does this hoodie cost? | other | clarify |

## Dataset (#8)

[command_dataset.csv](../backend/command_dataset.csv) has 326 rows: the 20 confirmed speech scripts and 306 generated text requests. The generated requests and labels were written by an AI assistant and have not been checked by a second person.

| Split | wear | recommend | unsupported | other | Total |
|---|---:|---:|---:|---:|---:|
| train | 87 | 55 | 43 | 38 | 223 |
| validation | 12 | 10 | 10 | 8 | 40 |
| test | 25 | 13 | 15 | 10 | 63 |

Each `family` is one phrasing and belongs to one split. Tests check for shared families and duplicate text. The speech scripts already influenced Whisper selection, so they stay in training.

## Intent classifier (#9)

Recognized phrases are replaced by their field, then words and word pairs become TF-IDF features for logistic regression:

`Show me a sky blue denim jacket` -> `show me a <color> <type>` -> `show`, `me`, ..., `<color> <type>`

BoW and TF-IDF come from the coursework. Logistic regression is an extension. `python -m evaluation.select_intent_model` compares raw/masked words, BoW/TF-IDF, a majority baseline, Naive Bayes and logistic regression on validation data. Masked words were consistently better than raw words. Differences among the best masked models are one or two of 40 examples, so TF-IDF over BoW is not a proven gain. The final strength (C=3) and thresholds (0.4 to act, 0.5 to refuse a named garment) were chosen on complete validation commands and the 75 earlier development prompts.

## Held-out results (#9, #10)

There were two test rounds. Round 1 showed unlisted items such as "baseball cap" becoming a default tee. Its 64 rows were then moved to training, 63 new rows were written and frozen, and the fixes were made. Round 2 was run once, with no changes afterwards.

| Metric | Round 1 | Round 2 (final) |
|---|---:|---:|
| Intent accuracy | 75.0% (48/64) | 85.7% (54/63) |
| Intent macro-F1 | 0.691 | 0.830 |
| Complete command correct | 51/64 | 51/63 |
| Garment correct, where labeled | 26/26 | 25/25 |
| Color / material / pattern / fit | 18/18, 3/3, 5/5, 2/2 | 17/18, 2/2, 4/4, 2/2 |
| Exclusions | 4/5 | 4/5 |
| Refusals that kept the current garment | 24/30 | 29/31 |

The rounds use different requests, so their difference is only indicative. Below 0.6 confidence the final intent was right for 22/29, above it for 32/34. Confusion matrix, thresholds, file hashes and every case are in [command_results.json](../evaluation/command_results.json); round 1 is in [command_results_round1.json](../evaluation/command_results_round1.json).

Known errors, left unfixed to keep the test independent:

- "Not sure if I want a teal or an orange tee" applies a plain tee. "Not" is read as excluding both colors, so no choice is left to ask about.
- "Good evening everyone" is read as evening wear and recommends a dress.
- "A brown vest rather than black" treats black as a second color.
- "Let me wear a kimono" is refused, but as unclear instead of unsupported.
- "I trust your taste" asks for clarification instead of recommending.

Scoped parser changes: "not in blue" now excludes blue, and necktie, beanie, cap, pyjamas and watch are unsupported items. On the earlier 96-prompt benchmark the parser moved from 84 to 86 correct. `evaluation/results.json` and the evaluation report still describe the earlier frozen version, so their hashes for `nlp.py` and `lexicon.py` no longer match.

## Recommendation rules (#11)

Garments that are excluded, or listed for an excluded style, are removed. The rest are scored:

1. 3, 2 or 1 points for position in each requested style list (`backend/styles.py`).
2. 1 point if the garment normally uses the requested material.
3. 1 point if it normally comes in the requested color.
4. Ties follow catalog order, so "choose something for me" always gives the tee.

The reply states the reason, for example "I chose the blazer because it suits a formal look." The style lists are design choices for the project lead to review.

## Voice integration (#12)

The transcript is shown and sent through the same path as typed text. Refused requests keep the current garment. If two requests overlap, only the newest is applied.

Checked in headless Chrome with a simulated microphone and **stubbed transcripts**: a voice command in camera mode (synthetic camera feed), voice commands in Demo mode, unsupported, ambiguous and over-long requests, typed text and manual selection. No real speech was transcribed in these checks.

Measure real recordings on the laptop that has the audio and model:

```powershell
.venv\Scripts\python.exe -m evaluation.evaluate_voice '<private-evaluation-folder>' --output voice-results.json
```

It reports command success, wrong garments applied and total latency. These are development recordings, not held-out evidence.

## Reproduce

```powershell
.venv\Scripts\python.exe -m pytest backend
.venv\Scripts\python.exe -m evaluation.select_intent_model
.venv\Scripts\python.exe -m evaluation.evaluate_commands --split test
```

## Needs a person

- #7: approve the schema and examples.
- #8: review the labels.
- #11: review the style lists.
- #12: run the voice evaluation, then try real voice with a physical webcam and approve V1.
- #5 and #6: record the independent held-out speakers.
