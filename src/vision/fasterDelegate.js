const WARM_UP = 2;
const RUNS = 5;

/**
 * Finds out whether a model runs faster on the graphics card or on the processor.
 * Laptops differ too much to know it in advance, so both get a few real pictures.
 */
export class FasterDelegate {
  /** `slow` is the time in ms above which the processor is tried, `favor` how much slower it may be. */
  constructor(slow, favor = 1) {
    Object.assign(this, { slow, favor, runs: [], graphics: null, settled: false });
  }

  /** Takes the time of one run. Returns the delegate to change to, or null to stay. */
  add(delegate, ms) {
    if (this.settled) return null;
    this.runs.push(ms);
    if (this.runs.length < WARM_UP + RUNS) return null;
    const median = this.runs.slice(WARM_UP).sort((a, b) => a - b)[RUNS >> 1];
    this.runs = [];
    if (this.graphics === null) {
      if (delegate === 'GPU' && median > this.slow) {
        this.graphics = median;
        return 'CPU';
      }
      this.settled = true;
      return null;
    }
    this.settled = true;
    return median > this.graphics * this.favor ? 'GPU' : null;
  }

  /** Stays with what works when the other one cannot start. */
  stop() {
    this.settled = true;
  }
}
