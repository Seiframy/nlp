import './wasmModules.js';
import { FasterDelegate } from './fasterDelegate.js';
import { PoseTracker } from './poseTracker.js';

const tracker = new PoseTracker();
const choice = new FasterDelegate(28);

async function handle(data) {
  if (data.type === 'init') {
    await tracker.init();
    self.postMessage({ type: 'ready', delegate: tracker.delegate });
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
    const elapsed = performance.now() - start;
    // The picture goes back with its result, so both are shown together.
    self.postMessage({ type: 'pose', pose, image, generation, timestamp, elapsed, delegate: tracker.delegate }, [image]);
    const other = pose && !tracker.detailed ? choice.add(tracker.delegate, elapsed) : null;
    if (other) await tracker.use(other).catch(() => choice.stop());
  }
}

// One message at a time: a model that is still loading must not meet a frame.
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(() => handle(data)).catch((error) => self.postMessage({ type: 'error', message: error.message }));
};
