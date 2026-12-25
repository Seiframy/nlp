import { FABRICS } from './fabrics.js';
import { extractRustBodyRig, loadRustCloth, stepRustCloth } from './rustPhysics.js';

/**
 * Real-time garment simulation. The garment is a sewn mesh with tube sleeves that hangs
 * on a moving body made of an elliptical torso and rounded arms. The solver runs in Rust.
 */

let loadedSimulation = null;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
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
    this.facingFrames = 0;
    this.bodyDepth = 0;
    this.sleeveLength = 0;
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

  _measure(rig) {
    const arms = [['shL', 'elL', 'wrL'], ['shR', 'elR', 'wrR']]
      .map(([shoulder, elbow, wrist]) => distance(rig[shoulder], rig[elbow]) + distance(rig[elbow], rig[wrist]));
    if (this.smoothedShoulderW === 0) {
      this.smoothedShoulderW = rig.shoulderWidth;
      this.smoothedTorsoH = rig.torsoHeight;
      this.smoothedArm = Math.max(...arms);
    }
    // Body size is only reliable when the person faces the camera. Learning it slowly keeps
    // the garment from growing and shrinking during a turn.
    const facing = Math.abs(rig.forward.z) > 0.98;
    if (facing) this.facingFrames++;
    const rate = !facing ? 0 : this.facingFrames < 40 ? 0.1 : 0.02;
    this.smoothedShoulderW = lerp(this.smoothedShoulderW, rig.shoulderWidth, rate);
    this.smoothedTorsoH = lerp(this.smoothedTorsoH, rig.torsoHeight, rate);
    // An arm pointing at the camera looks short, so the length grows faster than it shrinks.
    const arm = Math.max(...arms);
    this.smoothedArm = lerp(this.smoothedArm, arm, arm > this.smoothedArm ? 0.03 : 0.005);
    return clamp(this.smoothedArm, this.smoothedShoulderW * 0.8, this.smoothedShoulderW * 1.8);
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

    const arm = this._measure(rig);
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
