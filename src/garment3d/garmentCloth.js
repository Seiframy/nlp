import * as THREE from 'three';

// Twice the damping ratio: 2 would stop the fabric without any swing.
const CALM = 1.6;

/** Cloth layer: 1,750 points that follow the moving body and drag the full-detail hoodie with them. */
export class GarmentCloth {
  constructor(m) {
    this.m = m;
    const n = this.n = m.cg.length;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.goal = new Float32Array(n * 3);
    this.goal0 = new Float32Array(n * 3);
    this.out = new Float32Array(n * 3);
    this.sag = new Float32Array(n * 3);
    this.texture = new THREE.DataTexture(new Float32Array(n * 3 * 4), n, 3, THREE.RGBAFormat, THREE.FloatType);
    this.measure();
    this.ready = false;
  }

  /** Natural length of every thread, taken from the current size. */
  measure() {
    const { m } = this;
    this.rest = [m.sa, m.sb].map((list) => Float32Array.from({ length: list.length / 2 }, (_, i) => {
      const [a, b] = [list[i * 2] * 3, list[i * 2 + 1] * 3];
      return Math.hypot(m.cp[a] - m.cp[b], m.cp[a + 1] - m.cp[b + 1], m.cp[a + 2] - m.cp[b + 2]);
    }));
  }

  /** Where each point sits if the cloth simply followed the bones. */
  follow(bones) {
    this.goal0.set(this.goal);
    const { cp, cn, csi, csw } = this.m;
    for (let i = 0; i < this.n; i++) {
      const [x, y, z, nx, ny, nz] = [cp[i * 3], cp[i * 3 + 1], cp[i * 3 + 2], cn[i * 3], cn[i * 3 + 1], cn[i * 3 + 2]];
      let gx = 0, gy = 0, gz = 0, ox = 0, oy = 0, oz = 0, sx = 0, sy = 0, sz = 0;
      for (let k = 0; k < 4; k++) {
        const w = csw[i * 4 + k];
        if (!w) continue;
        const b = csi[i * 4 + k] * 16;
        gx += w * (bones[b] * x + bones[b + 4] * y + bones[b + 8] * z + bones[b + 12]);
        gy += w * (bones[b + 1] * x + bones[b + 5] * y + bones[b + 9] * z + bones[b + 13]);
        gz += w * (bones[b + 2] * x + bones[b + 6] * y + bones[b + 10] * z + bones[b + 14]);
        ox += w * (bones[b] * nx + bones[b + 4] * ny + bones[b + 8] * nz);
        oy += w * (bones[b + 1] * nx + bones[b + 5] * ny + bones[b + 9] * nz);
        oz += w * (bones[b + 2] * nx + bones[b + 6] * ny + bones[b + 10] * nz);
        sx += w * bones[b + 4]; sy += w * bones[b + 5]; sz += w * bones[b + 6];
      }
      this.goal.set([gx, gy, gz], i * 3);
      this.out.set([ox, oy, oz], i * 3);
      // The folds were made with gravity along the arm. Turning the limb changes that load.
      this.sag.set([sx * 9.8, (sy - 1) * 9.8, sz * 9.8], i * 3);
    }
  }

  solve(list, rest, give) {
    const p = this.pos;
    for (let i = 0; i < rest.length; i++) {
      const a = list[i * 2] * 3;
      const b = list[i * 2 + 1] * 3;
      const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
      const length = Math.sqrt(x * x + y * y + z * z) || 1e-9;
      const f = ((length - rest[i]) / length) * give;
      p[a] += x * f; p[a + 1] += y * f; p[a + 2] += z * f;
      p[b] -= x * f; p[b + 1] -= y * f; p[b + 2] -= z * f;
    }
  }

  step(bones, dt, soft, breeze = 0) {
    this.follow(bones);
    if (!this.ready) {
      this.pos.set(this.goal);
      this.goal0.set(this.goal);
      this.vel.fill(0);
      this.ready = true;
    } else {
      const steps = Math.max(8, Math.ceil(dt * 200));
      const h = dt / steps;
      const { pos, vel, goal, goal0, sag } = this;
      const { cr, cg } = this.m;
      const old = this.old ??= new Float32Array(this.pos.length);
      const pull = 70 / soft;
      // Fabric swings once and settles. Air and skin slow it down relative to the moving body.
      const drag = Math.exp(-CALM * Math.sqrt(pull) * h);
      this.time = (this.time ?? 0) + dt;
      const gust = breeze * 5 * (0.6 + 0.4 * Math.sin(this.time * 1.9));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        old.set(this.pos);
        for (let i = 0; i < this.vel.length && gust; i += 3) {
          this.vel[i] += gust * Math.sin(this.time * 2.6 + this.goal[i + 1] * 6) * h;
          this.vel[i + 2] += gust * 0.6 * Math.sin(this.time * 3.3 + this.goal[i] * 7) * h;
        }
        for (let i = 0; i < this.pos.length; i++) {
          const move = goal[i] - goal0[i];
          const carried = move / dt;
          vel[i] = carried + (vel[i] - carried + (sag[i] + (goal0[i] + move * t - pos[i]) * pull) * h) * drag;
          pos[i] += vel[i] * h;
        }
        this.solve(this.m.sa, this.rest[0], 0.42);
        this.solve(this.m.sb, this.rest[1], 0.05);
        for (let i = 0; i < this.n; i++) {
          const j = i * 3;
          const gx = this.goal0[j] + (this.goal[j] - this.goal0[j]) * t;
          const gy = this.goal0[j + 1] + (this.goal[j + 1] - this.goal0[j + 1]) * t;
          const gz = this.goal0[j + 2] + (this.goal[j + 2] - this.goal0[j + 2]) * t;
          let x = this.pos[j] - gx, y = this.pos[j + 1] - gy, z = this.pos[j + 2] - gz;
          // Stay outside the body.
          const nx = this.out[j], ny = this.out[j + 1], nz = this.out[j + 2];
          const inward = x * nx + y * ny + z * nz + Math.min(cg[i] * 0.5, 0.012);
          if (inward < 0) { x -= nx * inward; y -= ny * inward; z -= nz * inward; }
          const far = Math.sqrt(x * x + y * y + z * z);
          const reach = cr[i] * soft;
          const f = far > reach ? reach / far : 1;
          this.pos[j] = gx + x * f; this.pos[j + 1] = gy + y * f; this.pos[j + 2] = gz + z * f;
        }
        for (let i = 0; i < this.pos.length; i++) this.vel[i] = (this.pos[i] - old[i]) / h;
      }
    }
    this.write();
  }

  /** The cloth without single points that stick out, which would show as lumps along the outline. */
  _even() {
    const { n, pos, goal } = this;
    const list = this.m.sa;
    const shift = this.shift ??= new Float32Array(n * 3);
    const sum = this.sum ??= new Float32Array(n * 4);
    for (let i = 0; i < shift.length; i++) shift[i] = pos[i] - goal[i];
    for (let round = 0; round < 3; round++) {
      sum.fill(0);
      for (let i = 0; i < list.length; i += 2) {
        const [a, b] = [list[i], list[i + 1]];
        for (let k = 0; k < 3; k++) { sum[a * 4 + k] += shift[b * 3 + k]; sum[b * 4 + k] += shift[a * 3 + k]; }
        sum[a * 4 + 3]++; sum[b * 4 + 3]++;
      }
      for (let i = 0; i < n; i++) if (sum[i * 4 + 3]) for (let k = 0; k < 3; k++) shift[i * 3 + k] = (shift[i * 3 + k] + sum[i * 4 + k] / sum[i * 4 + 3]) / 2;
    }
    const even = this.even ??= new Float32Array(n * 3);
    for (let i = 0; i < even.length; i++) even[i] = goal[i] + shift[i];
    return even;
  }

  /** Offset, local turn and center of every point, read by the hoodie's vertex shader. */
  write() {
    const { n, goal } = this;
    const pos = this._even();
    const data = this.texture.image.data;
    const turn = this.turn ??= new Float32Array(n * 4);
    turn.fill(0);
    const list = this.m.sa;
    for (let i = 0; i < list.length; i += 2) {
      const a = list[i] * 3, b = list[i + 1] * 3;
      const ex = goal[b] - goal[a], ey = goal[b + 1] - goal[a + 1], ez = goal[b + 2] - goal[a + 2];
      const dx = pos[b] - pos[a] - ex, dy = pos[b + 1] - pos[a + 1] - ey, dz = pos[b + 2] - pos[a + 2] - ez;
      const c = [ey * dz - ez * dy, ez * dx - ex * dz, ex * dy - ey * dx, ex * ex + ey * ey + ez * ez];
      for (const p of [list[i] * 4, list[i + 1] * 4]) for (let k = 0; k < 4; k++) turn[p + k] += c[k];
    }
    for (let i = 0; i < n; i++) {
      const w = 1.5 / Math.max(turn[i * 4 + 3], 1e-9);
      for (let k = 0; k < 3; k++) {
        data[i * 4 + k] = pos[i * 3 + k] - goal[i * 3 + k];
        data[(n + i) * 4 + k] = Math.max(-0.6, Math.min(0.6, turn[i * 4 + k] * w));
        data[(2 * n + i) * 4 + k] = goal[i * 3 + k];
      }
    }
    this.texture.needsUpdate = true;
  }
}
