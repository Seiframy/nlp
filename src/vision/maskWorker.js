import './wasmModules.js';
import { FilesetResolver } from '@mediapipe/tasks-vision';
import { FasterDelegate } from './fasterDelegate.js';
import { PersonMask } from './personMask.js';

// On the processor the cut-out leaves the graphics card to tracking and drawing, so it may take longer.
const choice = new FasterDelegate(40, 1.6);
let vision = null;
let personMask = null;

async function handle(data) {
  if (data.type === 'init') {
    vision = await FilesetResolver.forVisionTasks('/wasm', true);
    personMask = await PersonMask.create(vision, data.delegate);
    self.postMessage({ type: 'ready' });
  } else if (data.type === 'frame') {
    const { image, timestamp, pose, crop, aspect, id } = data;
    const start = performance.now();
    const mask = personMask.segment(image, timestamp, pose, crop, aspect);
    image.close();
    const elapsed = performance.now() - start;
    self.postMessage({ type: 'mask', mask, id, elapsed, delegate: personMask.delegate }, mask ? [mask.data.buffer] : []);
    const other = choice.add(personMask.delegate, elapsed);
    if (other) await personMask.use(vision, other).catch(() => choice.stop());
  }
}

let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(() => handle(data)).catch((error) => self.postMessage({ type: 'error', message: error.message }));
};
