// Half of the model's own width at chest and waist, as a share of the tracked shoulder width.
const LEVELS = { chest: { at: 0.36, half: 0.436 }, waist: { at: 0.66, half: 0.394 } };
// Everyday clothes stand a little away from the body.
const CLOTHES = 1.08;

/** Reads how wide the person really is from the mask, so the garment covers their own outline. */
export class Silhouette {
  constructor() {
    this.reset();
  }

  reset() {
    this.girth = { chest: 1, waist: 1 };
    this.samples = { chest: [], waist: [] };
  }

  /** `pose` uses picture coordinates from 0 to 1. `aspect` is the picture's width over height. */
  update(mask, pose, aspect) {
    const [ls, rs, lh, rh] = [11, 12, 23, 24].map((i) => pose[i]);
    if (![ls, rs, lh, rh].every((point) => (point.visibility ?? 1) > 0.5)) return this.girth;
    const shoulder = Math.hypot((ls.x - rs.x) * aspect, ls.y - rs.y);
    const top = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
    const hip = { x: (lh.x + rh.x) / 2, y: (lh.y + rh.y) / 2 };
    const torso = Math.hypot((hip.x - top.x) * aspect, hip.y - top.y);
    // Only a person who faces the camera shows their full width.
    if (torso < 0.05 || shoulder / torso < 0.62) return this.girth;
    for (const [name, { at, half }] of Object.entries(LEVELS)) {
      const x = top.x + (hip.x - top.x) * at;
      const y = top.y + (hip.y - top.y) * at;
      const reach = (half * shoulder * 1.6) / aspect;
      const sides = [-1, 1].map((side) => this._edge(mask, x, y, side, reach));
      // An arm that touches the body hides the edge, so that side is skipped.
      const found = sides.filter((value) => value !== null);
      if (!found.length) continue;
      const width = (found.reduce((sum, value) => sum + value, 0) / found.length) * aspect;
      const list = this.samples[name];
      list.push(Math.min(1.3, Math.max(0.92, width / (half * shoulder * CLOTHES))));
      if (list.length > 40) list.shift();
      const middle = [...list].sort((a, b) => a - b)[list.length >> 1];
      // Once known, the shape only changes for a clear reason, so the garment is not recut all the time.
      const settled = list.length === 40 && Math.abs(middle - this.girth[name]) < 0.05;
      if (!settled) this.girth[name] += (middle - this.girth[name]) * 0.15;
    }
    // Loose tops flare at the hem, bodies much less.
    this.girth.waist = Math.min(this.girth.waist, this.girth.chest * 1.12);
    return this.girth;
  }

  /** Distance from the middle to the background, or null when there is none within reach. */
  _edge({ data, size, crop }, x, y, side, reach) {
    const row = Math.round(((y - crop[1]) / crop[3]) * size);
    if (row < 0 || row >= size) return null;
    const person = (px) => {
      const column = Math.round(((px - crop[0]) / crop[2]) * size);
      if (column < 0 || column >= size) return false;
      const i = (row * size + column) * 4;
      return data[i] + data[i + 1] + data[i + 2] + data[i + 3] > 128;
    };
    if (!person(x)) return null;
    const step = crop[2] / size;
    for (let distance = step; distance < reach; distance += step) {
      if (!person(x + side * distance) && !person(x + side * (distance + step * 2))) return distance;
    }
    return null;
  }
}
