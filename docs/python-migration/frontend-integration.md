# Frontend integration

The JavaScript interface now sends a trimmed description to the Python stylist through `POST /api/stylist`. The request contains only `{"prompt": "..."}`. A compatible success response contains a complete garment and a reply, or a null garment and a clarification reply. The adapter checks the response, including all required palette, physics and fit properties, before the application can add a garment to its gallery.

Both Vite development and preview proxy `/api` to `http://127.0.0.1:8000`. The gallery displays returned text through DOM text properties. An unavailable service, non-success HTTP response or malformed response reaches the existing error branch before changing the gallery.

The shared catalog is `src/clothes/garmentCatalog.json`. It was generated directly from the original JavaScript exports, which retain the same names through the catalog module. Compromise and its transitive dependencies have been removed from the package manifest and lockfile. The original installed copy is available locally for legacy evaluation.

## Verified checks

Environment: Windows, Node.js 22.14.0, npm 10.9.2, Vite 5.4.0.

| Check | Result |
| --- | --- |
| Exact deep equality with the source branch catalog using Node's strict assertion | Passed, including eight garments and all five categories |
| `npm.cmd test` | Passed. Rust WASM build, eight garment physics simulations, pose rig, filtering, gesture controls, body reconstruction and clearance checks, plus stylist adapter unit tests |
| `npm.cmd run build` | Passed. 28 modules transformed. Vite warned about the 919.08 kB minified JavaScript bundle size (245.22 kB gzip). |

The first build attempt encountered a sandbox restriction while esbuild loaded the Vite configuration. The same command succeeded when run with approval outside the sandbox.

The adapter unit tests validate the request method, headers and prompt-only payload, successful and null-garment responses, HTTP 500, invalid JSON, missing or incorrect schema fields, and network failure. Original NLP regression prompts moved into `tests/garmentStylist.integration.test.mjs`, preserving the assertions for color, fabric, fit, pattern, second color and refusal. Additional integration assertions cover each silhouette and unique IDs for simultaneous requests.

## Live integration test

After starting the Python service on port 8000 and Vite on its default port 5173, run:

```powershell
npm.cmd run test:integration
```

To test a Vite server on another port, set `STYLIST_ORIGIN` before running the command:

```powershell
$env:STYLIST_ORIGIN = "http://localhost:4173"
npm.cmd run test:integration
```

The live integration test passed with Uvicorn on port 8000 and Vite on port 5173. The original prompt regressions, eight silhouettes and concurrent unique generated IDs passed. Physical camera and projector operation still require an on-site demonstration.
