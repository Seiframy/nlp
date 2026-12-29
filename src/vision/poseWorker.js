import { PersonMask } from './personMask.js';
import { PoseTracker } from './poseTracker.js';

// MediaPipe loads its ES module WASM runtime from Vite's public directory.
// Each model takes the runtime from a global that its module sets once, so every model needs a
// module of its own. The number at the end keeps the browser from reusing the first one.
let runtimes = 0;
self.import = (url) => import(/* @vite-ignore */ `${new URL(url, self.location.origin).href}?model=${runtimes++}`);
const tracker = new PoseTracker();
let personMask = null;

async function handle(data) {
  if (data.type === 'init') {
    await tracker.init();
    self.postMessage({ type: 'ready', delegate: tracker.delegate });
  } else if (data.type === 'mask') {
    // Optional: without it the garment is drawn over the picture as before.
    try {
      personMask = await PersonMask.create(tracker.vision, tracker.delegate);
      self.postMessage({ type: 'mask-ready' });
    } catch (error) {
      self.postMessage({ type: 'mask-failed', message: error.message });
    }
  } else if (data.type === 'detailed') {
    try {
      await tracker.setDetailed(data.enabled);
      self.postMessage({ type: 'detailed', enabled: tracker.detailed });
    } catch (error) {
      self.postMessage({ type: 'detailed', enabled: tracker.detailed, message: error.message });
    }
  } else if (data.type === 'reset') {
    tracker.reset();
  } else if (data.type === 'frame') {
    const { image, generation, timestamp } = data;
    const start = performance.now();
    const pose = tracker.detect(image, timestamp);
    const mask = pose && personMask ? personMask.segment(image, timestamp, pose) : null;
    // The picture goes back with its result, so both are shown together.
    self.postMessage({ type: 'pose', pose, mask, image, generation, timestamp, elapsed: performance.now() - start }, mask ? [image, mask.data.buffer] : [image]);
  }
}

// One message at a time: a model that is still loading must not meet a frame.
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(() => handle(data)).catch((error) => self.postMessage({ type: 'error', message: error.message }));
};
