import { extractRustBodyRig, prepareRustTargets, stepRustPhysics } from './rustPhysics.js';

/**
 * Real-time 3D Volumetric Verlet Cloth Simulation:
 * - Matching Front & Back cloth grids connected directly across silhouette side-width edges (no extra side points)
 * - Full 360-degree 3D torso orientation (Front, Side Width, and Back views)
 * - 2 explicit bicep tracking stations per arm (shoulder -> bicep1 -> bicep2 -> elbow -> wrist)
 * - Compression-triggered out-of-plane crinkles + torso ellipsoid collision
 */

export const GRID_COLS = 40;
export const GRID_ROWS = 34;

const SHOULDER_SPAN_UV = 0.43; // 0.715 - 0.285 in garmentTextures.js
const TORSO_SPAN_UV = 0.60;    // shoulder seam (0.11) to hip line (0.71)

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export class ClothSimulation {
  constructor(cols = GRID_COLS, rows = GRID_ROWS) {
    this.cols = cols;
    this.rows = rows;
    this.sheetCount = (cols + 1) * (rows + 1);
    this.count = this.sheetCount * 2; // Front sheet [0..sheetCount-1] + Back sheet [sheetCount..2*sheetCount-1]

    this.pos = new Float32Array(this.count * 3);
    this.prevPos = new Float32Array(this.count * 3);
    this.normals = new Float32Array(this.count * 3);
    this.crinkle = new Float32Array(this.count);
    this.uvs = new Float32Array(this.count * 2);

    this.targetPos = new Float32Array(this.count * 3);
    this.pinWeight = new Float32Array(this.count);

    // Precompute atlas UVs: Front uses left half [0..0.5], Back uses right half [0.5..1.0]
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const fIdx = r * (cols + 1) + c;
        const bIdx = fIdx + this.sheetCount;
        this.uvs[fIdx * 2] = u * 0.5;
        this.uvs[fIdx * 2 + 1] = v;
        this.uvs[bIdx * 2] = 0.5 + u * 0.5;
        this.uvs[bIdx * 2 + 1] = v;
      }
    }

    // Build Front & Back panel triangles (outward winding on both sides)
    const frontTris = [];
    const backTris = [];
    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * stride + c;
        const b = a + 1;
        const d = (r + 1) * stride + c;
        const e = d + 1;

        // Front panel faces +forward
        frontTris.push(a, d, b);
        frontTris.push(b, d, e);

        // Back panel faces -forward (reversed winding)
        const ba = a + this.sheetCount;
        const bb = b + this.sheetCount;
        const bd = d + this.sheetCount;
        const be = e + this.sheetCount;
        backTris.push(ba, bb, bd);
        backTris.push(bb, be, bd);
      }
    }

    this.frontIndices = new Uint16Array(frontTris);
    this.backIndices = new Uint16Array(backTris);
    this.panelIndices = new Uint16Array([...frontTris, ...backTris]);
    this.sideIndices = new Uint16Array(0);
    this.allIndices = this.panelIndices;

    this.structural = [];
    this.shear = [];
    this.bending = [];
    this.widthPairs = [];
    this._buildSprings();

    this.restDx = new Float32Array(this.structural.length / 2);
    this.restShear = new Float32Array(this.shear.length / 2);
    this.restBend = new Float32Array(this.bending.length / 2);
    this.restWidth = new Float32Array(this.widthPairs.length / 2);

    this.initialized = false;
    this.simTime = 0;
    this.smoothedShoulderW = 0;
    this.refState = { refRatio: 0.72, yawSign: 1 };
  }

  _buildSprings() {
    const stride = this.cols + 1;
    const idx = (c, r) => r * stride + c;

    for (let sheet = 0; sheet < 2; sheet++) {
      const base = sheet * this.sheetCount;
      for (let r = 0; r <= this.rows; r++) {
        for (let c = 0; c <= this.cols; c++) {
          const i = base + idx(c, r);
          if (c < this.cols) this.structural.push(i, base + idx(c + 1, r));
          if (r < this.rows) this.structural.push(i, base + idx(c, r + 1));

          if (c < this.cols && r < this.rows) {
            this.shear.push(i, base + idx(c + 1, r + 1));
            this.shear.push(base + idx(c + 1, r), base + idx(c, r + 1));
          }

          if (c + 2 <= this.cols) this.bending.push(i, base + idx(c + 2, r));
          if (r + 2 <= this.rows) this.bending.push(i, base + idx(c, r + 2));
        }
      }
    }

    // Direct width springs bridging matching Front <-> Back vertices (no extra side points)
    for (let i = 0; i < this.sheetCount; i++) {
      this.widthPairs.push(i, i + this.sheetCount);
    }

    this.structural = new Uint16Array(this.structural);
    this.shear = new Uint16Array(this.shear);
    this.bending = new Uint16Array(this.bending);
    this.widthPairs = new Uint16Array(this.widthPairs);
  }

  /**
   * Generates direct Front <-> Back side-width triangles from the garment's boundary edges.
   * Zero extra vertices are created — lines/triangles bridge Front vertices directly to Back vertices.
   */
  setSideEdges(sideEdges = []) {
    const tris = [];
    for (const edge of sideEdges) {
      const af = edge.a;
      const bf = edge.b;
      const ab = af + this.sheetCount;
      const bb = bf + this.sheetCount;

      if (edge.flip) {
        tris.push(af, ab, bf);
        tris.push(bf, ab, bb);
      } else {
        tris.push(af, bf, ab);
        tris.push(bf, bb, ab);
      }
    }
    this.sideIndices = new Uint16Array(tris);
    this.allIndices = new Uint16Array(this.panelIndices.length + this.sideIndices.length);
    this.allIndices.set(this.panelIndices, 0);
    this.allIndices.set(this.sideIndices, this.panelIndices.length);
  }

  /**
   * Maps normalized MediaPipe landmarks into a true 3D body rig including:
   * - 360-degree torso orientation combining MediaPipe Z and shoulder foreshortening
   * - 2 bicep stations per arm between shoulder and elbow
   */
  static extractBodyRig(landmarks, aspect, mirrored = true, refState = null) {
    return extractRustBodyRig(landmarks, aspect, mirrored, refState);
  }

  _computeAnatomicalTargets(rig, garment, userOptions) {
    const fit = garment.fit;
    const sizeScale = userOptions.sizeScale ?? 1.0;
    const lengthScale = userOptions.lengthScale ?? 1.0;

    if (this.smoothedShoulderW === 0) {
      this.smoothedShoulderW = rig.shoulderWidth;
    } else {
      this.smoothedShoulderW = lerp(this.smoothedShoulderW, rig.shoulderWidth, 0.15);
    }

    const garmentShoulderW = this.smoothedShoulderW * (fit.shoulderScale ?? 1.24) * sizeScale;
    const gridW = garmentShoulderW / SHOULDER_SPAN_UV;
    const gridH = (rig.torsoHeight / TORSO_SPAN_UV) * lengthScale;

    // 3D front-to-back garment thickness: smooth taper from chest center to side seams
    const depthHalf = (fit.zOffset ?? 0.15) * this.smoothedShoulderW * 1.15 * sizeScale;
    const silhouette = garment.silhouette === 'vest' ? 2 :
      garment.silhouette === 'dress' || garment.silhouette === 'tshirt' ? 1 : 0;
    const fitValues = new Float32Array([
      garmentShoulderW, gridW, gridH, depthHalf, rig.torsoHeight, lengthScale,
      fit.hemFlare ?? 1.0, fit.torsoLength ?? 1.0, fit.waistPin ?? 0.18,
      fit.sleeveReach ?? 0.85, silhouette,
    ]);
    const points = [
      rig.shMid, rig.right, rig.down, rig.forward,
      rig.shL, rig.biL1, rig.biL2, rig.elL, rig.wrL,
      rig.shR, rig.biR1, rig.biR2, rig.elR, rig.wrR,
    ];
    const rigValues = new Float32Array(points.flatMap(({ x, y, z }) => [x, y, z]));
    prepareRustTargets(this, fitValues, rigValues);

    return { gridW, gridH, depthHalf };
  }

  snapToTargets() {
    this.pos.set(this.targetPos);
    this.prevPos.set(this.targetPos);
    this.initialized = true;
  }

  step(landmarks, garment, { dt = 1 / 60, aspect = 16 / 9, mirrored = true, userOptions = {} } = {}) {
    if (!landmarks || landmarks.length < 25) return false;

    const rig = ClothSimulation.extractBodyRig(landmarks, aspect, mirrored, this.refState);
    if (!rig) return false;

    const { depthHalf } = this._computeAnatomicalTargets(rig, garment, userOptions);
    if (!this.initialized) {
      this.snapToTargets();
    }

    const safeDt = clamp(dt, 1 / 120, 1 / 24);
    this.simTime += safeDt;

    const phys = garment.physics;
    const crinkleMult = userOptions.crinkleIntensity ?? 1.0;
    const windStrength = (userOptions.windStrength ?? 0.12) * (phys.windSensitivity ?? 0.45);
    const stiffness = clamp(phys.stiffness ?? 0.92, 0.5, 0.99);
    const bendStiffness = clamp(phys.bendStiffness ?? 0.42, 0.08, 0.92);
    const damping = clamp(phys.damping ?? 0.95, 0.85, 0.992);
    // Calmer gravity prevents excessive hem droop
    const gravity = (phys.gravity ?? 0.38) * this.smoothedShoulderW * 0.72;

    // Run the Verlet integration, spring constraints, collision and normals in Rust.
    const frame = new Float32Array([
      safeDt, this.simTime, this.smoothedShoulderW,
      gravity, windStrength, damping, stiffness, bendStiffness,
      (phys.crinkleDepth ?? 0.9) * crinkleMult, phys.crinkleScale ?? 1.0,
      (rig.shMid.x + rig.hipMid.x) * 0.5,
      (rig.shMid.y + rig.hipMid.y) * 0.5,
      (rig.shMid.z + rig.hipMid.z) * 0.5,
      this.smoothedShoulderW * 0.36, rig.torsoHeight * 0.52, depthHalf * 0.85,
      rig.right.x, rig.right.y, rig.right.z,
      rig.down.x, rig.down.y, rig.down.z,
      rig.forward.x, rig.forward.y, rig.forward.z,
    ]);
    stepRustPhysics(this, frame);
    return rig;
  }
}
