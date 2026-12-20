# Atelier AR repository analysis

## Source and branch selection

Inspected `rust-hologram` (fe65d9b). `main` (80ece51) is the original all-JavaScript version. `rust-experiment` (7b725b8) moves pose rig and cloth physics to Rust/WASM. `rust-hologram` adds four-view body scanning, reconstruction and projection. The three branches have identical `src/clothes/garmentStylist.js`, catalog and texture code. The user explicitly requires keeping the existing frontend. Recommend basing the new branch on `rust-hologram` to preserve the current visual UI and scan workflows, provided browser-local WASM is retained as graphics computation. If the intended baseline is specifically the initial JS application, `main` is the simpler alternative and excludes the later scan UI. No branch was switched or created. The original untracked `output/` exists and should be protected.

## Graph verification

The existing graph had 146 nodes and 344 edges across 11 modules. It predated the last commit and omitted avatar and Rust components. Queried it with the installed Sign GPT Graphify executable and confirmed the NLP edges against source. With the explicitly requested code-only refresh, staged tracked JS, MJS and Rust source (excluding generated dependencies, assets and coursework), ran `graphify extract <stage> --code-only --max-workers 2`, then `cluster-only <stage> --no-label` using GRAPHIFY_BACKEND=none and GRAPHIFY_QUERY_LOG_DISABLE=1. Copied the refreshed graph.json, graph.html and GRAPH_REPORT.md into the existing ignored graphify-out directory. It has 274 nodes, 596 edges and 10 communities, with all 21 code files indexed. Verified current symbol lookups (`createGarmentFromPrompt`, `AvatarScan`, `buildRustAvatar`) and current source locations. Graph edges are AST-inferred and do not capture every runtime dispatch. CSS is outside the supported AST index. No remote AI or installation used.

## Architecture map

```mermaid
flowchart TD
  U[HTML/CSS stylist form and suggestion chips] --> A[VirtualTryOnApp._sendStylistMessage]
  A --> P[createGarmentFromPrompt / Compromise + rules]
  C[8 predefined garment templates] --> P
  P --> R[Result: garment object or null, reply]
  R --> A
  A --> G[Gallery and active garment]
  G --> T[Canvas procedural textures and silhouette edges]
  T --> S[ClothSimulation]
  T --> W[Three.js ClothRenderer]
  V[Webcam, uploaded video or demo actor] --> M[MediaPipe pose + One Euro smoothing]
  M --> S
  M --> H[Gesture controls / fitting sliders]
  H --> S
  S --> B[Rust WASM typed-array physics]
  B --> W
  W --> F[Rendered overlay and snapshot]
  M --> Q[Four-view scan capture]
  W --> Q
  Q --> X[Rust WASM body reconstruction]
  X --> Y[Three.js avatar viewer, GLB and PNG export, IndexedDB]
```

All functionality currently lives in the browser. Vite is a development/static bundling tool. There is no API server, database service, external language model, training set, or network-dependent NLP processing. Dependencies: `compromise` for English NLP, `@mediapipe/tasks-vision` local pose model and WASM for tracking, `three` for graphics and GLTF, and Vite. Latest branches include Rust toolchain for local WASM compilation. Only NLP needs a Python backend; camera/video, fitting, frame-rate-sensitive simulation, rendering, uploads, exports and storage are frontend responsibilities.

## NLP data flow and exact contract

`index.html:116-137` provides shopper prompts (max 180 chars), assistant chat and sample prompts. `src/main.js:452-477` trims input, appends user message, clears the field, awaits `createGarmentFromPrompt(prompt, this.garments)`, handles exceptions, inserts a successful generated garment into the gallery, resets filter to all, selects and renders it, and appends reply. `src/main.js:441-450` passes garment to `getGarmentTextures`, simulation boundary and renderer. User prompts are independent requests and do not reference conversational history.

`src/clothes/garmentStylist.js:1-68` provides manually authored lexicons: 10 garment-type entries → 8 templates, 8 unsupported terms, 28 color entries (named hex), 7 fabric entries, 3 surface patterns and 3 fits. `:73-97` lazy loads Compromise and performs term tokenization, POS tagging, verb infinitives, plural singularization, lowercase and hyphen/space splitting. `:99-120` matches contiguous token phrases with whole token equality; sorts by original prompt index then longer phrase, deduplicates entries. `:142-223` rejects unsupported garment terms, extracts first type, first fabric, first pattern, all fit modifiers, ordered colors and optional six-digit hex, chooses template, and builds garment. Fabric-only falls back to silk blouse for silk, tee for other fabrics. Missing type and fabric returns an explanatory rejection. First color is base, second is pattern color (default white). Hex overrides base. Fit changes are bounded: shoulder +0.10 capped at 1.40, cropped length -0.16 floored at 0.86, longline +0.14 capped at 1.35. Palette mixes base with dark/light colors (secondary, trim, stitch). The returned shape is `{garment: null | object, reply: string}`. Generated object inherits catalog template and replaces `id`, `name`, `subtitle`, `tag`, `swatch`, `palette`, `materialType`, `pattern`, `patternColor`, `fit`, `physics` copy. Required template fields include category, silhouette, palette (base, secondary, accent, trim, stitch), physics and fit. Browser-local generated ID must be unique across backend restarts or concurrent responses; a UUID or client-assigned ID avoids collisions. Catalog contains 8 fixed canonical templates; custom uploaded images may include non-JSON values, so sending the entire current browser catalog is unnecessary. Prefer a canonical read-only catalog shared via JSON or a Python-owned canonical export with stable template IDs, and validate generated payload before applying it.

The current model is dictionary and rule-driven, with POS normalization. It does not use learned classifiers, TF-IDF, embeddings, transformers or training data. Preserve the closed taxonomy and explicit mapping. Traditional NLP can improve segmentation, lemmatization and phrase recognition; calibrated lexical retrieval could help known aliases and minor wording variation, with transparent rejection for unsupported/unknown terms. Preserve source positions to avoid overlapping phrases (navy blue vs blue), and consider simple negation around attributes (without stripes). Current logic fails both cases. Material selection controls texture and display labels, while physics remains selected shape's parameters. This is an existing limitation to document and only change with approval.

## Essential regression coverage

- All eight garment templates: tee, hoodie, denim jacket, blouse, bomber, dress, blazer, vest. Preserve category filters, selection, uploaded garment image, procedural material and pattern textures, fit adjustment and garment palette. Gallery insertion plus immediate rendering on successful prompt.
- Exact existing NLP tests (`tests/clothSimulation.test.mjs`, section 5): red oversized hoodie changes color and shoulder width; ivory cropped silk blouse changes material and torso length; navy cotton shirt with thin stripes selects blouse and stripes; white tee with navy polka dots has navy pattern color; black pants and something nice reject. Also test hex, hyphens, plurals, alternative synonyms, longer matching phrase, fabric-only fallback, empty input, two colors, unsupported types, negation, unknown designs and backend failure.
- Camera/demo/uploaded video, mirrored view, skeleton and wireframe controls, snapshot, body tracking, animated garment mesh, fitting controls and sliders, gesture tile selection/stretch/next garment. Existing tests cover synthetic pose, physics and gestures.
- On latest branch, retain four-view guided capture, auto/manual capture and retake, reconstruction and projection/fullscreen rotation/zoom, PNG/GLB download and local saved model. Current test file checks mesh/index/color validity, all four colors, capture count validation, under-garment intersection clearance.

## Integration boundary

Keep existing JS markup, CSS, state and render pipeline. Replace the async stylist module with a same-origin JSON API adapter and implement its NLP and template-derived garment generation in Python. Existing app caller and successful-response structure can be maintained; update the error message for service unavailability. The frontend should send only description, no camera frames or user images. Python should expose intermediate tokens, extracted fields and scores for educational inspection, optionally via a debug field or separate function/API. Keep backend requests event-driven outside requestAnimationFrame. Use one backend process plus Vite proxy in development, and optionally serve compiled static UI from Python for deployment. Browser graphics and Rust/WASM need not move to Python because they are not NLP and crossing the network each frame would harm responsiveness. Evaluation should include field-wise and exact-match extraction accuracy on held-out labeled descriptions, rejection metrics, deterministic regression tests and request latency; visual compatibility must be exercised in demo and browser workflows.

## Skills

Read Graphify, find-skills and my-coding-style. The provided installed skills and Python libraries are sufficient for this source analysis; no new skill was installed. Additional search is only warranted if a specific gap arises. No application code was edited, no other coursework was scanned, and no implementation was begun.

## Python branch refresh

After implementation, the existing local Graphify executable indexed 31 selected JavaScript, Rust and Python source files, including backend and evaluation code. The resulting graph contains 352 nodes, 736 edges and 13 communities. One integration test file produced no modeled symbols. The graph is available locally in `graphify-out/graph.json` and `graphify-out/graph.html`. The same code-only extraction and clustering commands described above were used, with no external semantic backend. Runtime HTTP communication is documented separately in the architecture diagram.
