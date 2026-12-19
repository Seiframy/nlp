/**
 * Kinect-style Hands-Free Fitting Mode Controller & AR HUD Overlay.
 *
 * Supports:
 * 1. Mid-air Hand Cursors (tracked from smoothed pose wrist/index landmarks).
 * 2. Dwell-to-activate floating AR tiles (Fit -/+, Length -/+, Crinkle -/+, Prev/Next Garment, Reset).
 * 3. Two-Hand Stretch Fit gesture: raise both hands above shoulder height (or dwell "2-Hand Stretch")
 *    and spread/move hands horizontally & vertically to resize garment width & torso length live.
 */

const DWELL_TIME_SEC = 0.65;
const REPEAT_COOLDOWN_SEC = 0.5;
const HANDS_UP_TRIGGER_SEC = 0.75;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export class KinectFittingController {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.callbacks = callbacks;

    this.enabled = false;
    this.stretchActive = false;
    this.stretchBase = null;
    this.handsUpTimer = 0;
    this.stretchReleaseTimer = 0;

    this.hoverState = new Map(); // tileId -> { elapsed, cooldown }
    this.toastText = '';
    this.toastTimer = 0;

    this.hands = { left: null, right: null };
    this.tiles = [];
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    this.canvas.classList.toggle('hidden', !enabled);
    if (!enabled) {
      this.stretchActive = false;
      this.stretchBase = null;
      this.handsUpTimer = 0;
      this.hoverState.clear();
    } else {
      this._showToast('Fitting Mode ON · Hover tiles or raise both hands to stretch fit', 2.6);
    }
  }

  resize(width, height) {
    if (width <= 0 || height <= 0) return;
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.viewW = width;
    this.viewH = height;
    this._layoutTiles();
  }

  _layoutTiles() {
    const w = this.viewW || 800;
    const h = this.viewH || 600;
    const tileW = clamp(w * 0.145, 94, 136);
    const tileH = clamp(h * 0.088, 52, 68);
    const padX = 18;
    const startY = clamp(h * 0.16, 76, 130);
    const gapY = 12;

    const leftX = padX;
    const rightX = w - padX - tileW;

    this.tiles = [
      // Left column: Fit, Length, Crinkle adjustments
      { id: 'fit-minus', x: leftX, y: startY, w: tileW, h: tileH, label: 'FIT −', group: 'fit', repeatable: true },
      { id: 'fit-plus', x: leftX, y: startY + (tileH + gapY) * 1, w: tileW, h: tileH, label: 'FIT +', group: 'fit', repeatable: true },
      { id: 'len-minus', x: leftX, y: startY + (tileH + gapY) * 2.2, w: tileW, h: tileH, label: 'LENGTH −', group: 'len', repeatable: true },
      { id: 'len-plus', x: leftX, y: startY + (tileH + gapY) * 3.2, w: tileW, h: tileH, label: 'LENGTH +', group: 'len', repeatable: true },
      { id: 'fold-minus', x: leftX, y: startY + (tileH + gapY) * 4.4, w: tileW, h: tileH, label: 'CRINKLE −', group: 'fold', repeatable: true },
      { id: 'fold-plus', x: leftX, y: startY + (tileH + gapY) * 5.4, w: tileW, h: tileH, label: 'CRINKLE +', group: 'fold', repeatable: true },

      // Right column: Gallery navigation & Two-Hand Stretch mode
      { id: 'prev-garment', x: rightX, y: startY, w: tileW, h: tileH, label: '◀ PREV', group: 'nav', repeatable: true },
      { id: 'next-garment', x: rightX, y: startY + (tileH + gapY) * 1, w: tileW, h: tileH, label: 'NEXT ▶', group: 'nav', repeatable: true },
      { id: 'toggle-stretch', x: rightX, y: startY + (tileH + gapY) * 2.4, w: tileW, h: tileH * 1.15, label: '2-HAND\nSTRETCH', group: 'stretch', repeatable: false },
      { id: 'reset-fit', x: rightX, y: startY + (tileH + gapY) * 3.8, w: tileW, h: tileH, label: 'RESET FIT', group: 'reset', repeatable: false },
    ];
  }

  _showToast(text, duration = 1.8) {
    this.toastText = text;
    this.toastTimer = duration;
  }

  _extractHandPoint(landmarks, wristIdx, indexIdx, mirrored) {
    const wLm = landmarks[wristIdx];
    const iLm = landmarks[indexIdx];
    if (!wLm || (wLm.visibility ?? 1) < 0.25) return null;

    let nx = wLm.x;
    let ny = wLm.y;
    if (iLm && (iLm.visibility ?? 0) > 0.35) {
      nx = wLm.x * 0.6 + iLm.x * 0.4;
      ny = wLm.y * 0.6 + iLm.y * 0.4;
    }

    const screenX = mirrored ? 1 - nx : nx;
    const screenY = ny;
    return {
      nx: clamp(screenX, 0.02, 0.98),
      ny: clamp(screenY, 0.02, 0.98),
      px: clamp(screenX, 0.02, 0.98) * (this.viewW || 800),
      py: clamp(screenY, 0.02, 0.98) * (this.viewH || 600),
    };
  }

  /**
   * Updates hand tracking, dwell triggers, two-hand stretch gestures, and renders the HUD.
   */
  update(landmarks, { dt = 1 / 60, mirrored = true, userOptions, garmentName = '' } = {}) {
    if (!this.enabled) return;

    if (!this.viewW || !this.viewH) {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) this.resize(rect.width, rect.height);
    }

    if (this.toastTimer > 0) this.toastTimer = Math.max(0, this.toastTimer - dt);

    if (landmarks && landmarks.length >= 25) {
      this.hands.left = this._extractHandPoint(landmarks, 15, 19, mirrored);
      this.hands.right = this._extractHandPoint(landmarks, 16, 20, mirrored);
      this._updateStretchGesture(landmarks, dt, userOptions);
      if (!this.stretchActive) {
        this._updateTileDwells(dt);
      }
    } else {
      this.hands.left = null;
      this.hands.right = null;
      this.hoverState.clear();
      this.handsUpTimer = 0;
    }

    this._renderHUD(userOptions, garmentName);
  }

  _updateStretchGesture(landmarks, dt, userOptions) {
    const hL = this.hands.left;
    const hR = this.hands.right;
    const shL = landmarks[11];
    const shR = landmarks[12];
    const hipL = landmarks[23];
    const hipR = landmarks[24];

    if (!hL || !hR || !shL || !shR) {
      this.handsUpTimer = 0;
      if (this.stretchActive) {
        this.stretchReleaseTimer += dt;
        if (this.stretchReleaseTimer > 0.7) {
          this.stretchActive = false;
          this.stretchBase = null;
          this._showToast('Fit Locked', 1.4);
        }
      }
      return;
    }

    const shoulderY = (shL.y + shR.y) * 0.5;
    const hipY = hipL && hipR ? (hipL.y + hipR.y) * 0.5 : shoulderY + 0.35;

    // Auto-engage 2-Hand Stretch when both hands stay raised near/above shoulder line
    const bothRaised = hL.ny < shoulderY + 0.04 && hR.ny < shoulderY + 0.04;
    const handsDropped = hL.ny > hipY - 0.03 || hR.ny > hipY - 0.03;

    if (!this.stretchActive) {
      if (bothRaised) {
        this.handsUpTimer += dt;
        if (this.handsUpTimer >= HANDS_UP_TRIGGER_SEC) {
          this.activateStretch(userOptions);
          this.handsUpTimer = 0;
        }
      } else {
        this.handsUpTimer = Math.max(0, this.handsUpTimer - dt * 1.5);
      }
      return;
    }

    // Active 2-hand stretch adjustment
    if (handsDropped) {
      this.stretchReleaseTimer += dt;
      if (this.stretchReleaseTimer > 0.55) {
        this.stretchActive = false;
        this.stretchBase = null;
        this.stretchReleaseTimer = 0;
        this._showToast('Fit Locked!', 1.5);
        return;
      }
    } else {
      this.stretchReleaseTimer = 0;
    }

    if (!this.stretchBase) {
      this.stretchBase = {
        span: Math.max(Math.abs(hR.nx - hL.nx), 0.14),
        midY: (hL.ny + hR.ny) * 0.5,
        sizeScale: userOptions.sizeScale,
        lengthScale: userOptions.lengthScale,
      };
    }

    const curSpan = Math.max(Math.abs(hR.nx - hL.nx), 0.08);
    const curMidY = (hL.ny + hR.ny) * 0.5;

    const spanDelta = (curSpan - this.stretchBase.span) * 1.45;
    const heightDelta = (curMidY - this.stretchBase.midY) * 1.35;

    const nextSize = clamp(this.stretchBase.sizeScale + spanDelta, 0.82, 1.25);
    const nextLength = clamp(this.stretchBase.lengthScale + heightDelta, 0.82, 1.25);

    this.callbacks.onAdjustOptions?.({
      sizeScale: Math.round(nextSize * 100) / 100,
      lengthScale: Math.round(nextLength * 100) / 100,
    });
  }

  activateStretch(userOptions) {
    this.stretchActive = true;
    this.stretchReleaseTimer = 0;
    const hL = this.hands.left;
    const hR = this.hands.right;
    this.stretchBase =
      hL && hR
        ? {
            span: Math.max(Math.abs(hR.nx - hL.nx), 0.14),
            midY: (hL.ny + hR.ny) * 0.5,
            sizeScale: userOptions.sizeScale,
            lengthScale: userOptions.lengthScale,
          }
        : null;
    this._showToast('2-Hand Stretch Active · Move hands apart/down, drop arms to lock', 2.4);
  }

  _updateTileDwells(dt) {
    const activeHands = [this.hands.left, this.hands.right].filter(Boolean);

    for (const tile of this.tiles) {
      const isHovered = activeHands.some(
        (h) => h.px >= tile.x && h.px <= tile.x + tile.w && h.py >= tile.y && h.py <= tile.y + tile.h
      );

      let state = this.hoverState.get(tile.id);
      if (!state) {
        state = { elapsed: 0, cooldown: 0 };
        this.hoverState.set(tile.id, state);
      }

      if (state.cooldown > 0) {
        state.cooldown = Math.max(0, state.cooldown - dt);
      }

      if (isHovered) {
        if (state.cooldown <= 0) {
          state.elapsed += dt;
          if (state.elapsed >= DWELL_TIME_SEC) {
            this.triggerTile(tile.id);
            state.elapsed = tile.repeatable ? DWELL_TIME_SEC * 0.35 : 0;
            state.cooldown = tile.repeatable ? REPEAT_COOLDOWN_SEC : 1.0;
          }
        }
      } else {
        state.elapsed = Math.max(0, state.elapsed - dt * 2.0);
      }
    }
  }

  /**
   * Executes a Kinect tile action (also callable via mouse click).
   */
  triggerTile(tileId) {
    const cur = this.callbacks.getOptions?.() ?? {
      sizeScale: 1.0,
      lengthScale: 1.0,
      crinkleIntensity: 1.0,
    };

    switch (tileId) {
      case 'fit-minus':
        this.callbacks.onAdjustOptions?.({ sizeScale: clamp(+(cur.sizeScale - 0.04).toFixed(2), 0.82, 1.25) });
        this._showToast(`Garment Fit · ${clamp(cur.sizeScale - 0.04, 0.82, 1.25).toFixed(2)}×`, 1.0);
        break;
      case 'fit-plus':
        this.callbacks.onAdjustOptions?.({ sizeScale: clamp(+(cur.sizeScale + 0.04).toFixed(2), 0.82, 1.25) });
        this._showToast(`Garment Fit · ${clamp(cur.sizeScale + 0.04, 0.82, 1.25).toFixed(2)}×`, 1.0);
        break;
      case 'len-minus':
        this.callbacks.onAdjustOptions?.({ lengthScale: clamp(+(cur.lengthScale - 0.04).toFixed(2), 0.82, 1.25) });
        this._showToast(`Torso Length · ${clamp(cur.lengthScale - 0.04, 0.82, 1.25).toFixed(2)}×`, 1.0);
        break;
      case 'len-plus':
        this.callbacks.onAdjustOptions?.({ lengthScale: clamp(+(cur.lengthScale + 0.04).toFixed(2), 0.82, 1.25) });
        this._showToast(`Torso Length · ${clamp(cur.lengthScale + 0.04, 0.82, 1.25).toFixed(2)}×`, 1.0);
        break;
      case 'fold-minus':
        this.callbacks.onAdjustOptions?.({ crinkleIntensity: clamp(+(cur.crinkleIntensity - 0.15).toFixed(2), 0.0, 1.8) });
        this._showToast(`Crinkle Depth · ${clamp(cur.crinkleIntensity - 0.15, 0.0, 1.8).toFixed(2)}×`, 1.0);
        break;
      case 'fold-plus':
        this.callbacks.onAdjustOptions?.({ crinkleIntensity: clamp(+(cur.crinkleIntensity + 0.15).toFixed(2), 0.0, 1.8) });
        this._showToast(`Crinkle Depth · ${clamp(cur.crinkleIntensity + 0.15, 0.0, 1.8).toFixed(2)}×`, 1.0);
        break;
      case 'prev-garment':
        this.callbacks.onStepGarment?.(-1);
        this._showToast('Previous Garment', 1.1);
        break;
      case 'next-garment':
        this.callbacks.onStepGarment?.(1);
        this._showToast('Next Garment', 1.1);
        break;
      case 'toggle-stretch':
        if (this.stretchActive) {
          this.stretchActive = false;
          this.stretchBase = null;
          this._showToast('Fit Locked', 1.4);
        } else {
          this.activateStretch(cur);
        }
        break;
      case 'reset-fit':
        this.stretchActive = false;
        this.stretchBase = null;
        this.callbacks.onResetOptions?.();
        this._showToast('Fit Reset to 1.00×', 1.4);
        break;
      default:
        break;
    }
  }

  /**
   * Handles pointer clicks on Kinect HUD tiles so users can also tap any tile directly.
   */
  handlePointerClick(clientX, clientY) {
    if (!this.enabled) return false;
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    for (const tile of this.tiles) {
      if (px >= tile.x && px <= tile.x + tile.w && py >= tile.y && py <= tile.y + tile.h) {
        this.triggerTile(tile.id);
        return true;
      }
    }
    return false;
  }

  _renderHUD(userOptions, garmentName) {
    const { ctx } = this;
    const w = this.viewW || 800;
    const h = this.viewH || 600;
    ctx.clearRect(0, 0, w, h);

    // Top Kinect status banner
    ctx.save();
    const bannerW = Math.min(w - 40, 440);
    const bannerX = (w - bannerW) * 0.5;
    ctx.fillStyle = 'rgba(12, 16, 26, 0.72)';
    ctx.strokeStyle = this.stretchActive ? 'rgba(52, 211, 153, 0.8)' : 'rgba(96, 165, 250, 0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bannerX, 16, bannerW, 44, 22);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const bannerLabel = this.stretchActive
      ? `2-HAND STRETCH · Fit ${userOptions.sizeScale.toFixed(2)}× · Len ${userOptions.lengthScale.toFixed(2)}×`
      : `KINECT FITTING MODE · ${garmentName || 'Active Garment'}`;
    ctx.fillText(bannerLabel, w * 0.5, 38);
    ctx.restore();

    // Draw Kinect dwell tiles
    for (const tile of this.tiles) {
      const state = this.hoverState.get(tile.id);
      const progress = state ? clamp(state.elapsed / DWELL_TIME_SEC, 0, 1) : 0;
      const isStretchTile = tile.id === 'toggle-stretch' && this.stretchActive;

      ctx.save();
      ctx.fillStyle = isStretchTile
        ? 'rgba(16, 185, 129, 0.28)'
        : progress > 0.02
          ? 'rgba(59, 130, 246, 0.28)'
          : 'rgba(15, 20, 32, 0.66)';
      ctx.strokeStyle = isStretchTile
        ? '#34d399'
        : progress > 0.02
          ? '#60a5fa'
          : 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = progress > 0.02 || isStretchTile ? 2 : 1;
      ctx.beginPath();
      ctx.roundRect(tile.x, tile.y, tile.w, tile.h, 14);
      ctx.fill();
      ctx.stroke();

      // Dwell progress bar along bottom edge of tile
      if (progress > 0.02) {
        ctx.fillStyle = '#60a5fa';
        ctx.beginPath();
        ctx.roundRect(tile.x + 4, tile.y + tile.h - 6, (tile.w - 8) * progress, 3.5, 2);
        ctx.fill();
      }

      // Live value indicator inside tile groups
      const lines = tile.label.split('\n');
      ctx.fillStyle = '#f1f5f9';
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (lines.length === 1) {
        ctx.fillText(lines[0], tile.x + tile.w * 0.5, tile.y + tile.h * 0.5);
      } else {
        ctx.fillText(lines[0], tile.x + tile.w * 0.5, tile.y + tile.h * 0.36);
        ctx.fillText(lines[1], tile.x + tile.w * 0.5, tile.y + tile.h * 0.66);
      }
      ctx.restore();
    }

    // Two-hand stretch caliper ruler between left & right hands
    if (this.stretchActive && this.hands.left && this.hands.right) {
      const l = this.hands.left;
      const r = this.hands.right;
      ctx.save();
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(l.px, l.py);
      ctx.lineTo(r.px, r.py);
      ctx.stroke();
      ctx.setLineDash([]);

      const mx = (l.px + r.px) * 0.5;
      const my = (l.py + r.py) * 0.5 - 18;
      ctx.fillStyle = 'rgba(12, 16, 26, 0.85)';
      ctx.beginPath();
      ctx.roundRect(mx - 88, my - 15, 176, 30, 15);
      ctx.fill();
      ctx.fillStyle = '#6ee7b7';
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `W ${userOptions.sizeScale.toFixed(2)}× · L ${userOptions.lengthScale.toFixed(2)}×`,
        mx,
        my
      );
      ctx.restore();
    }

    // Hands-up auto-trigger charge indicator
    if (!this.stretchActive && this.handsUpTimer > 0.06 && this.hands.left && this.hands.right) {
      const frac = clamp(this.handsUpTimer / HANDS_UP_TRIGGER_SEC, 0, 1);
      const mx = (this.hands.left.px + this.hands.right.px) * 0.5;
      const my = Math.min(this.hands.left.py, this.hands.right.py) - 24;
      ctx.save();
      ctx.fillStyle = 'rgba(15, 20, 32, 0.8)';
      ctx.beginPath();
      ctx.roundRect(mx - 84, my - 14, 168, 28, 14);
      ctx.fill();
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.roundRect(mx - 80, my + 8, 160 * frac, 3, 2);
      ctx.fill();
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Hold to Stretch Fit…', mx, my - 2);
      ctx.restore();
    }

    // Draw glowing Kinect Hand Cursors
    this._drawHandCursor(this.hands.left, 'L', '#38bdf8');
    this._drawHandCursor(this.hands.right, 'R', '#f472b6');

    // Bottom toast feedback pill
    if (this.toastTimer > 0 && this.toastText) {
      ctx.save();
      ctx.globalAlpha = clamp(this.toastTimer * 1.5, 0, 1);
      const tw = Math.min(w - 40, ctx.measureText(this.toastText).width + 44);
      ctx.fillStyle = 'rgba(15, 20, 32, 0.86)';
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect((w - tw) * 0.5, h - 68, tw, 36, 18);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 12.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.toastText, w * 0.5, h - 50);
      ctx.restore();
    }
  }

  _drawHandCursor(hand, label, color) {
    if (!hand) return;
    const { ctx } = this;
    ctx.save();
    ctx.fillStyle = 'rgba(12, 16, 26, 0.55)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(hand.px, hand.py, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, hand.px, hand.py + 0.5);
    ctx.restore();
  }
}
