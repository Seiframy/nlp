import * as THREE from 'three';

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
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    // Orthographic camera keeps (x, y) aligned 1:1 with video landmarks regardless of chest Z depth
    this.camera = new THREE.OrthographicCamera(-this.aspect, this.aspect, 1, -1, -6, 6);
    this.camera.position.set(0, 0, 3);
    this.camera.lookAt(0, 0, 0);

    this._setupLights();
    this._setupClothMeshes();
    this._setupDebugOverlays();
  }

  _setupLights() {
    const hemi = new THREE.HemisphereLight(0xf6f8ff, 0x3b3530, 1.35);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.85);
    keyLight.position.set(1.4, 2.2, 3.2);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xbcd2ff, 0.85);
    fillLight.position.set(-2.0, 0.4, 2.2);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffdfc2, 0.75);
    rimLight.position.set(0.0, 1.8, -1.5);
    this.scene.add(rimLight);
  }

  _injectCrinkleShader(material) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uSheen = this.customUniforms.uSheen;
      shader.uniforms.uCrinkleShade = this.customUniforms.uCrinkleShade;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aCrinkle;
           varying float vCrinkle;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vCrinkle = aCrinkle;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uSheen;
           uniform float uCrinkleShade;
           varying float vCrinkle;`
        )
        .replace(
          '#include <dithering_fragment>',
          `
          float creaseAO = 1.0 - clamp(vCrinkle, 0.0, 1.0) * uCrinkleShade;
          float viewDot = abs(dot(normalize(vNormal), normalize(vViewPosition)));
          float rim = pow(1.0 - clamp(viewDot, 0.0, 1.0), 2.4);
          gl_FragColor.rgb *= creaseAO;
          gl_FragColor.rgb += vec3(0.98, 0.96, 1.0) * rim * uSheen * (0.35 + vCrinkle * 0.9);
          #include <dithering_fragment>`
        );
    };
  }

  _setupClothMeshes() {
    this.posAttr = new THREE.BufferAttribute(this.sim.pos, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.normalAttr = new THREE.BufferAttribute(this.sim.normals, 3);
    this.normalAttr.setUsage(THREE.DynamicDrawUsage);
    this.uvAttr = new THREE.BufferAttribute(this.sim.uvs, 2);
    this.crinkleAttr = new THREE.BufferAttribute(this.sim.crinkle, 1);
    this.crinkleAttr.setUsage(THREE.DynamicDrawUsage);

    this.customUniforms = {
      uSheen: { value: 0.25 },
      uCrinkleShade: { value: 0.34 },
    };

    // 1. Front + Back Panel Mesh (uses 2048x1024 Front+Back atlas)
    this.panelGeometry = new THREE.BufferGeometry();
    this.panelGeometry.setAttribute('position', this.posAttr);
    this.panelGeometry.setAttribute('normal', this.normalAttr);
    this.panelGeometry.setAttribute('uv', this.uvAttr);
    this.panelGeometry.setAttribute('aCrinkle', this.crinkleAttr);
    this.panelGeometry.setIndex(new THREE.BufferAttribute(this.sim.panelIndices, 1));

    this.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      transparent: true,
      alphaTest: 0.08,
      // FrontSide culls Back panel when facing camera (keeps neck/V-neck open) and shows Back when turned 180°
      side: THREE.FrontSide,
      roughness: 0.78,
      metalness: 0.04,
      bumpScale: 0.015,
    });
    this._injectCrinkleShader(this.material);

    this.clothMesh = new THREE.Mesh(this.panelGeometry, this.material);
    this.clothMesh.frustumCulled = false;
    this.scene.add(this.clothMesh);

    // 2. Side-Width Mesh (direct Front <-> Back triangles along silhouette sides, zero extra vertices)
    this.sideGeometry = new THREE.BufferGeometry();
    this.sideGeometry.setAttribute('position', this.posAttr);
    this.sideGeometry.setAttribute('normal', this.normalAttr);
    this.sideGeometry.setAttribute('uv', this.uvAttr);
    this.sideGeometry.setAttribute('aCrinkle', this.crinkleAttr);
    this.sideGeometry.setIndex(new THREE.BufferAttribute(this.sim.sideIndices, 1));

    this.sideMaterial = new THREE.MeshStandardMaterial({
      color: 0xd0d4dc,
      side: THREE.DoubleSide,
      roughness: 0.8,
      metalness: 0.04,
      bumpScale: 0.015,
    });
    this._injectCrinkleShader(this.sideMaterial);

    this.sideMesh = new THREE.Mesh(this.sideGeometry, this.sideMaterial);
    this.sideMesh.frustumCulled = false;
    this.scene.add(this.sideMesh);

    // 3. Wireframe overlay (shows Front + Back grids + direct Front<->Back width lines)
    this.wireGeometry = new THREE.BufferGeometry();
    this.wireGeometry.setAttribute('position', this.posAttr);
    this.wireGeometry.setIndex(new THREE.BufferAttribute(this.sim.allIndices, 1));

    this.wireMaterial = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.28,
    });
    this.wireMesh = new THREE.Mesh(this.wireGeometry, this.wireMaterial);
    this.wireMesh.visible = false;
    this.wireMesh.frustumCulled = false;
    this.scene.add(this.wireMesh);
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

    this.scene.add(this.skeletonGroup);
  }

  setSize(width, height) {
    if (width <= 0 || height <= 0) return;
    this.aspect = width / height;
    this.camera.left = -this.aspect;
    this.camera.right = this.aspect;
    this.camera.top = 1;
    this.camera.bottom = -1;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  applyGarment(garment, textures) {
    this.material.map = textures.albedoTexture;
    this.material.bumpMap = textures.bumpTexture;
    this.material.roughness = garment.physics.roughness ?? 0.78;
    this.material.metalness = garment.physics.metalness ?? 0.04;
    this.material.needsUpdate = true;

    this.sideMaterial.color.set(garment.palette?.base || '#d0d4dc');
    this.sideMaterial.bumpMap = textures.bumpTexture;
    this.sideMaterial.roughness = garment.physics.roughness ?? 0.8;
    this.sideMaterial.metalness = garment.physics.metalness ?? 0.04;
    this.sideMaterial.needsUpdate = true;

    this.customUniforms.uSheen.value = garment.physics.sheen ?? 0.25;

    this.sideGeometry.setIndex(new THREE.BufferAttribute(this.sim.sideIndices, 1));
    this.wireGeometry.setIndex(new THREE.BufferAttribute(this.sim.allIndices, 1));
  }

  setClothVisible(visible) {
    this.clothMesh.visible = visible;
    this.sideMesh.visible = visible;
  }

  setWireframeVisible(visible) {
    this.wireMesh.visible = visible;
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

  render() {
    this.posAttr.needsUpdate = true;
    this.normalAttr.needsUpdate = true;
    this.crinkleAttr.needsUpdate = true;
    this.panelGeometry.computeBoundingSphere();
    this.sideGeometry.computeBoundingSphere();
    this.renderer.render(this.scene, this.camera);
  }

  captureGarment() {
    const group = new THREE.Group();
    group.name = 'Saved virtual garment';
    for (const source of [this.clothMesh, this.sideMesh]) {
      const geometry = source.geometry.clone();
      const material = source.material.clone();
      if (material.map) material.map = material.map.clone();
      if (material.bumpMap) material.bumpMap = material.bumpMap.clone();
      const mesh = new THREE.Mesh(geometry, material);
      group.add(mesh);
    }
    return group;
  }

  dispose() {
    this.panelGeometry.dispose();
    this.sideGeometry.dispose();
    this.wireGeometry.dispose();
    this.material.dispose();
    this.sideMaterial.dispose();
    this.wireMaterial.dispose();
    this.renderer.dispose();
  }
}
