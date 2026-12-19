import { buildRustAvatar } from '../physics/rustPhysics.js';
import { buildAvatarModel, disposeModel, AvatarViewer } from './avatarViewer.js';
import { capturePixels, drawCaptureFrame, toBlob } from './captureFrame.js';

const STEPS = [
  { name: 'Front', title: 'Face the camera', guide: 'Stand straight, arms slightly apart. Keep your head and feet in view.', aligned: (rig) => rig.forward.z > 0.65 },
  { name: 'Right', title: 'Turn to the right', guide: 'Turn until your nose points toward the right edge of the preview. Keep your stance.', aligned: (rig) => rig.forward.x > 0.60 },
  { name: 'Back', title: 'Turn your back', guide: 'Face directly away from the camera. Keep your arms slightly apart.', aligned: (rig) => rig.forward.z < -0.65 },
  { name: 'Left', title: 'Turn to the left', guide: 'Turn until your nose points toward the left edge of the preview.', aligned: (rig) => rig.forward.x < -0.60 },
];

export class AvatarScan {
  constructor(app) {
    this.app = app;
    this.viewer = new AvatarViewer();
    this.active = false;
    this.changingMode = false;
    this.capturePending = false;
    this.captures = [];
    this.panel = document.getElementById('scan-panel');
    this.progress = document.getElementById('scan-progress');
    this.title = document.getElementById('scan-title');
    this.instructions = document.getElementById('scan-instructions');
    this.views = document.getElementById('scan-views');
    this.message = document.getElementById('scan-message');
    this.captureButton = document.getElementById('scan-capture');
    this.retakeButton = document.getElementById('scan-retake');
    this.startButton = document.getElementById('btn-scan');
    this.openButton = document.getElementById('btn-open-scan');
    this.cancelButton = document.getElementById('scan-cancel');
    this.autoCapture = document.getElementById('scan-auto');
    this.alignedSince = 0;
    this.startButton.addEventListener('click', () => this.start());
    this.cancelButton.addEventListener('click', () => this.cancel());
    this.retakeButton.addEventListener('click', () => this.retake());
    this.captureButton.addEventListener('click', () => {
      if (this.captures.length === STEPS.length) this.finish();
      else {
        this.captureError = null;
        this.capturePending = true;
        this.captureButton.disabled = true;
      }
    });
    this.openButton.addEventListener('click', async () => {
      if (this.active) return;
      try {
        if (!await this.viewer.openSaved()) this.app._setStatus('No saved 3D scan yet. Capture four views first.');
      } catch (error) { this.app._setStatus(`Could not open saved scan: ${error.message}`); }
    });
  }

  async changeMask(enabled) {
    if (this.demo) return;
    this.changingMode = true;
    this.cancelButton.disabled = true;
    try { await this.app.poseTracker.setScanMode(enabled); }
    finally { this.changingMode = false; this.cancelButton.disabled = false; }
  }

  async start() {
    if (this.active || this.changingMode) return;
    if (this.app.mode !== 'demo' && !this.app.poseTracker.ready) {
      this.app._setStatus('Start the camera and wait for body tracking before scanning.');
      return;
    }
    this.demo = this.app.mode === 'demo';
    this.autoCapture.checked = !this.demo;
    this.alignedSince = 0;
    this.mode = this.app.mode;
    this.mirrored = this.app.mirrored;
    this.garmentId = this.app.activeGarment.id;
    this.fitOptions = JSON.stringify(this.app.userOptions);
    this.captures = [];
    this.garment = null;
    this.photo = null;
    this.captureError = null;
    this.active = true;
    this.startButton.disabled = true;
    this.openButton.disabled = true;
    this.panel.classList.remove('hidden');
    this.renderSteps();
    this.message.textContent = 'Preparing four-angle capture…';
    this.captureButton.disabled = true;
    try { await this.changeMask(true); }
    catch (error) {
      await this.cancel();
      this.app._setStatus(`Scan initialization failed: ${error.message}`);
    }
  }

  renderSteps() {
    this.alignedSince = 0;
    const index = this.captures.length;
    this.views.replaceChildren();
    STEPS.forEach((step, i) => {
      const card = document.createElement('div');
      card.className = `scan-view${i === index ? ' current' : ''}${i < index ? ' completed' : ''}`;
      if (this.captures[i]) {
        const img = document.createElement('img');
        img.src = this.captures[i].thumbnail;
        img.alt = `${step.name} capture`;
        card.appendChild(img);
      }
      const name = document.createElement('span');
      name.textContent = step.name;
      card.appendChild(name);
      this.views.appendChild(card);
    });
    this.progress.textContent = index === STEPS.length ? '4 of 4 views captured' : `View ${index + 1} of 4`;
    this.title.textContent = STEPS[index]?.title ?? 'Ready to build your avatar';
    this.instructions.textContent = this.demo ? 'Demo scan illustrates the workflow. Real four-angle photos are required for personal texture.'
      : STEPS[index]?.guide ?? 'Review the captured angles or reconstruct your 3D fitting model.';
    this.captureButton.textContent = index === STEPS.length ? 'Build 3D model' : 'Capture view';
    this.captureButton.disabled = index !== STEPS.length;
    this.retakeButton.disabled = index === 0;
    this.message.textContent = index === STEPS.length ? 'All views captured. Your photos stay on this device.' : 'Waiting for body tracking.';
  }

  update(frame) {
    if (!this.active || this.changingMode || this.building) return;
    if (this.mode !== this.app.mode || this.mirrored !== this.app.mirrored || this.garmentId !== this.app.activeGarment.id || this.fitOptions !== JSON.stringify(this.app.userOptions)) {
      this.cancel();
      this.app._setStatus('Scan canceled because the camera or garment fitting changed. Start a new scan.');
      return;
    }
    const step = STEPS[this.captures.length];
    if (!step) return;
    const visible = frame.rig && frame.landmarks && [11, 12, 23, 24].every((index) => {
      const p = frame.landmarks[index];
      return p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 && (p.visibility ?? 1) >= 0.25;
    });
    if (!visible) {
      this.alignedSince = 0;
      this.capturePending = false;
      this.captureButton.disabled = true;
      this.message.textContent = 'Keep your shoulders and hips visible in the frame.';
      return;
    }
    const aligned = this.demo || step.aligned(frame.rig);
    this.captureButton.disabled = !aligned && this.captures.length === 0;
    this.captureButton.textContent = aligned ? 'Capture view' : 'Capture anyway';
    let guidance = this.captureError ?? (aligned ? 'Angle ready. Hold still and capture.' : 'Adjust your angle for better reconstruction.');
    if (!this.capturePending && this.autoCapture.checked && aligned) {
      const now = performance.now();
      if (!this.alignedSince) this.alignedSince = now;
      const held = now - this.alignedSince;
      guidance = `Hold this pose · Auto capture in ${Math.max(1, Math.ceil((1800 - held) / 1000))} s`;
      if (held >= 1800) {
        this.capturePending = true;
        this.alignedSince = 0;
        this.captureError = null;
        this.captureButton.disabled = true;
        this.message.textContent = 'Capturing this view…';
        return;
      }
    } else if (!aligned || !this.autoCapture.checked) this.alignedSince = 0;
    if (this.message.textContent !== guidance) this.message.textContent = guidance;
    if (!this.capturePending) return;
    this.capturePending = false;
    if (this.captureButton.disabled) return;
    if (!this.demo && !frame.mask) {
      this.captureError = 'The foreground mask was unavailable. Hold still and capture again.';
      return;
    }
    try { this.capture(frame, aligned); }
    catch (error) { this.captureError = `Capture failed: ${error.message}`; }
  }

  capture(frame, aligned) {
    const { source, aspect, rig, landmarks, mask } = frame;
    const captured = capturePixels(source, aspect, this.mirrored, mask);
    if (!this.demo && !captured.pixels.some((value, index) => index % 4 === 3 && value >= 150)) {
      throw new Error('No person was found in the foreground mask');
    }
    if (this.captures.length === 0) {
      const cloth = this.app.dom.clothCanvas;
      const { canvas } = drawCaptureFrame(source, cloth.width, cloth.height, this.mirrored);
      canvas.getContext('2d').drawImage(cloth, 0, 0);
      this.photo = canvas;
      this.garment = this.app.renderer.captureGarment();
      const middle = Math.round(this.app.sim.rows * 0.3) * (this.app.sim.cols + 1) + Math.round(this.app.sim.cols * 0.5);
      this.garmentDepth = this.app.sim.restWidth[middle] * 0.4;
    }
    this.captures.push({ ...captured, aspect, rig, landmarks: landmarks.map((point) => ({ ...point })), mirrored: this.mirrored, demo: this.demo, aligned });
    this.captureError = null;
    this.renderSteps();
  }

  retake() {
    if (this.building || !this.captures.length) return;
    this.captures.pop();
    if (!this.captures.length) {
      disposeModel(this.garment);
      this.garment = null;
      this.photo = null;
    }
    this.renderSteps();
  }

  async end() {
    this.active = false;
    this.capturePending = false;
    this.panel.classList.add('hidden');
    this.startButton.disabled = false;
    this.openButton.disabled = false;
    try { await this.changeMask(false); }
    catch (error) { console.warn('Could not disable scan mask', error); }
  }

  async cancel() {
    if (this.building) return;
    disposeModel(this.garment);
    this.garment = null;
    this.photo = null;
    this.captures = [];
    await this.end();
  }

  async finish() {
    if (this.building || this.captures.length !== 4) return;
    this.building = true;
    this.captureButton.disabled = true;
    this.retakeButton.disabled = true;
    this.cancelButton.disabled = true;
    this.message.textContent = 'Reconstructing the body and blending four views in Rust…';
    // Let the status reach the screen before the reconstruction runs.
    await new Promise(requestAnimationFrame);
    let model;
    try {
      const data = buildRustAvatar(this.captures, this.garmentDepth);
      model = buildAvatarModel(data, this.garment);
      this.garment = null;
      const photo = await toBlob(this.photo);
      const label = this.demo ? 'Demo avatar · Estimated body mesh' : this.captures.every((view) => view.aligned) ? 'Four-view avatar · Estimated body mesh' : 'Four-view avatar · Some angles uncertain';
      await this.viewer.save(model, photo, label);
      const status = this.viewer.status.textContent;
      this.captures = [];
      this.photo = null;
      await this.end();
      this.viewer.show(model, status);
    } catch (error) {
      disposeModel(model);
      this.message.textContent = `Could not build the model: ${error.message}. Cancel and start again.`;
      this.retakeButton.disabled = true;
    } finally {
      this.building = false;
      this.cancelButton.disabled = false;
    }
  }
}
