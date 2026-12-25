# Local speech recognition (Issue #4)

The existing push-to-talk recorder submits audio to the local Python API and displays the recognized transcript below its temporary player. The typed stylist submission remains independent.

## Model selection

The approved configuration is Python 3.14.3, Faster-Whisper 1.2.1, PyAV 18.1.1, base.en, CPU INT8, two CPU threads, beam size 1 and English. The isolated experiment verified CPU INT8 on the Intel Core i7-1355U, 16 GB RAM laptop with Intel Iris Xe and no CUDA GPU. On 20 user-order-confirmed recordings, base.en achieved 18.80% intended-script WER and 65% garment agreement, compared with tiny.en's 30.83% WER. Verbatim transcripts were not individually audited. With physical webcam active, the project lead reported base.en two-thread median latency of 1.633 s and p95 of 1.741 s, with no manually observed lag or freezing. Quantitative webcam FPS was not recorded.

The model loads lazily when the first microphone recording begins and is reused. If preparation has not completed, the first valid audio request waits for the same load. The local folder is configured by `ATELIER_WHISPER_MODEL_PATH` (default: ignored `models/base.en` under the project root). It must contain model.bin, config.json, tokenizer.json and vocabulary.txt. No model download occurs. Optional `ATELIER_WHISPER_CPU_THREADS` and `ATELIER_WHISPER_BEAM_SIZE` override the approved defaults. Restart the backend after changes. Use a single Uvicorn worker to share the cached model and inference lock.

## Install and start

From the project root in PowerShell, using the existing Python 3.14.3 virtual environment:

```powershell
.\.venv\Scripts\python.exe -m pip install --dry-run -r requirements-speech.txt -c requirements-lock.txt
.\.venv\Scripts\python.exe -m pip install -r requirements-speech.txt -c requirements-lock.txt
.\.venv\Scripts\python.exe -m pip check
$env:ATELIER_WHISPER_MODEL_PATH = '<path-to-existing-local-base.en-folder>'
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

For a locally downloaded PyAV wheel, add `--find-links '<path-to-wheel-folder>'` to both pip commands. Start Vite in a second terminal with `npm.cmd run dev`. For production, run `npm.cmd run build` and open the backend-served page.

## API contract

`POST /api/transcribe` accepts raw audio bytes with the actual Content-Type (e.g. audio/webm;codecs=opus, audio/mp4, audio/ogg or audio/wav). Decoding to 16 kHz PCM happens in memory. The route offloads blocking inference to FastAPI's worker pool; a lock rejects overlapping requests. Recordings are limited to 10 MiB and 60 seconds and are not persisted.

```json
{"text":"Give me a blue oversized hoodie.","duration_seconds":5.803,"processing_seconds":2.687}
```

Processing time includes decoding, first-use model loading if needed, and complete transcription.

| HTTP status | Meaning |
|---|---|
| 200 | English transcript |
| 400 | Empty request |
| 409 | Another transcription is in progress |
| 413 | Recording too large or too long |
| 415 | Unsupported media type |
| 422 | Decoding failed, empty decoded audio or no recognized speech |
| 500 | Transcription failed |
| 503 | Speech dependencies, local model or configuration unavailable |

Errors use FastAPI's `{"detail":"..."}` response. The browser retains temporary playback and displays feedback.

## Verification

Dependency resolution against the current lock succeeded before installation. Pip check passed; PyAV 18.1.1, Faster-Whisper 1.2.1, CTranslate2 4.9.4 and CPU INT8 were verified. Targeted backend tests passed (37), including empty/unsupported/corrupt audio, busy rejection, success/failure handling, health response during transcription and typed stylist regression.

Three genuine existing M4A recordings were submitted via FastAPI TestClient with the approved base.en two-thread settings. The first request loaded the model and the subsequent requests reused it.

| Returned transcript | Processing seconds |
|---|---:|
| Give me a blue oversized hoodie. | 2.687 (cold) |
| Give me a white T-shirt with navy dots. | 1.419 |
| Give me a blue dress. | 1.371 |

An additional in-memory WebM/Opus conversion of the first real recording returned the same text (HTTP 200, 2.218 s including cold loading), validating the browser audio format. These are local API smoke measurements, not a new accuracy or physical-webcam benchmark. The transcript UI and MIME forwarding passed a simulated recording lifecycle test. The project lead manually tested and approved speech recognition and its responsiveness.

Open http://localhost:5173, hold the microphone button, speak a garment request and release. Compare the displayed transcript, listen to playback and try another command. Verify that typed input and fitting still work. The transcript is submitted to the stylist automatically (Issue #12). Alternatively, press Ctrl + < (the physical Comma key with Ctrl, with Shift if needed) once to start, again to stop and transcribe, or Escape to cancel. The shortcut is inactive inside text fields.

## Speech-to-transcript latency profile

The baseline and updated runs used the same three existing local M4A clips, base.en / CPU INT8 / two threads / beam size 1 / English. Inference settings, decoder and model were unchanged. A temporary local API was instrumented at the decode, model-load and generator-consumption boundaries. No model or package was downloaded, and original recordings and evaluation files were not modified.

The first request originally imported speech dependencies (341 ms) and loaded the model (794 ms). The baseline warm median was dominated by inference (1097 ms), followed by decoding (139 ms); request overhead was 12 ms. Faster-Whisper's installed decoder explicitly collects garbage to release resampler resources. Its cleanup and decoding were retained to avoid changing memory behavior or audio samples.

The browser now starts a best-effort `POST /api/transcribe/prepare` when the first user-authorized recording starts. A separate model-loading lock prevents duplicate loads. If recording ends before preparation, the existing transcription request waits for that same model. Inference is still serialized; no extra inference is performed. Preparation errors are handled by the ordinary transcription request. Set `ATELIER_WHISPER_PREPARE=0` before starting the backend to disable this behavior and use direct lazy loading.

### API timing

Six warm requests per run (two repeats per clip), in milliseconds.

| Phase | Before | After, direct-cold control | After, prepared |
|---|---:|---:|---:|
| First request | 2723 | 1676 | 1033 |
| First model access (includes load when cold) | 794 | 502 | <1 |
| First audio decode | 131 | 100 | 90 |
| First complete inference | 1392 | 875 | 935 |
| Median warm request | 1249 | 997 | 1198 |
| Median warm decode | 139 | 92 | 111 |
| Median warm inference | 1097 | 902 | 1067 |

Preparation took 700 ms in the prepared API run. The direct-cold control shows substantial timing variability even without preparation; the measured benefit is overlapping model load, not a faster model. The warm decode and inference algorithms are unchanged.

### Browser display timing

A temporary headless Chrome browser ran the existing Demo Actor, with a simulated microphone lifecycle and the same real M4A bytes substituted locally into the transcription POST for reproducible payloads. The recording was held for 3.5 s in each run. The display measurement used a DOM mutation and the next animation frame as a visibility proxy. These are not physical microphone or webcam measurements.

| Metric | Before | After |
|---|---:|---:|
| First release to visible frame | 5921 ms | 2061 ms |
| Median warm release to visible frame (2 clips) | 2121 ms | 2072 ms |
| First release to HTTP request | 34 ms | 17 ms |
| First JSON receipt to DOM update | 0.2 ms | 0.2 ms |
| First DOM update to next animation frame | 20 ms | 17 ms |

Preparation completed 1616 ms after it was requested, before recording release. The large first-run speedup includes process and machine load variability; it must not be attributed entirely to preparation. All matched before/after transcripts were identical on these three clips (21 API requests, six browser requests); this is a regression check rather than an independent recognition-accuracy assessment. The earlier intended-script evaluation and ASR-assisted mapping have limitations and are not treated as proof of accuracy or a basis for switching models. The project lead subsequently approved current transcription performance and reported that webcam FPS felt good. No quantitative physical-webcam FPS or manual latency measurements were supplied. Quieter speech can reduce recognition accuracy; evaluate speech volume as a condition in Issue #6.
