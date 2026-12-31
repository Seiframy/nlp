import * as THREE from 'three';
import { GarmentCloth } from './garmentCloth.js';
import { loadGarment } from './loadGarment.js';
import { Tailor, mix, smooth } from './tailor.js';

/** Small tiling normal map of brushed cotton. */
function fleeceNormals() {
  const n = 256;
  const h = new Float32Array(n * n);
  for (let k = 0; k < 9000; k++) {
    let x = Math.random() * n;
    let y = Math.random() * n;
    const a = Math.random() * 6.3;
    const lift = 0.3 + Math.random() * 0.7;
    for (let s = 0; s < 9; s++) {
      h[(Math.floor(y) & 255) * n + (Math.floor(x) & 255)] += lift * 0.35;
      x += Math.cos(a + s * 0.15);
      y += Math.sin(a + s * 0.15);
    }
  }
  const canvas = Object.assign(document.createElement('canvas'), { width: n, height: n });
  const context = canvas.getContext('2d');
  const image = context.createImageData(n, n);
  const at = (x, y) => h[(y & 255) * n + (x & 255)];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = (at(x - 1, y) - at(x + 1, y)) * 0.5;
    const dy = (at(x, y - 1) - at(x, y + 1)) * 0.5;
    const s = 127 / Math.hypot(dx, dy, 1);
    image.data.set([128 + dx * s, 128 + dy * s, 128 + s, 255], (y * n + x) * 4);
  }
  context.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

function followCloth(material, cloth, mapDetail) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCloth = { value: cloth.texture };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform highp sampler2D uCloth;
        attribute vec4 aPoint; attribute vec4 aShare; attribute float aLight; varying float vLight;`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
        vLight = aLight;
        vec3 moved = vec3(0.0);
        for (int k = 0; k < 4; k++) {
          int p = int(aPoint[k] + 0.5);
          vec3 turn = texelFetch(uCloth, ivec2(p, 1), 0).xyz;
          vec3 arm = transformed - texelFetch(uCloth, ivec2(p, 2), 0).xyz;
          moved += aShare[k] * (texelFetch(uCloth, ivec2(p, 0), 0).xyz + cross(turn, arm));
        }
        transformed += moved;`)
      .replace('#include <skinnormal_vertex>', `#include <skinnormal_vertex>
        vec3 bend = vec3(0.0);
        for (int k = 0; k < 4; k++) bend += aShare[k] * texelFetch(uCloth, ivec2(int(aPoint[k] + 0.5), 1), 0).xyz;
        objectNormal = normalize(objectNormal + cross(bend, objectNormal));`);
    if (mapDetail) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vLight;')
        .replace('#include <opaque_fragment>', `float fold = mix(0.42, 1.0, smoothstep(0.0, 1.0, vLight));
          outgoingLight *= fold * (gl_FrontFacing ? 1.0 : 0.75);
          #include <opaque_fragment>`);
    }
  };
}

const PRINT_SIZE = 0.056;

/** Repeating fabric color with an optional print. `scale` is texture units per meter. */
function fabricTile(garment, look, scale) {
  const { base, accent, trim } = garment.palette;
  const pattern = garment.pattern ?? (look === 'floral' ? 'floral' : null);
  const size = pattern === 'floral' ? 512 : 128;
  const denim = look === 'denim' && !pattern;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const c = canvas.getContext('2d');
  c.fillStyle = base;
  c.fillRect(0, 0, size, size);
  c.fillStyle = garment.patternColor ?? base;
  if (denim) {
    // Twill: blue threads run at a slant over white ones, unevenly dyed.
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const white = (x + y * 2) % 8 < 2 ? 0.2 : 0;
      const worn = Math.random() * 0.13;
      c.fillStyle = Math.random() < 0.5 ? `rgba(255,255,255,${white + worn})` : `rgba(8,14,30,${worn * 1.4})`;
      c.fillRect(x, y, 1, 1);
    }
  }
  if (pattern === 'stripes') c.fillRect(0, 0, 32, 128);
  if (pattern === 'checks') { c.fillRect(0, 0, 64, 64); c.fillRect(64, 64, 64, 64); }
  if (pattern === 'dots') for (const [x, y] of [[32, 32], [96, 96]]) { c.beginPath(); c.arc(x, y, 14, 0, 7); c.fill(); }
  if (pattern === 'floral') {
    const flower = (x, y, r, turn, petals, heart) => {
      for (let i = 0; i < 5; i++) {
        const a = turn + (i * Math.PI * 2) / 5;
        c.fillStyle = petals;
        c.beginPath();
        c.ellipse(x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62, r * 0.55, r * 0.38, a, 0, 7);
        c.fill();
      }
      c.fillStyle = heart;
      c.beginPath();
      c.arc(x, y, r * 0.26, 0, 7);
      c.fill();
    };
    for (const [x, y, r, turn] of [[110, 120, 62, 0.2], [360, 90, 44, 1.1], [250, 270, 70, 0.7], [440, 330, 52, 2], [90, 400, 50, 1.6], [320, 440, 40, 0.4]]) {
      flower(x, y, r, turn, r > 50 ? accent : trim, r > 50 ? trim : accent);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.setScalar(1 / (scale * (pattern === 'floral' ? PRINT_SIZE * 4 : PRINT_SIZE)));
  texture.anisotropy = 8;
  return texture;
}

/** A sunset badge for the chest, drawn in a square of the given size. */
function chestPrint(c, size, { secondary, accent, base }) {
  c.fillStyle = secondary;
  c.beginPath();
  c.roundRect(-size / 2, -size / 2, size, size, size * 0.08);
  c.fill();
  c.fillStyle = accent;
  c.beginPath();
  c.arc(0, -size * 0.06, size * 0.27, 0, 7);
  c.fill();
  c.fillStyle = secondary;
  for (let i = 0; i < 4; i++) c.fillRect(-size * 0.3, size * i * 0.055, size * 0.6, size * (0.012 + i * 0.006));
  c.fillStyle = base;
  c.font = `700 ${size * 0.13}px 'Space Grotesk', sans-serif`;
  c.textAlign = 'center';
  c.fillText('ATELIER', 0, size * 0.38);
}

/** The same fabric laid over a garment that has its own stitching, folds and buttons, or a print. */
function detailedFabric(garment, look, scale, detail, print) {
  const size = detail?.width ?? 2048;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const c = canvas.getContext('2d');
  const tile = fabricTile(garment, look, scale);
  const cell = size / tile.repeat.x;
  const fill = c.createPattern(tile.image, 'repeat');
  fill.setTransform(new DOMMatrix().scale(cell / tile.image.width));
  tile.dispose();
  c.fillStyle = fill;
  c.fillRect(0, 0, canvas.width, canvas.height);
  if (print) {
    const [center, across, up] = print;
    // One unit becomes a millimeter on the chest, with y pointing down.
    c.setTransform(across[0] * size, -across[1] * size, -up[0] * size, up[1] * size, center[0] * size, (1 - center[1]) * size);
    c.scale(1 / 1000, 1 / 1000);
    chestPrint(c, 210, garment.palette);
    c.resetTransform();
  }
  if (detail) {
    c.globalCompositeOperation = 'multiply';
    c.drawImage(detail, 0, 0);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

// Plain cloth is stored at this gray level, so stitching and highlights can be darker or lighter.
const DETAIL_GRAY = 185;

// Where the pose tracker sees body points, compared with the joints of the model. Measured by
// tracking rendered footage of the model itself.
const SEEN = { shoulders: 0.934, torso: 1.066, arms: 1.04 };
const EAR = [0, 1.593, -0.015];
const EAR_WIDTH = 0.112;
const FACE_PITCH = 0.318;
// The same for the face mesh: cheek, cheek, forehead, chin, nose tip.
const FACE = { sides: [234, 454], top: 10, chin: 152 };
const CHEEKS = [0, 1.575, 0];
const CHEEK_WIDTH = 0.135;
const HAND_BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [5, 6], [6, 7], [7, 8], [9, 10], [10, 11], [11, 12], [13, 14], [14, 15], [15, 16], [17, 18], [18, 19], [19, 20], [0, 5], [5, 9], [9, 13], [13, 17], [0, 17]];
const PALM = [[0, 1, 5], [0, 5, 9], [0, 9, 13], [0, 13, 17]];
const vector = (p) => new THREE.Vector3(p.x, p.y, p.z);
const clamp = THREE.MathUtils.clamp;

/** Turns `from` onto `to` without adding twist. */
function swing(from, to) {
  return new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize());
}

/** A ready-made 3D garment that wears itself on the tracked person. */
export class RealGarment {
  static async load(url) {
    return new RealGarment(await loadGarment(url));
  }

  constructor(model) {
    const m = this.m = model;
    this.cloth = new GarmentCloth(m);
    this.group = new THREE.Group();
    this.group.visible = false;
    this.bones = m.bones.map((name) => {
      const bone = new THREE.Bone();
      bone.name = name;
      bone.matrixAutoUpdate = bone.matrixWorldAutoUpdate = false;
      return bone;
    });
    this.skeleton = new THREE.Skeleton(this.bones, m.bones.map(() => new THREE.Matrix4()));
    this.matrices = new Float32Array(this.bones.length * 16);
    this._buildGarment();
    this._buildPerson();
    this.tailor = new Tailor(m, this.cloth, this.garment.geometry, this.personMesh.geometry);
    this.base = Object.fromEntries(Object.entries(m.base).map(([key, value]) => [key, Math.round(value * 2) / 2]));
    this.sizes = { ...this.base };
    this.person = { width: 1, torso: 1, arms: 1, head: 1, chest: 1, waist: 1 };
    this.headSize = 1;
    this.arms = { L: {}, R: {} };
    this.legs = { L: {}, R: {} };
    this.fitKey = '';
  }

  _buildGarment() {
    const { m, cloth } = this;
    const geometry = new THREE.BufferGeometry();
    const add = (name, array, size, normalized = false) => geometry.setAttribute(name, new THREE.BufferAttribute(array, size, normalized));
    const position = new Float32Array(m.hp.length);
    for (let i = 0; i < position.length; i++) position[i] = m.lo[i % 3] + (m.hp[i] / 65535) * (m.hi[i % 3] - m.lo[i % 3]);
    add('position', position, 3);
    add('normal', m.hn.slice(), 3, true);
    add('uv', m.huv, 2);
    add('skinIndex', m.hsi, 4);
    add('skinWeight', m.hsw, 4, true);
    add('aPoint', m.hc, 4);
    add('aShare', m.hcw, 4, true);
    add('aLight', m.hao.slice(), 1, true);
    // Group triangles by material: fabric, ribbing, string or button, metal, sleeve.
    const buckets = [[], [], [], [], []];
    for (let i = 0; i < m.hidx.length; i += 3) buckets[m.hm[m.hidx[i]]].push(m.hidx[i], m.hidx[i + 1], m.hidx[i + 2]);
    geometry.setIndex(new THREE.BufferAttribute(Uint32Array.from(buckets.flat()), 1));
    let offset = 0;
    buckets.forEach((bucket, i) => { geometry.addGroup(offset, bucket.length, i); offset += bucket.length; });

    const nap = fleeceNormals();
    nap.repeat.setScalar(10.7 / m.uvPerMeter);
    const rib = nap.clone();
    rib.repeat.set(31 / m.uvPerMeter, 6 / m.uvPerMeter);
    let surface = nap;
    if (m.bump) {
      surface = new THREE.CanvasTexture(m.bump);
      surface.flipY = false;
      surface.wrapS = surface.wrapT = THREE.RepeatWrapping;
      surface.anisotropy = 8;
      // Image bitmaps ignore flipY, so the texture is turned through its coordinates.
      surface.repeat.y = -1;
      surface.offset.y = 1;
    }
    const fabric = (extra) => new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, roughness: 1, sheen: 0.22, sheenRoughness: 0.9, ...extra });
    this.materials = [
      fabric({ normalMap: surface, normalScale: new THREE.Vector2(0.5, 0.5) }),
      fabric({ normalMap: rib, normalScale: new THREE.Vector2(0.9, 0.5) }),
      fabric({ color: '#ece7dc' }),
      new THREE.MeshPhysicalMaterial({ color: '#c9c7c2', metalness: 0.9, roughness: 0.3, side: THREE.DoubleSide }),
      fabric({ normalMap: nap, normalScale: new THREE.Vector2(0.4, 0.4) }),
    ];
    for (const material of this.materials) followCloth(material, cloth, true);
    this.garment = this._addMesh(geometry, this.materials);
    this.garment.castShadow = this.garment.receiveShadow = true;
    this.garment.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    followCloth(this.garment.customDepthMaterial, cloth, false);
  }

  /** The person's head, hands and hips. Invisible, they only hide fabric that is behind them. */
  _buildPerson() {
    const { m } = this;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(m.bp, 3));
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(m.bsi, 4));
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(m.bsw, 4, true));
    const kept = [];
    const palms = { L: [], R: [] };
    const hand = { L: m.bones.indexOf('handL'), R: m.bones.indexOf('handR') };
    const holds = (v, bone) => [0, 1, 2, 3].reduce((sum, k) => sum + (m.bsi[v * 4 + k] === bone ? m.bsw[v * 4 + k] : 0), 0) > 127;
    for (let i = 0; i < m.bi.length; i += 3) {
      const side = holds(m.bi[i], hand.L) ? 'L' : holds(m.bi[i], hand.R) ? 'R' : null;
      if (side) {
        palms[side].push(m.bi[i], m.bi[i + 1], m.bi[i + 2]);
        continue;
      }
      // Legs only hide the inside of the hem. Under an open front they also cover the lining.
      const y = m.bp[m.bi[i] * 3 + 1] - m.cut.hem;
      const leg = (m.cut.skirt || y > -0.14) && (m.cut.open || y < 0.12);
      if (leg || m.bm[m.bi[i]] === 0) kept.push(m.bi[i], m.bi[i + 1], m.bi[i + 2]);
    }
    geometry.setIndex(kept);
    const hidden = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    // A little further away than it is, so that it hides the far side of the fabric but never the near one.
    this.behind = { value: 0 };
    hidden.onBeforeCompile = (shader) => {
      shader.uniforms.uBehind = this.behind;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uBehind;')
        .replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position.z += uBehind * gl_Position.w;');
    };
    this.personMesh = this._addMesh(geometry, hidden);
    this.personMesh.renderOrder = -2;
    // Bare neck, chest and arms, for where a real top covers more than the garment does. They reach
    // a little into the hand, where the real skin takes over.
    const parts = (names) => names.map((name) => m.bones.indexOf(name));
    const share = (v, bones) => [0, 1, 2, 3].reduce((sum, k) => sum + (bones.includes(m.bsi[v * 4 + k]) ? m.bsw[v * 4 + k] : 0), 0);
    const covered = parts(['spine', 'chest', 'neck', 'clavL', 'clavR', 'uarmL', 'farmL', 'uarmR', 'farmR']);
    const arms = parts(['farmL', 'farmR']);
    const bare = [];
    const pick = (list, bones, least) => {
      for (let i = 0; i < list.length; i += 3) {
        if (m.bm[list[i]] === 0 && [0, 1, 2].every((k) => share(list[i + k], bones) > least)) bare.push(list[i], list[i + 1], list[i + 2]);
      }
    };
    const wholeArms = parts(['uarmL', 'farmL', 'uarmR', 'farmR']);
    pick(kept, wholeArms, 90);
    pick([...palms.L, ...palms.R], arms, 12);
    const armCount = bare.length;
    const done = new Set();
    for (let i = 0; i < bare.length; i += 3) done.add(`${bare[i]} ${bare[i + 1]} ${bare[i + 2]}`);
    const rest = kept.filter((_, i) => {
      const from = i - (i % 3);
      return !done.has(`${kept[from]} ${kept[from + 1]} ${kept[from + 2]}`);
    });
    pick(rest, covered, 90);
    // Arms and chest share their shading, so no line shows where they meet.
    const whole = new THREE.BufferGeometry().setAttribute('position', geometry.attributes.position);
    whole.setIndex(bare);
    whole.computeVertexNormals();
    const shape = (index) => {
      const part = new THREE.BufferGeometry();
      for (const name of ['position', 'skinIndex', 'skinWeight']) part.setAttribute(name, geometry.attributes[name]);
      part.setIndex(index);
      part.setAttribute('normal', whole.attributes.normal);
      return part;
    };
    this.armMesh = this._addMesh(shape(bare.slice(0, armCount)), new THREE.MeshPhysicalMaterial({ roughness: 0.62, sheen: 0.15 }));
    this.chestMesh = this._addMesh(shape(bare.slice(armCount)), this.armMesh.material);
    // Under an open front the chest is not drawn, but it still hides the arm behind it.
    this.chestShade = new THREE.MeshBasicMaterial({ colorWrite: false });
    this.chestMesh.renderOrder = -1;
    this.chestMesh.visible = false;
    this.armMesh.visible = false;
    // Each hand is either the model's hand, or the tracked fingers when they are known.
    const finger = new THREE.CapsuleGeometry(1, 1, 3, 8);
    this.hands = Object.fromEntries(['L', 'R'].map((side) => {
      const shape = new THREE.BufferGeometry();
      for (const name of ['position', 'skinIndex', 'skinWeight']) shape.setAttribute(name, geometry.attributes[name]);
      shape.setIndex(palms[side]);
      const model = this._addMesh(shape, hidden);
      const fingers = new THREE.InstancedMesh(finger, hidden, HAND_BONES.length);
      const palm = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(63), 3)), hidden);
      palm.geometry.setIndex(PALM.flat());
      for (const mesh of [model, fingers, palm]) { mesh.renderOrder = -2; mesh.frustumCulled = false; }
      this.group.add(fingers, palm);
      return [side, { model, fingers, palm }];
    }));
  }

  _addMesh(geometry, material) {
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.bindMode = THREE.DetachedBindMode;
    mesh.bind(this.skeleton, new THREE.Matrix4());
    this.group.add(mesh);
    return mesh;
  }

  setLook(garment) {
    const { m } = this;
    const { base, secondary, trim } = garment.palette;
    const [fabric, rib, string, , sleeve] = this.materials;
    fabric.map?.dispose();
    const print = garment.graphic ? m.print : null;
    fabric.map = m.detail || print ? detailedFabric(garment, m.look, m.uvPerMeter, m.detail, print) : fabricTile(garment, m.look, m.uvPerMeter);
    fabric.color.setScalar(m.detail ? (255 / DETAIL_GRAY) ** 2.2 : 1);
    const varsity = m.look === 'varsity';
    rib.color.set(varsity || garment.pattern ? trim ?? base : base).multiplyScalar(0.9);
    string.color.set(m.look === 'plain' ? trim ?? base : m.look === 'denim' ? '#c08a4a' : '#ece7dc');
    sleeve.color.set(varsity ? secondary : base);
    const shiny = garment.materialType === 'silk';
    for (const [material, color] of [[fabric, base], [rib, rib.color], [sleeve, sleeve.color]]) {
      material.sheenColor.set(color).lerp(new THREE.Color('white'), 0.3);
      material.roughness = shiny ? 0.42 : 1;
      material.sheen = shiny ? 0.6 : 0.22;
      material.needsUpdate = true;
    }
  }

  setWireframe(visible) {
    for (const material of this.materials) material.wireframe = visible;
  }

  /** Starts over for a new person. */
  reset() {
    this.cloth.ready = false;
    this.arms = { L: {}, R: {} };
    this.legs = { L: {}, R: {} };
    this.headTurn = null;
    this.headSize = 1;
    this.fitKey = '';
  }

  /** How much wider the garment is cut than the body inside it. */
  looseness() {
    const { chest, waist, bodyChest, bodyWaist } = this.sizes;
    return { chest: chest / bodyChest, waist: waist / bodyWaist };
  }

  /** Recuts the garment only when a size or the measured person really changed. */
  _fit(measured, options, own, ownSleeve) {
    const { sizes, person } = this;
    const near = (key, value) => { if (Math.abs(person[key] - value) > 0.015) person[key] = value; };
    near('width', clamp(measured.shoulder / this.scale / this.shoulderSpan, 0.8, 1.25));
    near('torso', clamp(measured.torso / this.scale / this.torsoLength, 0.8, 1.25));
    near('arms', clamp(measured.arm / this.scale / this.armLength, 0.85, 1.2));
    if (Math.abs(person.head - this.headSize) > 0.03) person.head = this.headSize;
    const girth = options.sizeScale ?? 1;
    near('chest', own.chest);
    near('waist', own.waist);
    // A wider person gets the same size cut wider, so the chosen looseness stays.
    const size = {
      ...sizes, chest: sizes.chest * girth * person.chest, waist: sizes.waist * girth * person.waist,
      bodyChest: sizes.bodyChest * person.chest, bodyWaist: sizes.bodyWaist * person.waist, sleeveWidth: (sizes.sleeveWidth ?? 0) * girth * (1 + (person.chest - 1) * 0.6),
      length: sizes.length * (options.lengthScale ?? 1),
    };
    // A short sleeve reaches as far as the person's own, so their real arm goes on right below it.
    const [top, elbow, wrist] = ['uarmL', 'farmL', 'handL'].map((name) => this.m.bind[this.m.bones.indexOf(name)][1]);
    const { cut } = this.m;
    if (ownSleeve !== null && cut.sleeves && cut.cuff > elbow) {
      const short = (ownSleeve - (top - cut.cuff) / (top - elbow)) * this.armLength * 0.5 * person.arms * 100 + 1.5;
      size.sleeve += Math.round(clamp(short - (sizes.sleeve - this.base.sleeve), 0, 11));
    }
    // Long sleeves end at the wrist.
    if (cut.sleeves && cut.cuff < elbow) size.sleeve += clamp((cut.cuff - wrist) * 100, 0, 5);
    const crinkle = options.crinkleIntensity ?? 1;
    const creases = clamp((crinkle / 1.8) ** 2, 0, 1) * 0.8;
    // Folds that are part of the surface image become deeper or flatter.
    if (this.m.bump) this.materials[0].normalScale.setScalar(0.9 * crinkle);
    const key = JSON.stringify([size, person, creases]);
    if (key === this.fitKey) return;
    this.fitKey = key;
    this.tailor.apply(size, { ...person }, creases);
    this.bones.forEach((bone, i) => {
      const [x, y, z] = this.tailor.joint[bone.name];
      this.skeleton.boneInverses[i].makeTranslation(-x, -y, -z);
    });
  }

  /** `along` and `length` stretch a limb, so that its sleeve reaches exactly as far as the visible arm. */
  _place(name, position, turn, along = null, length = 0) {
    const bone = this.bones[this.m.bones.indexOf(name)];
    bone.matrixWorld.compose(position, turn, new THREE.Vector3(1, 1, 1));
    if (!along) return;
    const { x, y, z } = along.clone().normalize();
    const k = length / along.length() - 1;
    bone.matrixWorld.multiply(new THREE.Matrix4().set(
      1 + k * x * x, k * x * y, k * x * z, 0,
      k * x * y, 1 + k * y * y, k * y * z, 0,
      k * x * z, k * y * z, 1 + k * z * z, 0,
      0, 0, 0, 1,
    ));
  }

  /** How far a point of the arm has to move in depth to lie outside the dressed trunk. */
  _clear(point, torso, shoulders, side) {
    const back = torso.clone().invert();
    const p = point.clone().sub(shoulders);
    p.x -= this.offset;
    p.applyQuaternion(back);
    // Above the armpit and below the hem the trunk is not in the way.
    const amount = smooth(0.04, 0.12, -p.y) * (1 - smooth(0.62, 0.75, -p.y));
    if (!amount) return 0;
    const { chest, waist, bodyChest, bodyWaist } = this.sizes;
    const down = smooth(0.12, 0.36, -p.y);
    const wide = mix(0.158 * this.person.chest * (chest / bodyChest), 0.148 * this.person.waist * (waist / bodyWaist) * 0.95, down) + 0.045;
    const deep = wide * 0.72 + 0.012;
    const view = new THREE.Vector3(0, 0, 1).applyQuaternion(back);
    const [px, pz, vx, vz] = [p.x / wide, p.z / deep, view.x / wide, view.z / deep];
    const inside = 1 - px * px - pz * pz;
    if (inside <= 0) return 0;
    // The arm at the near side comes out toward the camera, the far one behind the body.
    const near = new THREE.Vector3(side, 0, 0).applyQuaternion(torso).z;
    const front = Math.abs(near) > 0.35 ? near > 0 : point.z >= shoulders.z - 0.02;
    const [a, b] = [vx * vx + vz * vz, px * vx + pz * vz];
    return ((-b + (front ? 1 : -1) * Math.sqrt(b * b + a * inside)) / a) * amount;
  }

  /** Poses the skeleton from the tracked body. The model's left is the side at the right of the screen. */
  _pose(rig, landmarks, view, dt) {
    const s = 1 / this.scale;
    const at = (name) => new THREE.Vector3(...this.tailor.joint[name]);
    const right = vector(rig.right).normalize();
    const forward = vector(rig.forward).normalize();
    const up = forward.clone().cross(right).normalize();
    right.copy(up).cross(forward);
    const torso = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, forward));
    const shoulders = vector(rig.shMid).multiplyScalar(s);
    const middle = at('uarmL').add(at('uarmR')).multiplyScalar(0.5);
    this.torsoTop = shoulders.clone();
    this.torsoDown = up.clone().negate();
    const rigid = (name) => at(name).sub(middle).applyQuaternion(torso).add(shoulders);
    // The trunk sits where the person's outline is, while the arms stay on the tracked joints.
    const trunk = (name, share = 1) => { const p = rigid(name); p.x += this.offset * share; return p; };
    for (const name of ['pelvis', 'spine', 'chest']) this._place(name, trunk(name), torso);
    this._legs(landmarks, view, torso, rigid, at, dt);

    for (const [side, tag] of [['L', 'R'], ['R', 'L']]) {
      const joint = rigid(`uarm${side}`);
      // Shrugs and arm raises move the shoulder a little inside the garment.
      const seenShoulder = vector(rig[`sh${tag}`]).multiplyScalar(s).sub(shoulders).divideScalar(SEEN.shoulders).add(shoulders);
      const shrug = seenShoulder.clone().sub(joint).clampLength(0, 0.05);
      joint.add(shrug);
      // A wide chest pushes the arm outward. Only its depth moves, so it stays on the visible arm
      // and the sleeve does not sink into the body.
      const outward = right.z * Math.sign(at(`uarm${side}`).x) * ((this.person.chest - 1) * 0.17 + (this.looseness().chest - 1) * 0.2 + 0.01);
      if (this.masked) joint.z += outward;
      this._place(`clav${side}`, trunk(`clav${side}`, 0.5).addScaledVector(shrug, 0.5), torso);
      const elbowRest = at(`farm${side}`).sub(at(`uarm${side}`));
      const handRest = at(`hand${side}`).sub(at(`farm${side}`));
      const elbowPoint = vector(rig[`el${tag}`]).multiplyScalar(s);
      const wristPoint = vector(rig[`wr${tag}`]).multiplyScalar(s);
      // On screen the tag side holds the person's left hand when mirrored, and the right hand otherwise.
      const hand = landmarks.hands?.[(tag === 'L') === view.mirrored ? 'left' : 'right'] ?? null;
      if (hand) {
        wristPoint.x = (view.mirrored ? 0.5 - hand[0].x : hand[0].x - 0.5) * 2 * view.aspect * s;
        wristPoint.y = (0.5 - hand[0].y) * 2 * s;
      }
      const seen = [rig[`el${tag}`], rig[`wr${tag}`]].map((p) => Number.isFinite(p.v) && p.v > 0.4);
      const memory = this.arms[side];
      // Over the tracked picture the sleeve has to lie exactly on the visible arm.
      const upper = this._limb(elbowPoint.clone().sub(this.masked ? joint : seenShoulder), elbowRest.length(), memory, 'upper', seen[0], dt);
      const elbow = joint.clone().add(upper);
      const outside = (p) => { if (this.masked) p.z += this._clear(p, torso, shoulders, side === 'L' ? 1 : -1); return p; };
      outside(elbow);
      upper.copy(elbow).sub(joint);
      const fore = this._limb(wristPoint.sub(this.masked ? elbow : elbowPoint), handRest.length(), memory, 'fore', seen[0] && seen[1], dt);
      const wrist = outside(elbow.clone().add(fore));
      fore.copy(wrist).sub(elbow);
      const upperTurn = swing(elbowRest.clone().applyQuaternion(torso), upper).multiply(torso);
      const foreTurn = swing(handRest.clone().applyQuaternion(upperTurn), fore).multiply(upperTurn);
      this._place(`uarm${side}`, joint, upperTurn, elbowRest, upper.length());
      this._place(`farm${side}`, elbow, foreTurn, handRest, fore.length());
      this._place(`hand${side}`, wrist, foreTurn);
      this._hand(side, hand, wrist, view);
      const knuckles = [17, 18, 19, 20, 21, 22].filter((i) => (i % 2 === 1) === ((tag === 'L') === view.mirrored)).map((i) => landmarks[i]);
      this._outlineArm(side, joint, elbow, wrist, hand, view, knuckles);
    }

    const neck = rigid('neck');
    const { turn, ears } = this._head(landmarks, view, torso, forward, dt);
    this._place('neck', neck, torso.clone().slerp(turn, 0.4));
    const head = at('head').sub(at('neck')).applyQuaternion(torso.clone().slerp(turn, 0.4)).add(neck);
    if (ears) {
      const earOffset = new THREE.Vector3(...(landmarks.face ? CHEEKS : EAR)).sub(new THREE.Vector3(...this.m.bind[this.m.bones.indexOf('head')])).multiplyScalar(this.person.head);
      const wanted = ears.multiplyScalar(s).sub(earOffset.applyQuaternion(turn));
      wanted.z = head.z;
      this.headShift = (this.headShift ?? new THREE.Vector3()).lerp(wanted.sub(head).clampLength(0, 0.1), 1 - Math.exp(-dt * 18));
    }
    if (this.headShift) head.add(this.headShift);
    this._place('head', head, turn);
  }

  /** Draws only the bare skin, in the given tone from 0 to 1. */
  drawArms(tone, draw) {
    const { group, armMesh, personMesh, garment } = this;
    const others = group.parent.children.filter((item) => item !== group && !item.isLight && item.visible);
    for (const item of others) item.visible = false;
    armMesh.material.color.setRGB(...tone, THREE.SRGBColorSpace);
    const { chestMesh } = this;
    chestMesh.material = this.m.cut.open || this.kind === 'blazer' ? this.chestShade : armMesh.material;
    chestMesh.visible = chestMesh.receiveShadow = true;
    garment.visible = false;
    personMesh.visible = false;
    armMesh.visible = armMesh.receiveShadow = true;
    // Skin has to match the real hands, so it gets the even light of the room.
    const scene = group.parent;
    const even = scene.environmentIntensity;
    scene.environmentIntensity = even * 1.9;
    draw();
    scene.environmentIntensity = even;
    armMesh.visible = chestMesh.visible = false;
    personMesh.visible = true;
    garment.visible = true;
    for (const item of others) item.visible = true;
  }

  /** Remembers where the sleeve ends and the bare arm begins, for the compositor. */
  _outlineArm(side, shoulder, elbow, wrist, hand, { aspect, mirrored }, knuckles) {
    const { cut } = this.m;
    const heights = ['uarm', 'farm', 'hand'].map((name) => this.m.bind[this.m.bones.indexOf(`${name}${side}`)][1]);
    const cuff = cut.cuff - (this.tailor.p?.sleeve ?? 0);
    const low = cut.sleeves && cuff < heights[1];
    let end;
    if (!cut.sleeves) end = shoulder.clone().lerp(elbow, 0.12);
    else if (low) end = elbow.clone().lerp(wrist, clamp((heights[1] - cuff) / (heights[1] - heights[2]), 0, 1.1));
    else end = shoulder.clone().lerp(elbow, clamp((heights[0] - cuff) / (heights[0] - heights[1]), 0, 1));
    let palm = wrist.clone().add(wrist.clone().sub(elbow).setLength(0.075));
    let radius = 0.115;
    if (hand) {
      const s = 1 / this.scale;
      const points = hand.map((p) => new THREE.Vector3((mirrored ? 0.5 - p.x : p.x - 0.5) * 2 * aspect * s, (0.5 - p.y) * 2 * s, wrist.z));
      palm = points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(points.length);
      radius = Math.max(...points.map((p) => p.distanceTo(palm))) + 0.03;
    } else if (knuckles.every((p) => p && (p.visibility ?? 1) > 0.4)) {
      const s = 1 / this.scale;
      const middle = knuckles.reduce((sum, p) => sum.add(new THREE.Vector3((mirrored ? 0.5 - p.x : p.x - 0.5) * 2 * aspect * s, (0.5 - p.y) * 2 * s, wrist.z)), new THREE.Vector3()).divideScalar(3);
      palm = middle.add(middle.clone().sub(wrist).multiplyScalar(0.25));
    }
    this.shape ??= {};
    this.shape[side] = { shoulder, elbow, end, wrist, hand: palm, handRadius: radius, low };
  }

  /** The worn garment in screen terms: arms, hem and hood. */
  outline() {
    if (!this.shape) return null;
    const s = this.scale;
    const { cut } = this.m;
    const reach = (this.m.bind[this.m.bones.indexOf('uarmL')][1] - cut.hem + (this.tailor.p?.length ?? 0)) * this.person.torso * s;
    return {
      arms: ['L', 'R'].map((side) => {
        const arm = this.shape[side];
        const scaled = Object.fromEntries(['shoulder', 'elbow', 'end', 'wrist', 'hand'].map((name) => [name, arm[name].clone().multiplyScalar(s)]));
        return { ...scaled, handRadius: arm.handRadius * s, low: arm.low };
      }),
      top: this.torsoTop.clone().multiplyScalar(s), down: this.torsoDown, width: this.width, length: reach, hood: Boolean(cut.hood), layer: Boolean(cut.layer), open: cut.open || this.kind === 'blazer',
    };
  }

  /** Legs follow the tracked knees and ankles, or hang straight when they are out of the picture. */
  _legs(landmarks, { aspect, mirrored, shoulder }, torso, rigid, at, dt) {
    const depth = Math.max(shoulder * 1.25, Math.max(aspect * 1.15, 1.15) * 0.42);
    const s = 1 / this.scale;
    const point = (i) => {
      const p = landmarks[i];
      // Knees outside the picture are only guessed, and a wrong thigh would push through the hem.
      if (!p || (p.visibility ?? 1) < 0.5 || p.y > 1.01 || p.x < -0.02 || p.x > 1.02) return null;
      return new THREE.Vector3((mirrored ? 0.5 - p.x : p.x - 0.5) * 2 * aspect, (0.5 - p.y) * 2, -(p.z ?? 0) * depth).multiplyScalar(s);
    };
    for (const side of ['L', 'R']) {
      // The model's left leg is at the right of the screen.
      const first = (side === 'L') === mirrored ? 24 : 23;
      const [hip, knee, ankle] = [first, first + 2, first + 4].map(point);
      const thighRest = at(`shin${side}`).sub(at(`thigh${side}`));
      const shinRest = at(`foot${side}`).sub(at(`shin${side}`));
      const memory = this.legs[side];
      const joint = rigid(`thigh${side}`);
      joint.x += this.offset;
      const straight = (rest) => rest.clone().applyQuaternion(torso);
      const upper = this._limb(hip && knee ? knee.clone().sub(hip) : straight(thighRest), thighRest.length(), memory, 'upper', Boolean(hip && knee), dt);
      const lower = this._limb(knee && ankle ? ankle.sub(knee) : upper.clone(), shinRest.length(), memory, 'fore', Boolean(knee && ankle), dt);
      const thighTurn = swing(straight(thighRest), upper).multiply(torso);
      const shinTurn = swing(shinRest.clone().applyQuaternion(thighTurn), lower).multiply(thighTurn);
      this._place(`thigh${side}`, joint, thighTurn);
      this._place(`shin${side}`, joint.clone().add(upper), shinTurn);
      this._place(`foot${side}`, joint.clone().add(upper).add(lower), shinTurn);
    }
  }

  /** Shapes the invisible hand from 21 tracked points, so fingers cover the fabric exactly. */
  _hand(side, points, wrist, { aspect, mirrored }) {
    const { model, fingers, palm } = this.hands[side];
    if (this.masked) {
      // The person mask shows the real hands, which is more exact than any model.
      model.visible = fingers.visible = palm.visible = false;
      return;
    }
    model.visible = !points;
    fingers.visible = palm.visible = Boolean(points);
    if (!points) return;
    const s = 1 / this.scale;
    const [origin] = points;
    const at = points.map((p) => new THREE.Vector3((mirrored ? 0.5 - p.x : p.x - 0.5) * 2 * aspect * s, (0.5 - p.y) * 2 * s, wrist.z + 0.012 - (p.z - origin.z) * 2 * aspect * s));
    const place = new THREE.Object3D();
    const span = at[0].distanceTo(at[9]) / 0.09;
    HAND_BONES.forEach(([a, b], i) => {
      const along = at[b].clone().sub(at[a]);
      const length = Math.max(along.length(), 1e-4);
      const thick = clamp(span, 0.7, 1.4) * (i < 16 ? 0.0095 : 0.013);
      place.position.copy(at[a]).add(at[b]).multiplyScalar(0.5);
      place.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.divideScalar(length));
      place.scale.set(thick, Math.max(length / 2, thick), thick);
      place.updateMatrix();
      fingers.setMatrixAt(i, place.matrix);
    });
    fingers.instanceMatrix.needsUpdate = true;
    at.forEach((p, i) => palm.geometry.attributes.position.setXYZ(i, p.x, p.y, p.z));
    palm.geometry.attributes.position.needsUpdate = true;
  }

  /** Tracked depth is noisy, so it is corrected with the known length of the limb. */
  _limb(direction, length, memory, key, seen, dt) {
    const flat = Math.hypot(direction.x, direction.y);
    const missing = Math.sqrt(Math.max(0, length * length - flat * flat));
    direction.z = mix(direction.z, clamp(direction.z / 0.05, -1, 1) * missing, 0.6);
    const [least, most] = this.masked ? [0.65, 1.5] : [0.85, 1.15];
    direction.clampLength(length * least, length * most);
    // With the tracked picture on screen there is nothing to smooth over.
    const rate = 1 - Math.exp(-dt * (seen ? (this.masked ? 120 : 30) : 6));
    memory[key] = memory[key] ? memory[key].lerp(direction, rate).clampLength(length * least, length * most) : direction.clone();
    return memory[key].clone();
  }

  _head(landmarks, { aspect, mirrored, shoulder }, torso, forward, dt) {
    const [nose, leftEar, rightEar] = [0, 7, 8].map((i) => landmarks[i]);
    const depth = Math.max(shoulder * 1.25, Math.max(aspect * 1.15, 1.15) * 0.42);
    const world = (p) => new THREE.Vector3((mirrored ? 0.5 - p.x : p.x - 0.5) * 2 * aspect, (0.5 - p.y) * 2, -(p.z ?? 0) * depth);
    if (landmarks.face) return this._face(landmarks.face, { aspect, mirrored }, torso, dt);
    const visible = forward.z > 0.1 && [nose, leftEar, rightEar].every((p) => p && (p.visibility ?? 1) > 0.55);
    let turn = torso;
    let ears = null;
    if (visible) {
      const [n, l, r] = [world(nose), world(mirrored ? rightEar : leftEar), world(mirrored ? leftEar : rightEar)];
      const across = l.clone().sub(r);
      const middle = l.add(r).multiplyScalar(0.5);
      if (across.length() > shoulder * 0.15) {
        const width = across.length();
        const x = across.normalize();
        const z = n.sub(middle);
        z.addScaledVector(x, -z.dot(x)).normalize().applyAxisAngle(x, -FACE_PITCH);
        const y = z.clone().cross(x);
        const face = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
        turn = torso.clone().slerp(face, Math.min(0.85, 0.9 / Math.max(torso.angleTo(face), 0.01)));
        ears = middle;
        if (z.z > 0.93) this.headSize = clamp(mix(this.headSize, width / this.scale / EAR_WIDTH, 0.03), 0.92, 1.25);
      }
    }
    this.headTurn = this.headTurn ? this.headTurn.slerp(turn, 1 - Math.exp(-dt * 14)) : turn.clone();
    return { turn: this.headTurn, ears };
  }

  /** Reads the head from the face mesh, whose depth is in the same unit as its width. */
  _face(face, { aspect, mirrored }, torso, dt) {
    const world = (i) => new THREE.Vector3((mirrored ? 0.5 - face[i].x : face[i].x - 0.5) * 2 * aspect, (0.5 - face[i].y) * 2, -face[i].z * 2 * aspect);
    const [l, r] = (mirrored ? FACE.sides : [...FACE.sides].reverse()).map(world);
    const across = l.clone().sub(r);
    const width = across.length();
    const x = across.normalize();
    const y = world(FACE.top).sub(world(FACE.chin));
    y.addScaledVector(x, -y.dot(x)).normalize();
    const z = x.clone().cross(y);
    const seen = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    const turn = torso.clone().slerp(seen, Math.min(1, 1.2 / Math.max(torso.angleTo(seen), 0.01)));
    if (z.z > 0.9) this.headSize = clamp(mix(this.headSize, width / this.scale / CHEEK_WIDTH, 0.03), 0.92, 1.25);
    this.headTurn = this.headTurn ? this.headTurn.slerp(turn, 1 - Math.exp(-dt * 25)) : turn.clone();
    return { turn: this.headTurn, ears: l.add(r).multiplyScalar(0.5) };
  }

  /** `measured` holds the person's shoulder width, torso height and arm length on screen. */
  update(rig, landmarks, measured, { dt, aspect, mirrored, options = {}, masked = false, girth = { chest: 1, waist: 1 }, ownSleeve = null, offset = 0 }) {
    const bind = (name) => new THREE.Vector3(...this.m.bind[this.m.bones.indexOf(name)]);
    this.torsoLength ??= (bind('uarmL').y - bind('thighL').y) * SEEN.torso;
    this.shoulderSpan ??= bind('uarmL').x * 2 * SEEN.shoulders;
    this.armLength ??= (bind('uarmL').distanceTo(bind('farmL')) + bind('farmL').distanceTo(bind('handL'))) * SEEN.arms;
    this.scale = (measured.shoulder / this.shoulderSpan + measured.torso / this.torsoLength) / 2;
    this.masked = masked;
    this.width = measured.shoulder;
    this.offset = masked ? offset / this.scale : 0;
    this._fit(measured, options, girth, ownSleeve);
    this._pose(rig, landmarks, { aspect, mirrored, shoulder: measured.shoulder }, dt);
    const matrix = new THREE.Matrix4();
    this.bones.forEach((bone, i) => matrix.multiplyMatrices(bone.matrixWorld, this.skeleton.boneInverses[i]).toArray(this.matrices, i * 16));
    this.cloth.step(this.matrices, clamp(dt, 1 / 120, 0.1), 1, options.windStrength ?? 0);
    this.group.scale.setScalar(this.scale);
    // The camera sees 12 units of depth.
    this.behind.value = (0.024 * this.scale) / 6;
    this.group.visible = true;
  }

  /** Draws the garment on nobody, for the gallery. Returns an image address. */
  portrait(renderer, scene, size = 256) {
    const { group } = this;
    const saved = { parent: group.parent, scale: group.scale.x, visible: group.visible, hidden: this.personMesh.visible };
    const stage = new THREE.Scene();
    stage.environment = scene.environment;
    stage.environmentIntensity = 0.45;
    const light = new THREE.DirectionalLight('#ffffff', 1.5);
    light.position.set(-1.5, 2.5, 2);
    stage.add(light, group);
    if (!this.tailor.joint) this.tailor.apply(this.base, { width: 1, torso: 1, arms: 1, head: 1 }, 0.25);
    const bones = this.bones.map((bone) => bone.matrixWorld.clone());
    const inverses = this.skeleton.boneInverses.map((matrix) => matrix.clone());
    this.bones.forEach((bone, i) => { bone.matrixWorld.identity(); this.skeleton.boneInverses[i].identity(); });
    const { image } = this.cloth.texture;
    const moved = image.data.slice();
    image.data.fill(0);
    this.cloth.texture.needsUpdate = true;
    group.scale.setScalar(1);
    group.visible = true;
    this.personMesh.visible = false;
    for (const hand of Object.values(this.hands)) for (const part of Object.values(hand)) part.visible = false;
    const top = this.m.hi[1] + 0.03;
    const bottom = this.m.cut.hem - 0.04;
    const half = Math.max((top - bottom) / 2, 0.33);
    const middle = (top + bottom) / 2;
    const camera = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 6);
    camera.position.set(0.5, middle + 0.12, 2.5);
    camera.lookAt(0, middle, -0.04);
    const target = new THREE.WebGLRenderTarget(size, size, { samples: 4, colorSpace: THREE.SRGBColorSpace });
    const clear = renderer.getClearAlpha();
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(stage, camera);
    const pixels = new Uint8Array(size * size * 4);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
    renderer.setRenderTarget(null);
    renderer.setClearAlpha(clear);
    target.dispose();
    const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
    const context = canvas.getContext('2d');
    const picture = context.createImageData(size, size);
    // The render target has premultiplied edges, bottom row first.
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const from = ((size - 1 - y) * size + x) * 4;
      const to = (y * size + x) * 4;
      const alpha = pixels[from + 3] / 255;
      for (let k = 0; k < 3; k++) picture.data[to + k] = alpha ? pixels[from + k] / alpha : 0;
      picture.data[to + 3] = pixels[from + 3];
    }
    context.putImageData(picture, 0, 0);
    this.bones.forEach((bone, i) => { bone.matrixWorld.copy(bones[i]); this.skeleton.boneInverses[i].copy(inverses[i]); });
    image.data.set(moved);
    this.cloth.texture.needsUpdate = true;
    this.personMesh.visible = saved.hidden;
    group.scale.setScalar(saved.scale);
    group.visible = saved.visible;
    if (saved.parent) saved.parent.add(group);
    else stage.remove(group);
    return canvas.toDataURL('image/webp', 0.9);
  }

  /** A still copy of the garment as it hangs now, for the 3D scan. */
  capture() {
    this.group.updateMatrixWorld(true);
    const source = this.garment.geometry;
    const { position, normal, aPoint, aShare } = source.attributes;
    const count = position.count;
    const points = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const { data } = this.cloth.texture.image;
    const n = this.cloth.n;
    const v = new THREE.Vector3();
    const bend = new THREE.Vector3();
    const turned = new THREE.Vector3();
    const { hsi, hsw } = this.m;
    for (let i = 0; i < count; i++) {
      this.garment.applyBoneTransform(i, v.fromBufferAttribute(position, i));
      turned.set(0, 0, 0);
      for (let k = 0; k < 4; k++) {
        const w = hsw[i * 4 + k] / 255;
        const b = hsi[i * 4 + k] * 16;
        const [x, y, z] = [normal.getX(i), normal.getY(i), normal.getZ(i)];
        turned.x += w * (this.matrices[b] * x + this.matrices[b + 4] * y + this.matrices[b + 8] * z);
        turned.y += w * (this.matrices[b + 1] * x + this.matrices[b + 5] * y + this.matrices[b + 9] * z);
        turned.z += w * (this.matrices[b + 2] * x + this.matrices[b + 6] * y + this.matrices[b + 10] * z);
      }
      const move = new THREE.Vector3();
      bend.set(0, 0, 0);
      for (let k = 0; k < 4; k++) {
        const p = aPoint.getComponent(i, k);
        const w = aShare.getComponent(i, k);
        const read = (row) => new THREE.Vector3().fromArray(data, (row * n + p) * 4);
        const turn = read(1);
        move.addScaledVector(read(0).add(turn.clone().cross(v.clone().sub(read(2)))), w);
        bend.addScaledVector(turn, w);
      }
      v.add(move).multiplyScalar(this.scale).toArray(points, i * 3);
      turned.add(bend.cross(turned.clone())).normalize().toArray(normals, i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('uv', source.attributes.uv.clone());
    geometry.setIndex(source.index.clone());
    const [fabric] = this.materials;
    const material = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, roughness: fabric.roughness, map: fabric.map.clone() });
    const group = new THREE.Group();
    group.name = 'Saved virtual garment';
    group.add(new THREE.Mesh(geometry, material));
    return group;
  }
}
