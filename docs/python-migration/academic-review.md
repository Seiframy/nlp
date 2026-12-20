# Academic review of the Python stylist

**Verdict.** This is a defensible traditional NLP project for an eight-template fitting room. Present it as a hybrid of phrase rules and lexical retrieval. The strongest evidence is the six extra correct decisions on 96 held-out prompts when retrieval is enabled. The clearest weakness is that the system asks for clarification on ten of the sixteen descriptive requests.

## What the system actually learns

The vectorizers fit a vocabulary and document frequencies on eight hand-written garment descriptions. Each description combines a type label, aliases and silhouette phrases. The 75 development prompts guide the acceptance thresholds. The 96 evaluation prompts measure performance after that choice. No supervised classifier is trained. The camera and pose system consume the selected garment through the interface and play no part in text ranking.

I checked the source of the supplied 38-cell `hw5.ipynb`, the [coursework inventory](curriculum-inventory.md), the [approved design](proposed-architecture.md), the implementation and the [measured results](evaluation-report.md). Cell numbers start at zero and include Markdown. I independently reproduced 62/75 development decisions with rules and 75/75 with each ranker, then 78/96 and 84/96 respectively on the held-out prompts using `INDEX.resolve`.

## Technique-by-technique defense

| Method and source | Purpose and operation | Course evidence | What to demonstrate and challenge |
|---|---|---|---|
| Lowercasing and tokenization, [nlp.py](../../backend/nlp.py) `tokenize` and `parse_prompt` | Map a string to an ordered token sequence with original character spans. Normalize selected word forms and contractions. | Cells 3–4 show lowercasing and NLTK word and punctuation tokens. Span tracking and normalization rules are extensions. | Compare the raw and normalized forms of `T-shirts`. A whitespace split is simpler but leaves punctuation attached. |
| Phrase matching and exclusions, `find_matches`, `parse_prompt`, [lexicon.py](../../backend/lexicon.py) and [garments.py](../../backend/garments.py) | Match longest token spans per field. Keep positive and excluded values separately. Reject conflicts and mask attribute spans during shape retrieval. Copy the selected template and apply requested values. | Project extension. Cell 23 discusses negation in sentiment analysis using a different method. | Trace `not red but blue hoodie without stripes`. Plain keyword search loses polarity. The hardest part to defend is where a negation ends. |
| Counts and word bigrams, `features` and `GarmentIndex.__init__` | Count occurrences of each feature in a document. Adjacent pairs preserve local order. Boundaries stop pairs from crossing separate descriptors or masked spans. | Cells 5–8 and 9–12 demonstrate separate count matrices. The shared custom analyzer combines them and omits standalone `a` while keeping `a line`. | Show the count for `hooded pullover`. Unigrams alone would simplify the representation. The experiment does not isolate the benefit of bigrams. |
| Smoothed TF-IDF, `GarmentIndex.__init__` | For count c and document frequency df, weight each term by c × [1 + ln(9 / (1 + df))]. Divide each nonzero row by its Euclidean norm. Rarer features receive more weight. | Cells 13–16 demonstrate the same weighting and normalization on four reviews. The project applies them to eight garment documents. | Derive one IDF below. Count cosine is a credible simpler alternative given its equal template accuracy. |
| Cosine ranking, `GarmentIndex.scores` | Transform the query with the fitted vocabulary. Compute (q · d) / (‖q‖₂ ‖d‖₂) for nonzero vectors. Normalized TF-IDF rows give the same result by dot product. Zero vectors yield zero similarity in scikit-learn. | Project extension of the normalized representation in cell 14. | Explain why this is a similarity score with no probability calibration. Counting shared features would ignore relative frequencies and document length. |
| Template selection, `GarmentIndex.resolve` | Resolve precise aliases directly after conflict checks. For retrieval, require distinctive evidence, compatible candidates, a top score ≥ 0.24 and a gap ≥ 0.08. Conflicting distinctive phrases trigger clarification. Broad aliases and material defaults cover other cases. | Project policy. Cell 29 suggests validation in prose. It supplies no garment thresholds. | Compare the best two scores. Always choosing the highest score would also choose a garment on weak evidence. Several threshold pairs tied on development data. |
| Evaluation, [evaluate.py](../../evaluation/evaluate.py) `case_result`, `rank_metrics` and `summarize` | Accuracy counts exact template or rejection decisions. Class F1 = 2TP / (2TP + FP + FN). Known macro-F1 averages eight class scores. MRR averages reciprocal ranks with zero for missing matches. | Cell 29 proposes accuracy and F1. The project implements them and adds ranking, rejection, attribute and latency metrics. | Explain how a rejection can be correct. Accuracy alone hides performance on the difficult descriptive subset. |

## A worked oral demonstration

Enter **hooded pullover in teal**. The parsed color is stored separately and the retrieval query becomes `hooded pullover in |`. The fitted vocabulary retains three features. The matrix has shape 8 × 120, the query 1 × 120 and the score vector 1 × 8 before sorting.

| Feature | Catalog documents containing it | Smoothed IDF |
|---|---:|---:|
| hooded | 1 | 1 + ln(9/2) = 2.5041 |
| pullover | 2 | 1 + ln(9/3) = 2.0986 |
| hooded pullover | 1 | 1 + ln(9/2) = 2.5041 |

Each query count equals one. Divide the three weights by the square root of their squared sum. The normalized query scores **0.5218** for the hoodie and **0.0817** for the tee. The gap is **0.4401**. The distinctive phrase and both numerical tests support the hoodie, and garment generation applies teal. Compare this with `blue hoodie`, where the precise alias alone selects the template.

## How much of the result comes from NLP retrieval?

The TF-IDF system took 48 precise alias decisions, six broad alias decisions, six retrieval decisions and four fabric fallbacks. It rejected 32 requests. Six retrieval decisions account for the improvement from 78 to 84 correct decisions. Comparing the complete system with the original JavaScript score of 62 also includes improvements to the rules. Crediting all 22 additional successes to TF-IDF would be misleading.

On the 16 descriptive prompts, the expected garment ranked first 12 times and appeared within the first three 14 times. Only six passed selection. Six correct first choices were lost to conservative acceptance rules. The other four cases need better ranking or vocabulary coverage. Ranking uses compatible candidates with positive scores, so explicit aliases can narrow the list to one garment. The descriptive subset is the more revealing retrieval test.

BoW and TF-IDF each achieved 84/96. They disagreed on two descriptive cases. This supports the usefulness of retrieval in this system and leaves the benefit of IDF uncertain. The 125 correct field checks cover specified attributes. All sixteen descriptive prompts lack field labels. Correct template and all requested fields together were achieved on 62/72 accepted examples.

## Limits and next experiments

- **Word coverage.** The fallback turned a silk necktie into a blouse and a fleece beanie into a tee. Check for unknown garment nouns before applying a fabric default. Preserve genuine material-only requests.
- **Negation scope.** In a separate probe, `do not give me a red hoodie` excluded red and selected a hoodie. The scope rule ends when the field changes from color to type. A clarification would be safer for a negated whole request. This probe is outside the frozen benchmark.
- **Sample design.** Synthetic prompts from one evaluator give limited evidence about real shoppers. Collect independently labeled descriptions and refusals, group close paraphrases, and reserve a new test set before changing vocabulary or thresholds. Compare the existing policy with simpler counts and a unigram-only variant.
- **Model choice.** Cells 17–20 cover BPE, 22–28 cover sentiment with a BiLSTM, and 30–36 cover compression and clustering. These solve different problems. The supplied homework contains no BERT example. A larger vocabulary or a neural model would need evidence of better decisions on new descriptions at an acceptable cost.

## Oral exam questions

1. Which values are learned from the eight documents, and which decisions come from the development set?
2. Why does `hooded pullover` contribute three features, and how does the parser keep `teal` available for rendering?
3. What happens to IDF when a term occurs in every document? Why does the answer equal one?
4. When does a dot product equal cosine similarity? What happens when every query word is unseen?
5. Why can a precise alias succeed below the retrieval threshold?
6. How can the expected garment rank first in 12 descriptions but only six produce the correct garment?
7. Why do perfect annotated field scores coexist with ten false rejections?
8. Which comparison isolates the value of retrieval? Which one tests IDF weighting?
9. How would you repair the necktie and negation failures while keeping the next evaluation independent?
10. What evidence would justify replacing the current lexical representation with a neural model?
