import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { PoseLandmarkSmoother } from './oneEuroFilter.js';

export class PoseTracker {
  constructor() {
    this.landmarker = null;
    this.smoother = new PoseLandmarkSmoother(33, {
      minCutoff: 1.5,
      beta: 0.055,
      dCutoff: 1.0,
    });
    this.lastTimestampMs = -1;
    this.delegate = 'GPU';
    this.ready = false;
    this.scanMask = null;
    this.scanMode = false;
    this.lastVideoTime = null;
    this.lastPose = null;
  }

  async init(onStatus) {
    if (this.ready) return;
    onStatus?.('Loading pose vision runtime...');
    const vision = await FilesetResolver.forVisionTasks('/wasm', typeof document === 'undefined');

    const createWithDelegate = async (delegate) =>
      PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/models/pose_landmarker_lite.task',
          delegate,
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.45,
        minPosePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });

    try {
      onStatus?.('Initializing GPU pose model...');
      this.landmarker = await createWithDelegate('GPU');
      this.delegate = 'GPU';
    } catch (gpuErr) {
      console.warn('GPU delegate unavailable, falling back to CPU:', gpuErr);
      onStatus?.('Initializing CPU pose model...');
      this.landmarker = await createWithDelegate('CPU');
      this.delegate = 'CPU';
    }

    this.ready = true;
    onStatus?.(`Pose tracker ready (${this.delegate})`);
  }

  async setScanMode(enabled) {
    if (!this.ready) return;
    await this.landmarker.setOptions({ outputSegmentationMasks: enabled });
    this.scanMode = enabled;
    this.lastVideoTime = null;
    this.scanMask = null;
  }

  detect(videoElement, nowMs, captureMask = false) {
    if (!this.ready || !this.landmarker) return null;
    if (!videoElement || videoElement.readyState < 2) return null;

    // Avoid rerunning inference while the video timestamp is unchanged.
    const videoTime = videoElement.currentTime;
    const canReuse = !this.scanMode && !captureMask && Number.isFinite(videoTime);
    if (canReuse && videoTime === this.lastVideoTime) return this.lastPose;
    this.lastVideoTime = canReuse ? videoTime : null;
    this.lastPose = null;

    // MediaPipe requires strictly increasing timestamps for VIDEO mode
    const ts = Math.max(Math.floor(nowMs), this.lastTimestampMs + 1);
    this.lastTimestampMs = ts;

    const result = this.landmarker.detectForVideo(videoElement, ts);
    this.scanMask = null;
    try {
      if (!result?.landmarks?.length) return null;
      const mask = result.segmentationMasks?.[0];
      if (captureMask && mask) {
        this.scanMask = { width: mask.width, height: mask.height, data: mask.getAsFloat32Array().slice() };
      }
      this.lastPose = this.smoother.smooth(result.landmarks[0], ts / 1000);
      return this.lastPose;
    } finally {
      result?.close();
    }
  }

  reset() {
    this.smoother.reset();
    this.lastVideoTime = null;
    this.lastPose = null;
  }

  dispose() {
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
    this.ready = false;
  }
}
