import { PoseTracker } from './poseTracker.js';

// MediaPipe loads its ES module WASM runtime from Vite's public directory.
self.import = (url) => import(/* @vite-ignore */ new URL(url, self.location.origin).href);
const tracker = new PoseTracker();

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      await tracker.init();
      self.postMessage({ type: 'ready', delegate: tracker.delegate });
    } else if (data.type === 'reset') {
      tracker.reset();
    } else if (data.type === 'frame') {
      try {
        const start = performance.now();
        const pose = tracker.detect(data.image, data.timestamp);
        self.postMessage({ type: 'pose', pose, generation: data.generation, timestamp: data.timestamp, elapsed: performance.now() - start });
      } finally {
        data.image.close();
      }
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
};
