import { FilesetResolver, HolisticLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';
import { PoseLandmarkSmoother } from './oneEuroFilter.js';

// The networks return ten extra iris points that this model does not fill.
const FACE_POINTS = 468;

// On a still person the picture position is steady to half a pixel, but depth jumps by ten. So x and y
// follow quickly and stay on the body, and depth moves slowly unless the change is large.
const BODY = { minCutoff: 1.8, beta: 30, dCutoff: 1.5, depth: { minCutoff: 0.35, beta: 1.6, dCutoff: 0.6 } };
const DETAIL = { minCutoff: 2, beta: 20, dCutoff: 1.5, depth: { minCutoff: 0.8, beta: 4 } };

export const makeSmoothers = () => ({
  body: new PoseLandmarkSmoother(33, BODY), face: new PoseLandmarkSmoother(FACE_POINTS, DETAIL),
  left: new PoseLandmarkSmoother(21, DETAIL), right: new PoseLandmarkSmoother(21, DETAIL),
});

export class PoseTracker {
  constructor() {
    this.landmarker = null;
    const { body, ...details } = makeSmoothers();
    this.smoother = body;
    this.detailSmoothers = details;
    this.lastTimestampMs = -1;
    this.delegate = 'GPU';
    this.ready = false;
    this.scanMask = null;
    this.scanMode = false;
    this.lastVideoTime = null;
    this.lastPose = null;
    this.vision = null;
    this.detailed = false;
    this.detailedLandmarker = null;
  }

  /** Switches between 33 body points and 543 points that add the face and both hands. */
  async setDetailed(enabled, onStatus) {
    if (enabled && !this.detailedLandmarker) {
      if (!this.vision) throw new Error('Body tracking is still loading');
      onStatus?.('Loading detailed tracking…');
      const create = (delegate) => HolisticLandmarker.createFromOptions(this.vision, {
        baseOptions: { modelAssetPath: '/models/holistic_landmarker.task', delegate },
        runningMode: 'VIDEO',
        minPoseDetectionConfidence: 0.45,
        minPosePresenceConfidence: 0.45,
        minHandLandmarksConfidence: 0.5,
      });
      this.detailedLandmarker = await create(this.delegate).catch((error) => {
        if (this.delegate === 'CPU') throw error;
        console.warn('Detailed tracking falls back to CPU:', error);
        return create('CPU');
      });
    }
    this.detailed = enabled;
    this.reset();
  }

  async init(onStatus) {
    if (this.ready) return;
    onStatus?.('Loading pose vision runtime...');
    const vision = this.vision = await FilesetResolver.forVisionTasks('/wasm', typeof document === 'undefined');

    this._create = (delegate) =>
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
      this.landmarker = await this._create('GPU');
      this.delegate = 'GPU';
    } catch (gpuErr) {
      console.warn('GPU delegate unavailable, falling back to CPU:', gpuErr);
      onStatus?.('Initializing CPU pose model...');
      this.landmarker = await this._create('CPU');
      this.delegate = 'CPU';
    }

    this.ready = true;
    onStatus?.(`Pose tracker ready (${this.delegate})`);
  }

  /** Changes to the graphics card or the processor while running. */
  async use(delegate) {
    const next = await this._create(delegate);
    this.landmarker.close();
    this.landmarker = next;
    this.delegate = delegate;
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

    if (this.detailed && !this.scanMode) {
      this.scanMask = null;
      this.lastPose = this._detectDetailed(videoElement, ts);
      return this.lastPose;
    }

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

  /** The body points as usual, with `face` and `hands` attached when they are visible. */
  _detectDetailed(video, ts) {
    const result = this.detailedLandmarker.detectForVideo(video, ts);
    try {
      if (!result.poseLandmarks?.[0]?.length) return null;
      const pose = this.smoother.smooth(result.poseLandmarks[0], ts / 1000);
      const part = (points, name, count) => {
        if (!points?.[0]?.length) {
          this.detailSmoothers[name].reset();
          return null;
        }
        return this.detailSmoothers[name].smooth(points[0].slice(0, count), ts / 1000);
      };
      pose.face = part(result.faceLandmarks, 'face', FACE_POINTS);
      pose.hands = { left: part(result.leftHandLandmarks, 'left', 21), right: part(result.rightHandLandmarks, 'right', 21) };
      return pose;
    } finally {
      result.close?.();
    }
  }

  reset() {
    this.smoother.reset();
    for (const smoother of Object.values(this.detailSmoothers)) smoother.reset();
    this.lastVideoTime = null;
    this.lastPose = null;
  }

  dispose() {
    this.detailedLandmarker?.close();
    this.detailedLandmarker = null;
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
    this.ready = false;
  }
}
