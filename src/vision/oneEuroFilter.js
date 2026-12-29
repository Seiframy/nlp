/**
 * Adaptive One-Euro Filter for low-latency, jitter-free 3D pose landmark smoothing.
 * Reference: Casiez et al., "1€ Filter: A Simple Speed-based Low-pass Filter for Noisy Input in Interactive Systems".
 */

class LowPassFilter {
  constructor(alpha, initVal = 0) {
    this.y = initVal;
    this.s = initVal;
    this.initialized = false;
    this.alpha = alpha;
  }

  filter(value, alpha) {
    this.alpha = alpha;
    if (!this.initialized) {
      this.s = value;
      this.initialized = true;
    } else {
      this.s = alpha * value + (1 - alpha) * this.s;
    }
    this.y = value;
    return this.s;
  }

  lastValue() {
    return this.y;
  }

  reset() {
    this.initialized = false;
  }
}

export class OneEuroFilter {
  constructor({ minCutoff = 1.6, beta = 0.04, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xFilter = new LowPassFilter(1.0);
    this.dxFilter = new LowPassFilter(1.0);
    this.lastTime = null;
  }

  static alpha(cutoff, dt) {
    const tau = 1.0 / (2 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / Math.max(dt, 1e-4));
  }

  filter(value, timestampSec) {
    if (this.lastTime === null) {
      this.lastTime = timestampSec;
      return this.xFilter.filter(value, 1.0);
    }

    const dt = Math.max(timestampSec - this.lastTime, 1 / 240);
    this.lastTime = timestampSec;

    const prevX = this.xFilter.lastValue();
    const dx = this.xFilter.initialized ? (value - prevX) / dt : 0;
    const edx = this.dxFilter.filter(dx, OneEuroFilter.alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);

    return this.xFilter.filter(value, OneEuroFilter.alpha(cutoff, dt));
  }

  reset() {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.lastTime = null;
  }
}

export class PoseLandmarkSmoother {
  /** `depth` holds separate options for z, which trackers only estimate and which is far noisier. */
  constructor(landmarkCount = 33, { depth, ...options } = {}) {
    this.filters = Array.from({ length: landmarkCount }, () => ({
      x: new OneEuroFilter(options),
      y: new OneEuroFilter(options),
      z: new OneEuroFilter({ ...options, minCutoff: (options.minCutoff ?? 1.6) * 0.75, ...depth }),
    }));
  }

  smooth(landmarks, timestampSec) {
    if (!landmarks || landmarks.length === 0) return null;
    return landmarks.map((lm, i) => {
      if (i >= this.filters.length) return { ...lm };
      const f = this.filters[i];
      return {
        x: f.x.filter(lm.x, timestampSec),
        y: f.y.filter(lm.y, timestampSec),
        z: f.z.filter(lm.z ?? 0, timestampSec),
        visibility: lm.visibility ?? 1.0,
      };
    });
  }

  reset() {
    for (const f of this.filters) {
      f.x.reset();
      f.y.reset();
      f.z.reset();
    }
  }
}
