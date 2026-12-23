# Atelier AR speech dataset (Issue #5)

## Existing development data

Four participants contributed 20 English garment requests using the original 20-sentence script. The project lead confirms that all four consented to project use, heard the participants read the sentences, and confirms spoken wording matched the scripts. The anonymous participant IDs are S01, S02, S03 and S04. Individual clip-to-speaker assignments have not been supplied. The lead independently confirmed chronological assignment. The source files numbered 2 through 21 map to script IDs 01 through 20. The earlier benchmark-only recording is excluded. All 20 original and copied file identities were verified against SHA-256 during the confirmed-order evaluation; the dataset copies were rechecked for this issue.

| Metadata | Value |
|---|---|
| Split | Development, 20 recordings |
| Audio | M4A container, AAC codec, 48 kHz, stereo |
| Duration | 101.33 s total; 3.54-6.10 s per clip (container metadata) |
| References | Original script wording confirmed by project lead; no separate per-clip audit |
| Provenance | Real recordings collected by project lead and teammates; independently confirmed order |
| Participants | Four: S01-S04; clip-to-speaker assignments unknown |
| Consent | Project lead confirms all four consented to project use |
| Accent, conditions, speech volume | Unknown per recording |
| Held-out data | 0 recordings; independent session deferred |

Garment coverage: hoodie 4, tee 4, blouse 3, denim jacket 3, dress 2, bomber/varsity 2, blazer 1, vest 1. The script requests colors, materials, patterns and fit, including a floral descriptor outside the current three supported patterns. Two-color requests retain both intended values.

These recordings influenced pretrained Whisper model selection and are development data. The confirmed order resolved ASR-assisted assignment circularity; the original measurements are unchanged and measure agreement with the project-lead-confirmed script. Transcript correctness is based on the lead's confirmation of spoken wording, with no separate per-clip audit. Existing model evaluation reports are private and retained. No new inference, training or recordings were performed.

## Manifest and privacy

- [Development manifest](development-manifest.csv) contains anonymous recording and script IDs, logical relative audio path, intended reference, garment and attribute labels, unknown metadata, split and provisional prompt family. It contains the original script.
- The working private dataset stays outside the repository in the existing isolated ASR experiment. Its evaluation directory contains `recordings/unknown/R01.m4a` through `R20.m4a`, `confirmed-order/manifest.csv`, `confirmed-order/development-manifest.csv` (with original filenames and SHA-256), source-to-destination mapping, per-recording predictions, aggregate results and summary. The earlier exploratory reports are preserved.
- Audio paths are relative to the private evaluation directory. The GitHub manifest describes the script and metadata; private audio, source-path mappings, hashes and consent records stay local.
- Empty attribute cells denote unspecified attributes. A pipe separates multiple requested colors. Unknown metadata remains explicitly unknown. `reference_status` distinguishes project-lead-confirmed script wording from a separately audited verbatim transcript; `mapping_status` records the independently confirmed chronological assignment.

To verify the local manifest using PowerShell, set the experiment path to your existing local folder:

```powershell
$experiment = '<existing-isolated-ASR-experiment>'
$evaluation = Join-Path $experiment 'evaluation'
$rows = Import-Csv (Join-Path $evaluation 'confirmed-order/development-manifest.csv')
foreach ($row in $rows) {
    $audio = Join-Path $evaluation $row.audio_path
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $audio).Hash -ne $row.sha256) {
        throw "Hash mismatch: $($row.recording_id)"
    }
}
$rows.Count
```

## Split design for future recordings

Keep all existing 20 rows in development. Prompt families group related commands conservatively for leakage review (e.g. ivory blouse, denim jacket, color/fit hoodie, tee color/pattern). The groups are provisional and all currently belong to development. Before splitting new recordings, group retakes, duplicate audio by hash, repeated scripts and close paraphrases of the same request, including text variants. Keep each speaker and each near-duplicate group in a single split. If a family spans speakers, assign the connected group as a unit or replace a prompt before collection. Never move development clips into held-out evaluation.

Deferred plan, subject to project-lead involvement: recruit at least four new consenting speakers who did not contribute development recordings, at least two self-identifying as Egyptian-accented English. Aim for eight distinct requests per speaker (32 recordings), covering all eight garment types with new prompt families, varied wording and realistic requested attributes. Include ordinary background noise and quieter speech, label conditions and volume separately, and use a balanced plan where practical. The lead should confirm new speakers are distinct from all development contributors without publishing their identities. Reserve this set before inspecting model outputs, and keep future tuning or model selection on development data.

Use the [recording and consent guide](recording-consent-guide.md). Public data is optional if appropriately licensed, relevant and provenance is documented. No public corpus has been added. The original scripted text is available as the speech reference examples; the full supervised NLP dataset and intent/attribute training examples belong to Issue #8.

## Issue #5 status

- Recording instructions, format, schema, provenance, verified counts and private/public separation prepared.
- Four consented development participants are confirmed. Obtain private clip-to-speaker assignments for S01-S04 and voluntary accent metadata where available. Do not invent assignments or accent labels.
- The lead heard the participants read all 20 sentences and confirms spoken wording matched the scripts. No separate per-clip audit was performed; retain the original measurements and reference status.
- The independent held-out recording session is deferred. When resumed, verify conditions and near-duplicate split integrity and obtain manual approval. The held-out set and Egyptian-accented coverage remain unverified. Issue #6 evaluation has not begun.
