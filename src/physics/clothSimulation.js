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

  _updateRestLengths(gridW, gridH, depthSpan, fit) {
    const stride = this.cols + 1;

    const getRestXY = (vertexIdx) => {
      const localIdx = vertexIdx % this.sheetCount;
      const r = Math.floor(localIdx / stride);
      const c = localIdx % stride;
      const u = c / this.cols;
      const v = r / this.rows;
      const flareT = clamp((v - 0.56) / 0.44, 0, 1);
      const flare = lerp(1.0, fit.hemFlare ?? 1.0, flareT);
      const lengthBoost = v > 0.56 ? lerp(1.0, fit.torsoLength ?? 1.0, flareT * 0.45) : 1.0;
      return [(u - 0.5) * gridW * flare, -v * gridH * lengthBoost];
    };

    const fillLengths = (pairs, out) => {
      for (let k = 0; k < pairs.length; k += 2) {
        const [x0, y0] = getRestXY(pairs[k]);
        const [x1, y1] = getRestXY(pairs[k + 1]);
        out[k >> 1] = Math.hypot(x1 - x0, y1 - y0);
      }
    };

    fillLengths(this.structural, this.restDx);
    fillLengths(this.shear, this.restShear);
    fillLengths(this.bending, this.restBend);
    void depthSpan;
  }

  /**
   * Maps normalized MediaPipe landmarks into a true 3D body rig including:
   * - 360-degree torso orientation combining MediaPipe Z and shoulder foreshortening
   * - 2 bicep stations per arm between shoulder and elbow
   */
  static extractBodyRig(landmarks, aspect, mirrored = true, refState = null) {
    const mapLm = (lm) => {
      if (!lm) return null;
      const wx = mirrored ? (0.5 - lm.x) * 2 * aspect : (lm.x - 0.5) * 2 * aspect;
      const wy = (0.5 - lm.y) * 2;
      const wz = -(lm.z ?? 0);
      return { x: wx, y: wy, z: wz, v: lm.visibility ?? 1.0 };
    };

    const lm11 = mapLm(landmarks[11]); // Person's left shoulder
    const lm12 = mapLm(landmarks[12]); // Person's right shoulder
    if (!lm11 || !lm12) return null;

    const lm13 = mapLm(landmarks[13]);
    const lm14 = mapLm(landmarks[14]);
    const lm15 = mapLm(landmarks[15]);
    const lm16 = mapLm(landmarks[16]);
    const lm23 = mapLm(landmarks[23]);
    const lm24 = mapLm(landmarks[24]);

    const leftSideIs11 = mirrored;
    const shL = leftSideIs11 ? lm11 : lm12;
    const shR = leftSideIs11 ? lm12 : lm11;
    const elL = leftSideIs11 ? lm13 : lm14;
    const elR = leftSideIs11 ? lm14 : lm13;
    const wrL = leftSideIs11 ? lm15 : lm16;
    const wrR = leftSideIs11 ? lm16 : lm15;
    const hipL = leftSideIs11 ? lm23 : lm24;
    const hipR = leftSideIs11 ? lm24 : lm23;

    const shDx = shR.x - shL.x;
    const shDy = shR.y - shL.y;
    const shProj = Math.hypot(shDx, shDy);
    const rawZScale = Math.max(aspect * 1.15, 1.15);
    const rawZDiff = (shR.z - shL.z) * rawZScale;

    const shMidX = (shL.x + shR.x) * 0.5;
    const shMidY = (shL.y + shR.y) * 0.5;
    const rawHipY =
      hipL && hipR && hipL.v > 0.25 && hipR.v > 0.25
        ? (hipL.y + hipR.y) * 0.5
        : shMidY - 0.52;
    const approxTorsoH = Math.max(Math.abs(shMidY - rawHipY), 0.22);

    // Scale-invariant reference shoulder width using shoulder/torso ratio so leaning closer/farther never causes false yaw
    const minTorsoShoulder = approxTorsoH * 0.66;
    const raw3DWidth = Math.hypot(shDx, shDy, rawZDiff);
    let refRatio = 0.72;
    if (refState) {
      const measuredRatio = clamp(shProj / Math.max(approxTorsoH, 1e-4), 0.64, 0.84);
      if (shProj > minTorsoShoulder * 0.88) {
        refState.refRatio = lerp(refState.refRatio, measuredRatio, 0.12);
      }
      refRatio = refState.refRatio;
      if (Math.abs(rawZDiff) > 0.03) {
        refState.yawSign = rawZDiff >= 0 ? 1 : -1;
      }
    }
    const shoulderWidth = Math.max(raw3DWidth, approxTorsoH * refRatio, 0.16);

    const yawSign = refState ? refState.yawSign : rawZDiff >= 0 ? 1 : -1;
    const cosYaw = clamp(shDx / Math.max(shoulderWidth, 1e-4), -1, 1);
    const sinFromForeshorten = yawSign * Math.sqrt(Math.max(0, 1 - cosYaw * cosYaw));
    // Only engage foreshortening yaw strongly when shoulder projection genuinely narrows (< 0.75)
    const sinFromZ = clamp(rawZDiff / Math.max(shoulderWidth, 1e-4), -1, 1);
    const foreshortenBlend = Math.abs(cosYaw) > 0.78 ? 0.15 : 0.72;
    const sinYaw = lerp(sinFromZ, sinFromForeshorten, foreshortenBlend);

    // Scale all landmark z coordinates proportionally into world space
    const zScale = Math.max(shoulderWidth * 1.25, rawZScale * 0.42);
    shL.z *= zScale;
    shR.z *= zScale;
    if (elL) elL.z *= zScale;
    if (elR) elR.z *= zScale;
    if (wrL) wrL.z *= zScale;
    if (wrR) wrR.z *= zScale;

    const shMidZ = (shL.z + shR.z) * 0.5;

    const defaultTorsoH = shoulderWidth * 1.44;
    const safeHipL =
      hipL && hipL.v > 0.25
        ? { x: hipL.x, y: hipL.y, z: hipL.z * zScale }
        : { x: shL.x + (shR.x - shL.x) * 0.12, y: shL.y - defaultTorsoH, z: shL.z };
    const safeHipR =
      hipR && hipR.v > 0.25
        ? { x: hipR.x, y: hipR.y, z: hipR.z * zScale }
        : { x: shR.x - (shR.x - shL.x) * 0.12, y: shR.y - defaultTorsoH, z: shR.z };

    const hipMidX = (safeHipL.x + safeHipR.x) * 0.5;
    const hipMidY = (safeHipL.y + safeHipR.y) * 0.5;
    const hipMidZ = (safeHipL.z + safeHipR.z) * 0.5;

    const torsoVecX = hipMidX - shMidX;
    const torsoVecY = hipMidY - shMidY;
    const torsoVecZ = hipMidZ - shMidZ;
    const torsoHeight = Math.max(Math.hypot(torsoVecX, torsoVecY, torsoVecZ), shoulderWidth * 1.15);

    const tiltY = shDy / Math.max(shoulderWidth, 1e-4);
    const rLen = Math.max(Math.hypot(cosYaw, tiltY, sinYaw), 1e-4);
    const rightX = cosYaw / rLen;
    const rightY = tiltY / rLen;
    const rightZ = sinYaw / rLen;

    const tLen = Math.max(Math.hypot(torsoVecX, torsoVecY, torsoVecZ), 1e-4);
    const downX = torsoVecX / tLen;
    const downY = torsoVecY / tLen;
    const downZ = torsoVecZ / tLen;

    // True 3D chest forward vector: down x right (rotates 360° with user: +Z front, ±X side, -Z back)
    let fwdX = downY * rightZ - downZ * rightY;
    let fwdY = downZ * rightX - downX * rightZ;
    let fwdZ = downX * rightY - downY * rightX;
    const fLen = Math.max(Math.hypot(fwdX, fwdY, fwdZ), 1e-4);
    fwdX /= fLen;
    fwdY /= fLen;
    fwdZ /= fLen;

    const safeArm = (sh, el, wr, sideSign) => {
      const upperLen = shoulderWidth * 0.66;
      const foreLen = shoulderWidth * 0.6;
      const elbow =
        el && el.v > 0.3
          ? el
          : {
              x: sh.x + rightX * sideSign * upperLen * 0.34 + downX * upperLen * 0.9,
              y: sh.y + rightY * sideSign * upperLen * 0.34 + downY * upperLen * 0.9,
              z: sh.z + rightZ * sideSign * upperLen * 0.34 + 0.02,
            };
      const wrist =
        wr && wr.v > 0.3
          ? wr
          : {
              x: elbow.x + rightX * sideSign * foreLen * 0.2 + downX * foreLen * 0.92,
              y: elbow.y + rightY * sideSign * foreLen * 0.2 + downY * foreLen * 0.92,
              z: elbow.z + 0.03,
            };

      // 2 explicit bicep tracking stations along shoulder -> elbow
      const bi1 = {
        x: lerp(sh.x, elbow.x, 0.33),
        y: lerp(sh.y, elbow.y, 0.33),
        z: lerp(sh.z, elbow.z, 0.33),
      };
      const bi2 = {
        x: lerp(sh.x, elbow.x, 0.67),
        y: lerp(sh.y, elbow.y, 0.67),
        z: lerp(sh.z, elbow.z, 0.67),
      };
      return { bi1, bi2, elbow, wrist };
    };

    const leftArm = safeArm(shL, elL, wrL, -1);
    const rightArm = safeArm(shR, elR, wrR, 1);

    return {
      shL,
      shR,
      hipL: safeHipL,
      hipR: safeHipR,
      biL1: leftArm.bi1,
      biL2: leftArm.bi2,
      elL: leftArm.elbow,
      wrL: leftArm.wrist,
      biR1: rightArm.bi1,
      biR2: rightArm.bi2,
      elR: rightArm.elbow,
      wrR: rightArm.wrist,
      shMid: { x: shMidX, y: shMidY, z: shMidZ },
      hipMid: { x: hipMidX, y: hipMidY, z: hipMidZ },
      right: { x: rightX, y: rightY, z: rightZ },
      down: { x: downX, y: downY, z: downZ },
      forward: { x: fwdX, y: fwdY, z: fwdZ },
      shoulderWidth,
      torsoHeight,
    };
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
    this._updateRestLengths(gridW, gridH, depthHalf * 2.0, fit);

    const stride = this.cols + 1;
    // Align v=0.175 (shoulder seam) with MediaPipe's inner shoulder joints so the collar & shoulder tops sit up on the collarbone/trapezius
    const shoulderUV = 0.175;

    for (let r = 0; r <= this.rows; r++) {
      const v = r / this.rows;
      for (let c = 0; c <= this.cols; c++) {
        const u = c / this.cols;
        const fIdx = r * stride + c;
        const bIdx = fIdx + this.sheetCount;

        const torsoU = (u - 0.5) / SHOULDER_SPAN_UV;
        const vNorm = clamp((v - shoulderUV) / TORSO_SPAN_UV, -0.1, 1.75);
        const hipT = clamp(vNorm, 0, 1);
        const curShW = lerp(garmentShoulderW, garmentShoulderW * 0.90, hipT);
        const flareT = clamp((v - 0.56) / 0.44, 0, 1);
        const flare = lerp(1.0, fit.hemFlare ?? 1.0, flareT);

        const spineX = rig.shMid.x + rig.down.x * (vNorm * rig.torsoHeight * lengthScale);
        const spineY = rig.shMid.y + rig.down.y * (vNorm * rig.torsoHeight * lengthScale);
        const spineZ = rig.shMid.z + rig.down.z * (vNorm * rig.torsoHeight * lengthScale);

        // Rounded chest/back depth tapers smoothly toward side seams so side walls meet cleanly
        const roundProfile = Math.cos(clamp(torsoU * Math.PI * 0.9, -Math.PI * 0.48, Math.PI * 0.48));
        const chestDepth = depthHalf * (0.34 + 0.72 * Math.max(0, roundProfile));

        let cx = spineX + rig.right.x * (torsoU * curShW * flare);
        let cy = spineY + rig.right.y * (torsoU * curShW * flare);
        let cz = spineZ + rig.right.z * (torsoU * curShW * flare);
        let localDepth = chestDepth;
        let pin = 0;

        if (u >= 0.275 && u <= 0.725) {
          if (v <= 0.16) {
            pin = 0.86;
          } else if (v <= 0.36) {
            pin = 0.34;
          } else if (v <= 0.60) {
            pin = clamp((fit.waistPin ?? 0.18) * 1.3, 0.12, 0.38);
          } else {
            pin = 0.04;
          }
        } else {
          const isLeft = u < 0.5;
          const sh = isLeft ? rig.shL : rig.shR;
          const bi1 = isLeft ? rig.biL1 : rig.biR1;
          const bi2 = isLeft ? rig.biL2 : rig.biR2;
          const el = isLeft ? rig.elL : rig.elR;
          const wr = isLeft ? rig.wrL : rig.wrR;

          const wingT = isLeft
            ? clamp((0.285 - u) / 0.25, 0, 1)
            : clamp((u - 0.715) / 0.25, 0, 1);

          const sleeveMaxV =
            garment.silhouette === 'dress' || garment.silhouette === 'tshirt' ? 0.37 : 0.43;

          if (garment.silhouette === 'dress' && v > 0.48) {
            pin = 0.04;
          } else if (v <= sleeveMaxV && garment.silhouette !== 'vest') {
            const reach = clamp(wingT * (fit.sleeveReach ?? 0.85), 0, 1);
            let ax, ay, az;
            let segDx, segDy, segDz;

            // Piecewise arm tracking through shoulder -> bicep1 -> bicep2 -> elbow -> wrist
            if (reach <= 0.54) {
              const armT = reach / 0.54;
              if (armT <= 0.333) {
                const s = armT / 0.333;
                ax = lerp(sh.x, bi1.x, s);
                ay = lerp(sh.y, bi1.y, s);
                az = lerp(sh.z, bi1.z, s);
                segDx = bi1.x - sh.x;
                segDy = bi1.y - sh.y;
                segDz = bi1.z - sh.z;
              } else if (armT <= 0.667) {
                const s = (armT - 0.333) / 0.334;
                ax = lerp(bi1.x, bi2.x, s);
                ay = lerp(bi1.y, bi2.y, s);
                az = lerp(bi1.z, bi2.z, s);
                segDx = bi2.x - bi1.x;
                segDy = bi2.y - bi1.y;
                segDz = bi2.z - bi1.z;
              } else {
                const s = (armT - 0.667) / 0.333;
                ax = lerp(bi2.x, el.x, s);
                ay = lerp(bi2.y, el.y, s);
                az = lerp(bi2.z, el.z, s);
                segDx = el.x - bi2.x;
                segDy = el.y - bi2.y;
                segDz = el.z - bi2.z;
              }
            } else {
              const s = (reach - 0.54) / 0.46;
              ax = lerp(el.x, wr.x, s);
              ay = lerp(el.y, wr.y, s);
              az = lerp(el.z, wr.z, s);
              segDx = wr.x - el.x;
              segDy = wr.y - el.y;
              segDz = wr.z - el.z;
            }

            // 3D sleeve perpendicular in torso/arm plane: cross(armDir, forward)
            const segLen = Math.max(Math.hypot(segDx, segDy, segDz), 1e-4);
            const adx = segDx / segLen;
            const ady = segDy / segLen;
            const adz = segDz / segLen;

            let perpX = ady * rig.forward.z - adz * rig.forward.y;
            let perpY = adz * rig.forward.x - adx * rig.forward.z;
            let perpZ = adx * rig.forward.y - ady * rig.forward.x;
            const pLen = Math.max(Math.hypot(perpX, perpY, perpZ), 1e-4);
            perpX /= pLen;
            perpY /= pLen;
            perpZ /= pLen;

            const inwardX = isLeft ? rig.right.x : -rig.right.x;
            const inwardY = isLeft ? rig.right.y : -rig.right.y;
            const inwardZ = isLeft ? rig.right.z : -rig.right.z;
            const hintX = rig.down.x * 0.72 + inwardX * 0.68;
            const hintY = rig.down.y * 0.72 + inwardY * 0.68;
            const hintZ = rig.down.z * 0.72 + inwardZ * 0.68;
            if (perpX * hintX + perpY * hintY + perpZ * hintZ < 0) {
              perpX = -perpX;
              perpY = -perpY;
              perpZ = -perpZ;
            }

            const sleeveCenterV = 0.21;
            const sleeveHalfThickness = (v - sleeveCenterV) * gridH * 0.64;

            const sleeveCx = ax + perpX * sleeveHalfThickness;
            const sleeveCy = ay + perpY * sleeveHalfThickness;
            const sleeveCz = az + perpZ * sleeveHalfThickness;

            const blendT = clamp(wingT / 0.24, 0, 1);
            const smoothBlend = blendT * blendT * (3 - 2 * blendT);
            cx = lerp(cx, sleeveCx, smoothBlend);
            cy = lerp(cy, sleeveCy, smoothBlend);
            cz = lerp(cz, sleeveCz, smoothBlend);
            localDepth = lerp(chestDepth, depthHalf * 0.36, smoothBlend);

            pin = v <= 0.26 ? lerp(0.62, 0.52, smoothBlend) : lerp(0.30, 0.22, smoothBlend);
          } else {
            pin = 0.04;
          }
        }

        // Front vertex sits at +forward * localDepth, Back vertex at -forward * localDepth
        this.restWidth[fIdx] = localDepth * 2.0;
        const f3 = fIdx * 3;
        this.targetPos[f3] = cx + rig.forward.x * localDepth;
        this.targetPos[f3 + 1] = cy + rig.forward.y * localDepth;
        this.targetPos[f3 + 2] = cz + rig.forward.z * localDepth;
        this.pinWeight[fIdx] = pin;

        const b3 = bIdx * 3;
        this.targetPos[b3] = cx - rig.forward.x * localDepth;
        this.targetPos[b3 + 1] = cy - rig.forward.y * localDepth;
        this.targetPos[b3 + 2] = cz - rig.forward.z * localDepth;
        this.pinWeight[bIdx] = pin;
      }
    }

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

    const substeps = 2;
    const subDt = safeDt / substeps;
    const subDtSq = subDt * subDt;
    const stride = this.cols + 1;

    const bodyCx = (rig.shMid.x + rig.hipMid.x) * 0.5;
    const bodyCy = (rig.shMid.y + rig.hipMid.y) * 0.5;
    const bodyCz = (rig.shMid.z + rig.hipMid.z) * 0.5;
    const bodyRx = this.smoothedShoulderW * 0.36;
    const bodyRy = rig.torsoHeight * 0.52;
    const bodyRz = depthHalf * 0.85;

    for (let s = 0; s < substeps; s++) {
      for (let i = 0; i < this.count; i++) {
        const p3 = i * 3;
        const x = this.pos[p3];
        const y = this.pos[p3 + 1];
        const z = this.pos[p3 + 2];

        const vx = (x - this.prevPos[p3]) * damping;
        const vy = (y - this.prevPos[p3 + 1]) * damping;
        const vz = (z - this.prevPos[p3 + 2]) * damping;

        this.prevPos[p3] = x;
        this.prevPos[p3 + 1] = y;
        this.prevPos[p3 + 2] = z;

        const isBack = i >= this.sheetCount;
        const localIdx = isBack ? i - this.sheetCount : i;
        const r = Math.floor(localIdx / stride);
        const c = localIdx % stride;

        const wave =
          Math.sin(this.simTime * 2.7 + r * 0.35 + c * 0.24) * 0.6 +
          Math.cos(this.simTime * 4.3 - r * 0.25 + c * 0.42) * 0.4;
        const windSign = isBack ? -1 : 1;
        const windFx = windStrength * 0.16 * wave * this.smoothedShoulderW;
        const windF = windStrength * 0.24 * (0.25 + wave) * this.smoothedShoulderW * windSign;

        let nx = x + vx + (windFx + rig.forward.x * windF) * subDtSq;
        let ny = y + vy - gravity * subDtSq;
        let nz = z + vz + rig.forward.z * windF * subDtSq;

        const pin = this.pinWeight[i];
        if (pin > 0) {
          const pull = pin * 0.78;
          nx = lerp(nx, this.targetPos[p3], pull);
          ny = lerp(ny, this.targetPos[p3 + 1], pull);
          nz = lerp(nz, this.targetPos[p3 + 2], pull);
        }

        this.pos[p3] = nx;
        this.pos[p3 + 1] = ny;
        this.pos[p3 + 2] = nz;
      }

      const iterations = 4;
      for (let iter = 0; iter < iterations; iter++) {
        this._solveConstraints(
          this.structural,
          this.restDx,
          stiffness,
          iter === 0 ? (phys.crinkleDepth ?? 0.9) * crinkleMult : 0,
          rig.forward,
          phys.crinkleScale ?? 1.0
        );
        this._solveConstraints(this.shear, this.restShear, stiffness * 0.85, 0, rig.forward, 1.0);
        this._solveConstraints(this.bending, this.restBend, bendStiffness, 0, rig.forward, 1.0);
        // Keep Front & Back panels paired at consistent 3D torso thickness
        this._solveWidthSprings(0.42);

        for (let i = 0; i < this.count; i++) {
          const p3 = i * 3;
          const pin = this.pinWeight[i];
          if (pin >= 0.8) {
            this.pos[p3] = lerp(this.pos[p3], this.targetPos[p3], 0.88);
            this.pos[p3 + 1] = lerp(this.pos[p3 + 1], this.targetPos[p3 + 1], 0.88);
            this.pos[p3 + 2] = lerp(this.pos[p3 + 2], this.targetPos[p3 + 2], 0.88);
          }

          // 3D Torso ellipsoid push-out along local outward direction
          const vx = this.pos[p3] - bodyCx;
          const vy = this.pos[p3 + 1] - bodyCy;
          const vz = this.pos[p3 + 2] - bodyCz;
          const localRight = vx * rig.right.x + vy * rig.right.y + vz * rig.right.z;
          const localDown = vx * rig.down.x + vy * rig.down.y + vz * rig.down.z;
          const localFwd = vx * rig.forward.x + vy * rig.forward.y + vz * rig.forward.z;

          const nx = localRight / bodyRx;
          const ny = localDown / bodyRy;
          const nz = localFwd / bodyRz;
          const distSq = nx * nx + ny * ny + nz * nz;
          if (distSq < 1.0 && distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const push = (1.0 - dist) * 0.35;
            const sideSign = i >= this.sheetCount ? -1 : 1;
            this.pos[p3] += rig.forward.x * sideSign * bodyRz * push * 0.5;
            this.pos[p3 + 1] += rig.forward.y * sideSign * bodyRz * push * 0.5;
            this.pos[p3 + 2] += rig.forward.z * sideSign * bodyRz * push * 0.5;
          }
        }
      }
    }

    this._computeNormalsAndCrinkle();
    return rig;
  }

  _solveWidthSprings(stiffness) {
    for (let k = 0; k < this.widthPairs.length; k += 2) {
      const f = this.widthPairs[k];
      const b = this.widthPairs[k + 1];
      const rest = this.restWidth[k >> 1];
      if (rest < 1e-5) continue;

      const f3 = f * 3;
      const b3 = b * 3;
      const dx = this.pos[b3] - this.pos[f3];
      const dy = this.pos[b3 + 1] - this.pos[f3 + 1];
      const dz = this.pos[b3 + 2] - this.pos[f3 + 2];
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist < 1e-6) continue;

      const diff = ((dist - rest) / dist) * 0.5 * stiffness;
      this.pos[f3] += dx * diff;
      this.pos[f3 + 1] += dy * diff;
      this.pos[f3 + 2] += dz * diff;

      this.pos[b3] -= dx * diff;
      this.pos[b3 + 1] -= dy * diff;
      this.pos[b3 + 2] -= dz * diff;
    }
  }

  _solveConstraints(pairs, restLengths, stiffness, crinkleDepth, forward, crinkleScale) {
    const stride = this.cols + 1;
    const buckleEnabled = crinkleDepth > 0.01;

    for (let k = 0; k < pairs.length; k += 2) {
      const i = pairs[k];
      const j = pairs[k + 1];
      const rest = restLengths[k >> 1];
      if (rest < 1e-5) continue;

      const i3 = i * 3;
      const j3 = j * 3;

      const dx = this.pos[j3] - this.pos[i3];
      const dy = this.pos[j3 + 1] - this.pos[i3 + 1];
      const dz = this.pos[j3 + 2] - this.pos[i3 + 2];

      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist < 1e-6) continue;

      const diff = ((dist - rest) / dist) * 0.5 * stiffness;
      const wi = 1.0 - this.pinWeight[i] * 0.78;
      const wj = 1.0 - this.pinWeight[j] * 0.78;
      const wSum = wi + wj;
      if (wSum < 1e-5) continue;

      const corrX = dx * diff;
      const corrY = dy * diff;
      const corrZ = dz * diff;

      const fi = (2 * wi) / wSum;
      const fj = (2 * wj) / wSum;

      this.pos[i3] += corrX * fi;
      this.pos[i3 + 1] += corrY * fi;
      this.pos[i3 + 2] += corrZ * fi;

      this.pos[j3] -= corrX * fj;
      this.pos[j3 + 1] -= corrY * fj;
      this.pos[j3 + 2] -= corrZ * fj;

      if (buckleEnabled && dist < rest * 0.965) {
        const compression = clamp((rest * 0.965 - dist) / rest, 0, 0.35);
        const localIdx = i % this.sheetCount;
        const r = Math.floor(localIdx / stride);
        const c = localIdx % stride;
        const outSign = i >= this.sheetCount ? -1 : 1;
        const phase =
          Math.sin(c * 1.45 * crinkleScale + r * 1.15 * crinkleScale + this.simTime * 1.2) +
          0.55 * Math.cos(c * 2.35 * crinkleScale - r * 1.85 * crinkleScale);
        const buckle = compression * rest * 0.24 * crinkleDepth * phase * outSign;

        this.pos[i3] += forward.x * buckle * wi;
        this.pos[i3 + 1] += forward.y * buckle * wi;
        this.pos[i3 + 2] += forward.z * buckle * wi;

        this.pos[j3] -= forward.x * buckle * 0.5 * wj;
        this.pos[j3 + 1] -= forward.y * buckle * 0.5 * wj;
        this.pos[j3 + 2] -= forward.z * buckle * 0.5 * wj;
      }
    }
  }

  _computeNormalsAndCrinkle() {
    this.normals.fill(0);
    this.crinkle.fill(0);

    // Compute smooth outward normals from Front and Back panel triangles
    const indices = this.panelIndices;
    for (let t = 0; t < indices.length; t += 3) {
      const ia = indices[t] * 3;
      const ib = indices[t + 1] * 3;
      const ic = indices[t + 2] * 3;

      const abx = this.pos[ib] - this.pos[ia];
      const aby = this.pos[ib + 1] - this.pos[ia + 1];
      const abz = this.pos[ib + 2] - this.pos[ia + 2];

      const acx = this.pos[ic] - this.pos[ia];
      const acy = this.pos[ic + 1] - this.pos[ia + 1];
      const acz = this.pos[ic + 2] - this.pos[ia + 2];

      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;

      this.normals[ia] += nx;
      this.normals[ia + 1] += ny;
      this.normals[ia + 2] += nz;

      this.normals[ib] += nx;
      this.normals[ib + 1] += ny;
      this.normals[ib + 2] += nz;

      this.normals[ic] += nx;
      this.normals[ic + 1] += ny;
      this.normals[ic + 2] += nz;
    }

    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      const nx = this.normals[i3];
      const ny = this.normals[i3 + 1];
      const nz = this.normals[i3 + 2];
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      this.normals[i3] = nx / len;
      this.normals[i3 + 1] = ny / len;
      this.normals[i3 + 2] = nz / len;
    }

    // Laplacian normal smoothing pass so cloth folds look organic without visible triangle facets
    if (!this._smoothNormBuf || this._smoothNormBuf.length !== this.normals.length) {
      this._smoothNormBuf = new Float32Array(this.normals.length);
    }
    this._smoothNormBuf.set(this.normals);
    const stride = this.cols + 1;
    for (let sheet = 0; sheet < 2; sheet++) {
      const base = sheet * this.sheetCount;
      for (let r = 1; r < this.rows; r++) {
        for (let c = 1; c < this.cols; c++) {
          const i = base + r * stride + c;
          const i3 = i * 3;
          const l3 = (i - 1) * 3;
          const r3 = (i + 1) * 3;
          const u3 = (i - stride) * 3;
          const d3 = (i + stride) * 3;

          const sx = this._smoothNormBuf[i3] * 2 + this._smoothNormBuf[l3] + this._smoothNormBuf[r3] + this._smoothNormBuf[u3] + this._smoothNormBuf[d3];
          const sy = this._smoothNormBuf[i3 + 1] * 2 + this._smoothNormBuf[l3 + 1] + this._smoothNormBuf[r3 + 1] + this._smoothNormBuf[u3 + 1] + this._smoothNormBuf[d3 + 1];
          const sz = this._smoothNormBuf[i3 + 2] * 2 + this._smoothNormBuf[l3 + 2] + this._smoothNormBuf[r3 + 2] + this._smoothNormBuf[u3 + 2] + this._smoothNormBuf[d3 + 2];
          const slen = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
          this.normals[i3] = sx / slen;
          this.normals[i3 + 1] = sy / slen;
          this.normals[i3 + 2] = sz / slen;
        }
      }
    }

    for (let k = 0; k < this.structural.length; k += 2) {
      const i = this.structural[k];
      const j = this.structural[k + 1];
      const rest = this.restDx[k >> 1];
      if (rest < 1e-5) continue;

      const i3 = i * 3;
      const j3 = j * 3;
      const dist = Math.hypot(
        this.pos[j3] - this.pos[i3],
        this.pos[j3 + 1] - this.pos[i3 + 1],
        this.pos[j3 + 2] - this.pos[i3 + 2]
      );
      const strain = clamp((rest - dist) / rest, 0, 0.4) * 2.4;

      const dotN = clamp(
        this.normals[i3] * this.normals[j3] +
          this.normals[i3 + 1] * this.normals[j3 + 1] +
          this.normals[i3 + 2] * this.normals[j3 + 2],
        -1,
        1
      );
      const bend = (1.0 - dotN) * 2.8;
      const val = clamp(strain + bend, 0, 1);

      if (val > this.crinkle[i]) this.crinkle[i] = val;
      if (val > this.crinkle[j]) this.crinkle[j] = val;
    }
  }
}
