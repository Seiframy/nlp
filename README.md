# Atelier AR Try-On — Python NLP version

A webcam-based virtual fitting room with a natural-language clothing stylist. Python interprets the requested garment and its attributes using NLTK, scikit-learn and traditional NLP. The JavaScript frontend uses MediaPipe, Three.js and a Rust cloth engine compiled to WebAssembly for live fitting and 3D scans.

## Run locally

Install Python 3.14, Node.js 22 and the [Rust toolchain](https://rust-lang.org/install/). On Windows, open a new terminal after installation so Cargo and Rustup are available.

Clone and select the Python branch if needed.

```powershell
git clone -b python-version https://github.com/Seiframy/nlp.git
cd nlp
```

Install the dependencies once from the project directory.

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
rustup target add wasm32-unknown-unknown
npm.cmd ci
```

For the exact Windows/Python 3.14.3 environment used for evaluation and the notebook, use `-r requirements-lock.txt` in place of `-r requirements-dev.txt`. For just the application, `requirements.txt` is sufficient.

Start the Python backend in one terminal.

```powershell
.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Start the frontend in a second terminal.

```powershell
npm.cmd run dev
```

Open the localhost address printed by Vite (normally `http://localhost:5173`). Allow access to the webcam, or choose Demo mode to try the application without a camera. The Python API is available at `http://127.0.0.1:8000/docs`. Both Vite development and preview send `/api/stylist` requests to port 8000.

Enter a request such as `white tee with navy blue polka dots`, `blue oversized hoodie` or `hooded pullover in teal`. The last example uses lexical garment retrieval. The form creates an item in the existing gallery, ready for the fitting experience. The model runs locally. No model weights or NLTK corpus downloads are required.

The development, test and production-build commands compile the Rust module automatically. For the projector demo, connect the laptop using HDMI and open the application in a fullscreen browser.

## Test and build

```powershell
.venv\Scripts\python.exe -m pytest backend
npm.cmd test
npm.cmd run build
npm.cmd run preview
```

With the backend and development frontend running, use a third terminal for the live integration tests.

```powershell
npm.cmd run test:integration
```

After `npm.cmd run build`, restart the Python backend using the same Uvicorn command. It also serves the production frontend at `http://127.0.0.1:8000/`, allowing the demo to run as a single local server.

## Architecture

- `rust/src/pose.rs` extracts the 3D body rig from MediaPipe landmarks.
- `rust/src/cloth.rs` cuts the sewn garment to the tracked body and simulates it with XPBD: fabric stiffness, gravity, air, friction and collision with an elliptical torso and rounded arms.
- `src/physics/rustPhysics.js` loads WebAssembly and transfers typed arrays between the browser and Rust.
- `src/vision`, `src/render` and `src/clothes` handle camera input, browser rendering, garment textures and gestures. The stylist form sends a text prompt to the Python API.
- `src/clothes/garmentCatalog.json` defines the eight shared garment templates.
- `backend/` tokenizes prompts, extracts attributes, ranks garments and returns a JSON garment and reply through FastAPI.

```mermaid
flowchart LR
  A[Stylist prompt] --> B[Python FastAPI]
  B --> C[NLTK tokens and attribute parsing]
  D[Shared garment catalog] --> E[Unigram and bigram TF-IDF]
  C --> E
  E --> F[Cosine ranking and garment generation]
  F --> G[JavaScript gallery]
  H[Camera or demo] --> I[MediaPipe tracking]
  G --> J[Three.js and Rust WASM fitting]
  I --> J
  J --> K[3D scan and projection]
```

The `main` branch contains the original JavaScript implementation. `rust-experiment` contains browser/Rust fitting and `rust-hologram` adds the guided 3D scan. `python-version` builds on `rust-hologram` with Python NLP.

## NLP coursework and evaluation

The catalog is represented with word unigrams, bigrams and TF-IDF, based on the vectorization topics in `hw5.ipynb`. Cosine similarity and domain-specific phrase rules extend those representations to garment selection and exact customization. The rules-only and count-based approaches provide evaluation baselines. Transformers are unnecessary for the eight-template vocabulary and were not used.

- [Repository analysis](docs/python-migration/repository-analysis.md)
- [Verified curriculum inventory](docs/python-migration/curriculum-inventory.md)
- [Approved architecture and curriculum traceability](docs/python-migration/proposed-architecture.md)
- [Frontend integration](docs/python-migration/frontend-integration.md)
- [Evaluation method and benchmark](docs/python-migration/evaluation-report.md)
- [Measured benchmark results](evaluation/results.json)
- [Voice and stylist commands: schema, dataset, intent classifier, results](docs/stylist-commands.md)
- [Educational notebook](notebooks/stylist_nlp.ipynb)
- [Academic review](docs/python-migration/academic-review.md)

Open the notebook in VS Code and select the project's `.venv` Python kernel. It was executed from a fresh kernel, with all 35 code cells passing. To reproduce execution from the project root, run:

```powershell
.venv\Scripts\python.exe -c "import nbformat; from nbclient import NotebookClient; nb=nbformat.read('notebooks/stylist_nlp.ipynb',as_version=4); NotebookClient(nb,timeout=120,kernel_name='python3').execute(); nbformat.write(nb,'notebooks/stylist_nlp.ipynb')"
```

The local code-only Graphify index is in `graphify-out/graph.html`. It includes the Python and browser/Rust code (352 nodes, 736 edges and 13 communities). Its generation and limitations are recorded in the [repository analysis](docs/python-migration/repository-analysis.md).

The 96-prompt synthetic benchmark recorded 87.5% template accuracy for both Python TF-IDF and BoW, compared with 81.25% for Python rules and 64.58% for the original JavaScript stylist. Descriptive-only selection was correct on 6 of 16 prompts for both rankers. These results reflect a small synthetic test set, and real shopper prompts may perform differently.

Run the evaluation from the project root using `.venv\Scripts\python.exe -m evaluation.evaluate`. The evaluation recreates the historical JavaScript baseline from Git and can install its pinned dependency in an isolated temporary folder.

## Prototype 3 - guided 3D fitting scan (`rust-hologram`)

1. Open the webcam fitting room and choose a garment. Stand far enough away that your head, arms, and feet are visible.
2. Select **Save 3D scan**. Turn through the guided front, right, back, and left views while keeping the same stance and garment settings. Auto capture takes each correctly aligned view after a short hold; manual capture and retake controls are also available.
3. Select **Build 3D model**. The Rust/WebAssembly engine estimates a volumetric body from the front pose, adjusts body thickness using side silhouettes, and projects the four masked RGB captures onto the geometry. The virtual garment is preserved from the front fitting capture.
4. Rotate or zoom the result, use **Project fullscreen** for the projector, or download the PNG photo and GLB 3D model. The latest model and photo are saved locally in the browser and can be reopened with **Saved model**.

The scan is a pose-based reconstruction with estimated geometry and multi-view colors. Keep the camera stationary, turn on the spot, and use consistent lighting. The result depends on pose visibility, silhouette segmentation, and how closely the four angles line up. No additional hardware, external reconstruction service, or cloud upload is required. The demo actor illustrates the scan workflow using a simplified body mesh.

Relevant research: [PoseWear](https://github.com/atuizz/posewear) is a creative reference and visual generation studio; [PIFuHD](https://github.com/facebookresearch/pifuhd) and [4D-Humans](https://github.com/shubham-goel/4D-Humans) are examples of learned human reconstruction methods for future higher-fidelity experiments.
