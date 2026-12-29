import { PoseTracker } from './poseTracker.js';

/** Runs live pose inference independently of the render loop, with at most one frame in flight. */
export class LivePoseTracker {
  constructor() {
    this.local = new PoseTracker();
    this.worker = null;
    this.workerReady = false;
    this.workerBusy = false;
    this.generation = 0;
    this.lastFrame = null;
    this.workerPose = null;
    this.workerPoseAt = 0;
    this.scanMode = false;
    // The tracked picture and its mask. The renderer shows this instead of the live video.
    this.view = null;
    this.maskReady = false;
    this.workerDetailed = false;
    this.pendingDetailed = null;
    this.video = null;
    this.shownAt = [];
  }

  /** Tracked pictures per second. */
  get rate() {
    const span = this.shownAt.at(-1) - this.shownAt[0];
    return span > 0 ? ((this.shownAt.length - 1) * 1000) / span : 0;
  }

  get detailed() {
    return this.workerReady ? this.workerDetailed : this.local.detailed;
  }

  get ready() {
    return this.workerReady || this.local.ready;
  }

  get scanMask() {
    return this.local.scanMask;
  }

  async init(onStatus) {
    this.onStatus = onStatus;
    if (this.ready) return;
    try {
      if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') {
        throw new Error('Pose worker unavailable');
      }
      onStatus?.('Initializing pose tracking worker...');
      const worker = new Worker(new URL('./poseWorker.js', import.meta.url), { type: 'module' });
      this.worker = worker;
      const delegate = await new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => {
          if (data.type === 'ready') resolve(data.delegate);
          else if (data.type === 'error') reject(new Error(data.message));
        };
        worker.onerror = (event) => reject(new Error(event.message));
        worker.postMessage({ type: 'init' });
      });
      this.workerReady = true;
      worker.onmessage = ({ data }) => {
        if (worker !== this.worker) return;
        if (data.type === 'error') {
          this.fallback(new Error(data.message));
        } else if (data.type === 'mask-ready') {
          this.maskReady = true;
        } else if (data.type === 'mask-failed') {
          console.warn('Person mask unavailable, drawing garments over the picture:', data.message);
        } else if (data.type === 'detailed') {
          this.workerDetailed = data.enabled;
          this.pendingDetailed?.(data.message ? new Error(data.message) : null);
          this.pendingDetailed = null;
        } else if (data.type === 'pose') {
          this.workerBusy = false;
          this.elapsed = data.elapsed;
          this.shownAt.push(performance.now());
          if (this.shownAt.length > 20) this.shownAt.shift();
          if (data.generation !== this.generation) data.image?.close();
          else {
            this._showView(data.image ? { image: data.image, mask: data.mask, at: data.timestamp } : null);
            this.workerPose = data.pose;
            this.workerPoseAt = data.timestamp;
          }
          // Waiting for the next screen refresh would waste up to 16 ms for every picture.
          if (this.video && !this.scanMode) this._send(this.video, performance.now());
        }
      };
      worker.onerror = (event) => {
        if (worker === this.worker) this.fallback(new Error(event.message));
      };
      worker.postMessage({ type: 'mask' });
      onStatus?.(`Pose tracker ready (${delegate} worker)`);
    } catch (error) {
      console.warn('Pose worker unavailable, using main-thread tracking:', error);
      this.stopWorker();
      await this.initLocal();
    }
  }

  async initLocal() {
    if (this.local.ready) return;
    this.localInit ??= this.local.init(this.onStatus);
    try { await this.localInit; }
    finally { this.localInit = null; }
  }

  _showView(view) {
    this.view?.image.close();
    this.view = view;
  }

  /** Switches between body points only, and body, face and fingers. */
  async setDetailed(enabled, onStatus) {
    if (!this.workerReady) {
      await this.local.setDetailed(enabled, onStatus);
      return;
    }
    if (enabled) onStatus?.('Loading detailed tracking…');
    const error = await new Promise((resolve) => {
      this.pendingDetailed = resolve;
      this.worker.postMessage({ type: 'detailed', enabled });
    });
    if (error) throw error;
  }

  stopWorker() {
    this._showView(null);
    this.maskReady = false;
    this.workerDetailed = false;
    this.pendingDetailed?.(new Error('Pose worker stopped'));
    this.pendingDetailed = null;
    this.worker?.terminate();
    this.worker = null;
    this.workerReady = false;
    this.workerBusy = false;
    this.workerPose = null;
  }

  fallback(error) {
    console.warn('Pose worker unavailable, using main-thread tracking:', error);
    this.stopWorker();
    this.initLocal().catch((err) => console.error('Pose tracker failed:', err));
  }

  async setScanMode(enabled) {
    // Scan photos need landmarks and masks from the exact frame being captured.
    this.reset();
    if (enabled) await this.initLocal();
    if (this.local.ready) await this.local.setScanMode(enabled);
    this.scanMode = enabled;
  }

  detect(video, nowMs, captureMask = false) {
    if (!this.workerReady || this.scanMode || captureMask) {
      this._showView(null);
      return this.local.detect(video, nowMs, captureMask);
    }
    if (!video || video.readyState < 2) return null;
    this.video = video;
    this._send(video, nowMs);
    // An in-flight result can be reused briefly, but a stalled worker must not freeze tracking.
    // Slow computers get as long as their own last pictures took.
    const patience = Math.max(500, (this.elapsed ?? 0) * 3);
    return this.workerBusy && nowMs - this.workerPoseAt > patience ? null : this.workerPose;
  }

  /** Hands the newest camera picture to the worker, unless it is busy or already had it. */
  _send(video, nowMs) {
    if (!this.workerReady || video.readyState < 2) return;
    const frame = video.currentTime;
    if (!this.workerBusy && frame !== this.lastFrame) {
      this.lastFrame = frame;
      this.workerBusy = true;
      const generation = this.generation;
      const worker = this.worker;
      createImageBitmap(video).then((image) => {
        if (worker !== this.worker || generation !== this.generation) {
          image.close();
          if (worker === this.worker) this.workerBusy = false;
          return;
        }
        try {
          worker.postMessage({ type: 'frame', image, timestamp: nowMs, generation }, [image]);
        } catch (error) {
          image.close();
          throw error;
        }
      }).catch((error) => {
        if (worker === this.worker) this.fallback(error);
      });
    }
  }

  reset() {
    this.video = null;
    this.shownAt = [];
    this.local.reset();
    this.generation++;
    this.lastFrame = null;
    this.workerPose = null;
    this._showView(null);
    this.worker?.postMessage({ type: 'reset' });
  }

  dispose() {
    this.stopWorker();
    this.local.dispose();
  }
}
