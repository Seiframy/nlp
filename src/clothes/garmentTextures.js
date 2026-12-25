import * as THREE from 'three';
import { getFabricNormalMap } from './fabricNormals.js';
import { buildGarmentMesh } from './garmentMesh.js';
import { getGarmentPattern } from './garmentPattern.js';

const PANEL_SIZE = 1024;
const ATLAS_W = PANEL_SIZE * 2; // Left half [0..0.5] = Front, Right half [0.5..1.0] = Back
const ATLAS_H = PANEL_SIZE;
const textureCache = new Map();

function hash2d(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Draws the garment silhouette path onto a 1024x1024 panel context.
 * @param {boolean} isBack - Back panel uses a higher rear neckline while matching outer silhouette.
 */
function traceGarmentSilhouette(ctx, silhouette, W = PANEL_SIZE, H = PANEL_SIZE, isBack = false) {
  const pattern = getGarmentPattern(silhouette, isBack);
  const { isLongSleeve, isSleeveless } = pattern;
  const cx = W * 0.5;
  const shL = W * pattern.shL;
  const shR = W - shL;
  const topY = H * pattern.topY;
  const pitY = H * pattern.pitY;
  const waistY = H * pattern.waistY;
  const hemY = H * pattern.hemY;
  const sleeveEndX_L = W * pattern.sleeveEndL;
  const sleeveEndX_R = W - sleeveEndX_L;
  const sleeveTopY = H * pattern.sleeveTopY;
  const sleeveBotY = H * pattern.sleeveBotY;
  const neckW = W * pattern.neckW;
  const neckDip = H * pattern.neckDip;
  const waistL = W * pattern.waistL;
  const waistR = W - waistL;
  const hemL = W * pattern.hemL;
  const hemR = W - hemL;

  ctx.beginPath();
  ctx.moveTo(cx - neckW, topY);

  if (!isBack && (silhouette === 'blouse' || silhouette === 'blazer' || silhouette === 'vest')) {
    ctx.lineTo(cx, neckDip);
    ctx.lineTo(cx + neckW, topY);
  } else {
    ctx.quadraticCurveTo(cx, neckDip, cx + neckW, topY);
  }

  ctx.lineTo(shR, topY + H * 0.025);

  if (isSleeveless) {
    ctx.quadraticCurveTo(shR + W * 0.022, (topY + pitY) * 0.5, shR - W * 0.01, pitY);
  } else {
    ctx.quadraticCurveTo((shR + sleeveEndX_R) * 0.52, topY + H * 0.055, sleeveEndX_R, sleeveTopY);
    ctx.lineTo(sleeveEndX_R - W * 0.015, sleeveBotY);
    ctx.quadraticCurveTo(shR + W * 0.04, pitY + H * 0.01, shR - W * 0.01, pitY);
  }

  ctx.quadraticCurveTo(shR - W * 0.01, (pitY + waistY) * 0.5, waistR, waistY);
  if (silhouette === 'dress') {
    ctx.bezierCurveTo(waistR + W * 0.06, waistY + H * 0.13, hemR - W * 0.02, hemY - H * 0.1, hemR, hemY);
    ctx.quadraticCurveTo(cx, hemY + H * 0.022, hemL, hemY);
    ctx.bezierCurveTo(hemL + W * 0.02, hemY - H * 0.1, waistL - W * 0.06, waistY + H * 0.13, waistL, waistY);
  } else {
    ctx.lineTo(hemR, hemY);
    ctx.quadraticCurveTo(cx, hemY + H * 0.012, hemL, hemY);
    ctx.lineTo(waistL, waistY);
  }

  ctx.quadraticCurveTo(shL + W * 0.01, (pitY + waistY) * 0.5, shL + W * 0.01, pitY);

  if (isSleeveless) {
    ctx.quadraticCurveTo(shL - W * 0.022, (topY + pitY) * 0.5, shL, topY + H * 0.025);
  } else {
    ctx.quadraticCurveTo(shL - W * 0.04, pitY + H * 0.01, sleeveEndX_L + W * 0.015, sleeveBotY);
    ctx.lineTo(sleeveEndX_L, sleeveTopY);
    ctx.quadraticCurveTo((shL + sleeveEndX_L) * 0.52, topY + H * 0.055, shL, topY + H * 0.025);
  }

  ctx.closePath();

  return {
    cx,
    shL,
    shR,
    topY,
    pitY,
    waistY,
    hemY,
    neckW,
    neckDip,
    sleeveEndX_L,
    sleeveEndX_R,
    sleeveTopY,
    sleeveBotY,
    waistL,
    waistR,
    hemL,
    hemR,
    isLongSleeve,
    isSleeveless,
  };
}

function createWeavePattern(materialType, baseColor, secondaryColor, patternType = null, patternColor = secondaryColor) {
  const tile = document.createElement('canvas');
  tile.width = 64;
  tile.height = 64;
  const tctx = tile.getContext('2d');

  tctx.fillStyle = baseColor;
  tctx.fillRect(0, 0, 64, 64);

  if (patternType === 'stripes') {
    tctx.fillStyle = patternColor;
    tctx.fillRect(0, 0, 8, 64);
    tctx.fillRect(32, 0, 8, 64);
  } else if (patternType === 'dots') {
    tctx.fillStyle = patternColor;
    for (let y = 8; y < 64; y += 16) {
      for (let x = 8; x < 64; x += 16) {
        tctx.beginPath();
        tctx.arc(x, y, 3.5, 0, Math.PI * 2);
        tctx.fill();
      }
    }
  } else if (patternType === 'checks') {
    tctx.fillStyle = patternColor;
    for (let y = 0; y < 64; y += 32) {
      for (let x = 0; x < 64; x += 32) {
        tctx.fillRect(x, y, 16, 16);
        tctx.fillRect(x + 16, y + 16, 16, 16);
      }
    }
  } else if (materialType === 'denim') {
    tctx.strokeStyle = 'rgba(255,255,255,0.065)';
    tctx.lineWidth = 1.5;
    for (let i = -64; i < 128; i += 4) {
      tctx.beginPath();
      tctx.moveTo(i, 0);
      tctx.lineTo(i + 64, 64);
      tctx.stroke();
    }
    tctx.strokeStyle = 'rgba(0,0,0,0.12)';
    for (let i = -64; i < 128; i += 6) {
      tctx.beginPath();
      tctx.moveTo(i + 2, 0);
      tctx.lineTo(i + 66, 64);
      tctx.stroke();
    }
  } else if (materialType === 'fleece' || materialType === 'wool') {
    for (let y = 0; y < 64; y += 2) {
      for (let x = 0; x < 64; x += 2) {
        const v = hash2d(x, y);
        tctx.fillStyle = v > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.055)';
        tctx.fillRect(x, y, 2, 2);
      }
    }
  } else if (materialType === 'ripstop') {
    tctx.strokeStyle = 'rgba(255,255,255,0.055)';
    tctx.lineWidth = 1;
    for (let i = 0; i < 64; i += 8) {
      tctx.beginPath();
      tctx.moveTo(i, 0);
      tctx.lineTo(i, 64);
      tctx.moveTo(0, i);
      tctx.lineTo(64, i);
      tctx.stroke();
    }
  } else if (materialType === 'silk') {
    const grad = tctx.createLinearGradient(0, 0, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,0.06)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0.02)');
    grad.addColorStop(1, 'rgba(255,255,255,0.06)');
    tctx.fillStyle = grad;
    tctx.fillRect(0, 0, 64, 64);
  } else {
    void secondaryColor;
    for (let y = 0; y < 64; y += 3) {
      tctx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.025)';
      tctx.fillRect(0, y, 64, 1);
    }
  }

  return tile;
}

function drawFrontDetails(ctx, garment, geo, W = PANEL_SIZE, H = PANEL_SIZE) {
  const { palette, silhouette } = garment;
  const { cx, shL, shR, topY, pitY, waistY, hemY, neckW, neckDip, waistL, waistR, hemL, hemR } = geo;

  ctx.strokeStyle = palette.stitch;
  ctx.lineWidth = 3;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(shL, topY + H * 0.025);
  ctx.quadraticCurveTo(shL + 26, (topY + pitY) * 0.55, shL + 10, pitY);
  ctx.moveTo(shR, topY + H * 0.025);
  ctx.quadraticCurveTo(shR - 26, (topY + pitY) * 0.55, shR - 10, pitY);
  ctx.stroke();
  ctx.setLineDash([]);

  if (silhouette === 'tshirt') {
    ctx.strokeStyle = palette.trim;
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(cx - neckW, topY);
    ctx.quadraticCurveTo(cx, neckDip + 8, cx + neckW, topY);
    ctx.stroke();

    ctx.save();
    ctx.translate(cx, H * 0.36);
    ctx.fillStyle = palette.secondary;
    ctx.beginPath();
    ctx.roundRect(-115, -75, 230, 150, 14);
    ctx.fill();

    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(0, -14, 42, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = palette.base;
    ctx.lineWidth = 4;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(-78, 42 + i * 9);
      ctx.bezierCurveTo(-30, 26 + i * 9, 30, 56 + i * 9, 78, 42 + i * 9);
      ctx.stroke();
    }

    ctx.fillStyle = palette.base;
    ctx.font = '700 18px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ATELIER // STUDIO 01', 0, -48);
    ctx.restore();

    ctx.strokeStyle = palette.stitch;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 4]);
    ctx.beginPath();
    ctx.moveTo(hemL, hemY - 20);
    ctx.quadraticCurveTo(cx, hemY - 5, hemR, hemY - 20);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (silhouette === 'hoodie') {
    ctx.fillStyle = palette.secondary;
    ctx.beginPath();
    ctx.ellipse(cx, topY + 30, neckW + 20, 40, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = palette.trim;
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.moveTo(cx - neckW - 8, topY + 4);
    ctx.quadraticCurveTo(cx, neckDip + 18, cx + neckW + 8, topY + 4);
    ctx.stroke();

    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 28, neckDip + 10);
    ctx.quadraticCurveTo(cx - 32, neckDip + 90, cx - 24, neckDip + 145);
    ctx.moveTo(cx + 28, neckDip + 10);
    ctx.quadraticCurveTo(cx + 34, neckDip + 90, cx + 26, neckDip + 150);
    ctx.stroke();

    ctx.fillStyle = '#c8cfd9';
    ctx.fillRect(cx - 28, neckDip + 143, 8, 16);
    ctx.fillRect(cx + 22, neckDip + 148, 8, 16);

    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.strokeStyle = palette.stitch;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - 108, H * 0.56);
    ctx.lineTo(cx + 108, H * 0.56);
    ctx.lineTo(cx + 135, H * 0.65);
    ctx.lineTo(cx + 122, H * 0.73);
    ctx.lineTo(cx - 122, H * 0.73);
    ctx.lineTo(cx - 135, H * 0.65);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = palette.secondary;
    ctx.fillRect(hemL - 10, hemY - 52, hemR - hemL + 20, 68);
  } else if (silhouette === 'jacket') {
    const wash = ctx.createRadialGradient(cx, H * 0.36, 20, cx, H * 0.38, 220);
    wash.addColorStop(0, 'rgba(140, 178, 224, 0.25)');
    wash.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = palette.secondary;
    ctx.fillRect(cx - 18, neckDip - 10, 36, hemY - neckDip + 10);
    ctx.strokeStyle = palette.stitch;
    ctx.lineWidth = 3;
    ctx.setLineDash([9, 5]);
    ctx.strokeRect(cx - 16, neckDip - 10, 32, hemY - neckDip + 10);

    ctx.beginPath();
    ctx.moveTo(cx - 88, topY + 40);
    ctx.lineTo(cx - 72, hemY);
    ctx.moveTo(cx + 88, topY + 40);
    ctx.lineTo(cx + 72, hemY);
    ctx.stroke();
    ctx.setLineDash([]);

    for (const side of [-1, 1]) {
      ctx.fillStyle = palette.trim;
      ctx.strokeStyle = palette.stitch;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx + side * neckW, topY);
      ctx.lineTo(cx + side * 14, neckDip + 20);
      ctx.lineTo(cx + side * 72, neckDip + 58);
      ctx.lineTo(cx + side * (neckW + 22), topY + 28);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const px = cx + side * 105 - 42;
      const py = H * 0.28;
      ctx.fillStyle = palette.base;
      ctx.fillRect(px, py, 84, 92);
      ctx.strokeRect(px, py, 84, 92);
      ctx.fillStyle = palette.trim;
      ctx.beginPath();
      ctx.moveTo(px - 2, py);
      ctx.lineTo(px + 86, py);
      ctx.lineTo(px + 86, py + 24);
      ctx.lineTo(px + 42, py + 38);
      ctx.lineTo(px - 2, py + 24);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(px + 42, py + 22, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let y = neckDip + 45; y < hemY - 40; y += 92) {
      ctx.fillStyle = '#d99343';
      ctx.beginPath();
      ctx.arc(cx, y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#734b1c';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  } else if (silhouette === 'varsity') {
    ctx.fillStyle = palette.secondary;
    ctx.fillRect(0, 0, shL + 8, H * 0.5);
    ctx.fillRect(shR - 8, 0, W - shR + 8, H * 0.5);

    ctx.fillStyle = palette.trim;
    ctx.fillRect(hemL - 10, hemY - 46, hemR - hemL + 20, 60);
    ctx.fillStyle = palette.secondary;
    ctx.fillRect(hemL - 10, hemY - 28, hemR - hemL + 20, 8);
    ctx.fillRect(hemL - 10, hemY - 12, hemR - hemL + 20, 8);

    ctx.fillStyle = palette.trim;
    ctx.fillRect(cx - 10, neckDip - 10, 20, hemY - neckDip);
    for (let y = neckDip + 35; y < hemY - 55; y += 84) {
      ctx.fillStyle = palette.secondary;
      ctx.beginPath();
      ctx.arc(cx, y, 7.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(cx + 88, H * 0.30);
    ctx.fillStyle = palette.secondary;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 6;
    ctx.font = '900 72px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeText('A', 0, 0);
    ctx.fillText('A', 0, 0);
    ctx.restore();
  } else if (silhouette === 'blouse') {
    const sheen = ctx.createLinearGradient(shL, topY, shR, hemY);
    sheen.addColorStop(0, 'rgba(255,255,255,0.0)');
    sheen.addColorStop(0.35, 'rgba(255,255,255,0.22)');
    sheen.addColorStop(0.55, 'rgba(255,255,255,0.03)');
    sheen.addColorStop(0.8, 'rgba(255,255,255,0.16)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.06)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(cx - neckW, topY);
    ctx.lineTo(cx, neckDip);
    ctx.lineTo(cx + neckW, topY);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(130, 80, 68, 0.28)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, neckDip);
    ctx.lineTo(cx, hemY);
    ctx.stroke();

    for (let y = neckDip + 44; y < hemY - 50; y += 80) {
      ctx.fillStyle = '#fff6f2';
      ctx.beginPath();
      ctx.arc(cx, y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (silhouette === 'dress') {
    drawFloralPattern(ctx, palette, W, H);
    ctx.fillStyle = palette.secondary;
    ctx.fillRect(waistL - 10, waistY - 18, waistR - waistL + 20, 34);
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(waistL - 10, waistY - 18, waistR - waistL + 20, 34);
  } else if (silhouette === 'blazer') {
    ctx.fillStyle = palette.secondary;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + side * neckW, topY);
      ctx.lineTo(cx - side * 12, H * 0.44);
      ctx.lineTo(cx + side * 90, H * 0.36);
      ctx.lineTo(cx + side * (neckW + 22), topY + 34);
      ctx.closePath();
      ctx.fill();
    }

    for (const rowY of [H * 0.45, H * 0.56, H * 0.67]) {
      for (const bx of [cx - 56, cx + 56]) {
        ctx.fillStyle = palette.accent;
        ctx.beginPath();
        ctx.arc(bx, rowY, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = palette.trim;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    for (const side of [-1, 1]) {
      ctx.fillStyle = palette.secondary;
      ctx.fillRect(cx + side * 112 - 44, H * 0.62, 88, 22);
    }
  } else if (silhouette === 'vest') {
    ctx.fillStyle = palette.secondary;
    ctx.fillRect(cx - 14, neckDip, 28, hemY - neckDip);
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(cx, neckDip);
    ctx.lineTo(cx, hemY);
    ctx.stroke();

    for (const side of [-1, 1]) {
      const px = cx + side * 102 - 48;
      ctx.fillStyle = palette.secondary;
      ctx.strokeStyle = palette.trim;
      ctx.lineWidth = 3;
      ctx.fillRect(px, H * 0.34, 96, 118);
      ctx.strokeRect(px, H * 0.34, 96, 118);

      ctx.fillStyle = palette.trim;
      ctx.fillRect(px - 4, H * 0.52, 104, 24);
      ctx.fillStyle = palette.accent;
      ctx.fillRect(px + 10, H * 0.36, 76, 5);
    }

    ctx.fillStyle = '#3c4352';
    ctx.fillRect(cx - 32, H * 0.58, 64, 34);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(cx - 10, H * 0.59, 20, 32);
  }

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.05)';
  ctx.lineWidth = 3;
  traceGarmentSilhouette(ctx, silhouette, W, H, false);
  ctx.stroke();
}

/**
 * Draws authentic back-of-garment details (rear yoke, hood, center vent, no chest graphic/buttons).
 */
function drawBackDetails(ctx, garment, geo, W = PANEL_SIZE, H = PANEL_SIZE) {
  const { palette, silhouette } = garment;
  const { cx, shL, shR, topY, pitY, waistY, hemY, neckW, neckDip, waistL, waistR, hemL, hemR } = geo;

  // Rear neckline trim
  ctx.strokeStyle = palette.trim;
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.moveTo(cx - neckW, topY);
  ctx.quadraticCurveTo(cx, neckDip + 4, cx + neckW, topY);
  ctx.stroke();

  // Rear shoulder yoke seam
  ctx.strokeStyle = palette.stitch;
  ctx.lineWidth = 2.5;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(shL + 8, topY + H * 0.085);
  ctx.lineTo(shR - 8, topY + H * 0.085);
  ctx.stroke();
  ctx.setLineDash([]);

  if (silhouette === 'varsity') {
    // Cream leather sleeves on back as well
    ctx.fillStyle = palette.secondary;
    ctx.fillRect(0, 0, shL + 8, H * 0.5);
    ctx.fillRect(shR - 8, 0, W - shR + 8, H * 0.5);
    ctx.fillStyle = palette.trim;
    ctx.fillRect(hemL - 10, hemY - 46, hemR - hemL + 20, 60);
    ctx.fillStyle = palette.secondary;
    ctx.fillRect(hemL - 10, hemY - 28, hemR - hemL + 20, 8);
    ctx.fillRect(hemL - 10, hemY - 12, hemR - hemL + 20, 8);
  } else if (silhouette === 'hoodie') {
    // Draped hood panel resting across upper back
    ctx.fillStyle = palette.secondary;
    ctx.strokeStyle = palette.stitch;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - neckW - 22, topY + 10);
    ctx.quadraticCurveTo(cx - neckW - 42, H * 0.25, cx, H * 0.28);
    ctx.quadraticCurveTo(cx + neckW + 42, H * 0.25, cx + neckW + 22, topY + 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(hemL - 10, hemY - 52, hemR - hemL + 20, 68);
  } else if (silhouette === 'jacket') {
    // Rear denim yoke & waist cinch tabs
    ctx.strokeStyle = palette.stitch;
    ctx.lineWidth = 3;
    ctx.setLineDash([9, 5]);
    ctx.beginPath();
    ctx.moveTo(cx - 90, topY + H * 0.085);
    ctx.lineTo(cx - 72, hemY);
    ctx.moveTo(cx + 90, topY + H * 0.085);
    ctx.lineTo(cx + 72, hemY);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (silhouette === 'dress') {
    drawFloralPattern(ctx, palette, W, H);
    ctx.fillStyle = palette.secondary;
    ctx.fillRect(waistL - 10, waistY - 18, waistR - waistL + 20, 34);
  } else if (silhouette === 'blazer') {
    // Center back seam & tail vent
    ctx.strokeStyle = palette.stitch;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, neckDip);
    ctx.lineTo(cx, hemY);
    ctx.stroke();
    ctx.fillStyle = palette.secondary;
    ctx.fillRect(cx - 5, hemY - 120, 10, 120);
  } else if (silhouette === 'vest') {
    // Tactical rear Molle webbing & reflective cyan strip
    ctx.fillStyle = palette.secondary;
    ctx.fillRect(cx - 110, H * 0.26, 220, 42);
    ctx.fillRect(cx - 110, H * 0.36, 220, 42);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(cx - 88, H * 0.28, 176, 5);
  }

  // Subtle back-shoulder seam lines
  ctx.strokeStyle = palette.stitch;
  ctx.lineWidth = 2.5;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(shL, topY + H * 0.025);
  ctx.quadraticCurveTo(shL + 24, (topY + pitY) * 0.55, shL + 10, pitY);
  ctx.moveTo(shR, topY + H * 0.025);
  ctx.quadraticCurveTo(shR - 24, (topY + pitY) * 0.55, shR - 10, pitY);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.05)';
  ctx.lineWidth = 3;
  traceGarmentSilhouette(ctx, silhouette, W, H, true);
  ctx.stroke();
}

function drawFloralPattern(ctx, palette, W, H) {
  const floralRng = (i) => hash2d(i * 1.37, i * 2.91);
  for (let i = 0; i < 85; i++) {
    const fx = W * (0.14 + 0.72 * floralRng(i + 1));
    const fy = H * (0.14 + 0.78 * floralRng(i + 101));
    const r = 10 + 16 * floralRng(i + 201);

    ctx.fillStyle = 'rgba(72, 108, 74, 0.78)';
    ctx.beginPath();
    ctx.ellipse(fx - r * 0.8, fy + r * 0.4, r * 0.65, r * 0.28, -0.5, 0, Math.PI * 2);
    ctx.ellipse(fx + r * 0.8, fy - r * 0.3, r * 0.65, r * 0.28, 0.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = i % 3 === 0 ? '#f7e5c6' : palette.accent;
    for (let p = 0; p < 5; p++) {
      const ang = (p / 5) * Math.PI * 2 + i;
      ctx.beginPath();
      ctx.ellipse(
        fx + Math.cos(ang) * r * 0.55,
        fy + Math.sin(ang) * r * 0.55,
        r * 0.42,
        r * 0.26,
        ang,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    ctx.fillStyle = '#6b2c1d';
    ctx.beginPath();
    ctx.arc(fx, fy, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
  }
}

function createPanel() {
  const canvas = document.createElement('canvas');
  canvas.width = PANEL_SIZE;
  canvas.height = PANEL_SIZE;
  return canvas;
}

function finishTextures(frontPanel, backPanel, thumbnail, materialType, mesh) {
  const atlasCanvas = document.createElement('canvas');
  atlasCanvas.width = ATLAS_W;
  atlasCanvas.height = ATLAS_H;
  const ctx = atlasCanvas.getContext('2d');
  ctx.drawImage(frontPanel, 0, 0);
  ctx.drawImage(backPanel, PANEL_SIZE, 0);

  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 256;
  thumbCanvas.height = 256;
  thumbCanvas.getContext('2d').drawImage(thumbnail, 0, 0, 256, 256);

  const albedoTexture = new THREE.CanvasTexture(atlasCanvas);
  albedoTexture.flipY = false;
  albedoTexture.colorSpace = THREE.SRGBColorSpace;
  albedoTexture.anisotropy = 8;
  return {
    albedoTexture,
    normalTexture: getFabricNormalMap(materialType),
    thumbnailUrl: thumbCanvas.toDataURL('image/png'),
    mesh,
  };
}

/**
 * Builds and caches the front and back texture atlas, thumbnail and sewn mesh of a garment.
 */
export function getGarmentTextures(garment) {
  if (textureCache.has(garment.id)) return textureCache.get(garment.id);

  const tile = createWeavePattern(
    garment.materialType,
    garment.palette.base,
    garment.palette.secondary,
    garment.pattern,
    garment.patternColor
  );
  const paint = (isBack) => {
    const canvas = createPanel();
    const ctx = canvas.getContext('2d');
    const geo = traceGarmentSilhouette(ctx, garment.silhouette, PANEL_SIZE, PANEL_SIZE, isBack);
    // The mesh sets the outline. Fabric continues past the seams so no gap shows there.
    ctx.fillStyle = ctx.createPattern(tile, 'repeat');
    ctx.fillRect(0, 0, PANEL_SIZE, PANEL_SIZE);
    (isBack ? drawBackDetails : drawFrontDetails)(ctx, garment, geo, PANEL_SIZE, PANEL_SIZE);
    return canvas;
  };
  const front = paint(false);
  const back = paint(true);

  const thumbnail = createPanel();
  const ctx = thumbnail.getContext('2d');
  traceGarmentSilhouette(ctx, garment.silhouette);
  ctx.clip();
  ctx.drawImage(front, 0, 0);

  const result = finishTextures(front, back, thumbnail, garment.materialType, buildGarmentMesh(garment.silhouette));
  textureCache.set(garment.id, result);
  return result;
}

/** Reads the outline of an uploaded garment image to cut a matching pattern. */
function measureOutline(ctx) {
  const { data } = ctx.getImageData(0, 0, PANEL_SIZE, PANEL_SIZE);
  const step = 4;
  const rows = [];
  const color = [0, 0, 0];
  let solid = 0;
  for (let y = 0; y < PANEL_SIZE; y += step) {
    let left = -1;
    let right = -1;
    for (let x = 0; x < PANEL_SIZE; x += step) {
      const i = (y * PANEL_SIZE + x) * 4;
      if (data[i + 3] < 140) continue;
      if (left < 0) left = x;
      right = x;
      solid++;
      for (let c = 0; c < 3; c++) color[c] += data[i + c];
    }
    if (left >= 0) rows.push({ y: y / PANEL_SIZE, half: (right - left) / 2 / PANEL_SIZE });
  }
  if (rows.length < 20) throw new Error('No garment was found in the image.');

  const top = rows[0].y;
  const bottom = rows[rows.length - 1].y;
  const body = rows[Math.floor(rows.length * 0.75)].half;
  const widest = Math.max(...rows.map((row) => row.half));
  const hasSleeves = widest > body * 1.25;
  return {
    color: `rgb(${color.map((value) => Math.round(value / solid)).join(',')})`,
    hasSleeves,
    pattern: {
      shL: 0.5 - body * 0.98,
      topY: top + 0.01,
      hemY: bottom - 0.01,
      waistL: 0.5 - body * 0.97,
      hemL: 0.5 - body * 0.97,
      sleeveEndL: 0.5 - widest * 0.97,
    },
  };
}

/**
 * Builds a garment from an uploaded image. The back uses the main color of the image.
 */
export async function createCustomGarmentEntry(file) {
  const bitmap = await createImageBitmap(file);
  const cutout = createPanel();
  const ctx = cutout.getContext('2d', { willReadFrequently: true });
  const scale = Math.min((PANEL_SIZE * 0.78) / bitmap.width, (PANEL_SIZE * 0.69) / bitmap.height);
  const drawW = bitmap.width * scale;
  const drawH = bitmap.height * scale;
  ctx.drawImage(bitmap, (PANEL_SIZE - drawW) * 0.5, PANEL_SIZE * 0.1, drawW, drawH);
  bitmap.close();

  const outline = measureOutline(ctx);
  const back = createPanel();
  const bctx = back.getContext('2d');
  bctx.fillStyle = outline.color;
  bctx.fillRect(0, 0, PANEL_SIZE, PANEL_SIZE);
  const front = createPanel();
  const fctx = front.getContext('2d');
  fctx.drawImage(back, 0, 0);
  fctx.drawImage(cutout, 0, 0);
  const silhouette = outline.hasSleeves ? 'tshirt' : 'vest';

  const id = `custom-${Date.now()}`;
  const garment = {
    id,
    name: file.name.replace(/\.[^.]+$/, '').slice(0, 26) || 'Custom Garment',
    category: 'all',
    subtitle: 'Uploaded Custom Piece · 3D Cotton Drape',
    tag: 'Custom Upload',
    swatch: ['#ffffff', '#5e8bff'],
    silhouette,
    materialType: 'cotton',
    palette: { base: '#ffffff', secondary: '#8892a4', accent: '#5e8bff' },
    physics: { roughness: 0.78 },
    fit: { shoulderScale: 1.24, torsoLength: 1.04, hemFlare: 1.0, sleeveReach: 0.55, zOffset: 0.15 },
  };
  textureCache.set(id, finishTextures(front, back, cutout, 'cotton', buildGarmentMesh(silhouette, outline.pattern)));
  return garment;
}
