// MediaPipe loads its ES module WASM runtime from Vite's public directory.
// Each model takes the runtime from a global that its module sets once, so every model needs a
// module of its own. The number at the end keeps the browser from reusing the first one.
let runtimes = 0;
self.import = (url) => import(/* @vite-ignore */ `${new URL(url, self.location.origin).href}?model=${runtimes++}`);
