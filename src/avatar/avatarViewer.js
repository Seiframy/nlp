import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { downloadBlob } from './captureFrame.js';
import { saveLastScan, loadLastScan } from './scanStorage.js';
import { fitBodyUnderGarment } from './garmentClearance.js';

export function buildAvatarModel(mesh, garment) {
  const adjusted = fitBodyUnderGarment(mesh.positions, garment);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  if (adjusted) geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  const body = new THREE.Mesh(geometry, material);
  body.name = 'Pose reconstructed body';
  const model = new THREE.Group();
  model.name = 'Saved Atelier avatar';
  model.add(body, garment);
  const bounds = new THREE.Box3().setFromObject(model);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  if (!Number.isFinite(size.y) || size.y < 0.01) throw new Error('The captured model has invalid dimensions');
  model.position.sub(center);
  const centered = new THREE.Group();
  centered.add(model);
  return centered;
}

export function disposeModel(model) {
  model?.traverse((object) => {
    if (!object.isMesh) return;
    object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      material.map?.dispose();
      material.normalMap?.dispose();
      material.dispose();
    }
  });
}

export class AvatarViewer {
  constructor() {
    this.dialog = document.getElementById('avatar-dialog');
    this.stage = document.getElementById('avatar-stage');
    this.status = document.getElementById('avatar-status');
    this.rotate = document.getElementById('avatar-rotate');
    this.photoButton = document.getElementById('avatar-photo');
    this.modelButton = document.getElementById('avatar-export');
    this.saved = null;
    this.renderFrame = this.renderFrame.bind(this);
    this.resize = this.resize.bind(this);
    document.getElementById('avatar-close').addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('close', () => this.close());
    this.rotate.addEventListener('click', () => {
      if (!this.controls) return;
      this.controls.autoRotate = !this.controls.autoRotate;
      this.rotate.setAttribute('aria-pressed', String(this.controls.autoRotate));
    });
    this.photoButton.addEventListener('click', () => {
      if (this.saved?.photo) downloadBlob(this.saved.photo, 'atelier-tryon.png');
    });
    this.modelButton.addEventListener('click', () => {
      if (this.saved?.model) downloadBlob(this.saved.model, 'atelier-avatar.glb');
    });
    document.getElementById('avatar-fullscreen').addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await this.dialog.requestFullscreen();
      } catch (error) { this.status.textContent = error.message; }
    });
  }

  get isOpen() { return this.dialog.open; }

  show(model, label) {
    this.model = model;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07111b);
    this.scene.add(model);
    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.getSize(new THREE.Vector3());
    const radius = Math.max(size.x, size.y, size.z, 0.1);
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.01, radius * 20);
    this.camera.position.set(0, size.y * 0.06, radius * 1.85);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.stage.appendChild(this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xe5f2ff, 0x38485b, 2.2));
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(3, 4, 5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x8ccaff, 1.2);
    rim.position.set(-3, 2, -4);
    this.scene.add(rim);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.3, radius * 0.006, 12, 100), new THREE.MeshBasicMaterial({ color: 0x51b7df }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = bounds.min.y - radius * 0.035;
    this.scene.add(ring);
    this.ring = ring;
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 1.15;
    this.controls.minDistance = radius * 0.85;
    this.controls.maxDistance = radius * 5;
    this.rotate.setAttribute('aria-pressed', 'true');
    this.status.textContent = label;
    this.dialog.showModal();
    this.resize();
    window.addEventListener('resize', this.resize);
    this.renderer.setAnimationLoop(this.renderFrame);
  }

  resize() {
    if (!this.renderer) return;
    const { clientWidth, clientHeight } = this.stage;
    if (clientWidth < 1 || clientHeight < 1) return;
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(clientWidth, clientHeight);
  }

  renderFrame() {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  async save(model, photo, label) {
    this.saved = null;
    this.photoButton.disabled = true;
    this.modelButton.disabled = true;
    const data = await new GLTFExporter().parseAsync(model, { binary: true });
    this.saved = { photo, model: new Blob([data], { type: 'model/gltf-binary' }), label, created: Date.now() };
    this.photoButton.disabled = !photo;
    this.modelButton.disabled = false;
    try {
      await saveLastScan(this.saved);
      this.status.textContent = `${label} · Saved on this device`;
    } catch (error) {
      console.warn('Local scan storage unavailable', error);
      this.status.textContent = `${label} · Download to keep this scan`;
    }
  }

  async openSaved() {
    const saved = await loadLastScan();
    if (!saved) return false;
    const data = await saved.model.arrayBuffer();
    const gltf = await new GLTFLoader().parseAsync(data, '');
    this.saved = saved;
    this.photoButton.disabled = !saved.photo;
    this.modelButton.disabled = false;
    this.show(gltf.scene, `${saved.label} · Saved on this device`);
    return true;
  }

  close() {
    if (document.fullscreenElement === this.dialog) document.exitFullscreen().catch(() => {});
    window.removeEventListener('resize', this.resize);
    this.renderer?.setAnimationLoop(null);
    this.controls?.dispose();
    this.ring?.geometry.dispose();
    this.ring?.material.dispose();
    disposeModel(this.model);
    this.renderer?.dispose();
    this.stage.replaceChildren();
    this.renderer = null;
    this.model = null;
    this.controls = null;
  }
}
