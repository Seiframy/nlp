# Verified NLP curriculum inventory

Reference: `lab/hw5/hw5.ipynb` from the NLP course, supplied by the project team.

All cell indices below are **zero-based**, including Markdown cells. The notebook has 38 cells (10 Markdown, 28 code); code execution counts run from 1 through 28 in order. Findings come from the notebook source, Markdown and saved outputs. These outputs were inspected, and the notebook was not re-executed. No other coursework was inspected. The notebook is titled Question 2 and contains two parts, feature extraction and deep learning.

## Demonstrated techniques

| Technique | Cell evidence | Implementation and result | Potential contribution to Atelier AR |
|---|---|---|---|
| Lowercasing and word/punctuation tokenization | 1–4 | A list comprehension lowercases four reviews, NLTK `wordpunct_tokenize` splits them, and the tokens are printed. All four reviews have five words. | Establish a normalized representation shared by catalog descriptors and prompts. Inspect tokens for garment type, color, material, and adjacent modifiers. Preserve negation and meaningful punctuation or normalize them explicitly. |
| Bag of words (BoW) | 5–8 | `CountVectorizer(tokenizer=wordpunct_tokenize, token_pattern=None)` produces a dense 4 × 12 count matrix, with vocabulary from `get_feature_names_out()`. Pandas displays each row and feature. | Provide a count-based retrieval baseline and a transparent view of matching terms. Distinguish frequency from weighted importance. BoW alone ignores order and gives common and rare terms equivalent treatment for equal counts. |
| Word bigram counts | 9–12 | `CountVectorizer(..., ngram_range=(2,2))` makes a 4 × 16 matrix; e.g. `not great` appears only in D4. | Represent adjacent terms such as `long sleeve`, `light blue`, or `high waist` where supported by catalog and query. Mixed unigram/bigram features would extend the notebook's separate bigram experiment. Adjacent n-grams have limited scope for more distant relationships or negation. |
| TF-IDF | 13–16 | `TfidfVectorizer` with the same word tokenizer, default smoothing and L2 normalization. A 4 × 12 matrix and 12 IDF weights are displayed. | Weight descriptive, discriminative garment terms more than generic terms. Fit on searchable catalog documents once, transform incoming requests in the same feature space, and rank compatible candidates by cosine similarity. Ranking itself is an application extension. |
| Byte pair encoding (BPE) | 17–20 | Hugging Face `tokenizers`: `Tokenizer(BPE(unk_token="[UNK]"))`, `WhitespaceSplit`, `BpeTrainer(vocab_size=40, special_tokens=["[PAD]", "[UNK]"])`, `train_from_iterator`, `encode_batch`; vocabulary, subwords and IDs printed. Examples `phone` → `pho`, `ne`; `battery` → `bat`, `tery`. | Could provide a subword representation for unseen garment word forms if lexical retrieval proves inadequate, but requires a suitable corpus and scoring/model layer. BPE alone provides neither semantic synonym matching nor color/attribute extraction. Unnecessary as an initial baseline. |
| Padded token IDs and learned embeddings | 22–25 | `pad_sequences(..., padding="post", value=pad_id)` pads BPE arrays to common length; `[PAD]` ID 0. `Embedding(vocab_size,16,mask_zero=True)` is trained as part of the classifier. | Alternative representation if supervised neural classification is ultimately justified. Requires training data and reliable masking. The already interpretable sparse representation is more directly useful for catalog search. |
| Supervised binary sentiment analysis with bidirectional LSTM | 23–28 | BPE IDs → embedding → `Bidirectional(LSTM(16))` → sigmoid `Dense(1)`. Binary cross-entropy loss, Adam optimizer, 100 epochs, accuracy metric; threshold ≥ 0.5. Predictions exactly match the four training labels. | Illustrates supervised sequence classification and context, but garment selection instead needs categories/attributes or ranked catalog items. A BiLSTM would require appropriately labeled garment prompts, validation, and evidence of benefit. Binary sentiment itself does not solve garment selection. |
| TF-IDF autoencoder (unsupervised dimensionality reduction) | 30–34 | Dense autoencoder maps 12 → 8 (ReLU) → 3 (linear) → 8 (ReLU) → 12 (linear). Adam minimizes reconstruction MSE over 100 epochs. A separate encoder maps documents to three-dimensional features. | Could compress a large feature space for exploratory catalog grouping if scale and measured quality warrant it. Can discard precise color/material distinctions and adds training complexity. Sparse TF-IDF is a preferable starting representation for search. |
| K-means clustering and topic interpretation | 30, 34–36 | `KMeans(n_clusters=2, random_state=42, n_init=10)` clusters the three-dimensional features. Original labels are excluded from fitting. Mean original TF-IDF weights by cluster are sorted, and three highest terms are printed. | Could discover themes in a large catalog or analyze query logs offline. Existing garment categories offer direct searchable labels; unsupervised clusters are not needed to rank individual items or reliably infer exact garment intent. |

## Mathematics and recorded outputs

### Traditional features

- The four review labels are one Positive/three Negative and two Quality/two Delivery (cell 2). The texts are lowercase English. The BoW vocabulary is `battery, but, delivery, great, is, life, not, phone, slow, the, very, was` (cell 8). Each document has five nonzero count features. Bigram features count adjacent pairs, four per document in this example (cell 12).
- Count vector entries are term frequencies, `tf(t,d) = count(t,d)`. By the default scikit-learn convention documented in the notebook, `idf(t) = ln((1 + N)/(1 + df(t))) + 1`. The raw weight is `tf(t,d) × idf(t)`. L2 normalization divides each document vector by `sqrt(sum(weight²))` for a nonzero vector.
- Cell 16 reports IDF 1.2231 for `great` (three of four documents), 1.5108 for `battery` (two), and 1.9163 for `life` (one). In D1, `battery` has normalized weight 0.4635 and `great` has 0.3752. These match the above formulas to the displayed rounding precision.
- Cosine similarity is a **proposed project extension** of cell 14's normalized representation. `cos(q,d) = q·d/(||q||₂ ||d||₂)` equals the dot product for nonzero unit vectors. A query with no in-vocabulary features has no meaningful lexical score. Handle this explicitly and retain distinct query attributes, especially exclusions, independently of raw lexical similarity.
- BPE merges frequent neighboring symbols into vocabulary entries until the training stopping condition (target 40 vocabulary entries here). The saved vocabulary has 40 entries including two special tokens. Encoded document lengths are 7, 10, 11 and 10; post-padding gives a 4 × 11 integer input. No held-out text examples are encoded in the notebook.

### Neural models and clustering

- Binary labels are `y = [1,0,0,0]`. The 40 × 16 learned embedding has 640 parameters. A 16-unit LSTM per direction yields 32 output features and `2 × 4 × 16 × (16 + 16 + 1) = 4,224` parameters. The dense output has `32 + 1 = 33` parameters. Cell 28 records 4,897 trainable parameters and 14,693 total including optimizer state.
- The sigmoid maps the output logit `z` to `p = 1/(1+exp(-z))`; binary cross-entropy is `-mean(y log(p)+(1-y)log(1-p))`. The displayed final training accuracy is 1.0, with all four predictions correct. The classifier is much larger than its four-example training set. Neither probabilities nor held-out predictions are printed. Cells 25 and 26 contain Keras warnings that bidirectional and LSTM layer masks are being dropped. The requested mask behavior is therefore not verified by this run.
- Autoencoder dense layer parameter counts in cell 36 are 104, 27, 32, and 108. The trainable total is 271 and the total including optimizer state is 815. The reconstruction target is the original TF-IDF array, with MSE `mean((X-X_hat)²)`. The learned 3-dimensional features themselves are not printed. K-means minimizes squared Euclidean distances from each feature to its assigned center (with iterative reassignment and centroid updates). Code uses scikit-learn; updates are not implemented manually.
- Cell 36 records D1–D3 in cluster 0 and D4 in cluster 1. The top terms are `[phone, the, delivery]` and `[life, not, battery]`. Original Quality labels are D1 and D4, while Delivery labels are D2 and D3. The output clusters (3/1) differ from the given topic groups (2/2). No clustering evaluation is reported. This illustrates the mechanics of unsupervised discovery and its limitations on tiny data.

## Evaluation discussed in Markdown, without implementation

| Cells | Content | Status |
|---|---|---|
| 21 | Four review demonstration only, with a larger corpus suggested for testing | Explicitly acknowledges limited data |
| 29 | Train/validation/test split for 10,000 reviews, BPE/LSTM trained on train partition, validation-based model selection, accuracy and F1 on test | Suggested only; no splits, F1, validation, or test run in code |
| 37 | TF-IDF + autoencoder features, compare cluster counts using silhouette score, name topics from top words | Suggested only; no silhouette score or cluster-count comparison in code |

Cell 28 is the only supervised accuracy output. It concerns the training set and is insufficient evidence of out-of-sample performance. The educational project can borrow the train/validation/test discipline where applicable and implement independent testing for retrieval tasks, with annotated prompt-to-catalog relevance and ranked metrics such as top-1 accuracy, recall@k and MRR. These are project additions, as are latency and attribute extraction accuracy. Catalog vocabulary fitting may use the fixed available catalog, while labeled prompt variants used to tune retrieval behavior should remain distinct from the test queries.

## Libraries and implementation level

| Library | Verified usage |
|---|---|
| NumPy | Arrays for labels; thresholding with `np.where`; mean feature weights and `np.argsort` for cluster terms |
| pandas | DataFrames for BoW, bigrams, TF-IDF, IDF, classification results and cluster assignments |
| NLTK | `nltk.tokenize.wordpunct_tokenize` |
| scikit-learn | `CountVectorizer`, `TfidfVectorizer`, `KMeans` |
| Hugging Face Tokenizers | `Tokenizer`, `BPE`, `BpeTrainer`, `WhitespaceSplit` |
| TensorFlow / Keras | Seed, `Sequential`, functional `Model`, `Input`, `Embedding`, `Bidirectional`, `LSTM`, `Dense`, `pad_sequences` |

The notebook uses established library implementations with straightforward data preparation, model construction, training and visible output. The mathematical explanations are concise and mostly descriptive; the formulas in this report are explanatory derivations of the techniques. There is no manual implementation of vectorization, BPE merges, recurrent gates, backpropagation, or k-means. The saved notebook metadata identifies a Python 3 kernel; exact package versions are unspecified. There are no plots or visualization-specific imports, only tables and textual output.

## Recommended traceability for the migration

Implement a traditional lexical retrieval pipeline that performs the real garment-selection task. Lowercase, tokenize, build a catalog feature representation using word unigrams and relevant bigrams, and preserve fitted vocabulary and IDF when vectorizing prompts. Use cosine over the TF-IDF representation to rank available garments. Demonstrate BoW ranking as an interpretable baseline in evaluation and the educational notebook. If the catalog contains structured attributes, use category, color, material and other supported constraints to handle precise intent and prevent a high textual similarity score from selecting a conflicting item. Explicit aliases or normalization can bridge variants, and negation handling should prevent excluded attributes from becoming positive signals. Evaluate ambiguous and unknown prompts independently and retain the app's existing error/fallback behavior.

BoW, bigrams, TF-IDF and tokenization have direct evidence in cells 3–16. Combined unigram/bigram TF-IDF, cosine retrieval, domain query parsing, structured filtering and the proposed evaluation metrics extend those demonstrations to the actual application. Keep these provenance distinctions visible in the final academic notebook and presentation.

The notebook does not demonstrate cosine similarity, edit distance, character n-gram retrieval, stemming, lemmatization, stopword removal, synonym mapping, regex-based attribute extraction, POS tagging, NER, classical supervised classification (Naive Bayes, Logistic Regression, SVM), Word2Vec/GloVe, attention, Transformers or BERT. Some of these may legitimately serve the application as additional techniques, but no claim about their coursework use can be established from the authorized reference alone. The observed learned embedding is a task-trained Keras layer, and BPE is a subword tokenizer. Neither establishes a Transformer demonstration.

The initial migration should prefer the simple verified lexical features, with the genuinely necessary retrieval and attribute logic. Additional neural models should be considered only when lexical evaluation reveals a specific measurable unmet need and sufficient data exists for an honest comparison.
