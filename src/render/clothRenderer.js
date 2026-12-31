import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BodyProxy } from './bodyProxy.js';
import { Compositor } from './compositor.js';

const POSE_CONNECTIONS = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [24, 26],
];

export class ClothRenderer {
  constructor(canvas, simulation) {
    this.canvas = canvas;
    this.sim = simulation;
    this.aspect = 16 / 9;
    this.real = null;
    this.wireframe = false;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    // Orthographic camera keeps (x, y) aligned 1:1 with video landmarks regardless of chest Z depth
    this.camera = new THREE.OrthographicCamera(-this.aspect, this.aspect, 1, -1, -6, 6);
    this.camera.position.set(0, 0, 3);
    this.camera.lookAt(0, 0, 0);

    this._setupLights();
    this._setupClothMesh();
    this.body = new BodyProxy();
    this.scene.add(this.body.group);
    this._setupDebugOverlays();
  }

  _setupLights() {
    const generator = new THREE.PMREMGenerator(this.renderer);
    this.environment = generator.fromScene(new RoomEnvironment(), 0.04);
    generator.dispose();
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.55;

    this.keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.bias = -0.0008;
    this.keyLight.shadow.normalBias = 0.006;
    this.keyLight.shadow.radius = 5;
    this.scene.add(this.keyLight, this.keyLight.target);

    // Lighting that follows the camera image, see matchLighting.
    this.light = { side: 0.35, level: 1, color: new THREE.Color(1, 1, 1) };
    this.lightCanvas = document.createElement('canvas');
    this.lightCanvas.width = 24;
    this.lightCanvas.height = 14;
    this.lightContext = this.lightCanvas.getContext('2d', { willReadFrequently: true });
  }

  /** Estimates brightness, tint and the brighter side of the room from a video frame. */
  matchLighting(source, mirrored) {
    const { width, height } = this.lightCanvas;
    this.lightContext.drawImage(source, 0, 0, width, height);
    const { data } = this.lightContext.getImageData(0, 0, width, height);
    const total = [0, 0, 0];
    let left = 0;
    let right = 0;
    for (let i = 0; i < data.length; i += 4) {
      const luminance = data[i] * 0.21 + data[i + 1] * 0.72 + data[i + 2] * 0.07;
      if ((i / 4) % width < width / 2) left += luminance;
      else right += luminance;
      for (let c = 0; c < 3; c++) total[c] += data[i + c];
    }
    const mean = (left + right) / (width * height) / 255;
    if (mean < 0.01) return;
    const side = ((right - left) / (right + left)) * (mirrored ? -1 : 1);
    const strongest = Math.max(...total);
    const tint = new THREE.Color(...total.map((value) => 1 - (1 - value / strongest) * 0.45));
    const blend = 0.25;
    this.light.side += (THREE.MathUtils.clamp(side * 3, -1, 1) - this.light.side) * blend;
    this.light.level += (THREE.MathUtils.clamp(0.55 + mean, 0.72, 1.2) - this.light.level) * blend;
    this.light.color.lerp(tint, blend);
  }

  _injectFabricShader(material) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uCrinkleShade = this.crinkleShade;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aCrinkle;\nattribute float aLining;\nvarying float vCrinkle;\nvarying float vLining;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCrinkle = aCrinkle;\nvLining = aLining;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uCrinkleShade;\nvarying float vCrinkle;\nvarying float vLining;')
        .replace(
          '#include <opaque_fragment>',
          `// Folded cloth and the inside of the garment receive less light.
           outgoingLight *= 1.0 - clamp(vCrinkle, 0.0, 1.0) * uCrinkleShade;
           if (!gl_FrontFacing && vLining > 1.4) discard;
           if (!gl_FrontFacing) outgoingLight *= mix(1.0, 0.42, min(vLining, 1.0));
           #include <opaque_fragment>`
        );
    };
  }

  _setupClothMesh() {
    this.crinkleShade = { value: 0.3 };
    this.geometry = new THREE.BufferGeometry();
    this.material = new THREE.MeshPhysicalMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 0.8 });
    this._injectFabricShader(this.material);
    this.clothMesh = new THREE.Mesh(this.geometry, this.material);
    this.clothMesh.frustumCulled = false;
    this.clothMesh.castShadow = true;
    this.clothMesh.receiveShadow = true;
    this.scene.add(this.clothMesh);

    this.wireMaterial = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.28,
    });
    this.wireMesh = new THREE.Mesh(this.geometry, this.wireMaterial);
    this.wireMesh.visible = false;
    this.wireMesh.frustumCulled = false;
    this.scene.add(this.wireMesh);
  }

  /** Points the geometry at the buffers of the garment now loaded in the simulation. */
  _loadGeometry() {
    this.geometry.dispose();
    this.geometry = new THREE.BufferGeometry();
    for (const [name, array, size] of [
      ['position', this.sim.pos, 3], ['normal', this.sim.normals, 3], ['aCrinkle', this.sim.crinkle, 1],
    ]) {
      this.geometry.setAttribute(name, new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage));
    }
    this.geometry.setAttribute('aLining', new THREE.BufferAttribute(this.sim.mesh.lining, 1));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(this.sim.mesh.uvs, 2));
    this.geometry.setIndex(new THREE.BufferAttribute(this.sim.mesh.triangles, 1));
    this.clothMesh.geometry = this.geometry;
    this.wireMesh.geometry = this.geometry;
  }

  _setupDebugOverlays() {
    this.skeletonGroup = new THREE.Group();
    this.skeletonGroup.visible = false;

    const lineGeo = new THREE.BufferGeometry();
    const linePos = new Float32Array(POSE_CONNECTIONS.length * 2 * 3);
    lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
    });
    this.skeletonLines = new THREE.LineSegments(lineGeo, lineMat);
    this.skeletonLines.renderOrder = 10;
    this.skeletonGroup.add(this.skeletonLines);

    // Joint markers for key torso/arm landmarks
    this.jointPoints = [];
    const jointGeo = new THREE.SphereGeometry(0.016, 12, 12);
    const jointMat = new THREE.MeshBasicMaterial({
      color: 0xf472b6,
      depthTest: false,
      depthWrite: false,
    });
    const trackedIndices = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26];
    for (const idx of trackedIndices) {
      const mesh = new THREE.Mesh(jointGeo, jointMat);
      mesh.renderOrder = 11;
      mesh.userData.lmIndex = idx;
      this.skeletonGroup.add(mesh);
      this.jointPoints.push(mesh);
    }

    // 4 explicit bicep markers (2 per arm: biL1, biL2, biR1, biR2)
    const bicepGeo = new THREE.SphereGeometry(0.015, 12, 12);
    const bicepMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      depthTest: false,
      depthWrite: false,
    });
    this.bicepPoints = ['biL1', 'biL2', 'biR1', 'biR2'].map((key) => {
      const mesh = new THREE.Mesh(bicepGeo, bicepMat);
      mesh.renderOrder = 12;
      mesh.userData.rigKey = key;
      this.skeletonGroup.add(mesh);
      return mesh;
    });

    // Face and finger points of detailed tracking.
    this.detailPoints = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({
      color: 0x34d399, size: 3, sizeAttenuation: false, depthTest: false, depthWrite: false, transparent: true,
    }));
    this.detailPoints.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(510 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.detailPoints.renderOrder = 13;
    this.detailPoints.frustumCulled = false;
    this.skeletonGroup.add(this.detailPoints);

    // Drawn last, on top of the finished picture.
    this.overlay = new THREE.Scene().add(this.skeletonGroup);
    this.compositor = new Compositor(this.renderer);
  }

  setSize(width, height) {
    if (width <= 0 || height <= 0) return;
    this.aspect = width / height;
    this.camera.left = -this.aspect;
    this.camera.right = this.aspect;
    this.camera.top = 1;
    this.camera.bottom = -1;
    this.camera.updateProjectionMatrix();
    // The camera picture has 720 rows, so more than about 1080 would only cost time.
    const rows = this.cameraRows ? 720 / Math.max(height, 1) : Math.max(1, 1080 / Math.max(height, 1));
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2, rows));
    this.renderer.setSize(width, height, false);
  }

  /** Draws no more rows than the camera has, for computers that are too slow for a sharper picture. */
  drawLess(width, height) {
    if (this.cameraRows) return;
    this.cameraRows = true;
    this.setSize(width, height);
  }

  /** Shows a ready-made 3D garment instead of the generated cloth, or null to go back. */
  useRealGarment(real, garment) {
    if (this.real && this.real !== real) this.scene.remove(this.real.group);
    this.real = real;
    if (!real) return;
    this.scene.add(real.group);
    real.setLook(garment);
    real.setWireframe(this.wireframe);
    this.clothMesh.visible = this.wireMesh.visible = false;
    this.body.setVisible(false);
  }

  portrait(real) {
    return real.portrait(this.renderer, this.scene);
  }

  applyGarment(garment, textures) {
    this._loadGeometry();
    const { physics } = garment;
    const shiny = garment.materialType === 'silk';
    this.material.map = textures.albedoTexture;
    this.material.normalMap = textures.normalTexture;
    this.material.normalScale.setScalar(shiny ? 0.25 : 0.55);
    this.material.roughness = shiny ? 0.42 : Math.max(physics.roughness ?? 0.8, 0.62);
    this.material.metalness = 0;
    // Fuzzy fabrics scatter light at the edges.
    this.material.sheen = garment.materialType === 'ripstop' ? 0.1 : 0.5;
    this.material.sheenRoughness = shiny ? 0.35 : 0.8;
    this.material.sheenColor.set(garment.palette?.base || '#ffffff').lerp(new THREE.Color(1, 1, 1), 0.35);
    this.material.needsUpdate = true;
  }

  setClothVisible(visible) {
    if (this.real) {
      if (!visible) this.real.group.visible = false;
      return;
    }
    this.clothMesh.visible = visible;
    this.wireMesh.visible = visible && this.wireframe;
    if (!visible) this.body.setVisible(false);
  }

  /** Moves the occluding body and the shadow light with the tracked person. */
  updateBody(rig, landmarks, mirrored) {
    const size = this.sim.smoothedShoulderW;
    const knees = [25, 26].map((i) => {
      const point = landmarks[i];
      if (!point || (point.visibility ?? 1) < 0.4) return null;
      const x = (mirrored ? 0.5 - point.x : point.x - 0.5) * 2 * this.aspect;
      return { x, y: (0.5 - point.y) * 2, z: rig.hipMid.z };
    });
    if (!this.real) this.body.update(rig, size, this.sim.smoothedTorsoH, mirrored ? knees : knees.reverse(), this.sim.sleeveLength);

    const { side, level, color } = this.light;
    const { x, y, z } = rig.hipMid;
    this.keyLight.target.position.set(x, y, z);
    // Light from high at the side makes folds visible. A real garment is worn in the same room light.
    const raking = this.real?.group.visible;
    this.keyLight.position.set(x + (raking ? Math.sign(side || 1) * 1.6 + side * 2 : side * 2.4), y + (raking ? 3.2 : 2.4), z + (raking ? 1.7 : 2.9));
    this.keyLight.color.copy(color);
    this.keyLight.intensity = (raking ? 2.5 : 2.2) * level;
    this.scene.environmentIntensity = (raking ? 0.32 : 0.55) * level;
    const camera = this.keyLight.shadow.camera;
    const reach = size * 3.2;
    if (Math.abs(camera.right - reach) > reach * 0.05) {
      Object.assign(camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.5, far: 8 });
      camera.updateProjectionMatrix();
    }
  }

  setWireframeVisible(visible) {
    this.wireframe = visible;
    this.wireMesh.visible = visible && !this.real;
    this.real?.setWireframe(visible);
  }

  setSkeletonVisible(visible) {
    this.skeletonGroup.visible = visible;
  }

  updateSkeleton(landmarks, mirrored, rig = null) {
    if (!this.skeletonGroup.visible || !landmarks) return;

    const toWorld = (lm) => {
      const wx = mirrored ? (0.5 - lm.x) * 2 * this.aspect : (lm.x - 0.5) * 2 * this.aspect;
      const wy = (0.5 - lm.y) * 2;
      const wz = -(lm.z ?? 0) * 0.25 + 0.08;
      return [wx, wy, wz];
    };

    const detail = [landmarks.face, landmarks.hands?.left, landmarks.hands?.right].filter(Boolean).flat();
    const { position } = this.detailPoints.geometry.attributes;
    detail.forEach((point, i) => position.setXYZ(i, ...toWorld(point)));
    position.needsUpdate = true;
    this.detailPoints.geometry.setDrawRange(0, detail.length);

    const posArr = this.skeletonLines.geometry.attributes.position.array;
    let ptr = 0;
    for (const [a, b] of POSE_CONNECTIONS) {
      const lmA = landmarks[a];
      const lmB = landmarks[b];
      if (lmA && lmB) {
        const [ax, ay, az] = toWorld(lmA);
        const [bx, by, bz] = toWorld(lmB);
        posArr[ptr++] = ax;
        posArr[ptr++] = ay;
        posArr[ptr++] = az;
        posArr[ptr++] = bx;
        posArr[ptr++] = by;
        posArr[ptr++] = bz;
      } else {
        for (let k = 0; k < 6; k++) posArr[ptr++] = 0;
      }
    }
    this.skeletonLines.geometry.attributes.position.needsUpdate = true;

    for (const joint of this.jointPoints) {
      const lm = landmarks[joint.userData.lmIndex];
      if (lm && (lm.visibility ?? 1) > 0.25) {
        const [x, y, z] = toWorld(lm);
        joint.position.set(x, y, z);
        joint.visible = true;
      } else {
        joint.visible = false;
      }
    }

    for (const bp of this.bicepPoints) {
      const pt = rig?.[bp.userData.rigKey];
      if (pt) {
        bp.position.set(pt.x, pt.y, pt.z);
        bp.visible = true;
      } else {
        bp.visible = false;
      }
    }
  }

  /** `picture` is the tracked camera frame. Without one the garment is drawn over the live video. */
  render(picture = null) {
    for (const name of ['position', 'normal', 'aCrinkle']) {
      if (this.geometry.attributes[name]) this.geometry.attributes[name].needsUpdate = true;
    }
    if (picture) {
      const worn = this.real?.group.visible ? this.real : null;
      this.compositor.render(picture.view, {
        ...picture, scene: this.scene, camera: this.camera, outline: worn?.outline() ?? null, arms: worn && ((tone, draw) => worn.drawArms(tone, draw)), aspect: this.aspect, side: this.light.side,
      });
    } else {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
    }
    if (this.skeletonGroup.visible) {
      this.renderer.autoClear = false;
      this.renderer.render(this.overlay, this.camera);
      this.renderer.autoClear = true;
    }
  }

  captureGarment() {
    if (this.real) return this.real.capture();
    const group = new THREE.Group();
    group.name = 'Saved virtual garment';
    const geometry = this.geometry.clone();
    geometry.computeBoundingSphere();
    const material = this.material.clone();
    material.map = material.map?.clone() ?? null;
    material.normalMap = material.normalMap?.clone() ?? null;
    group.add(new THREE.Mesh(geometry, material));
    return group;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
    this.wireMaterial.dispose();
    this.body.dispose();
    this.compositor.dispose();
    this.environment.dispose();
    this.renderer.dispose();
  }
}
