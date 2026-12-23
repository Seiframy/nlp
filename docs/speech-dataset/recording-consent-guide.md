# Recording and consent guide

## Before recording

1. Explain the coursework purpose, local ASR evaluation, expected recording length, who can access the files, and whether future training or sharing is planned. Participation is voluntary. Ask the participant to explicitly consent before collecting or using their voice.
2. Record the agreed scope (local research/evaluation, any optional training or sharing, retention/withdrawal arrangements) in a private consent register. Use an anonymous speaker ID such as H01. Keep names, contact details and consent evidence separate from audio and outside GitHub. Let participants decline sharing and withdraw according to the agreed arrangements. Do not publish audio or identifying details without separate authorization.
3. Record accent only by voluntary self-report, with a broad label such as Egyptian-accented English or unknown. Do not infer identity, nationality or accent from audio or filenames.
4. Assign speakers to development or held-out before recording. Confirm held-out participants have never contributed development clips. Give each speaker unique prompt families; related retakes/paraphrases must remain together. Keep prompted text and actual speech separate.

## Recording procedure

Use one authentic English garment request per file. Prefer M4A/AAC (existing data is 48 kHz stereo); WAV is acceptable if captured in that format. Keep microphone/device and distance consistent where practical. Capture the actual file format and sampling information; do not rename an unrelated format. Leave a brief pause before and after speech. Avoid recording private conversations or other people's identifying audio.

Plan quiet-room normal-volume, quieter speech and ordinary background-noise conditions in advance with participant agreement. Keep speech volume and background noise separate labels. Record actual conditions, including unknown if uncertain. Use natural pace and retain the final chosen take. Keep retakes/near duplicates in the same split and document exclusions. Do not synthesize recordings.

Suggested private naming: `recordings/H01/H01_001.m4a`. Keep originals private. Calculate SHA-256 when copying, and retain both original filename and destination mapping locally.

## Private manifest fields

| Field | Meaning |
|---|---|
| recording_id, script_id, speaker_id | Anonymous stable identifiers |
| split, prompt_family | Development/held-out and duplicate/paraphrase grouping |
| audio_path, source_filename, sha256 | Relative private path, original filename and identity checksum |
| reference_transcript, reference_status | Intended script and verification basis; keep a separate verbatim_transcript field when independently audited |
| expected_garment, color, material, pattern, fit | Intended request labels; empty means unspecified |
| accent, recording_condition, speech_volume | Self-report/observed condition, or unknown |
| consent_status | Documented consent status or unknown; private consent register contains evidence |
| mapping_status | How each clip was assigned to its intended script |

An independent reviewer should listen to each clip and write what was actually said, including wording deviations, without using predictions from the models being scored. Record unintelligible segments and disagreements for review. Retain original intended text as a separate field. Freeze held-out references and split before model testing.

For the existing development recordings, the lead confirms chronological mapping, four consented participants (anonymous IDs S01-S04), and spoken wording matching the provided script. This is project-lead confirmation without a separate per-clip audit. Clip-to-speaker assignments, accent, conditions and speech volume remain unknown. The independent held-out session is deferred. Obtain missing metadata privately; never use planned labels as observed facts.
