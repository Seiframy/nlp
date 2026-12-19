import * as THREE from 'three';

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
  const cx = W * 0.5;
  const shL = W * 0.285;
  const shR = W * 0.715;
  const topY = H * 0.105; // Aligned directly with shoulder line (~0.11)
  const pitY = H * 0.34;
  const waistY = H * 0.56;
  const hemY =
    silhouette === 'dress'
      ? H * 0.94
      : silhouette === 'blazer'
        ? H * 0.89
        : H * 0.79;

  const isLongSleeve =
    silhouette === 'hoodie' ||
    silhouette === 'jacket' ||
    silhouette === 'varsity' ||
    silhouette === 'blazer' ||
    silhouette === 'blouse';
  const isSleeveless = silhouette === 'vest';

  const sleeveEndX_L = isSleeveless ? shL - W * 0.025 : isLongSleeve ? W * 0.035 : W * 0.125;
  const sleeveEndX_R = isSleeveless ? shR + W * 0.025 : isLongSleeve ? W * 0.965 : W * 0.875;
  const sleeveTopY = isSleeveless ? topY + H * 0.015 : isLongSleeve ? H * 0.26 : H * 0.195;
  const sleeveBotY = isSleeveless ? pitY - H * 0.01 : isLongSleeve ? H * 0.40 : H * 0.34;

  const neckW = silhouette === 'blouse' || silhouette === 'dress' ? W * 0.092 : W * 0.082;
  const neckDip = isBack
    ? H * 0.135
    : silhouette === 'blouse'
      ? H * 0.22
      : silhouette === 'dress'
        ? H * 0.185
        : silhouette === 'blazer'
          ? H * 0.245
          : silhouette === 'vest'
            ? H * 0.18
            : H * 0.15;

  const waistL =
    silhouette === 'dress'
      ? W * 0.315
      : silhouette === 'blazer'
        ? W * 0.295
        : W * 0.29;
  const waistR = W - waistL;

  const hemL =
    silhouette === 'dress'
      ? W * 0.165
      : silhouette === 'blazer'
        ? W * 0.27
        : silhouette === 'hoodie'
          ? W * 0.28
          : W * 0.288;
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

  const chestGrad = ctx.createLinearGradient(shL, 0, shR, 0);
  chestGrad.addColorStop(0, 'rgba(0,0,0,0.16)');
  chestGrad.addColorStop(0.22, 'rgba(255,255,255,0.04)');
  chestGrad.addColorStop(0.5, 'rgba(255,255,255,0.10)');
  chestGrad.addColorStop(0.78, 'rgba(255,255,255,0.04)');
  chestGrad.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.fillStyle = chestGrad;
  ctx.fillRect(0, 0, W, H);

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

  const backGrad = ctx.createLinearGradient(shL, 0, shR, 0);
  backGrad.addColorStop(0, 'rgba(0,0,0,0.18)');
  backGrad.addColorStop(0.5, 'rgba(255,255,255,0.06)');
  backGrad.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = backGrad;
  ctx.fillRect(0, 0, W, H);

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

/**
 * Extracts silhouette boundary edges where BOTH vertices sit cleanly inside the garment
 * silhouette, so side-width walls never protrude outside the smooth anti-aliased outline.
 */
function extractBoundarySideEdges(imageData, W, H, silhouette, cols, rows) {
  const data = imageData.data;
  const isSolidUV = (u, v) => {
    const px = Math.min(W - 1, Math.max(0, Math.round(u * (W - 1))));
    const py = Math.min(H - 1, Math.max(0, Math.round(v * (H - 1))));
    return data[(py * W + px) * 4 + 3] > 140;
  };

  // Vertex occupancy grid: only include vertices strictly inside the opaque garment
  const stride = cols + 1;
  const vSolid = new Uint8Array((cols + 1) * (rows + 1));
  let maxSolidRow = 0;
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const solid = isSolidUV(u, v) ? 1 : 0;
      vSolid[r * stride + c] = solid;
      if (solid && r > maxSolidRow) maxSolidRow = r;
    }
  }

  const has = (c, r) => (c >= 0 && c <= cols && r >= 0 && r <= rows ? vSolid[r * stride + c] === 1 : false);
  const sideEdges = [];

  // Connect adjacent interior perimeter vertices along left/right sides & shoulders/sleeves
  for (let r = 0; r < rows; r++) {
    const vMid = (r + 0.5) / rows;
    for (let c = 0; c <= cols; c++) {
      if (!has(c, r) || !has(c, r + 1)) continue;
      const leftOut = !has(c - 1, r) || !has(c - 1, r + 1);
      const rightOut = !has(c + 1, r) || !has(c + 1, r + 1);
      if (leftOut === rightOut) continue;

      const u = c / cols;
      const inNeckOpening = Math.abs(u - 0.5) < 0.095 && vMid < 0.25;
      const isLeftCuff = silhouette !== 'vest' && u <= 0.16 && vMid > 0.15 && vMid < 0.44;
      const isRightCuff = silhouette !== 'vest' && u >= 0.84 && vMid > 0.15 && vMid < 0.44;
      if (inNeckOpening || isLeftCuff || isRightCuff) continue;

      const a = r * stride + c;
      const b = (r + 1) * stride + c;
      sideEdges.push({ a, b, flip: rightOut });
    }
  }

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    for (let c = 0; c < cols; c++) {
      if (!has(c, r) || !has(c + 1, r)) continue;
      const topOut = !has(c, r - 1) || !has(c + 1, r - 1);
      const botOut = !has(c, r + 1) || !has(c + 1, r + 1);
      if (topOut === botOut) continue;

      const uMid = (c + 0.5) / cols;
      const inNeckOpening = Math.abs(uMid - 0.5) < 0.095 && v < 0.25;
      const isHemOpening = botOut && r >= maxSolidRow - 1;
      if (inNeckOpening || isHemOpening) continue;

      const a = r * stride + c;
      const b = r * stride + (c + 1);
      sideEdges.push({ a, b, flip: topOut });
    }
  }

  return sideEdges;
}

/**
 * Builds and caches a 2048x1024 Front+Back texture atlas, bump map, thumbnail, and silhouette side-edges.
 */
export function getGarmentTextures(garment, cols = 32, rows = 28) {
  const cacheKey = `${garment.id}_${cols}x${rows}`;
  if (textureCache.has(cacheKey)) {
    return textureCache.get(cacheKey);
  }

  const atlasCanvas = document.createElement('canvas');
  atlasCanvas.width = ATLAS_W;
  atlasCanvas.height = ATLAS_H;
  const ctx = atlasCanvas.getContext('2d');
  ctx.clearRect(0, 0, ATLAS_W, ATLAS_H);

  // Render Front Panel into left [0..1024]
  const frontPanel = document.createElement('canvas');
  frontPanel.width = PANEL_SIZE;
  frontPanel.height = PANEL_SIZE;
  const fctx = frontPanel.getContext('2d');
  fctx.save();
  const frontGeo = traceGarmentSilhouette(fctx, garment.silhouette, PANEL_SIZE, PANEL_SIZE, false);
  fctx.clip();
  const patTile = createWeavePattern(
    garment.materialType,
    garment.palette.base,
    garment.palette.secondary,
    garment.pattern,
    garment.patternColor
  );
  fctx.fillStyle = fctx.createPattern(patTile, 'repeat');
  fctx.fillRect(0, 0, PANEL_SIZE, PANEL_SIZE);
  drawFrontDetails(fctx, garment, frontGeo, PANEL_SIZE, PANEL_SIZE);
  fctx.restore();
  ctx.drawImage(frontPanel, 0, 0);

  // Render Back Panel into right [1024..2048]
  const backPanel = document.createElement('canvas');
  backPanel.width = PANEL_SIZE;
  backPanel.height = PANEL_SIZE;
  const bctx = backPanel.getContext('2d');
  bctx.save();
  const backGeo = traceGarmentSilhouette(bctx, garment.silhouette, PANEL_SIZE, PANEL_SIZE, true);
  bctx.clip();
  bctx.fillStyle = bctx.createPattern(patTile, 'repeat');
  bctx.fillRect(0, 0, PANEL_SIZE, PANEL_SIZE);
  drawBackDetails(bctx, garment, backGeo, PANEL_SIZE, PANEL_SIZE);
  bctx.restore();
  ctx.drawImage(backPanel, PANEL_SIZE, 0);

  const frontImgData = fctx.getImageData(0, 0, PANEL_SIZE, PANEL_SIZE);
  const sideEdges = extractBoundarySideEdges(frontImgData, PANEL_SIZE, PANEL_SIZE, garment.silhouette, cols, rows);

  // Bump map
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 512;
  bumpCanvas.height = 512;
  const bmctx = bumpCanvas.getContext('2d');
  const bTile = createWeavePattern(garment.materialType, '#808080', '#606060');
  bmctx.fillStyle = bmctx.createPattern(bTile, 'repeat');
  bmctx.fillRect(0, 0, 512, 512);

  // Thumbnail from Front panel
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 256;
  thumbCanvas.height = 256;
  thumbCanvas.getContext('2d').drawImage(frontPanel, 0, 0, 256, 256);

  const albedoTexture = new THREE.CanvasTexture(atlasCanvas);
  albedoTexture.flipY = false;
  albedoTexture.colorSpace = THREE.SRGBColorSpace;
  albedoTexture.anisotropy = 8;
  albedoTexture.needsUpdate = true;

  const bumpTexture = new THREE.CanvasTexture(bumpCanvas);
  bumpTexture.flipY = false;
  bumpTexture.wrapS = THREE.RepeatWrapping;
  bumpTexture.wrapT = THREE.RepeatWrapping;
  bumpTexture.repeat.set(4, 4);
  bumpTexture.needsUpdate = true;

  const result = {
    albedoTexture,
    bumpTexture,
    thumbnailUrl: thumbCanvas.toDataURL('image/png'),
    sideEdges,
  };

  textureCache.set(cacheKey, result);
  return result;
}

/**
 * Builds a Front+Back atlas from a user-uploaded PNG/image (back gets solid sampled fabric tone).
 */
export async function createCustomGarmentEntry(file, cols = 32, rows = 28) {
  const bitmap = await createImageBitmap(file);

  const frontPanel = document.createElement('canvas');
  frontPanel.width = PANEL_SIZE;
  frontPanel.height = PANEL_SIZE;
  const fctx = frontPanel.getContext('2d');
  fctx.clearRect(0, 0, PANEL_SIZE, PANEL_SIZE);

  const targetW = PANEL_SIZE * 0.78;
  const targetH = PANEL_SIZE * 0.82;
  const scale = Math.min(targetW / bitmap.width, targetH / bitmap.height);
  const drawW = bitmap.width * scale;
  const drawH = bitmap.height * scale;
  const dx = (PANEL_SIZE - drawW) * 0.5;
  const dy = PANEL_SIZE * 0.1;
  fctx.drawImage(bitmap, dx, dy, drawW, drawH);
  bitmap.close();

  const atlasCanvas = document.createElement('canvas');
  atlasCanvas.width = ATLAS_W;
  atlasCanvas.height = ATLAS_H;
  const ctx = atlasCanvas.getContext('2d');
  ctx.drawImage(frontPanel, 0, 0);
  // Mirror-clean back silhouette tinted slightly darker so back view differs from chest graphic
  ctx.save();
  ctx.drawImage(frontPanel, PANEL_SIZE, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.12)';
  ctx.fillRect(PANEL_SIZE, 0, PANEL_SIZE, PANEL_SIZE);
  ctx.restore();

  const frontImgData = fctx.getImageData(0, 0, PANEL_SIZE, PANEL_SIZE);
  const sideEdges = extractBoundarySideEdges(frontImgData, PANEL_SIZE, PANEL_SIZE, 'tshirt', cols, rows);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 256;
  bumpCanvas.height = 256;
  const bmctx = bumpCanvas.getContext('2d');
  bmctx.fillStyle = bmctx.createPattern(createWeavePattern('cotton', '#808080', '#707070'), 'repeat');
  bmctx.fillRect(0, 0, 256, 256);

  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 256;
  thumbCanvas.height = 256;
  thumbCanvas.getContext('2d').drawImage(frontPanel, 0, 0, 256, 256);

  const albedoTexture = new THREE.CanvasTexture(atlasCanvas);
  albedoTexture.flipY = false;
  albedoTexture.colorSpace = THREE.SRGBColorSpace;
  albedoTexture.anisotropy = 8;
  albedoTexture.needsUpdate = true;

  const bumpTexture = new THREE.CanvasTexture(bumpCanvas);
  bumpTexture.flipY = false;
  bumpTexture.wrapS = THREE.RepeatWrapping;
  bumpTexture.wrapT = THREE.RepeatWrapping;
  bumpTexture.repeat.set(4, 4);
  bumpTexture.needsUpdate = true;

  const id = `custom-${Date.now()}`;
  const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 26) || 'Custom Garment';

  const garment = {
    id,
    name: cleanName,
    category: 'all',
    subtitle: 'Uploaded Custom Piece · 3D Cotton Drape',
    tag: 'Custom Upload',
    swatch: ['#ffffff', '#5e8bff'],
    silhouette: 'tshirt',
    materialType: 'cotton',
    palette: { base: '#ffffff', secondary: '#8892a4', accent: '#5e8bff' },
    physics: {
      stiffness: 0.92,
      bendStiffness: 0.42,
      damping: 0.955,
      gravity: 0.36,
      windSensitivity: 0.35,
      crinkleDepth: 0.9,
      crinkleScale: 1.0,
      roughness: 0.78,
      metalness: 0.04,
      sheen: 0.25,
    },
    fit: {
      shoulderScale: 1.08,
      torsoLength: 1.04,
      hemFlare: 1.0,
      sleeveReach: 0.72,
      neckDrop: 0.08,
      zOffset: 0.075,
      waistPin: 0.22,
    },
  };

  textureCache.set(`${id}_${cols}x${rows}`, {
    albedoTexture,
    bumpTexture,
    thumbnailUrl: thumbCanvas.toDataURL('image/png'),
    sideEdges,
  });

  return garment;
}
