import * as THREE from 'three';

// Same body shape as TORSO in rust/src/cloth.rs: distance below the shoulders in torso
// heights, then half-width and half-depth in shoulder widths. The neck is kept narrow at its
// base so the inside of the back collar stays visible beside it.
const TORSO = [
  [-0.30, 0.135, 0.135], [-0.16, 0.14, 0.14], [-0.05, 0.145, 0.14], [0.06, 0.42, 0.22],
  [0.25, 0.45, 0.285], [0.55, 0.395, 0.25], [0.85, 0.44, 0.275], [1.0, 0.46, 0.285],
];
const AROUND = 28;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * An invisible body in the garment scene. It hides cloth that is behind the person, such
 * as the inside of the back collar, and receives the garment's shadow over the video.
 */
export class BodyProxy {
  constructor() {
    this.group = new THREE.Group();
    // Slightly smaller than the collision body so it never pokes through the cloth.
    this.shrink = 0.84;
    this.occluder = new THREE.MeshBasicMaterial({ colorWrite: false });
    this.shadow = new THREE.ShadowMaterial({ opacity: 0.22, depthWrite: false });

    this.torsoGeometry = new THREE.BufferGeometry();
    this.torsoGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TORSO.length * AROUND * 3), 3));
    const index = [];
    for (let r = 0; r + 1 < TORSO.length; r++) {
      for (let c = 0; c < AROUND; c++) {
        const a = r * AROUND + c;
        const b = r * AROUND + ((c + 1) % AROUND);
        index.push(a, a + AROUND, b, b, a + AROUND, b + AROUND);
      }
    }
    this.torsoGeometry.setIndex(index);
    this._add(this.torsoGeometry);

    this.limbGeometry = new THREE.CapsuleGeometry(1, 1, 6, 18);
    // Shoulder to elbow, elbow to wrist, then hip to knee on each side.
    this.limbs = Array.from({ length: 6 }, (_, i) => this._add(this.limbGeometry, i < 4));
    this.setVisible(false);
  }

  _add(geometry, occludes = true) {
    const part = new THREE.Group();
    const hide = new THREE.Mesh(geometry, this.occluder);
    // Legs only receive shadow, because the hem always hangs outside them.
    hide.visible = occludes;
    hide.renderOrder = -2;
    const shade = new THREE.Mesh(geometry, this.shadow);
    shade.receiveShadow = true;
    shade.renderOrder = 2;
    for (const mesh of [hide, shade]) {
      mesh.frustumCulled = false;
      part.add(mesh);
    }
    this.group.add(part);
    return part;
  }

  setVisible(visible) {
    this.group.visible = visible;
  }

  /** Places a limb. A bare section can be given for the part that hides cloth behind it. */
  _placeLimb(part, from, to, radius, bareFrom = from) {
    const [hide, shade] = part.children;
    this._placeCapsule(hide, bareFrom, to, radius);
    // The shadow uses the whole limb, so it has no edge where the sleeve ends.
    this._placeCapsule(shade, from, to, radius);
    part.visible = true;
  }

  _placeCapsule(part, from, to, radius) {
    const a = new THREE.Vector3(from.x, from.y, from.z);
    const b = new THREE.Vector3(to.x, to.y, to.z);
    const axis = b.clone().sub(a);
    const length = Math.max(axis.length(), 1e-4);
    part.position.copy(a).add(b).multiplyScalar(0.5);
    part.quaternion.setFromUnitVectors(UP, axis.divideScalar(length));
    part.scale.set(radius, length / 3, radius);
  }

  /** Shows only the bare part of an arm. A sleeve would otherwise be cut by the body inside it. */
  _placeArm(first, shoulder, elbow, wrist, radius, sleeve) {
    // The rounded end of the arm must also stay inside the cuff.
    const covered = sleeve + radius * 0.6;
    const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
    const upper = Math.hypot(elbow.x - shoulder.x, elbow.y - shoulder.y, elbow.z - shoulder.z);
    const fore = Math.hypot(wrist.x - elbow.x, wrist.y - elbow.y, wrist.z - elbow.z);
    const [upperLimb, foreLimb] = [this.limbs[first], this.limbs[first + 1]];
    const bareUpper = Math.min(1, covered / Math.max(upper, 1e-4));
    this._placeLimb(upperLimb, shoulder, elbow, radius, mix(shoulder, elbow, bareUpper));
    upperLimb.children[0].visible = bareUpper < 1;
    const bareFore = Math.min(1, Math.max(0, covered - upper) / Math.max(fore, 1e-4));
    this._placeLimb(foreLimb, elbow, wrist, radius * 0.8, mix(elbow, wrist, bareFore));
    foreLimb.children[0].visible = bareFore < 1;
  }

  /** `covered` is the sleeve length measured from the shoulder. */
  update(rig, size, height, knees, covered) {
    const points = this.torsoGeometry.attributes.position;
    let i = 0;
    for (const [below, width, depth] of TORSO) {
      for (let c = 0; c < AROUND; c++) {
        const angle = (c / AROUND) * Math.PI * 2;
        const x = Math.cos(angle) * width * size * this.shrink;
        const z = -Math.sin(angle) * depth * size * this.shrink;
        const y = below * height;
        points.setXYZ(i++, ...['x', 'y', 'z'].map((k) => (
          rig.shMid[k] + rig.right[k] * x + rig.down[k] * y + rig.forward[k] * z)));
      }
    }
    points.needsUpdate = true;
    this.torsoGeometry.computeVertexNormals();

    const r = size * this.shrink;
    this._placeArm(0, rig.shL, rig.elL, rig.wrL, r * 0.095, covered);
    this._placeArm(2, rig.shR, rig.elR, rig.wrR, r * 0.095, covered);
    [[4, rig.hipL, knees?.[0]], [5, rig.hipR, knees?.[1]]].forEach(([limb, hip, knee]) => {
      if (knee) this._placeLimb(this.limbs[limb], hip, knee, r * 0.15);
      else this.limbs[limb].visible = false;
    });
    this.setVisible(true);
  }

  dispose() {
    this.torsoGeometry.dispose();
    this.limbGeometry.dispose();
    this.occluder.dispose();
    this.shadow.dispose();
  }
}
