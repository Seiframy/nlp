import './styles.css';
import './navigation.js';
import { GARMENT_CATALOG, GARMENT_CATEGORIES } from './clothes/garmentCatalog.js';
import { createGarmentFromPrompt } from './clothes/garmentStylist.js';
import { createCustomGarmentEntry, getGarmentTextures } from './clothes/garmentTextures.js';
import { ClothSimulation } from './physics/clothSimulation.js';
import { ClothRenderer } from './render/clothRenderer.js';
import { DemoActor } from './vision/demoActor.js';
import { KinectFittingController } from './vision/kinectControls.js';
import { LivePoseTracker } from './vision/livePoseTracker.js';
import { bindMicrophone } from './vision/microphone.js';
import { RealGarment } from './garment3d/realGarment.js';
import { settleDepth } from './vision/bodyShape.js';
import { Silhouette } from './vision/silhouette.js';
import { SizePanel } from './garment3d/sizePanel.js';
import { initRustPhysics } from './physics/rustPhysics.js';
import { AvatarScan } from './avatar/avatarScan.js';

const DEFAULT_OPTIONS = {
  sizeScale: 1.0,
  lengthScale: 1.0,
  crinkleIntensity: 1.0,
  windStrength: 0.12,
};

// Gallery pictures of the catalog, made with RealGarment.portrait.
const PORTRAITS = import.meta.glob('./garment3d/portraits/*.webp', { eager: true, import: 'default' });

// Ready-made 3D models by garment type, in public/garments.
const REAL_GARMENTS = {
  tshirt: 'tee', hoodie: 'hoodie', jacket: 'jacket', blouse: 'shirt', varsity: 'bomber', dress: 'dress', blazer: 'blazer', vest: 'vest',
};
const SIZE_NAMES = {
  tshirt: 'T-shirt', hoodie: 'Hoodie', jacket: 'Jacket', blouse: 'Blouse', varsity: 'Bomber', dress: 'Dress', blazer: 'Blazer', vest: 'Vest',
};

class VirtualTryOnApp {
  constructor() {
    this.dom = {
      statusText: document.getElementById('status-text'),
      viewportFrame: document.getElementById('viewport-frame'),
      video: document.getElementById('webcam-video'),
      demoCanvas: document.getElementById('demo-canvas'),
      clothCanvas: document.getElementById('cloth-canvas'),
      kinectCanvas: document.getElementById('kinect-canvas'),
      trackingBadge: document.getElementById('tracking-badge'),
      trackingLabel: document.getElementById('tracking-label'),
      cameraPrompt: document.getElementById('camera-prompt'),
      promptTitle: document.getElementById('prompt-title'),
      promptDesc: document.getElementById('prompt-desc'),
      btnModeCamera: document.getElementById('btn-mode-camera'),
      btnModeDemo: document.getElementById('btn-mode-demo'),
      selectCamera: document.getElementById('select-camera'),
      btnRetryCamera: document.getElementById('btn-retry-camera'),
      btnLaunchDemo: document.getElementById('btn-launch-demo'),
      inputVideoFile: document.getElementById('input-video-file'),
      inputCustomGarment: document.getElementById('input-custom-garment'),
      btnFitting: document.getElementById('btn-fitting'),
      btnMirror: document.getElementById('btn-mirror'),
      btnDetailed: document.getElementById('btn-detailed'),
      btnSkeleton: document.getElementById('btn-skeleton'),
      btnWireframe: document.getElementById('btn-wireframe'),
      btnSnapshot: document.getElementById('btn-snapshot'),
      categoryTabs: document.getElementById('category-tabs'),
      garmentGrid: document.getElementById('garment-grid'),
      stylistForm: document.getElementById('stylist-form'),
      stylistInput: document.getElementById('stylist-input'),
      stylistMessages: document.getElementById('stylist-messages'),
      sliderSize: document.getElementById('slider-size'),
      sliderLength: document.getElementById('slider-length'),
      sliderCrinkle: document.getElementById('slider-crinkle'),
      sliderWind: document.getElementById('slider-wind'),
      valSize: document.getElementById('val-size'),
      valLength: document.getElementById('val-length'),
      valCrinkle: document.getElementById('val-crinkle'),
      valWind: document.getElementById('val-wind'),
      btnResetPhysics: document.getElementById('btn-reset-physics'),
    };

    this.garments = GARMENT_CATALOG.map((garment) => ({ ...garment, portrait: PORTRAITS[`./garment3d/portraits/${garment.id}.webp`] }));
    this.activeCategory = 'all';
    this.activeGarment = this.garments[0];
    this.userOptions = { ...DEFAULT_OPTIONS };

    this.mode = 'camera'; // 'camera' | 'video' | 'demo'
    this.fittingMode = false;
    this.mirrored = true;
    this.showSkeleton = false;
    this.showWireframe = false;

    this.mediaStream = null;
    this.selectedDeviceId = null;
    this.objectVideoUrl = null;
    this.lastFrameTime = performance.now();
    this.fpsSamples = [];
    this.lastTrackingUpdate = 0;
    this.lastLightUpdate = 0;
    this.viewAspect = 16 / 9;
    this.lastLandmarks = null;
    this.lostTrackingFrames = 0;
    this.stylistRequest = 0;

    this.sim = new ClothSimulation();
    this.renderer = new ClothRenderer(this.dom.clothCanvas, this.sim);
    this.poseTracker = new LivePoseTracker();
    this.demoActor = new DemoActor(1280, 720);
    this.kinect = new KinectFittingController(this.dom.kinectCanvas, {
      getOptions: () => this.userOptions,
      onAdjustOptions: (patch) => this._applyOptionPatch(patch),
      onResetOptions: () => this._resetOptions(),
      onStepGarment: (delta) => this._stepGarment(delta),
    });
    this.scan = new AvatarScan(this);
    this.sizePanel = new SizePanel(document.getElementById('garment-sizes'));
    this.sizePanel.onColor = (base) => {
      this.activeGarment = { ...this.activeGarment, palette: { ...this.activeGarment.palette, base } };
      this.renderer.real?.setLook(this.activeGarment);
    };
    this.realGarments = new Map();
    this.silhouette = new Silhouette();
    this.shownView = null;
  }

  async start() {
    this._bindEvents();
    bindMicrophone((text) => this._sendStylistMessage(text));
    this._renderCategories();
    this._renderGallery();
    this._selectGarment(this.activeGarment, true);
    this._handleResize();

    this.resizeObserver = new ResizeObserver(() => this._handleResize());
    this.resizeObserver.observe(this.dom.viewportFrame);

    // Start pose model initialization and camera acquisition in parallel
    const trackerPromise = this.poseTracker
      .init((msg) => this._setStatus(msg))
      .catch((err) => {
        console.error('Pose tracker failed to initialize:', err);
        this._setStatus('Pose model error — Demo Actor available');
      });

    await this._startCamera();
    await trackerPromise;

    this._animate();
  }

  _setStatus(msg) {
    this.dom.statusText.textContent = msg;
  }

  _handleResize() {
    const rect = this.dom.viewportFrame.getBoundingClientRect();
    this.viewAspect = Math.max(rect.width, 1) / Math.max(rect.height, 1);
    const w = Math.max(Math.round(rect.width), 320);
    const h = Math.max(Math.round(rect.height), 240);
    this.renderer.setSize(w, h);
    this.kinect.resize(w, h);
  }

  _bindEvents() {
    this.dom.btnModeCamera.addEventListener('click', () => this._startCamera(this.selectedDeviceId));
    this.dom.btnRetryCamera.addEventListener('click', () => this._startCamera(this.selectedDeviceId));
    this.dom.selectCamera.addEventListener('change', (e) => {
      this.selectedDeviceId = e.target.value || null;
      this._startCamera(this.selectedDeviceId);
    });
    this.dom.btnModeDemo.addEventListener('click', () => this._startDemoMode());
    this.dom.btnLaunchDemo.addEventListener('click', () => this._startDemoMode());

    this.dom.inputVideoFile.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this._startVideoFile(file);
      e.target.value = '';
    });

    this.dom.inputCustomGarment.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const custom = await createCustomGarmentEntry(file);
        this.garments.unshift(custom);
        this.activeCategory = 'all';
        this._renderCategories();
        this._renderGallery();
        this._selectGarment(custom, false);
      } catch (err) {
        console.error('Failed to load custom garment:', err);
      }
      e.target.value = '';
    });

    this.dom.btnFitting.addEventListener('click', () => {
      this.fittingMode = !this.fittingMode;
      this.dom.btnFitting.classList.toggle('active', this.fittingMode);
      this.kinect.setEnabled(this.fittingMode);
      if (this.fittingMode) {
        const rect = this.dom.viewportFrame.getBoundingClientRect();
        this.kinect.resize(Math.max(Math.round(rect.width), 320), Math.max(Math.round(rect.height), 240));
      }
    });

    this.dom.kinectCanvas.addEventListener('click', (e) => {
      this.kinect.handlePointerClick(e.clientX, e.clientY);
    });

    this.dom.btnMirror.addEventListener('click', () => {
      this.mirrored = !this.mirrored;
      this.dom.btnMirror.classList.toggle('active', this.mirrored);
      this.dom.video.classList.toggle('mirrored', this.mirrored);
      this.dom.demoCanvas.classList.toggle('mirrored', this.mirrored);
      this.sim.initialized = false;
    });

    this.dom.btnDetailed.addEventListener('click', () => this._setDetailedTracking(!this.poseTracker.detailed));

    this.dom.btnSkeleton.addEventListener('click', () => {
      this.showSkeleton = !this.showSkeleton;
      this.dom.btnSkeleton.classList.toggle('active', this.showSkeleton);
      this.renderer.setSkeletonVisible(this.showSkeleton);
    });

    this.dom.btnWireframe.addEventListener('click', () => {
      this.showWireframe = !this.showWireframe;
      this.dom.btnWireframe.classList.toggle('active', this.showWireframe);
      this.renderer.setWireframeVisible(this.showWireframe);
    });

    this.dom.btnSnapshot.addEventListener('click', () => this._captureSnapshot());
    this.dom.stylistForm.addEventListener('submit', (event) => {
      event.preventDefault();
      this._sendStylistMessage(this.dom.stylistInput.value);
    });
    document.querySelectorAll('.suggestion-chip').forEach((button) => {
      button.addEventListener('click', () => this._sendStylistMessage(button.dataset.prompt));
    });

    const bindSlider = (el, key, valEl, fmt) => {
      el.addEventListener('input', () => {
        const v = parseFloat(el.value);
        this.userOptions[key] = v;
        valEl.textContent = fmt(v);
      });
    };

    bindSlider(this.dom.sliderSize, 'sizeScale', this.dom.valSize, (v) => `${v.toFixed(2)}×`);
    bindSlider(this.dom.sliderLength, 'lengthScale', this.dom.valLength, (v) => `${v.toFixed(2)}×`);
    bindSlider(this.dom.sliderCrinkle, 'crinkleIntensity', this.dom.valCrinkle, (v) => `${v.toFixed(2)}×`);
    bindSlider(this.dom.sliderWind, 'windStrength', this.dom.valWind, (v) => v.toFixed(2));

    this.dom.btnResetPhysics.addEventListener('click', () => this._resetOptions());
  }

  _syncOptionSliders() {
    this.dom.sliderSize.value = this.userOptions.sizeScale;
    this.dom.sliderLength.value = this.userOptions.lengthScale;
    this.dom.sliderCrinkle.value = this.userOptions.crinkleIntensity;
    this.dom.sliderWind.value = this.userOptions.windStrength;
    this.dom.valSize.textContent = `${this.userOptions.sizeScale.toFixed(2)}×`;
    this.dom.valLength.textContent = `${this.userOptions.lengthScale.toFixed(2)}×`;
    this.dom.valCrinkle.textContent = `${this.userOptions.crinkleIntensity.toFixed(2)}×`;
    this.dom.valWind.textContent = this.userOptions.windStrength.toFixed(2);
  }

  _applyOptionPatch(patch) {
    Object.assign(this.userOptions, patch);
    this._syncOptionSliders();
  }

  _resetOptions() {
    this.userOptions = { ...DEFAULT_OPTIONS };
    this._syncOptionSliders();
    this.sim.remeasure();
  }

  _stepGarment(delta) {
    if (!this.garments.length) return;
    const idx = this.garments.findIndex((g) => g.id === this.activeGarment.id);
    const nextIdx = (idx + delta + this.garments.length) % this.garments.length;
    this._selectGarment(this.garments[nextIdx], false);
  }

  async _setDetailedTracking(enabled) {
    const button = this.dom.btnDetailed;
    const status = this.dom.statusText.textContent;
    button.disabled = true;
    try {
      await this.poseTracker.setDetailed(enabled, (message) => this._setStatus(message));
      this._setStatus(status);
    } catch (error) {
      console.error('Detailed tracking failed:', error);
      this._setStatus('Detailed tracking is unavailable, using body points only');
    }
    button.disabled = false;
    button.classList.toggle('active', this.poseTracker.detailed);
    button.setAttribute('aria-pressed', String(this.poseTracker.detailed));
  }

  /** How many points the tracker is following right now. */
  _pointCount(landmarks) {
    const { face, hands } = landmarks;
    return landmarks.length + (face?.length ?? 0) + (hands?.left?.length ?? 0) + (hands?.right?.length ?? 0);
  }

  _stopMediaStream() {
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) track.stop();
      this.mediaStream = null;
    }
    if (this.objectVideoUrl) {
      URL.revokeObjectURL(this.objectVideoUrl);
      this.objectVideoUrl = null;
    }
  }

  async _refreshCameraList(activeDeviceId = null) {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cameras = devices.filter((d) => d.kind === 'videoinput');

    this.dom.selectCamera.innerHTML = '';
    cameras.forEach((cam, idx) => {
      const opt = document.createElement('option');
      opt.value = cam.deviceId;
      opt.textContent = cam.label || `Camera ${idx + 1}`;
      if (activeDeviceId && cam.deviceId === activeDeviceId) opt.selected = true;
      this.dom.selectCamera.appendChild(opt);
    });
    this.dom.selectCamera.classList.toggle('hidden', cameras.length === 0);
    return cameras;
  }

  _pickLaptopCamera(cameras) {
    if (!cameras.length) return null;
    const isVirtual = (label = '') => /virtual|obs|snap|iriun|droidcam|epoccam|ndi/i.test(label);
    const isBuiltIn = (label = '') => /integrated|internal|built-in|laptop|webcam|hd camera|facetime|front/i.test(label);
    return (
      cameras.find((c) => isBuiltIn(c.label) && !isVirtual(c.label)) ||
      cameras.find((c) => !isVirtual(c.label)) ||
      cameras[0]
    );
  }

  async _startCamera(preferredDeviceId = null) {
    this._stopMediaStream();
    this.mode = 'camera';
    this.dom.btnModeCamera.classList.add('active');
    this.dom.btnModeDemo.classList.remove('active');
    this.dom.demoCanvas.classList.add('hidden');
    this.dom.video.classList.remove('hidden');
    this.dom.cameraPrompt.classList.add('hidden');

    if (!navigator.mediaDevices?.getUserMedia) {
      this._showCameraPrompt(
        'Camera Unavailable',
        'This browser environment cannot access a webcam directly. Launch the Studio Demo Actor to test live tracking and cloth crinkling.'
      );
      return;
    }

    const openStream = (deviceId) =>
      navigator.mediaDevices.getUserMedia({
        video: deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: 'user' },
        audio: false,
      });

    try {
      this._setStatus('Requesting laptop camera access…');
      let stream = await openStream(preferredDeviceId);
      let track = stream.getVideoTracks()[0];
      let activeId = track?.getSettings?.().deviceId || preferredDeviceId;

      const cameras = await this._refreshCameraList(activeId);
      // If no explicit device was requested and default picked a virtual cam, switch to the built-in laptop camera
      if (!preferredDeviceId && cameras.length > 1) {
        const preferred = this._pickLaptopCamera(cameras);
        if (preferred && preferred.deviceId !== activeId) {
          stream.getTracks().forEach((t) => t.stop());
          stream = await openStream(preferred.deviceId);
          track = stream.getVideoTracks()[0];
          activeId = preferred.deviceId;
          await this._refreshCameraList(activeId);
        }
      }

      this.selectedDeviceId = activeId || null;
      this.mediaStream = stream;
      this.dom.video.srcObject = stream;
      this.dom.video.loop = false;
      await this.dom.video.play();
      this.poseTracker.reset();
      this.sim.remeasure();
      const camLabel = track?.label ? ` (${track.label})` : '';
      this._setStatus(`Live camera active${camLabel} · Keep shoulders in view`);
    } catch (err) {
      console.warn('Camera error:', err);
      this._showCameraPrompt(
        'No Camera Detected or Permission Denied',
        'Enable webcam permission and click Retry, or switch to the Studio Demo Actor to preview cloth tracking and crinkling right away.'
      );
    }
  }

  _showCameraPrompt(title, desc) {
    this.dom.promptTitle.textContent = title;
    this.dom.promptDesc.textContent = desc;
    this.dom.cameraPrompt.classList.remove('hidden');
    this._setStatus('Waiting for camera or demo mode');
  }

  _startDemoMode() {
    this._stopMediaStream();
    this.mode = 'demo';
    this.dom.btnModeDemo.classList.add('active');
    this.dom.btnModeCamera.classList.remove('active');
    this.dom.cameraPrompt.classList.add('hidden');
    this.dom.video.classList.add('hidden');
    this.dom.demoCanvas.classList.remove('hidden');
    this.sim.remeasure();
    this._setStatus('Demo active');
  }

  async _startVideoFile(file) {
    this._stopMediaStream();
    this.mode = 'video';
    this.dom.btnModeCamera.classList.remove('active');
    this.dom.btnModeDemo.classList.remove('active');
    this.dom.cameraPrompt.classList.add('hidden');
    this.dom.demoCanvas.classList.add('hidden');
    this.dom.video.classList.remove('hidden');

    this.mirrored = false;
    this.dom.btnMirror.classList.remove('active');
    this.dom.video.classList.remove('mirrored');
    this.dom.demoCanvas.classList.remove('mirrored');

    this.objectVideoUrl = URL.createObjectURL(file);
    this.dom.video.srcObject = null;
    this.dom.video.src = this.objectVideoUrl;
    this.dom.video.loop = true;
    await this.dom.video.play();
    this.poseTracker.reset();
    this.sim.remeasure();
    this._setStatus(`Tracking video: ${file.name}`);
  }

  _renderCategories() {
    this.dom.categoryTabs.innerHTML = '';
    for (const cat of GARMENT_CATEGORIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cat-tab${cat.id === this.activeCategory ? ' active' : ''}`;
      btn.textContent = cat.label;
      btn.addEventListener('click', () => {
        this.activeCategory = cat.id;
        this._renderCategories();
        this._renderGallery();
      });
      this.dom.categoryTabs.appendChild(btn);
    }
  }

  _renderGallery() {
    this.dom.garmentGrid.innerHTML = '';
    const filtered =
      this.activeCategory === 'all'
        ? this.garments
        : this.garments.filter((g) => g.category === this.activeCategory);

    for (const garment of filtered) {
      const textures = getGarmentTextures(garment);
      const card = document.createElement('button');
      card.type = 'button';
      card.dataset.garmentId = garment.id;
      card.title = garment.subtitle;
      card.setAttribute('aria-pressed', String(garment.id === this.activeGarment.id));
      card.className = `garment-card${garment.id === this.activeGarment.id ? ' active' : ''}`;
      card.innerHTML = `
        <div class="thumb-wrap">
          <img src="${garment.portrait ?? textures.thumbnailUrl}" alt="" loading="lazy" />
        </div>
        <div class="card-meta">
          <span class="card-tag"></span>
          <span class="swatches">
            ${(garment.swatch || [])
              .map((c) => `<span class="swatch-dot" style="background:${c}"></span>`)
              .join('')}
          </span>
        </div>
        <div class="card-title"></div>
        <div class="card-sub"></div>
      `;
      card.querySelector('img').alt = garment.name;
      card.querySelector('.card-tag').textContent = garment.tag;
      card.querySelector('.card-title').textContent = garment.name;
      card.querySelector('.card-sub').textContent = garment.subtitle;
      card.addEventListener('click', () => this._selectGarment(garment, false));
      this.dom.garmentGrid.appendChild(card);
    }
  }

  _selectGarment(garment, snap = false) {
    this.activeGarment = garment;
    const textures = getGarmentTextures(garment);
    this.sim.setMesh(textures.mesh);
    this.renderer.applyGarment(garment, textures);
    this._wearRealGarment(garment);
    if (snap) {
      this.sim.initialized = false;
    }
    for (const card of this.dom.garmentGrid.children) {
      const active = card.dataset.garmentId === garment.id;
      card.classList.toggle('active', active);
      card.setAttribute('aria-pressed', String(active));
    }
  }

  /** Swaps in the ready-made 3D model. The generated garment stands in while it loads. */
  _wearRealGarment(garment) {
    const { silhouette } = garment;
    // Uploaded pictures keep their own shape.
    const file = garment.id.startsWith('custom-') ? null : REAL_GARMENTS[silhouette];
    const wear = (real) => {
      this.renderer.useRealGarment(real, garment);
      this.sizePanel.box.hidden = !real;
      if (!real) return;
      real.reset();
      this.sizePanel.attach(real, SIZE_NAMES[silhouette]);
      if (!garment.portrait) this._showPortrait(garment, this.renderer.portrait(real));
    };
    const loaded = this.realGarments.get(silhouette);
    if (!file || loaded instanceof RealGarment) {
      wear(file ? loaded : null);
      return;
    }
    wear(null);
    if (loaded) return;
    const loading = RealGarment.load(`/garments/${file}.garment`).then((real) => {
      real.kind = silhouette;
      this.realGarments.set(silhouette, real);
      if (this.activeGarment.silhouette === silhouette) this._wearRealGarment(this.activeGarment);
    }).catch((error) => {
      this.realGarments.delete(silhouette);
      console.error(`3D ${silhouette} failed to load:`, error);
    });
    this.realGarments.set(silhouette, loading);
  }

  _showPortrait(garment, url) {
    garment.portrait = url;
    const card = [...this.dom.garmentGrid.children].find((item) => item.dataset.garmentId === garment.id);
    if (card) card.querySelector('img').src = url;
  }

  /** Sends a typed or spoken request. Returns true when a garment was applied. */
  async _sendStylistMessage(description) {
    const prompt = description.trim();
    if (!prompt) return false;

    // A slower earlier reply must not replace the garment from a newer request.
    const request = ++this.stylistRequest;
    this._appendStylistMessage(prompt, 'user');
    this.dom.stylistInput.value = '';
    if (prompt.length > this.dom.stylistInput.maxLength) {
      this._appendStylistMessage('That request is too long. Please describe one garment in a short sentence.', 'assistant');
      return false;
    }
    let result;
    try {
      result = await createGarmentFromPrompt(prompt);
    } catch (error) {
      console.error('Garment prompt parsing failed:', error);
      this._appendStylistMessage('I could not reach the Python stylist service. Check that the server is running and try again.', 'assistant');
      return false;
    }
    if (request !== this.stylistRequest) return false;
    if (result.garment) {
      this.garments.unshift(result.garment);
      this.activeCategory = 'all';
      this._renderCategories();
      this._renderGallery();
      this._selectGarment(result.garment, false);
    }
    this._appendStylistMessage(result.reply, 'assistant');
    return Boolean(result.garment);
  }

  _appendStylistMessage(message, role) {
    const bubble = document.createElement('div');
    bubble.className = `chat-message ${role}`;
    bubble.textContent = message;
    this.dom.stylistMessages.appendChild(bubble);
    this.dom.stylistMessages.scrollTop = this.dom.stylistMessages.scrollHeight;
  }

  /**
   * Computes cover-fit aspect ratio matching how CSS object-fit: cover displays the source media.
   */
  _getMediaAspect() {
    return this.viewAspect;
  }

  /**
   * Maps normalized [0..1] media coordinates into viewport-cropped [0..1] coordinates
   * when CSS object-fit: cover crops the video/demo frame to fill the stage.
   */
  /** What takes the time, so that a slow computer can be told from a slow camera. */
  _slowParts(total) {
    const { elapsed, delegate, maskTime, maskDelegate, cameraRate } = this.poseTracker;
    const ms = (value, on) => `${Math.round(value ?? 0)} ms${on ? ` ${on}` : ''}`;
    const screen = total ? Math.round(this.fpsSamples.length / total) : 0;
    return ` · camera ${Math.round(cameraRate)} · screen ${screen} · body ${ms(elapsed, delegate)} · cut-out ${ms(maskTime, maskDelegate)}`;
  }

  /** How the picture fills the view: scale and offset for x and y. The longer side is cropped. */
  _cover(srcW, srcH) {
    const ratio = srcW / srcH / this.viewAspect;
    const scaleX = Math.max(1, ratio);
    const scaleY = Math.max(1, 1 / ratio);
    return [scaleX, scaleY, (1 - scaleX) * 0.5, (1 - scaleY) * 0.5];
  }

  _mapCoverLandmarks(landmarks, srcW, srcH) {
    if (!landmarks || !srcW || !srcH) return landmarks;
    if (Math.abs(srcW / srcH - this.viewAspect) < 0.01) return landmarks;
    const [scaleX, scaleY, offsetX, offsetY] = this._cover(srcW, srcH);

    const map = (points) => points && points.map((lm) => ({
      ...lm,
      x: lm.x * scaleX + offsetX,
      y: lm.y * scaleY + offsetY,
      z: lm.z,
    }));
    const mapped = map(landmarks);
    // Face and hand depth uses the same unit as x, so it needs the same crop.
    const detail = (points) => map(points)?.map((lm) => ({ ...lm, z: lm.z * scaleX })) ?? null;
    if (landmarks.face !== undefined) mapped.face = detail(landmarks.face);
    if (landmarks.hands) mapped.hands = { left: detail(landmarks.hands.left), right: detail(landmarks.hands.right) };
    return mapped;
  }

  _animate() {
    requestAnimationFrame(() => this._animate());

    if (this.scan.viewer.isOpen || this.scan.changingMode) {
      this.lastFrameTime = performance.now();
      return;
    }

    const now = performance.now();
    const elapsed = (now - this.lastFrameTime) / 1000;
    const dt = Math.min(elapsed, 0.05);
    this.lastFrameTime = now;

    // FPS measurement
    if (elapsed > 0) {
      this.fpsSamples.push(elapsed);
      if (this.fpsSamples.length > 30) this.fpsSamples.shift();
    }

    let rawLandmarks = null;
    let srcW = 1280;
    let srcH = 720;

    if (this.mode === 'demo') {
      rawLandmarks = this.demoActor.update(dt);
      // Blit demo actor canvas to visible canvas
      const dCanvas = this.dom.demoCanvas;
      if (dCanvas.width !== this.demoActor.canvas.width || dCanvas.height !== this.demoActor.canvas.height) {
        dCanvas.width = this.demoActor.canvas.width;
        dCanvas.height = this.demoActor.canvas.height;
      }
      dCanvas.getContext('2d').drawImage(this.demoActor.canvas, 0, 0);
      srcW = dCanvas.width;
      srcH = dCanvas.height;
    } else {
      const video = this.dom.video;
      if (video.readyState >= 2 && video.videoWidth > 0) {
        srcW = video.videoWidth;
        srcH = video.videoHeight;
        rawLandmarks = this.poseTracker.detect(video, now, this.scan.capturePending);
      }
    }

    // The tracked frame replaces the live video, so garment and body always show the same moment.
    const view = this.mode === 'camera' ? this.poseTracker.view ?? null : null;
    const sameView = Boolean(view) && view === this.shownView;
    // Between two pictures nothing may move, or the garment slides over a body that stands still.
    const stepTime = view ? Math.min(Math.max(view.at - (this.shownView?.at ?? view.at - 33), 8), 100) / 1000 : dt;
    this.shownView = view;
    if (view?.mask && rawLandmarks && view.mask !== this.measuredMask) {
      this.measuredMask = view.mask;
      this.silhouette.updateSleeve(view.mask.ends);
      this.silhouette.update(view.mask, view.mask.pose, view.image.width / view.image.height,
        // The size on screen, brought back to the size in the camera picture.
        this.sim.initialized ? this.sim.smoothedShoulderW / 2 / this._cover(view.image.width, view.image.height)[1] : null,
        this.renderer.real?.looseness());
    }

    if (rawLandmarks) {
      this.lastLandmarks = this._mapCoverLandmarks(rawLandmarks, srcW, srcH);
      this.lostTrackingFrames = 0;
    } else {
      this.lostTrackingFrames++;
      // Someone else may be next in front of the camera.
      if (this.lostTrackingFrames === 18) {
        this.sim.remeasure();
        this.silhouette.reset();
      }
    }

    const activeLandmarks = this.lostTrackingFrames < 18 ? this.lastLandmarks : null;
    const viewAspect = this._getMediaAspect();

    let rig = null;
    if (activeLandmarks) {
      this.renderer.setClothVisible(true);
      rig = this.renderer.real ? this._stepRealGarment(activeLandmarks, stepTime, viewAspect, sameView) : this.sim.step(activeLandmarks, this.activeGarment, {
        dt,
        aspect: viewAspect,
        mirrored: this.mirrored,
        userOptions: this.userOptions,
      });
      if (rig) this.renderer.updateBody(rig, activeLandmarks, this.mirrored);
      this.renderer.updateSkeleton(activeLandmarks, this.mirrored, rig || null);
    } else {
      this.renderer.setClothVisible(false);
    }

    const locked = Boolean(activeLandmarks);
    if (locked !== this.trackingLocked || now - this.lastTrackingUpdate >= 250) {
      this.trackingLocked = locked;
      this.lastTrackingUpdate = now;
      this.dom.trackingBadge.classList.toggle('locked', locked);
      const total = this.fpsSamples.reduce((sum, sample) => sum + sample, 0);
      // With a camera, only new tracked pictures count.
      const slow = view && this.poseTracker.shownAt.length === 20 && this.poseTracker.rate < 16;
      if (slow) {
        const { clientWidth, clientHeight } = this.dom.viewportFrame;
        this.renderer.drawLess(clientWidth, clientHeight);
      }
      const avgFps = view ? Math.round(this.poseTracker.rate) : total ? Math.round(this.fpsSamples.length / total) : 0;
      this.dom.trackingLabel.textContent = locked
        ? `Tracking ${this._pointCount(activeLandmarks)} points · ${avgFps} FPS${slow ? this._slowParts(total) : ''}`
        : this.mode === 'camera' ? 'Step into frame' : 'Loading pose…';
    }

    this.kinect.update(activeLandmarks, {
      dt,
      mirrored: this.mirrored,
      userOptions: this.userOptions,
      garmentName: this.activeGarment.name,
    });

    if (now - this.lastLightUpdate >= 250 && (this.mode === 'demo' || this.dom.video.readyState >= 2)) {
      this.lastLightUpdate = now;
      this.renderer.matchLighting(this.mode === 'demo' ? this.dom.demoCanvas : this.dom.video, this.mirrored);
    }
    // Drawing the same picture again would only slow the tracker down, which shares the graphics card.
    const { width, height } = this.renderer.renderer.domElement;
    const scene = `${width}x${height} ${this.mirrored} ${this.renderer.skeletonGroup.visible} ${locked}`;
    if (!sameView || scene !== this.shownScene || now - this.lastRender > 250) {
      this.shownScene = scene;
      this.lastRender = now;
      this.renderer.render(view && {
        view, cover: this._cover(view.image.width, view.image.height), mirrored: this.mirrored,
      });
    }
    if (this.scan.active) {
      this.scan.update({
        source: this.mode === 'demo' ? this.dom.demoCanvas : this.dom.video,
        aspect: viewAspect,
        rig: rawLandmarks ? rig : null,
        landmarks: rawLandmarks ? activeLandmarks : null,
        mask: this.poseTracker.scanMask,
      });
    }
  }

  /** Moves the ready-made garment with the person. */
  _stepRealGarment(landmarks, dt, aspect, still) {
    const { sim } = this;
    landmarks = settleDepth(landmarks, aspect, sim.locked ? sim.smoothedShoulderW : null);
    const rig = ClothSimulation.extractBodyRig(landmarks, aspect, this.mirrored, sim.refState);
    if (!rig) return null;
    if (still && sim.initialized && this.renderer.real.group.visible) return rig;
    sim.measure(rig, dt);
    sim.bodyDepth = sim.smoothedShoulderW * 0.57;
    // A new person or a flipped image starts from a fresh shape.
    if (!sim.initialized) this.renderer.real.reset();
    sim.initialized = true;
    this.renderer.real.update(rig, landmarks, {
      shoulder: sim.smoothedShoulderW, torso: sim.smoothedTorsoH, arm: sim.smoothedArm,
    }, {
      dt, aspect, mirrored: this.mirrored, options: this.userOptions,
      masked: Boolean(this.mode === 'camera' && this.poseTracker.view?.mask), girth: this.silhouette.girth, ownSleeve: this.silhouette.sleeve,
      // From picture heights to the size on screen.
      offset: this.poseTracker.view ? this.silhouette.offset * 2 * this._cover(this.poseTracker.view.image.width, this.poseTracker.view.image.height)[1] * (this.mirrored ? -1 : 1) : 0,
    });
    return rig;
  }

  _captureSnapshot() {
    const out = document.createElement('canvas');
    const w = this.dom.clothCanvas.width || 1280;
    const h = this.dom.clothCanvas.height || 720;
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');

    const source = this.mode === 'demo' ? this.dom.demoCanvas : this.dom.video;
    const sw = source.videoWidth || source.width || w;
    const sh = source.videoHeight || source.height || h;

    // Cover-crop draw matching the viewport
    const srcAspect = sw / sh;
    const dstAspect = w / h;
    let sx = 0,
      sy = 0,
      cropW = sw,
      cropH = sh;
    if (srcAspect > dstAspect) {
      cropW = sh * dstAspect;
      sx = (sw - cropW) * 0.5;
    } else {
      cropH = sw / dstAspect;
      sy = (sh - cropH) * 0.5;
    }

    ctx.save();
    if (this.mirrored) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(source, sx, sy, cropW, cropH, 0, 0, w, h);
    ctx.restore();

    // Composite WebGL cloth layer
    ctx.drawImage(this.dom.clothCanvas, 0, 0, w, h);

    const link = document.createElement('a');
    link.download = `atelier-tryon-${this.activeGarment.id}.png`;
    link.href = out.toDataURL('image/png');
    link.click();
  }
}

initRustPhysics().then(() => {
  const app = new VirtualTryOnApp();
  return app.start();
}).catch((error) => {
  console.error(error);
  document.getElementById('status-text').textContent = error.message;
});
