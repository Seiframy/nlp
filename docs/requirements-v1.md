# Atelier AR V1 requirements

Scope agreed for [Issue #2](https://github.com/Seiframy/nlp/issues/2). Baseline: `python-version`. Approved by the project lead.

## Scope

- Preserve the existing frontend, text stylist, eight garment templates, camera/demo workflow and Rust/WASM automatic virtual fitting.
- Add English-only push-to-talk voice commands, including Egyptian-accented English. Recording begins when pressed and ends when released. Show the recognized text.
- Use a local pretrained Whisper model as the speech recognition baseline. Fine-tune only if evaluation demonstrates a need and improvement.
- Use a hybrid dataset of generated text commands and real recorded speech, including Egyptian-accented English. Label intent, garment and attributes, and keep held-out recordings separate by speaker.
- Combine traditional NLP intent classification with rule-based extraction of garment, color, material, pattern and fit. The rule-based stylist validates commands against the catalog before applying them.
- Keep the existing fitting and rendering flow for accepted commands. One request selects, customizes or recommends one supported garment.

- Support rule-based single-garment recommendations when users delegate the choice, including open-ended requests and requests with a preferred color or style. Use catalog defaults and explicit constraints.

## Supported garments

The existing [shared catalog](../src/clothes/garmentCatalog.json) defines the templates.

| Garment | Template ID | Example command |
|---|---|---|
| T-shirt | cyber-tee | White tee with navy polka dots |
| Hoodie | charcoal-hoodie | Blue oversized hoodie |
| Denim jacket | indigo-denim | Blue denim jacket |
| Blouse | silk-blouse | Ivory cropped silk blouse |
| Varsity/bomber jacket | varsity-bomber | Green varsity jacket |
| Dress | floral-dress | Red midi dress |
| Blazer | tailored-trench | Black tailored blazer |
| Vest | techwear-vest | Green ripstop vest |

Support existing recognized colors, materials, stripes, dots, checks and fit modifiers (oversized, cropped, longline). Use catalog defaults for unspecified attributes.

## Command handling

| Request | Expected behavior |
|---|---|
| "Show me a blue hoodie" | Select or customize the hoodie and fit it automatically. |
| "White tee with navy dots" | Apply white base and navy dot pattern. |
| "Choose something for me", "Something nice" | Recommend one supported garment using the stylist rules. |
| "Give me something formal" | Recommend one formal garment, such as a blazer. |
| "Give me something red" | Recommend one supported garment with a red base color. |
| "Red or blue hoodie" | Ask which color the user wants. |
| "Black pants", "running shoes", "a hat" | Explain that the garment is unsupported. |
| "Hoodie and jeans" | Explain that multi-garment outfits are deferred. |
| "What is my real clothing size?" | Explain that real-world size estimation is deferred. |
| Silence or unintelligible speech | Prompt the user to speak again. |

Recommendation requests delegate the garment choice to the stylist. Genuinely ambiguous commands contain unresolved conflicting choices or missing information needed to execute a specific request. Ambiguous, unsupported or invalid commands must leave the current garment selected and provide clear feedback.

## Observable acceptance criteria

- All eight catalog garments can be selected through valid text and spoken commands.
- Push-to-talk captures only the requested recording interval, displays the English transcript and passes it to the stylist. Empty or unintelligible input receives feedback.
- Real English recordings include Egyptian-accented speakers. Report Whisper word error rate and end-to-end command success on held-out recordings, including results for this accent group.
- Report intent classification accuracy, garment selection accuracy, attribute extraction accuracy and unsupported/ambiguous request handling on held-out examples. Agree numerical targets after baseline evaluation.
- A valid spoken command selects the correct template and attributes, updates the gallery, and automatically fits the garment using the existing Rust engine.
- Each of the three open-ended recommendation examples produces exactly one validated catalog garment, respects any requested style or color, and automatically fits it. Test both text and voice.
- Recommendation intent is distinguished from genuinely ambiguous commands such as "red or blue hoodie", which require clarification.
- The example rejection and clarification cases leave the active garment unchanged.
- Demonstrate a successful voice try-on in camera mode, a text or voice try-on in Demo mode, and an unsupported voice request. Existing text commands and manual garment selection still work.

## Deferred

Multi-garment outfits are deferred to V2. Real-world size estimation, LLM integration or fallback, and generative AI for garment assets or styling are deferred.

## Existing architecture references

- [README](../README.md)
- [Repository and Graphify analysis](python-migration/repository-analysis.md)
- [Existing Graphify report](../graphify-out/GRAPH_REPORT.md) (local index)
