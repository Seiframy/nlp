# Proposed Python NLP architecture for Atelier AR

This document records the approved design at the pre-implementation checkpoint. See the README and evaluation report for the implemented commands and measured results.

## 1. Source branch and scope

Base `python-version` on `rust-hologram` (`fe65d9b`), which keeps the latest fitting UI and four-view body scan, reconstruction, projection, downloads and local model storage. Its stylist, eight catalog templates and textures are identical to those on `main` and `rust-experiment`. The original `main` (`80ece51`) remains available as the earlier all-JavaScript application. The Rust/WASM routines belong to local graphics and physics computation and should continue to run in the browser. Using `main` would remove later scan features, so the recommended source is `rust-hologram` given the goal of retaining the current frontend.

| Retain in the browser | Migrate to Python |
|---|---|
| HTML, CSS, Vite, stylist chat and suggestion chips, gallery and selection state, custom uploaded garment images | English prompt processing, tokenization and normalization, garment intent and attribute parsing |
| MediaPipe pose estimation, tracking, webcam/demo/uploaded video, gesture and fitting controls | Catalog document construction, fitted count/TF-IDF representations and lexical retrieval |
| Three.js rendering, Canvas procedural textures, Rust/WASM physics, and silhouette edge calculations | Unsupported/unknown/conflicting intent handling, catalog template selection, material/pattern/fit/color interpretation |
| Avatar scan, browser reconstruction/projection, GLB/PNG, IndexedDB and snapshots | Generation of the existing garment object including its palette, material, pattern, fit, and reply |

Use a single version-controlled static catalog (a shared JSON file for the eight canonical templates) consumed by the JavaScript catalog module and Python. Preserve every canonical ID, default field and numeric type from the existing catalog. The frontend keeps its current in-memory gallery, including generated and uploaded garments. A Python request needs only the prompt; it never sends the browser gallery or uploaded user images to the server.

## 2. Software architecture and integration

```mermaid
flowchart LR
    A[Existing stylist form] --> B[Existing JS app: async stylist adapter]
    B -->|POST /api/stylist: prompt| C[FastAPI service]
    C --> D[Python NLP pipeline]
    E[Shared canonical JSON catalog] --> D
    E --> F[JS initial gallery]
    D --> G[Attribute interpretation and garment generation]
    G -->|garment or null, reply| C
    C -->|JSON response| B
    B --> F
    F --> H[Existing textures, fit, physics and Three.js renderer]
    I[Camera / demo / uploaded video] --> J[Existing MediaPipe tracking]
    J --> H
    H --> K[Existing AR and avatar scan workflow]
    D -. intermediate values .-> L[Educational notebook / evaluation]
```

The Python service loads catalog data and fits its vectorizers once at startup. In development, Vite proxies `/api` to the locally running backend, keeping browser requests same-origin. For a production demo, the existing frontend build can be served alongside the service behind the same origin. NLP is called only when the shopper submits a message, outside the animation loop. The Python functions are reusable directly in the notebook and evaluation script, independent of the HTTP layer.

**Contract.** Replace the implementation of the existing async `createGarmentFromPrompt` adapter. Preserve the app caller's expectation of `{garment, reply}`. Define `POST /api/stylist` with JSON input `{"prompt": "a red oversized hoodie"}`. The API accepts a nonempty, trimmed string of at most 180 characters, consistent with the form. For a valid request, send HTTP 200 with the existing shape, where `garment` is a complete compatible object or `null` and `reply` explains the result. Invalid JSON or field types receive a validation response. A network error, response schema mismatch or unexpected service failure triggers the JS error path and leaves the gallery intact. Update the displayed unavailable-service message to reflect the Python server.

Garment generation copies the canonical template and preserves the expected shape (`category`, `silhouette`, `palette`, `physics`, `fit` and all other current fields), modifies its `id`, `name`, `subtitle`, `tag`, `swatch`, colors, `materialType`, `pattern`, `patternColor` and fit values as appropriate. Use a unique ID for each generated garment, including after a server restart, to avoid gallery collisions. Preserve the existing fit calculations and bounds, palette color mixing (including matching JavaScript integer rounding), default property behavior, and physics parameters. Material-specific texture labels and shape-specific physics are currently separate; expanding material physics would require a separate modeling decision. Generated garment objects remain serializable and immutable copies of the underlying template. The adapter verifies that a successful response has the required fields before handing it to the existing renderer.

The implementation can stay compact (for example a backend module for NLP, one for garment generation, an API entry point, and the shared JSON). Lexicon data and retrieval descriptors should be visible in a small data file or simple module. Prefer direct operations and readable functions following `my-coding-style`, with no unnecessary model infrastructure or database. Build the runtime environment in an isolated virtual environment. Required Python libraries are NLTK (word/punctuation tokenizer), scikit-learn (count and TF-IDF features, similarity and metrics), NumPy (arrays), FastAPI and Uvicorn (HTTP). Notebook/evaluation dependencies are Jupyter, ipykernel, pandas, Matplotlib, and nbconvert; pytest and httpx can test the service. Check resolution and wheel compatibility with installed Python 3.14 first, then choose a compatible isolated Python interpreter if necessary. Record the actual verified interpreter and exact dependency versions from the approved implementation environment for reproducibility. `wordpunct_tokenize` requires no external NLTK corpus download. No neural model weights or hosted inference service are needed.

## 3. Traditional NLP pipeline

```mermaid
flowchart TD
    P[Raw prompt, max 180 chars] --> N[Lowercase, word/punctuation tokens, preserve positions and hex]
    N --> A[Normalize plurals, hyphens, known aliases and multiword spans]
    A --> B[Identify unsupported items, positive and negated garment/attribute spans]
    B --> C{Unsupported request or conflicting explicit fields?}
    C -->|Yes| R[Reject or request clarification]
    C -->|No| Q[Positive garment-type text and compatible candidates]
    D[Eight catalog type descriptor documents] --> V[Fit unigram/bigram TF-IDF once]
    V --> M[Sparse catalog matrix 8 by V]
    V --> T[Transform query with fixed vocabulary and IDF]
    Q --> T
    T --> S[Cosine scores vs catalog]
    M --> S
    S --> G{Known type or sufficient lexical evidence?}
    G -->|Insufficient / ambiguous| H{No meaningful type evidence and compatible fabric-only fallback?}
    H -->|No| R
    H -->|Yes| I[Silk blouse or tee, unless fabric conflicts with exclusions]
    G -->|Yes| W[Select best compatible template]
    I --> X[Apply explicit attributes and defaults]
    W --> X
    B --> X
    X --> Y[Build garment and readable reply]
```

### 3.1 Tokenization and normalization

Use NLTK `wordpunct_tokenize` on lowercase text, as in hw5 cells 3–4. Record original token spans using the corresponding tokenizer's span information or an equivalent direct token matching procedure. Retain the prompt's order and punctuation needed to recognize negation scope and `#RRGGBB`. Normalize hyphenated word variants consistently and map known plural and spelling/alias variants with token boundaries, including the original garment synonyms. Explicitly normalize just the supported forms (for example `t-shirt`, `t shirts`, `polka-dot`, `polka dots`). No general-purpose stemming or automatic synonym discovery is required. A defined domain vocabulary prevents arbitrary text fragments from matching a garment accidentally. Keep useful modifiers such as `not`, `without`, `no`, `light`, and `dark`; do not remove stop words before inspecting negation and multiword color phrases.

Maintain one match per token span per semantic field. Prefer the longest phrase when spans overlap and retain the original order of remaining matches. Thus `navy blue` can represent a single intended color, with no nested `blue` counted as the second color. Normalize color aliases to the original named hex values. Recognize standalone six-digit hex codes and reject malformed attempted hex colors rather than inventing a value. Normalize plural and hyphenated variants in both query and index with the same policy.

### 3.2 Parse explicit intent and constraints

Use the existing finite garment vocabulary and supported attributes. A dictionary of token phrases provides transparent domain-specific parsing. Process these phrases by span and keep the extracted fields independent of retrieval features. With a closed collection of eight silhouettes, this is more appropriate than training an open-ended named entity recognizer or a sentence classifier.

| Field | Interpretation |
|---|---|
| Type | Existing ten garment type entries and mapping to the eight templates. Collect positive and negative spans. An explicit single supported type sets the compatible candidate set. Excluded types are removed. Conflicting positive types, unsupported requested garments, and disjunctions such as `tee or hoodie` receive a useful clarification or refusal. Generic garment nouns, when insufficient for a precise type, can remain retrieval evidence. |
| Fabric | Original seven fabric entries and aliases. Apply the explicit positive material to the selected template. In a fabric-only request, preserve the existing silk-to-blouse and other-fabric-to-tee fallback, provided the fallback meets known exclusions. |
| Colors | Original named lexicon and valid six-digit hex. First positive ordered color is base, second pattern color, valid hex follows the existing base override. Retain explicit multiword color boundaries. More than two unrelated colors, multiple incompatible values or an unresolved disjunction should prompt clarification. |
| Pattern | Original three patterns and default plain behavior. Positive pattern chosen from dictionary, negative pattern acts as exclusion. Preserve existing white pattern-color default when appropriate. |
| Fit | Original three fit modifiers, keeping compatible combinations. Preserve shoulder increment/cap for oversized, torso length decrement/floor for cropped, increment/cap for longline. Clarify contradictory cropped and longline requests. |
| Unknown | A wholly unknown garment, no garment cue or supported material, or a confidently unsupported type returns `garment: null` and guidance. An otherwise supported garment with unsupported descriptive requests can explain which modifiers are available instead of silently claiming they were applied. |

Negation uses a small scoped rule set, for example `no`, `not` and `without` negate recognized adjacent phrases, with conjunction/contrast and punctuation boundaries handled explicitly. `not red but blue hoodie` accepts blue, and `a hoodie without stripes` excludes stripes. Phrases like `not oversized` must exclude that fit modification even if an oversized template default needs consideration. Apply exclusions to the chosen template and resulting attributes, using an existing compatible default, supported plain/default setting or asking for clarification if no safe choice exists. Do not interpret excluded colors or types as positive lexical features. When a long or complex negation is beyond this small grammar, request a simpler description rather than promising general natural-language understanding.

These rules preserve the original custom garment mechanism and fix overlapping phrases and simple negation. They do impose intentional behavioral changes on contradictory or multi-intent prompts to avoid silently choosing the first attribute. For known positive requests, preserve the original defaults, including base colors, default fabric and pattern, physics and the documented fabric fallback. Generate one garment per request, independently of chat history as in the current app.

### 3.3 Catalog indexing and actual feature extraction

Build eight short garment-type descriptor documents directly from the catalog's canonical names, existing type aliases and a small manually reviewed set of descriptive shape/type words. The descriptors must reflect the eight available silhouettes. For example, a tee can have a descriptor including `tee t-shirt short sleeve crew neck`, while a blazer can have `blazer tailored jacket lapel`. These are illustrative vocabulary additions to review against the real catalog. Add plausible variations only after verifying the garment semantics. Separate garment properties like base color/material from type descriptors because the user can customize every template; they should not make a navy hoodie rank as a jacket merely because a jacket template happens to be navy. Preserve the canonical type words for an explicit type alias even if one word is also a material, such as in `denim jacket`.

Fit a `TfidfVectorizer` to the eight descriptor documents, using the shared normalizer/tokenizer and `ngram_range=(1, 2)`. Word unigrams supply single-term counts and bigrams represent adjacent pairs such as `crew neck` or `denim jacket`. Descriptor text should consist of short meaningful phrases; preserve boundaries so artificial pairs spanning aliases do not become useful features. Use `CountVectorizer` with the same features as a count-based comparison. Inspect feature names through `get_feature_names_out()` and retain the sparse document matrix.

For a vocabulary of size V, the catalog matrix X has shape 8 × V. Each row is one garment document and column is one word or bigram. A query vector q is transformed by the already fitted vectorizer into 1 × V. The count form is `tf(t,d) = count(t,d)`. Smoothed IDF is

`idf(t) = ln((1 + N) / (1 + df(t))) + 1`, where `N=8` and `df(t)` is the number of garment descriptions containing term t. The weight is `w(t,d) = tf(t,d) * idf(t)` and L2 normalization divides the row by `sqrt(sum(w(t,d)^2))` if nonzero.

For example, a term occurring in one garment document has IDF `ln(9/2)+1 ≈ 2.50`; a term occurring in all eight has IDF `ln(9/9)+1 = 1`. This gives stronger weight to a distinctive term such as a garment-specific shape word than a common word. The exact vocabulary, frequencies and dimensions are measured from the implemented catalog, and should be shown in the notebook.

### 3.4 Query representation and ranking

Keep positive garment/type words, meaningful shape descriptors, and explicitly recognized type spans. Strip or mask spans that are purely color, pattern, fit, material or negated intent for the type ranking query, while still keeping them for attribute generation. Avoid creating artificial adjacent pairs when removed spans separate two retained tokens. The vectorizer transforms this text with the catalog vocabulary and fitted IDF. For every template, compute

`cos(q,d) = (q · d) / (||q||₂ ||d||₂)`.

With L2-normalized nonzero rows, this is the dot product. Applying `cosine_similarity(q, X)` produces eight scores in `0..1` for these nonnegative features. Rank compatible candidates by descending score, using deterministic order for diagnostic display only. A zero query vector is handled before selection. Scores are similarities, with no interpretation as calibrated probabilities.

**Selection and rejection policy.** Explicit recognized type spans provide a reliable constraint and can resolve a unique candidate directly, with the candidate retrieval scores retained for explanation. For a query without a precise type span, the ranked retrieval result makes the actual selection if sufficient type evidence supports the best candidate. A high score caused by a generic word such as `jacket` needs additional discriminating evidence. Require a meaningful matching garment descriptor (a distinguishing phrase or multiple type cues), a minimum top score and sufficient separation from the next compatible candidate. Use development prompts to choose these thresholds. If two plausible templates cannot be distinguished, return a request for clarification naming suitable choices. If the query has no meaningful type evidence, consider the original fabric-only fallback if applicable. Reject unsupported or unknown requests and prioritize a clear negative constraint over similarity. Do not override uncertainty between genuine type candidates with a fabric fallback.

Illustrative behavior to validate after implementing the real descriptor set:

| Prompt | Intended behavior |
|---|---|
| `red oversized hoodie` | Explicit hoodie template, red base and oversized fit; score and positive token trace available. |
| `short-sleeved crew neck in red` | Retrieval can choose tee if descriptor matches and the calibrated evidence is sufficient; red remains an independent generated attribute. |
| `formal tailored lapel layer` | Retrieval can choose blazer if meaningful type cues and the score margin support it. A single generic style word is insufficient. |
| `blue jacket` | Preserve a recognized exact original alias if it unambiguously maps to one template; otherwise compare compatible jacket silhouettes and clarify close candidates. |
| `white tee with navy polka dots` | Tee, white base, navy pattern color and polka dots. |
| `not red but blue hoodie without stripes` | Blue hoodie with no stripes. |
| `silk` | Preserve a silk blouse fallback when no type evidence conflicts. |
| `black pants` / `something nice` | Refusal or clarification, no new gallery garment. |

The retrieval path is a genuine application of TF-IDF to garment selection. It serves prompts which express silhouette features differently from exact aliases. It also offers ranked alternatives for ambiguous positive type descriptions. The strict parser controls supported types and explicit attributes because raw cosine similarity alone cannot verify exclusions or produce exact custom colors. Compare this hybrid behavior to the existing dictionary matcher to assess whether expanded lexical retrieval improves actual coverage.

### 3.5 Technique explanations for the academic presentation

| Technique | Real application and oral explanation | Advantages | Limitations |
|---|---|---|---|
| Tokenization and lowercasing | Convert the text into inspectable words and punctuation; show the original prompt and token list. | Stable matching across capitalization and word boundaries. | A finite normalization policy misses unusual morphology, spelling and languages. |
| BoW | Represent each garment as counts in a shared vocabulary, compare ranking with cosine using counts. | Simple feature matrix and baseline supported directly by coursework. | Frequent, generic terms may dominate; isolated word counts lose order. |
| Word bigrams | Count adjacent word pairs in the matrix, preserving short type phrases. | Distinguishes phrase-specific terms, interpretable sparse features. | Does not model long-distance syntax; unseen phrases can be absent. |
| TF-IDF | Fit IDF from the fixed eight-document collection, transform a prompt using this same vocabulary and IDF. Derive one term's weight manually using document frequencies. | Highlights distinctive garment descriptors, low CPU cost, no labeled training corpus needed. | Very small corpus has coarse IDF and human-written descriptor dependence; synonyms require explicit coverage; no semantic reasoning. |
| Cosine similarity | Compare directions of query and document vectors; exhibit the eight scores and the term contributions to the best score. | Efficient ranking, less sensitive to length, transparent numeric selection. | Nonzero lexical overlap can be misleading; scores cannot express probability. |
| Phrase/attribute parsing and negation | Show matched spans, fields, aliases, ordered colors, positive and excluded words. Apply exact rules and schema constraints to the selected garment. | Precise customizable results, avoids color or negation errors, easy to explain. | Domain-specific lexical maintenance and restricted scope; ambiguous natural language can require clarification. |
| Score and margin thresholds | Demonstrate validation examples for high and low overlap and close top-two scores. | Allows a conservative unknown/ambiguous response when lexical evidence is inadequate. | Thresholds can be sensitive to descriptor corpus, must be measured on independent prompts. |

## 4. Curriculum traceability matrix

All indices are zero-based indices in the supplied `hw5.ipynb`, including Markdown cells. The inventory provides full supporting details and outputs. This table distinguishes techniques demonstrated in homework from project extensions and deferred techniques.

| Technique | Verified evidence from hw5 | Proposed use or decision |
|---|---|---|
| Lowercasing and NLTK word/punctuation tokenization | Cells 1–4, code and outputs | Direct reuse in production preprocessing and notebook inspection. |
| CountVectorizer BoW | Cells 5–8, 4 × 12 count matrix and displayed features | Direct reuse for count/cosine baseline and interpretability. |
| Bigram count features | Cells 9–12, 4 × 16 bigram matrix | Reuse idea to preserve adjacent type phrases; combined word unigram/bigram TF-IDF is a project extension. |
| TF-IDF | Cells 13–16, 4 × 12 weight matrix, smoothed IDF, L2 normalization | Direct adaptation to the garment catalog and prompts, fit once on catalog documents. |
| Cosine similarity and catalog retrieval | No explicit demonstration | Project extension using the notebook's vector representation to solve ranked garment selection. |
| Domain alias normalization, phrase matching, structured filtering, negation | No explicit demonstration | Project additions for exact attributes and supported intent; preserve/strengthen existing domain rules. |
| Error/ambiguity gates | No explicit demonstration | Project addition for unknown/ambiguous prompts; validate similarity score and margin thresholds. |
| BPE tokenizer | Cells 17–20, 40-entry vocabulary and subword IDs | Deferred. Optional diagnostic for unseen morphology if lexical failures justify subwords. BPE alone cannot resolve the intended garment or attribute semantics. |
| Padded token IDs and trained embedding, bidirectional LSTM, binary sigmoid | Cells 22–28, supervised sentiment model and training predictions | Deferred. Task-specific training data and class design would be needed; simple sparse retrieval fits this eight-template task and avoids the four-training-example evaluation pattern. |
| Autoencoder dimensionality reduction | Cells 30–34, TF-IDF 12 → 3 learned features | Deferred. Eight short documents do not warrant learned compression, which could lose exact domain discriminators. |
| K-means clustering and top feature interpretation | Cells 30, 34–36, cluster assignments and top words | Deferred. Existing garment categories are the target structure; clustering does not solve per-query generation. Clustering could be evaluated only for a larger exploratory catalog later. |
| Train/validation/test and accuracy/F1 | Cell 29 (Markdown suggestion) | Adopt independent development and held-out test prompts and implement metrics. Current task uses a fixed catalog for feature fitting and no trained supervised classifier. |
| Silhouette score | Cell 37 (Markdown suggestion) | Deferred along with clustering. |
| Transformers/BERT | Absent from the authorized notebook | Deferred. No demonstrated need for this closed-domain application. |
| Retrieval, rejection, field and latency metrics | Absent from the supplied notebook | Add task-specific quantitative evaluation in the project and notebook. |

The authorized notebook demonstrates supervised binary sentiment classification using BPE, an embedding and a BiLSTM, and unsupervised autoencoder plus K-means operations. Neither model is a Transformer or a garment-ranking model. The saved LSTM accuracy is measured on the four training reviews. A stronger project evaluation will use independent labeled prompts even though the deployed retrieval has no supervised training phase.

## 5. Optional neural methods

Recommend the traditional pipeline without BERT or another Transformer for the initial migration. Eight predefined template families, finite attributes, deterministic graphics schema and a limited prompt length make lexical ranking plus precise parsing a good fit. A BERT embedding model might improve paraphrased or semantically distant type descriptions if the held-out results reveal weak recall that synonym/descriptor refinement cannot solve. A later model experiment would need an approved model selection, clear labels, measured ranking and rejection quality on the same independent queries, CPU startup/inference latency, and a check that attribute constraints remain exact. Transformers require no forced use in the project and are absent from the only authorized coursework reference.

General-purpose classification (logistic regression, Naive Bayes or neural models) is also unnecessary at this stage because a dictionary and eight catalog documents already define the available labels. Classification would require labeled prompt data. It could be considered only if retrieval fails to meet a concrete measured need.

## 6. Evaluation plan

Create a small fixed annotated English query dataset with realistic safe, ambiguous, unsupported and varied inputs. Aim for about 160–200 human-reviewed prompts, covering all eight template families, existing regression examples, fabric-only requests, combinations of attributes, alternate phrasing not found in exact aliases, negations and multiword colors, unsupported categories, ambiguous choices, typos, zero-overlap text and invalid input. Record expected template ID or rejection/clarification, explicit field values and exclusions, and expected fully resolved attributes where unambiguous. Label expected semantics independently of what the algorithm currently predicts. Keep regression cases separate from the independent ranking test. Report annotation ambiguities and actual sample counts.

Stratify the labeled dataset across accepted classes and rejection categories and split prompt groups into development and held-out test partitions (approximately half each, subject to adequate class coverage). Group near duplicates, paraphrases and prompts built from the same authored template or repeated pattern so they cannot leak across partitions. The initial canonical catalog and descriptor corpus are fixed independently of these prompts. Fit the vectorizers on the catalog only. Tune the retrieval score/margin thresholds and any revised aliases using development data. Freeze descriptors, thresholds and rules before evaluating held-out prompts and save the exact split and configuration. This adapts the independent-evaluation principle proposed in homework cell 29 without pretending that a supervised model was trained. Keep the final test cases independent of subsequent improvements.

Evaluate these approaches fairly on the same labeled inputs:

- Legacy dictionary/Compromise behavior from the source commit, including the existing tests, for end-to-end regression comparison.
- New Python attribute/type rules alone, for the value added by lexical retrieval.
- BoW unigram/bigram + cosine retrieval with the same descriptor corpus and compatible-candidate policy; calibrate its own thresholds using development data.
- Proposed unigram/bigram TF-IDF + cosine, using the same corpus, preprocessing, parser and evaluation split. Optionally compare unigram-only TF-IDF to quantify any improvement from bigrams.

| Metric | Purpose |
|---|---|
| Top-1 accuracy, Recall@3 and MRR over accepted queries with a labeled template | Measure whether the desired template ranks first or appears among the first three. MRR is the mean reciprocal rank `1/rank`, zero if not retrieved. Report pure retrieval results before the acceptance gate and the final resolved template results separately. |
| End-to-end exact template accuracy and macro-F1, confusion matrix including refusal/clarification | Assess successful resolution and confusion across all eight categories plus unsupported/ambiguous outcomes. Use macro averaging to expose less frequent classes. |
| Accepted/low-evidence and unsupported/ambiguous rejection precision/recall and false-accept rate | Quantify whether the system creates a garment when it should not, and whether legitimate requests are accepted. Show actual counts. |
| Attribute extraction precision/recall or accuracy per explicit color, material, pattern, fit and exclusions | Verify specific fields that the user asked for, measuring omissions and wrong values, including multiword and negation cases. |
| Joint resolved-field exact match | Verify correct garment plus all requested attributes and compatible defaults, ignoring generated UUID and display text variations. |
| Parser/service latency | Record warm per-request p50/p95, cold startup/index build time, actual environment, sample sizes, and optionally frontend request overhead. No measured claim is available until the implementation runs. |
| Original workflow regression tests and integration checks | Confirm valid JSON contract, existing NLP regression prompts, gallery insertion and rendering, custom uploads, all eight silhouettes, palette and fitting values, error handling, tracking, snapshots, gesture controls, body scan, projection and download/storage features. |

For retrieval metrics, count only prompts with a unique relevant template and define the top-k candidate set consistently. A forced ranker can show a top candidate even for irrelevant text, so report refusal metrics separately and avoid treating high similarity as legitimate intent. Include a focused disambiguation and negation test suite and reproducible evaluation report with measured failures and representative examples. Verify two-color order, six-digit hex override, exact fit clamps, server reset/concurrent responses producing unique IDs, invalid input, unavailable backend, and no unintended gallery mutation on failure. Existing browser-local synthetic pose, physics and avatar regression tests remain in place. Exercise browser integration with demo media and a real webcam only if available. Keep measured performance reproducible and explain the limitations of the modest dataset.

## 7. Educational notebook

The notebook imports the actual project functions and the canonical catalog so demonstrations and measurements match runtime behavior. Keep student-readable calculations and intermediate variables, separate short calculation and output cells, include commented inspection prints as prescribed by the user's notebook style, then execute from a fresh kernel in order. Suggested sections:

1. Show the eight template records and descriptor texts, sample raw prompts, token spans and normalized words. Inspect a multiword color and a negated attribute example.
2. Display matched fields, exclusions, type text, and the reason for any ambiguity. Visualize the relationship between raw prompt, parser and index.
3. Fit or load the same CountVectorizer and TfidfVectorizer from production. Show vocabulary, actual sparse matrix dimensions and a bounded dense feature preview. Select one word/bigram to compute term counts, df, smoothed IDF and the normalized feature weight manually; compare with scikit-learn output.
4. Transform a query through the fitted vectorizer, show vector dimensions and a worked dot product or contribution table, then display the eight cosine scores in a labeled bar chart. Compare exact alias, ranked lexical retrieval, ambiguous and zero-vector prompts.
5. Show selected template, applied attributes, generated garment fields and reply, including color normalization, fit and pattern examples.
6. Run the evaluation implementation on the frozen dataset. Display ranking and classification metrics, confusion matrix, rejection errors, relevant examples, and latency summary. Compare rules-only, BoW and TF-IDF variants with the measured data.
7. Summarize homework evidence versus extensions and discuss lexical limitations and cases that would justify a future semantic model.

Use concise Markdown, visible intermediate representations and clear titles/axes. Rebuild from a clean virtual environment and restart/run all cells; keep a runnable notebook with real outputs and no fabricated results. The academic review should challenge whether the ranker actually changes outcomes, whether rejection is effective and whether every metric, formula and claim is reproducible.

## 8. Expected risks and mitigations

| Risk | Design response |
|---|---|
| Latest branch has Rust/WASM and body scan dependencies | Base the independent Python branch on that current frontend; preserve browser compilation and use existing tests. Python changes the stylist boundary. |
| Catalog inconsistency or mismatched generated fields | Use one shared catalog, preserve exact schema and defaults, validate and test generated objects against JS consumption. |
| Eight-document TF-IDF corpus has sparse lexical evidence, potentially low gains | Use honest alternate baselines and disjoint evaluation; add only meaningful reviewed descriptors. Unknown or vague commands remain unresolved when evidence is inadequate. |
| Descriptor aliases may overfit evaluation or accidentally create broad generic matches | Freeze corpus before final test, group related query variants, guard candidate eligibility and rejection rules, calibrate on development prompts. |
| Ambiguity and negation, malformed color or contradictory attributes | Implement scoped token rules and explicit clarification; retain first/second color semantics for valid requests and preserve original fit defaults. Collect targeted tests for changes. |
| New service dependency and startup | Run backend and Vite with documented commands, handle network/service recovery, fit index once and keep all animation and tracking local. |
| Python 3.14 package compatibility | Verify interpreter/dependency installation after approval, select a compatible interpreter in an isolated environment if needed, and document pinned tested dependencies. |
| Concurrent generated ID collision or accidental mutation of template | Use unique IDs, independent copies, test restart/concurrent requests. |
| Limited natural language and physics semantics | Explain supported English vocabulary, limited negation and no conversational context. Preserve the existing material-texture/shape-physics distinction. |
| Evaluation sample size and annotation subjectivity | Report dataset provenance, counts, disagreement cases, baseline comparisons and observed errors. Make claims proportionate to test evidence. |

After explicit approval, inspect Git status, protect existing untracked `output/` and any changed files, inspect `python-version` if already present, and create the new branch only when safe. Implement backend, integrate frontend, run evaluation and notebook, refresh Graphify for the Python implementation, and complete the README, migration summary, and academic review on that branch. No installation of supplemental skills is necessary for the design or expected implementation.
