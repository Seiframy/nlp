// Half of the model's own width at chest and waist, as a share of the tracked shoulder width,
// and the body's depth as a share of its width.
const LEVELS = { chest: { at: 0.36, half: 0.436, deep: 0.74, most: 1.45 }, waist: { at: 0.66, half: 0.394, deep: 0.8, most: 1.6 } };

// Up to here a far edge simply means a wider body.
const WIDER = 1.32;

/** Reads how wide the person really is from the mask, so the garment covers their own outline. */
export class Silhouette {
  constructor() {
    this.reset();
  }

  reset() {
    this.girth = { chest: 1, waist: 1 };
    this.samples = { chest: [], waist: [] };
    this.ends = [];
    this.sleeve = null;
    this.offsets = [];
    this.offset = 0;
  }

  /**
   * `pose` uses picture coordinates from 0 to 1. `aspect` is the picture's width over height.
   * `known` is the measured shoulder width in picture heights, which tells how far the person has turned.
   * `loose` is how much wider the garment is than its body. It should end where the real clothes end.
   */
  update(mask, pose, aspect, known = null, loose = { chest: 1.1, waist: 1.2 }) {
    const [ls, rs, lh, rh] = [11, 12, 23, 24].map((i) => pose[i]);
    if (![ls, rs, lh, rh].every((point) => (point.visibility ?? 1) > 0.5)) return this.girth;
    const flat = Math.hypot((ls.x - rs.x) * aspect, ls.y - rs.y);
    const shoulder = Math.max(flat, known ?? 0);
    const top = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
    const hip = { x: (lh.x + rh.x) / 2, y: (lh.y + rh.y) / 2 };
    const torso = Math.hypot((hip.x - top.x) * aspect, hip.y - top.y);
    if (torso < 0.05 || (!known && shoulder / torso < 0.62)) return this.girth;
    // A turned body shows a mix of its width and its depth.
    const facing = Math.min(1, flat / shoulder);
    // Seen from the front, a body reaches about equally far to both sides of its middle. An edge that is much
    // further out belongs to something behind the person, such as a dark door next to a dark top.
    const front = Math.min(1, Math.max(0, (facing - 0.68) / 0.17));
    const offsets = [];
    for (const [name, { at, half, deep, most }] of Object.entries(LEVELS)) {
      const expected = half * shoulder * Math.hypot(facing, deep * Math.sqrt(1 - facing * facing)) * loose[name];
      const x = top.x + (hip.x - top.x) * at;
      const y = top.y + (hip.y - top.y) * at;
      const sides = [-1, 1].map((side) => {
        const edge = this._edge(mask, x, y, side, (expected * 2.6) / aspect);
        return edge !== null && this._sleeveAt(mask, pose, x, y, side, edge) ? null : edge;
      });
      // An arm in front of the edge hides it, so that side is skipped.
      if (sides[0] !== null && sides[1] !== null) {
        const most = Math.min(...sides) * (1.12 + (1 - front) * 2);
        sides.forEach((value, i) => { sides[i] = Math.min(value, most); });
      }
      const found = sides.filter((value) => value !== null);
      if (!found.length) continue;
      let width = (found.reduce((sum, value) => sum + value, 0) / found.length) * aspect;
      if (found.length === 2) offsets.push(((sides[1] - sides[0]) / 2) * aspect);
      else if (width > expected * WIDER) {
        // Only one edge is visible and it is far out. The body is partly wider and partly off the middle.
        const own = expected * (WIDER - 0.17 * front) * (width / expected / WIDER) ** (0.35 * (1 - front));
        offsets.push((width - own) * (1 - front) * (sides[1] === null ? -1 : 1));
        width = own;
      }
      const list = this.samples[name];
      list.push(Math.min(most, Math.max(0.88, width / expected)));
      if (list.length > 40) list.shift();
      // Arms and loose sleeves can only make a body look wider, so the slimmer views count more.
      const middle = [...list].sort((a, b) => a - b)[Math.floor(list.length * 0.45)];
      // Once known, the shape only changes for a clear reason, so the garment is not recut all the time.
      const settled = list.length === 40 && Math.abs(middle - this.girth[name]) < 0.05;
      if (!settled) this.girth[name] += (middle - this.girth[name]) * 0.15;
    }
    // Backs and bellies move the body away from the line between shoulders and hips.
    if (offsets.length) {
      this.offsets.push(offsets.reduce((sum, value) => sum + value, 0) / offsets.length);
      if (this.offsets.length > 9) this.offsets.shift();
      const middle = [...this.offsets].sort((a, b) => a - b)[this.offsets.length >> 1];
      this.offset += (Math.min(0.2, Math.max(-0.2, middle / shoulder)) * shoulder - this.offset) * 0.25;
    }
    // Sleeves often hide one level. It then follows the other one, only less strongly.
    const { chest, waist } = this.samples;
    if (!chest.length && waist.length) this.girth.chest = 1 + (this.girth.waist - 1) * 0.6;
    if (!waist.length && chest.length) this.girth.waist = 1 + (this.girth.chest - 1) * 0.8;
    return this.girth;
  }

  /** Whether a covered arm hangs at this height, so that the edge is its sleeve and not the body. */
  _sleeveAt({ data, size, crop }, pose, x, y, side, edge) {
    return [[11, 13], [13, 15], [12, 14], [14, 16]].some(([a, b]) => {
      const share = (y - pose[a].y) / (pose[b].y - pose[a].y || 1e-6);
      if (share < 0 || share > 1) return false;
      const at = pose[a].x + (pose[b].x - pose[a].x) * share;
      if ((at - x) * side < edge * 0.45) return false;
      const column = Math.round(((at - crop[0]) / crop[2]) * size);
      const row = Math.round(((y - crop[1]) / crop[3]) * size);
      return column >= 0 && column < size && data[(row * size + column) * 4 + 3] > 100;
    });
  }

  /** Where the person's own short sleeves end, from 0 at the shoulder to 1 at the elbow, or null. */
  updateSleeve(ends) {
    const found = (ends ?? []).filter((end) => end !== null);
    // The longer one counts, so that no real sleeve shows below the garment's.
    if (found.length) this.ends.push(Math.max(...found));
    if (this.ends.length > 40) this.ends.shift();
    if (this.ends.length < 3) return this.sleeve;
    const middle = [...this.ends].sort((a, b) => a - b)[this.ends.length >> 1];
    if (this.sleeve === null || Math.abs(middle - this.sleeve) > 0.08) this.sleeve = middle;
    return this.sleeve;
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
    const dressed = (px) => data[(row * size + Math.round(((px - crop[0]) / crop[2]) * size)) * 4 + 3] > 100;
    if (!person(x)) return null;
    const step = crop[2] / size;
    for (let distance = step; distance < reach; distance += step) {
      if (person(x + side * distance) || person(x + side * (distance + step * 2))) continue;
      // Skin at the edge is an arm, not the body.
      return [1, 2, 3].some((back) => dressed(x + side * (distance - step * back))) ? distance : null;
    }
    return null;
  }
}
