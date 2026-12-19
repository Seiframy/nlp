/**
 * Built-in Studio Demo Actor:
 * Renders an animated human silhouette onto a 1280x720 canvas and outputs
 * MediaPipe-compatible 33 landmarks so users can preview body tracking,
 * arm articulation, and cloth crinkling even without a webcam connected.
 */

export class DemoActor {
  constructor(width = 1280, height = 720) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d');
    this.t = 0;
  }

  update(dt = 1 / 60) {
    this.t += dt;
    const t = this.t;

    // Expressive natural movement cycle: side sway, torso twist, arm raise, bounce
    const swayX = Math.sin(t * 1.15) * 0.042;
    const bounceY = Math.abs(Math.sin(t * 2.3)) * -0.014;
    const shoulderTilt = Math.sin(t * 1.65) * 0.022;
    const twistZ = Math.sin(t * 0.95) * 0.14;

    const hipX = 0.5 + swayX * 0.65;
    const hipY = 0.62 + bounceY;
    const shMidX = 0.5 + swayX;
    const shMidY = 0.29 + bounceY;

    const shSpan = 0.098 * (1.0 - Math.abs(twistZ) * 0.18);
    // Landmark 11 = person's left shoulder, 12 = person's right shoulder
    const lm11 = {
      x: shMidX + shSpan,
      y: shMidY - shoulderTilt,
      z: twistZ,
      visibility: 0.99,
    };
    const lm12 = {
      x: shMidX - shSpan,
      y: shMidY + shoulderTilt,
      z: -twistZ,
      visibility: 0.99,
    };

    // Expressive alternating arm raises & elbow bends
    const leftArmLift = Math.max(0, Math.sin(t * 1.1)) * 0.85;
    const rightArmLift = Math.max(0, Math.sin(t * 1.1 + Math.PI)) * 0.72;

    const lUpperAng = 0.22 + leftArmLift * 1.35;
    const rUpperAng = 0.22 + rightArmLift * 1.25;

    const lm13 = {
      x: lm11.x + Math.sin(lUpperAng) * 0.072,
      y: lm11.y + Math.cos(lUpperAng) * 0.138,
      z: lm11.z - 0.05 - leftArmLift * 0.1,
      visibility: 0.98,
    };
    const lm14 = {
      x: lm12.x - Math.sin(rUpperAng) * 0.072,
      y: lm12.y + Math.cos(rUpperAng) * 0.138,
      z: lm12.z - 0.05 - rightArmLift * 0.09,
      visibility: 0.98,
    };

    const lForeAng = lUpperAng + 0.35 + Math.sin(t * 2.2) * 0.22;
    const rForeAng = rUpperAng + 0.3 + Math.cos(t * 2.0) * 0.22;

    const lm15 = {
      x: lm13.x + Math.sin(lForeAng) * 0.068,
      y: lm13.y + Math.cos(lForeAng) * 0.128,
      z: lm13.z - 0.08,
      visibility: 0.97,
    };
    const lm16 = {
      x: lm14.x - Math.sin(rForeAng) * 0.068,
      y: lm14.y + Math.cos(rForeAng) * 0.128,
      z: lm14.z - 0.08,
      visibility: 0.97,
    };

    const hipSpan = 0.066 * (1.0 - Math.abs(twistZ) * 0.12);
    const lm23 = { x: hipX + hipSpan, y: hipY, z: twistZ * 0.5, visibility: 0.98 };
    const lm24 = { x: hipX - hipSpan, y: hipY, z: -twistZ * 0.5, visibility: 0.98 };
    const lm25 = { x: lm23.x + 0.008, y: hipY + 0.21, z: 0.02, visibility: 0.95 };
    const lm26 = { x: lm24.x - 0.008, y: hipY + 0.21, z: 0.02, visibility: 0.95 };
    const lm27 = { x: lm25.x + 0.008, y: 0.96 + bounceY, z: 0.015, visibility: 0.95 };
    const lm28 = { x: lm26.x - 0.008, y: 0.96 + bounceY, z: 0.015, visibility: 0.95 };

    const head = { x: shMidX + swayX * 0.15, y: shMidY - 0.108, z: -0.04, visibility: 0.99 };

    const landmarks = Array.from({ length: 33 }, () => ({
      x: shMidX,
      y: shMidY,
      z: 0,
      visibility: 0.5,
    }));
    landmarks[0] = head;
    landmarks[11] = lm11;
    landmarks[12] = lm12;
    landmarks[13] = lm13;
    landmarks[14] = lm14;
    landmarks[15] = lm15;
    landmarks[16] = lm16;
    landmarks[19] = {
      x: lm15.x + Math.sin(lForeAng) * 0.018,
      y: lm15.y + Math.cos(lForeAng) * 0.018,
      z: lm15.z,
      visibility: 0.96,
    };
    landmarks[20] = {
      x: lm16.x - Math.sin(rForeAng) * 0.018,
      y: lm16.y + Math.cos(rForeAng) * 0.018,
      z: lm16.z,
      visibility: 0.96,
    };
    landmarks[23] = lm23;
    landmarks[24] = lm24;
    landmarks[25] = lm25;
    landmarks[26] = lm26;
    landmarks[27] = lm27;
    landmarks[28] = lm28;

    this._drawStudioScene(landmarks);
    return landmarks;
  }

  _drawStudioScene(lm) {
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;

    // Warm editorial studio backdrop
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.42, 40, W * 0.5, H * 0.5, W * 0.65);
    bg.addColorStop(0, '#2b303c');
    bg.addColorStop(0.6, '#181b22');
    bg.addColorStop(1, '#0d0f14');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle studio floor perspective grid
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 80) {
      ctx.beginPath();
      ctx.moveTo(x, H * 0.72);
      ctx.lineTo((x - W * 0.5) * 2.2 + W * 0.5, H);
      ctx.stroke();
    }
    for (let y = H * 0.72; y <= H; y += 36) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    const pt = (i) => [lm[i].x * W, lm[i].y * H];

    const [hx, hy] = pt(0);
    const [s11x, s11y] = pt(11);
    const [s12x, s12y] = pt(12);
    const [e13x, e13y] = pt(13);
    const [e14x, e14y] = pt(14);
    const [w15x, w15y] = pt(15);
    const [w16x, w16y] = pt(16);
    const [h23x, h23y] = pt(23);
    const [h24x, h24y] = pt(24);
    const [k25x, k25y] = pt(25);
    const [k26x, k26y] = pt(26);
    const [a27x, a27y] = pt(27);
    const [a28x, a28y] = pt(28);

    // Legs
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#384152';
    ctx.lineWidth = 46;
    ctx.beginPath();
    ctx.moveTo(h23x, h23y);
    ctx.lineTo(k25x, k25y);
    ctx.lineTo(a27x, a27y);
    ctx.moveTo(h24x, h24y);
    ctx.lineTo(k26x, k26y);
    ctx.lineTo(a28x, a28y);
    ctx.stroke();

    // Torso base mannequin (neutral skin/undergarment tone)
    const torsoGrad = ctx.createLinearGradient(s12x, s12y, s11x, h23y);
    torsoGrad.addColorStop(0, '#c89b82');
    torsoGrad.addColorStop(1, '#9d7460');
    ctx.fillStyle = torsoGrad;
    ctx.beginPath();
    ctx.moveTo(s12x, s12y);
    ctx.lineTo(s11x, s11y);
    ctx.lineTo(h23x, h23y);
    ctx.lineTo(h24x, h24y);
    ctx.closePath();
    ctx.fill();

    // Arms
    ctx.strokeStyle = '#be927a';
    ctx.lineWidth = 34;
    ctx.beginPath();
    ctx.moveTo(s11x, s11y);
    ctx.lineTo(e13x, e13y);
    ctx.lineTo(w15x, w15y);
    ctx.moveTo(s12x, s12y);
    ctx.lineTo(e14x, e14y);
    ctx.lineTo(w16x, w16y);
    ctx.stroke();

    // Hands
    ctx.fillStyle = '#c89b82';
    ctx.beginPath();
    ctx.arc(w15x, w15y, 18, 0, Math.PI * 2);
    ctx.arc(w16x, w16y, 18, 0, Math.PI * 2);
    ctx.fill();

    // Neck & Head
    const neckX = (s11x + s12x) * 0.5;
    const neckY = (s11y + s12y) * 0.5;
    ctx.strokeStyle = '#b98d75';
    ctx.lineWidth = 32;
    ctx.beginPath();
    ctx.moveTo(neckX, neckY);
    ctx.lineTo(hx, hy + 28);
    ctx.stroke();

    ctx.fillStyle = '#cfa38a';
    ctx.beginPath();
    ctx.ellipse(hx, hy, 40, 50, 0, 0, Math.PI * 2);
    ctx.fill();

    // Minimalist hair silhouette
    ctx.fillStyle = '#1c1f26';
    ctx.beginPath();
    ctx.ellipse(hx, hy - 18, 42, 34, 0, Math.PI, Math.PI * 2);
    ctx.fill();

    // Subtle "STUDIO DEMO MODE" watermark pill
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.roundRect(24, 24, 210, 34, 17);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.fillText('● VIRTUAL STUDIO ACTOR', 42, 45);
  }
}
