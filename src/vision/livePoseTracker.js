import { cropAround } from './maskParts.js';
import { PoseTracker } from './poseTracker.js';

// A cut-out this quick is made for every picture. A slower one runs beside the tracking, and the newest
// one moves along with the body.
const QUICK_MASK = 32;
const OLDEST_MASK = 1500;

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
    this.maskWorker = null;
    this.maskReady = false;
    this.maskBusy = false;
    this.mask = null; // the newest cut-out, with the pose it belongs to
    this.maskTime = null;
    this.quickMask = QUICK_MASK;
    this.waiting = null;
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
        } else if (data.type === 'detailed') {
          this.workerDetailed = data.enabled;
          this.pendingDetailed?.(data.message ? new Error(data.message) : null);
          this.pendingDetailed = null;
        } else if (data.type === 'pose') {
          this.workerBusy = false;
          this.elapsed = data.elapsed;
          this.delegate = data.delegate;
          if (data.generation !== this.generation) data.image?.close();
          else this._tracked(data);
          this._next();
        }
      };
      worker.onerror = (event) => {
        if (worker === this.worker) this.fallback(new Error(event.message));
      };
      this._startMask(delegate);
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

  /** The cut-out has a worker of its own, so that tracking does not wait for it. */
  _startMask(delegate) {
    const worker = this.maskWorker = new Worker(new URL('./maskWorker.js', import.meta.url), { type: 'module' });
    const fail = (message) => {
      if (worker !== this.maskWorker) return;
      // Optional: without it the garment is drawn over the picture.
      console.warn('Person mask unavailable, drawing garments over the picture:', message);
      this._stopMask();
      this._next();
    };
    worker.onerror = (event) => fail(event.message);
    worker.onmessage = ({ data }) => {
      if (worker !== this.maskWorker) return;
      if (data.type === 'error') fail(data.message);
      else if (data.type === 'ready') this.maskReady = true;
      else if (data.type === 'mask') {
        this.maskBusy = false;
        const { asked } = this;
        const took = performance.now() - asked.start;
        this.maskTime = this.maskTime === null ? took : this.maskTime + (took - this.maskTime) * 0.2;
        this.maskDelegate = data.delegate;
        this.maskDone = performance.now();
        if (data.id === this.generation && data.mask) {
          this.mask = { ...data.mask, pose: asked.pose, aspect: asked.aspect, at: asked.at };
        }
        if (this.waiting) {
          const view = this.waiting;
          this.waiting = null;
          this._show(view);
          this._next();
        }
      }
    };
    worker.postMessage({ type: 'init', delegate });
  }

  _stopMask() {
    this.maskWorker?.terminate();
    this.maskWorker = null;
    this.maskReady = this.maskBusy = false;
    this.mask = this.maskTime = null;
    if (this.waiting) this._show(this.waiting);
    this.waiting = null;
  }

  /** Shows a tracked picture, or first waits for its cut-out where that is quick. */
  _tracked({ image, pose, timestamp }) {
    const view = { image, pose, at: timestamp };
    // On the graphics card a slow cut-out gets breaks, or tracking and drawing would wait for it.
    const pause = this.maskDelegate === 'GPU' && this.maskTime > this.quickMask ? this.maskTime * 0.4 : 0;
    if (pose && this.maskReady && !this.maskBusy && performance.now() - (this.maskDone ?? 0) >= pause) {
      this._askMask(view);
      if (!this.mask || this.maskTime === null || this.maskTime < this.quickMask) {
        this.waiting = view;
        return;
      }
    }
    this._show(view);
  }

  _askMask({ image, pose, at }) {
    const crop = cropAround(pose);
    const { width, height } = image;
    const id = this.generation;
    const { maskWorker } = this;
    this.maskBusy = true;
    this.asked = { pose, at, aspect: width / height, start: performance.now() };
    createImageBitmap(image, crop[0] * width, crop[1] * height, crop[2] * width, crop[3] * height, { resizeWidth: 256, resizeHeight: 256 })
      .then((part) => maskWorker.postMessage({ type: 'frame', image: part, timestamp: at, pose: Array.from(pose), crop, aspect: width / height, id }, [part]))
      .catch((error) => {
        if (maskWorker !== this.maskWorker) return;
        console.warn('Person mask unavailable, drawing garments over the picture:', error);
        this._stopMask();
        this._next();
      });
  }

  _show(view) {
    const { mask } = this;
    this._showView({ ...view, mask: view.pose && mask && view.at - mask.at < OLDEST_MASK ? mask : null });
    this.workerPose = view.pose;
    this.workerPoseAt = view.at;
    this.shownAt.push(performance.now());
    if (this.shownAt.length > 20) this.shownAt.shift();
  }

  /** Waiting for the next screen refresh would waste up to 16 ms for every picture. */
  _next() {
    if (this.video && !this.scanMode) this._send(this.video, performance.now());
  }

  /** Webcams deliver fewer pictures in poor light, and then nothing else can be faster. */
  _countPictures(video) {
    this.arrivals = [];
    const count = () => {
      if (video !== this.video) return;
      this.arrivals.push(performance.now());
      if (this.arrivals.length > 20) this.arrivals.shift();
      video.requestVideoFrameCallback(count);
    };
    video.requestVideoFrameCallback?.(count);
  }

  get cameraRate() {
    const { arrivals = [] } = this;
    return arrivals.length > 1 ? ((arrivals.length - 1) * 1000) / (arrivals.at(-1) - arrivals[0]) : 0;
  }

  _showView(view) {
    this.view?.image?.close();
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
    this._stopMask();
    this._showView(null);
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
    if (video !== this.video) this._countPictures(video);
    this.video = video;
    // A cut-out that takes too long must not hold the picture back.
    if (this.waiting && nowMs - this.waiting.at > 1000) {
      const view = this.waiting;
      this.waiting = null;
      this._show(view);
    }
    this._send(video, nowMs);
    // An in-flight result can be reused briefly, but a stalled worker must not freeze tracking.
    // Changing to another processor takes a moment, and slow computers get as long as they need.
    const patience = Math.max(1500, ((this.elapsed ?? 0) + (this.maskTime ?? 0)) * 4);
    return (this.workerBusy || this.waiting) && nowMs - this.workerPoseAt > patience ? null : this.workerPose;
  }

  /** Hands the newest camera picture to the worker, unless it is busy or already had it. */
  _send(video, nowMs) {
    if (!this.workerReady || video.readyState < 2) return;
    const frame = video.currentTime;
    if (!this.workerBusy && !this.waiting && frame !== this.lastFrame) {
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
    this.waiting?.image?.close();
    this.waiting = this.mask = null;
    this._showView(null);
    this.worker?.postMessage({ type: 'reset' });
  }

  dispose() {
    this.stopWorker();
    this.local.dispose();
  }
}
