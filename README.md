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
