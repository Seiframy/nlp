# Atelier AR Try-On — Rust experiment

A webcam-based virtual fitting room using MediaPipe, Three.js and a Rust cloth engine compiled to WebAssembly.

## Run locally

Install Node.js and the [Rust toolchain](https://rust-lang.org/install/). On Windows, open a new terminal after installation so Cargo and Rustup are available.

```powershell
rustup target add wasm32-unknown-unknown
npm.cmd ci
npm.cmd run dev
```

Open the localhost address printed by Vite. Allow access to the webcam, or choose Demo mode to try the application without a camera.

The development, test and production-build commands compile the Rust module automatically. For the projector demo, connect the laptop using HDMI and open the application in a fullscreen browser.

## Test and build

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run preview
```

## Architecture

- `rust/src/pose.rs` extracts the 3D body rig from MediaPipe landmarks.
- `rust/src/lib.rs` computes garment fitting targets, spring rest lengths, Verlet integration, constraints, collision, normals and fabric crinkles.
- `src/physics/rustPhysics.js` loads WebAssembly and transfers typed arrays between the browser and Rust.
- `src/vision`, `src/render` and `src/clothes` handle camera input, browser rendering, garment textures, gestures and text-based garment selection.

The `main` branch contains the original JavaScript implementation. The `rust-experiment` branch contains this hybrid browser/Rust implementation.

## Prototype 3 - guided 3D fitting scan (`rust-hologram`)

1. Open the webcam fitting room and choose a garment. Stand far enough away that your head, arms, and feet are visible.
2. Select **Save 3D scan**. Turn through the guided front, right, back, and left views while keeping the same stance and garment settings. Auto capture takes each correctly aligned view after a short hold; manual capture and retake controls are also available.
3. Select **Build 3D model**. The Rust/WebAssembly engine estimates a volumetric body from the front pose, adjusts body thickness using side silhouettes, and projects the four masked RGB captures onto the geometry. The virtual garment is preserved from the front fitting capture.
4. Rotate or zoom the result, use **Project fullscreen** for the projector, or download the PNG photo and GLB 3D model. The latest model and photo are saved locally in the browser and can be reopened with **Saved model**.

The scan is a pose-based reconstruction with estimated geometry and multi-view colors. Keep the camera stationary, turn on the spot, and use consistent lighting. The result depends on pose visibility, silhouette segmentation, and how closely the four angles line up. No additional hardware, external reconstruction service, or cloud upload is required. The demo actor illustrates the scan workflow using a simplified body mesh.

Relevant research: [PoseWear](https://github.com/atuizz/posewear) is a creative reference and visual generation studio; [PIFuHD](https://github.com/facebookresearch/pifuhd) and [4D-Humans](https://github.com/shubham-goel/4D-Humans) are examples of learned human reconstruction methods for future higher-fidelity experiments.
