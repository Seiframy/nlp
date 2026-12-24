# Local speech recognition evaluation (Issue #6)

## V1 decision

Use pretrained **base.en, CPU INT8, two threads, beam size 1, English**. It offers better development-script agreement than tiny.en, with acceptable measured latency and no reported lag or freezing in the two-thread physical-webcam trial. Fine-tuning is deferred pending independent held-out evidence.

Hardware: Intel Core i7-1355U (10 cores, 12 logical processors), 16 GB RAM, Intel Iris Xe; no CUDA GPU. Software: Python 3.14.3, Faster-Whisper 1.2.1, CTranslate2 4.9.4 and PyAV 18.1.1.

## 1. Development-data comparison

The [speech dataset](speech-dataset/README.md) contains 20 M4A/AAC, 48 kHz stereo recordings from four consenting participants (S01-S04), covering all eight garment types. They influenced model selection and therefore remain development data. The project lead independently confirmed chronological assignments and heard the participants read the original scripts, confirming matching wording. No separate per-clip transcript audit was conducted. Clip-to-speaker mapping, accent, noise and volume labels remain unknown. The original ASR-assisted exploratory assignments were subsequently replaced by the independently confirmed order; the saved predictions were rescored by file identity and the scores were unchanged.

Both models processed the same 20 clips with CPU INT8, four threads, beam size 1 and English. WER is corpus word edit distance divided by total script words; garment and attribute agreement uses a fixed phrase vocabulary against requested labels. Unspecified attributes are excluded. Multiple requested colors must match. Floral is scored as a spoken descriptor outside the existing stylist patterns. Latency includes decode and complete transcription; model loading is excluded.

| Metric | tiny.en | base.en |
|---|---:|---:|
| Intended-script WER | 30.83% (41/133) | 18.80% (25/133) |
| Garment agreement | 60% (12/20) | 65% (13/20) |
| Color agreement | 68.75% (11/16) | 75% (12/16) |
| Material agreement | 40% (2/5) | 20% (1/5) |
| Pattern agreement | 25% (1/4) | 50% (2/4) |
| Fit agreement | 60% (3/5) | 60% (3/5) |
| Median latency | 0.614 s | 1.264 s |
| P95 latency (nearest rank) | 0.744 s | 1.400 s |

Base.en has lower script-relative WER by 12.03 percentage points and higher garment, color and pattern agreement. Tiny.en is faster and has higher material agreement. The sample is small, was used for model selection, and does not establish independent held-out accuracy or accent/noise effects. Agreement measures ASR text, not the end-to-end garment stylist.

Selected saved transcription examples:

| Intended request | tiny.en output | base.en output |
|---|---|---|
| Show me a blue hoodie. | Show me a blue hoodie. | Show me a blue hoodie. |
| Give me a white T-shirt with navy dots. | Give me our t-shirt with navy dots. | Give me a white T-shirt with navy dots. |
| Can you put a black blazer on me? | Can you put a black laser on me? | Can you put a black laser on me? |
| Let me try a cotton hoodie. | Let me try a cotton hoodie. | Let me try a pattern hoodie. |
| Show me a denim jacket. | So me, but then I'm Jack. | Show me that I'm just... |

Garment-word substitutions and missing material/fit information can affect styling. These examples justify further held-out analysis, including quieter speech, rather than training based on this sample.

## 2. Isolated single-clip CPU benchmark

The earlier benchmark-only recording was 5.803 s and is excluded from the 20 development clips. Both models returned "Give me a blue oversized hoodie." on all four runs using four threads, CPU INT8, beam size 1 and English. Model load excludes imports, warm median covers runs 2-4, peak memory is process peak working set, and RTF is inference time divided by audio duration.

| Metric | tiny.en | base.en |
|---|---:|---:|
| Model loading | 0.546 s | 0.946 s |
| First inference | 0.944 s | 1.710 s |
| Warm median | 0.846 s | 1.301 s |
| Warm real-time factor | 0.146 | 0.224 |
| Peak working set | 223.70 MiB | 318.16 MiB |

The isolated benchmark initially encountered an audio decoding compatibility error with PyAV 19. Downgrading and pinning PyAV 18.1.1 resolved it on the tested recording: independent decoding yielded 272 frames and 92,843 float32 samples at 16 kHz. Dependency resolution and pip check passed; the project uses the pinned [speech requirements](../requirements-speech.txt).

## 3. Physical webcam resource-contention benchmark

The project lead confirmed the website-inactive condition for the first case and a physical webcam active for the other cases. Each used the same 20 recordings with one untimed warm-up followed by 20 timed inferences, CPU INT8, beam 1 and English. Memory is peak process working set; ASR CPU is average process CPU share of the logical processors, system CPU is average whole-machine use during the timed batch.

| Configuration | Median | P95 | Peak MiB | ASR CPU | System CPU | Manual lag | Freezing |
|---|---:|---:|---:|---:|---:|---|---|
| base.en / 4 threads / website inactive | 0.940 s | 1.023 s | 319.31 | 33.0% | 40.6% | N/A | N/A |
| base.en / 4 threads / physical webcam | 1.447 s | 1.623 s | 319.21 | 31.5% | 57.3% | Unknown | No |
| base.en / 2 threads / physical webcam | 1.633 s | 1.741 s | 318.84 | 16.3% | 40.7% | No | No |
| tiny.en / 4 threads / physical webcam | 0.663 s | 0.720 s | 290.38 | 32.1% | 52.8% | No | No |

**Numerical webcam FPS was not collected** before or during transcription in any trial. The lag and freezing entries are manual observations; four-thread base.en lag is unknown. CPU measurements and latency vary with system load, and each configuration was measured once. No quantitative physical-webcam FPS improvement is claimed.

Two threads reduce the observed ASR CPU share from 31.5% to 16.3% with physical webcam active, with a 0.186 s higher median inference latency in these runs. Combined with base.en's development-data garment/word agreement and no reported lag or freezing at two threads, this supports the approved configuration. Tiny.en remains a possible speed-focused fallback if justified by future independent evaluation.

## 4. Integrated application and first-request optimization

[Issue #4 implementation](speech-recognition.md) uses a lazy local model, in-memory audio decoding and serialized worker inference. Model preparation now overlaps the first microphone recording; it neither changes inference parameters nor adds an inference pass. A shared load lock avoids duplicate model initialization.

Three real local clips returned the expected script text through the API: 2.687 s cold, 1.419 s and 1.371 s warm. An in-memory WebM/Opus conversion returned the same text in 2.218 s including cold loading.

A later profile used identical three clips and base.en at two threads. Original first-request import and model loading took 341 ms and 794 ms. Warm inference dominated (1097 ms median), with 139 ms decode.

| API measurement | Before | Updated direct-cold control | Updated prepared |
|---|---:|---:|---:|
| First request | 2.723 s | 1.676 s | 1.033 s |
| Median warm request | 1.249 s | 0.997 s | 1.198 s |

A separate headless Chrome experiment used Demo Actor and simulated microphone lifecycle with fixed real clip bytes substituted in the local POST:

| Simulated browser timing | Before | After |
|---|---:|---:|
| First release to visible frame | 5.921 s | 2.061 s |
| Median warm release to visible frame | 2.121 s | 2.072 s |

Preparation completed before release in the updated browser test. Process/load variability contributes to the first-run timing difference; the demonstrated mechanism is overlapping model loading, not faster warm inference. All matched smoke-test transcripts were identical. These browser results are simulated, separate from the physical-webcam trial.

The project lead manually tested and approved the integrated speech recognition, reported responsive transcription and that webcam FPS felt good. Quieter speech can reduce recognition accuracy. No manual numerical FPS or latency measurements were supplied.

## 5. Fine-tuning decision and remaining work

No-go for fine-tuning at this stage. The development set influenced selection and cannot measure independent generalization. Errors in important clothing words motivate the [deferred speaker-separated held-out plan](speech-dataset/README.md), including consented new speakers, Egyptian-accented English self-report, quiet/normal volume and ordinary background noise, with independently checked verbatim references. Freeze the splits before testing, compare corpus WER, clothing-word agreement and latency, and measure physical webcam FPS if available. Seek approval for a separate fine-tuning experiment only if sufficient independent evidence and training data justify it. No new models, downloads or training are needed for the existing baseline.

## 6. Reproducibility and source records

The saved private files remain in the existing isolated ASR experiment. No audio or identifying information is included in this repository.

| Saved artifact (relative to experiment root) | Evidence |
|---|---|
| benchmark-summary.md, benchmark-tiny.en.json, benchmark-base.en.json | Single-clip load, inference, RTF, memory |
| evaluation/confirmed-order/manifest.csv, aggregate-results.json, summary.md, per-recording-comparison.csv (within confirmed-order) | Independently confirmed order, development scores and transcript examples |
| contention-results/comparison.csv and four case JSON files | Physical webcam/website-inactive timing, CPU, working set, manual observations |
| requirements-versions.txt | Exact isolated dependency versions |
| [docs/speech-recognition.md](speech-recognition.md) | Integrated API, optimization profile, simulated browser and manual approval |

Inspect saved outputs from the isolated root without inference:

```powershell
Get-Content benchmark-summary.md
Get-Content evaluation/confirmed-order/aggregate-results.json
Get-Content contention-results/comparison.csv
```

The existing scripts are `benchmark.py`, `evaluation/rescore_confirmed_order.py` (rescores saved predictions without inference), and `contention_benchmark.py` with its recording guide. Original reports and measurements have been preserved.

**Issue #6 progress:** Consolidated development evaluation, failure examples, model and thread selection, compatibility, latency/memory/CPU, manual observations, and fine-tuning deferral. **Outstanding:** independent held-out WER and garment/attribute recognition, speaker/accent/condition metadata, and quantitative physical webcam FPS; held-out collection is deferred under Issue #5. No independent held-out result is claimed.
