import { ImageSegmenter } from '@mediapipe/tasks-vision';
import { sortParts } from './maskParts.js';

const SIZE = 256;
// Reading pixels back makes the graphics card wait, so not every picture does it.
const COLOR_EVERY = 3;

/**
 * Labels every pixel of the person as hair, skin, face or clothes.
 * The network sees only the area around the body, so small figures keep sharp edges.
 */
export class PersonMask {
  static async create(vision, delegate) {
    const build = (choice) => ImageSegmenter.createFromOptions(vision, {
      baseOptions: { modelAssetPath: '/models/selfie_multiclass_256x256.tflite', delegate: choice },
      runningMode: 'VIDEO',
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    });
    const segmenter = await build(delegate).catch((error) => {
      if (delegate === 'CPU') throw error;
      return build('CPU');
    });
    return new PersonMask(segmenter);
  }

  constructor(segmenter) {
    this.segmenter = segmenter;
    const canvas = (options) => {
      const made = typeof OffscreenCanvas === 'undefined'
        ? Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE })
        : new OffscreenCanvas(SIZE, SIZE);
      return made.getContext('2d', options);
    };
    this.context = canvas();
    this.reader = canvas({ willReadFrequently: true });
    this.colors = null;
    this.count = 0;
    this.lastTimestamp = -1;
  }

  /** The part of the picture around the body, as x, y, width and height from 0 to 1. */
  _crop(pose) {
    const seen = pose.filter((point) => (point.visibility ?? 1) > 0.3);
    if (seen.length < 4) return [0, 0, 1, 1];
    const xs = seen.map((point) => point.x);
    const ys = seen.map((point) => point.y);
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const [w, h] = [right - left, bottom - top];
    const x0 = Math.max(0, left - w * 0.22 - 0.04);
    const x1 = Math.min(1, right + w * 0.22 + 0.04);
    const y0 = Math.max(0, top - h * 0.28);
    const y1 = Math.min(1, bottom + h * 0.12);
    return x1 - x0 > 0.05 && y1 - y0 > 0.05 ? [x0, y0, x1 - x0, y1 - y0] : [0, 0, 1, 1];
  }

  /** Returns hair, body skin, face and clothes as four bytes for each pixel, or null. */
  segment(image, timestamp, pose) {
    const width = image.videoWidth || image.width;
    const height = image.videoHeight || image.height;
    const crop = this._crop(pose);
    const [x, y, w, h] = crop;
    this.context.drawImage(image, x * width, y * height, w * width, h * height, 0, 0, SIZE, SIZE);
    const ts = Math.max(Math.floor(timestamp), this.lastTimestamp + 1);
    this.lastTimestamp = ts;
    const result = this.segmenter.segmentForVideo(this.context.canvas, ts);
    try {
      const masks = result.confidenceMasks;
      if (!masks || masks.length < 6) return null;
      const [, hair, skin, face, clothes, other] = masks.map((mask) => mask.getAsFloat32Array());
      const data = new Uint8Array(SIZE * SIZE * 4);
      for (let i = 0; i < SIZE * SIZE; i++) {
        data[i * 4] = hair[i] * 255;
        data[i * 4 + 1] = skin[i] * 255;
        data[i * 4 + 2] = face[i] * 255;
        // Zips, buttons and other small things belong to the clothes.
        data[i * 4 + 3] = Math.min(1, clothes[i] + other[i]) * 255;
      }
      const { sleeves, ends } = sortParts({ data, size: SIZE, crop }, other, pose, width / height);
      if (!this.colors || this.count++ % COLOR_EVERY === 0) this.colors = this._colors(data, crop, pose);
      return { data, size: SIZE, crop, sleeves, ends, colors: this.colors };
    } finally {
      result.close();
    }
  }

  /** Average colors, from 0 to 1, of the face, the real top (middle and sides) and the trousers. */
  _colors(data, crop, pose) {
    this.reader.drawImage(this.context.canvas, 0, 0);
    const pixels = this.reader.getImageData(0, 0, SIZE, SIZE).data;
    const toMask = ({ x, y }) => [((x - crop[0]) / crop[2]) * SIZE, ((y - crop[1]) / crop[3]) * SIZE];
    const [ls, rs, lh, rh] = [11, 12, 23, 24].map((i) => toMask(pose[i]));
    const top = [(ls[0] + rs[0]) / 2, (ls[1] + rs[1]) / 2];
    const hip = [(lh[0] + rh[0]) / 2, (lh[1] + rh[1]) / 2];
    const half = Math.abs(ls[0] - rs[0]) / 2;
    const length = hip[1] - top[1];
    const average = (x0, x1, y0, y1, channel, limit) => {
      const sum = [0, 0, 0];
      let count = 0;
      for (let y = Math.max(0, Math.round(y0)); y < Math.min(SIZE, y1); y += 2) {
        for (let x = Math.max(0, Math.round(x0)); x < Math.min(SIZE, x1); x += 2) {
          const i = (y * SIZE + x) * 4;
          if (data[i + channel] < limit) continue;
          for (let k = 0; k < 3; k++) sum[k] += pixels[i + k];
          count++;
        }
      }
      return count > 12 ? sum.map((value) => value / count / 255) : null;
    };
    const [CLOTHES, FACE] = [3, 2];
    const colors = {
      skin: average(0, SIZE, 0, SIZE, FACE, 230),
      middle: average(top[0] - half * 0.2, top[0] + half * 0.2, top[1] + length * 0.4, top[1] + length * 0.85, CLOTHES, 150),
      sides: average(top[0] - half * 0.85, top[0] - half * 0.45, top[1] + length * 0.4, top[1] + length * 0.85, CLOTHES, 150),
      legs: average(hip[0] - half * 0.8, hip[0] + half * 0.8, hip[1] + length * 0.32, hip[1] + length * 0.7, CLOTHES, 150),
    };
    // A pose can hide the trousers or the real hem for a moment. They are still there.
    for (const name of ['middle', 'sides', 'legs']) colors[name] ??= this.colors?.[name] ?? null;
    colors.end = this._topEnd(data, pixels, colors, top, hip, half, length) * (crop[3] / SIZE) || (this.colors?.end ?? 0);
    return colors;
  }

  /** How far the real top reaches below the shoulders, in mask rows. Zero when that is not visible. */
  _topEnd(data, pixels, { middle, sides, legs }, top, hip, half, length) {
    const real = [middle, sides].filter(Boolean);
    if (!real.length || !legs) return 0;
    const away = (i, color) => Math.hypot(...color.map((value, k) => value - pixels[i + k] / 255));
    let end = 0;
    for (let y = Math.round(top[1] + length * 0.6); y < Math.min(SIZE, hip[1] + length * 0.6); y++) {
      let count = 0;
      let same = 0;
      for (let x = Math.max(0, Math.round(hip[0] - half * 0.75)); x < Math.min(SIZE, hip[0] + half * 0.75); x++) {
        const i = (y * SIZE + x) * 4;
        if (data[i + 3] < 150) continue;
        count++;
        if (Math.min(...real.map((color) => away(i, color))) < away(i, legs)) same++;
      }
      if (count > 4 && same > count * 0.4) end = y;
      else if (end && y - end > 4) break;
    }
    return end ? end - top[1] : 0;
  }

  dispose() {
    this.segmenter.close();
  }
}
