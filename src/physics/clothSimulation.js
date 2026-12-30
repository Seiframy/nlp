import { FABRICS } from './fabrics.js';
import { extractRustBodyRig, loadRustCloth, stepRustCloth } from './rustPhysics.js';
import { SHOULDER_PER_TORSO } from '../vision/bodyShape.js';

/**
 * Real-time garment simulation. The garment is a sewn mesh with tube sleeves that hangs
 * on a moving body made of an elliptical torso and rounded arms. The solver runs in Rust.
 */

const MEASURE_SECONDS = 0.5;
// Cosine of the largest turn, about 21 degrees, at which the shoulders still show their real width.
const FACING = 0.93;
const isFacing = ({ x, z }) => Math.abs(z) / (Math.hypot(x, z) || 1) > FACING;
let loadedSimulation = null;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function median(values) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export class ClothSimulation {
  constructor() {
    this.mesh = null;
    this.pos = new Float32Array(0);
    this.normals = new Float32Array(0);
    this.crinkle = new Float32Array(0);
    this.initialized = false;
    this.simTime = 0;
    this.smoothedShoulderW = 0;
    this.smoothedTorsoH = 0;
    this.smoothedArm = 0;
    this.bodyDepth = 0;
    this.sleeveLength = 0;
    this.remeasure();
    this.refState = { refRatio: 0.72, yawSign: 1 };
  }

  setMesh(mesh) {
    this.mesh = mesh;
    const count = mesh.renderMap.length;
    this.pos = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    this.crinkle = new Float32Array(count);
    this.initialized = false;
    loadedSimulation = null;
  }

  /**
   * Maps normalized MediaPipe landmarks into a 3D body rig with torso orientation,
   * shoulders, elbows, wrists and hips.
   */
  static extractBodyRig(landmarks, aspect, mirrored = true, refState = null) {
    return extractRustBodyRig(landmarks, aspect, mirrored, refState);
  }

  /** Measures the person again, for example after someone else steps in front of the camera. */
  remeasure() {
    this.samples = [];
    this.turned = [];
    this.measuredFor = 0;
    this.locked = false;
    this.changedFor = 0;
    this.initialized = false;
  }

  /**
   * Cuts the garment once. Half a second of front-facing frames sets the size, which then stays
   * fixed. Only a lasting change of scale, from walking closer or farther, resizes everything
   * together, so the proportions never change.
   */
  measure(rig, dt) {
    const width = rig.shoulderWidth;
    if (this.locked) {
      const facing = isFacing(rig.forward);
      const change = width / this.smoothedShoulderW - 1;
      const lasting = this.changedFor > 0.33;
      if (facing) this.changedFor = Math.abs(change) > (lasting ? 0.02 : 0.08) ? this.changedFor + dt : 0;
      if (facing && this.changedFor > 0.33) {
        const scale = 1 + change * (1 - Math.exp(-5 * dt));
        this.smoothedShoulderW *= scale;
        this.smoothedTorsoH *= scale;
        this.smoothedArm *= scale;
      }
      return;
    }

    this.measuredFor += dt;
    const arm = Math.max(...[['shL', 'elL', 'wrL'], ['shR', 'elR', 'wrR']]
      .map(([shoulder, elbow, wrist]) => distance(rig[shoulder], rig[elbow]) + distance(rig[elbow], rig[wrist])));
    const facing = isFacing(rig.forward);
    if (!facing && this.samples.length) {
      this.locked = this.samples.length >= 5 && this.measuredFor >= MEASURE_SECONDS;
      return;
    }
    // Someone who turns away shows no real shoulder width, but the torso still tells their size.
    // That estimate holds until they face the camera.
    if (facing) this.samples.push([width, rig.torsoHeight, arm]);
    else if (this.turned.length < 45) this.turned.push([Math.min(width, rig.torsoHeight * SHOULDER_PER_TORSO), rig.torsoHeight, arm]);
    const list = facing ? this.samples : this.turned;
    const [w, h, a] = [0, 1, 2].map((i) => median(list.map((sample) => sample[i])));
    this.smoothedShoulderW = w;
    this.smoothedTorsoH = h;
    this.smoothedArm = facing ? clamp(a, w * 0.8, w * 1.8) : clamp(a, w * 1.35, w * 1.6);
    this.locked = this.samples.length >= 5 && this.measuredFor >= MEASURE_SECONDS;
  }

  step(landmarks, garment, { dt = 1 / 60, aspect = 16 / 9, mirrored = true, userOptions = {} } = {}) {
    if (!this.mesh || !landmarks || landmarks.length < 25) return false;
    const rig = ClothSimulation.extractBodyRig(landmarks, aspect, mirrored, this.refState);
    if (!rig) return false;

    if (loadedSimulation !== this) {
      loadRustCloth(this.mesh);
      loadedSimulation = this;
      this.initialized = false;
    }

    this.measure(rig, clamp(dt, 0, 0.1));
    const arm = this.smoothedArm;
    const { fit, physics } = garment;
    const fabric = FABRICS[garment.materialType] ?? FABRICS.cotton;
    const size = userOptions.sizeScale ?? 1;
    const length = userOptions.lengthScale ?? 1;
    const crinkle = userOptions.crinkleIntensity ?? 1;
    const safeDt = clamp(dt, 1 / 120, 1 / 24);
    this.simTime += safeDt;
    this.bodyDepth = this.smoothedShoulderW * 0.57;

    // Bare arms start just inside the cuff, or at the shoulder of a vest.
    this.sleeveLength = garment.silhouette === 'vest'
      ? this.smoothedShoulderW * 0.04 : clamp(fit.sleeveReach, 0.2, 0.95) * arm;

    const points = [
      rig.shMid, rig.right, rig.down, rig.forward,
      rig.shL, rig.elL, rig.wrL, rig.shR, rig.elR, rig.wrR,
    ];
    const pose = new Float32Array(33);
    points.forEach(({ x, y, z }, i) => pose.set([x, y, z], i * 3));
    const settings = new Float32Array([
      safeDt, this.simTime, this.smoothedShoulderW, this.smoothedTorsoH, arm,
      userOptions.windStrength ?? 0.12,
      fabric.density, fabric.stretch, fabric.shear,
      // More crinkle means softer folds.
      fabric.bend / clamp(crinkle, 0.25, 2) ** 2,
      fabric.friction, crinkle,
      (fit.shoulderScale / 1.24) * size,
      clamp(fit.zOffset / 0.15, 0.9, 1.2) * size,
      fit.torsoLength * length,
      fit.hemFlare,
      clamp(fit.sleeveReach, 0.2, 0.95),
      (fit.shoulderScale / 1.24) * size,
    ]);
    const applied = stepRustCloth(this, pose, settings, !this.initialized);
    this.initialized = applied;
    return applied ? rig : false;
  }
}
