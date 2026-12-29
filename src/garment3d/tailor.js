export const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;
const AXIS_Z = -0.045;

/** Resizes a garment and the person. All girths and lengths are in centimeters. */
export class Tailor {
  constructor(m, cloth, hoodie, skin) {
    Object.assign(this, { m, cloth, hoodie, skin });
    this.base = { ...m.base };
    this.creased = hoodie.attributes.position.array.slice();
    this.calm = new Float32Array(this.creased.length);
    for (let i = 0; i < this.calm.length; i++) this.calm[i] = m.lo[i % 3] + (m.hp2[i] / 65535) * (m.hi[i % 3] - m.lo[i % 3]);
    this.creasedNormals = hoodie.attributes.normal.array.slice();
    this.fabric = new Float32Array(this.creased.length);
    this.points = m.cp.slice();
    this.gaps = m.cg.slice();
    this.reach = m.cr.slice();
    this.body = m.bp.slice();
    const share = (index, weight, names, scale) => {
      const list = names.map((n) => m.bones.indexOf(n));
      return Float32Array.from({ length: index.length / 4 }, (_, i) => {
        let sum = 0;
        for (let k = 0; k < 4; k++) if (list.includes(index[i * 4 + k])) sum += weight[i * 4 + k] * scale;
        return sum;
      });
    };
    const arms = ['uarmL', 'farmL', 'uarmR', 'farmR'];
    const head = ['head'];
    this.fabricHead = share(m.hsi, m.hsw, head, 1 / 255);
    this.pointHead = share(m.csi, m.csw, head, 1);
    this.bodyHead = share(m.bsi, m.bsw, head, 1 / 255);
    this.fabricArm = share(m.hsi, m.hsw, arms, 1 / 255);
    this.pointArm = share(m.csi, m.csw, arms, 1);
    this.bodyArm = share(m.bsi, m.bsw, [...arms, 'handL', 'handR'], 1 / 255);
    this.sides = new Float32Array(this.creased.length * 2);
    const joint = (name) => m.bind[m.bones.indexOf(name)];
    this.joints = [joint('uarmL'), joint('farmL'), joint('handL')];
    this.headPivot = joint('head');
    this.out = new Float64Array(4);
  }

  /** Mixes the creased cloth with the calm version, 0 to 1. */
  setCreases(amount) {
    if (this.creases === amount) return;
    this.creases = amount;
    const { m, creased, calm, fabric, creasedNormals, sides } = this;
    for (let i = 0; i < fabric.length; i++) fabric[i] = mix(calm[i], creased[i], amount);
    const light = this.hoodie.attributes.aLight;
    for (let i = 0; i < light.array.length; i++) light.array[i] = mix(m.hao2[i], m.hao[i], amount);
    light.needsUpdate = true;
    // Two directions along the fabric at every vertex, used to turn the shading with the new shape.
    for (let i = 0; i < fabric.length; i += 3) {
      const x = mix(m.hn2[i], creasedNormals[i], amount), y = mix(m.hn2[i + 1], creasedNormals[i + 1], amount), z = mix(m.hn2[i + 2], creasedNormals[i + 2], amount);
      const flat = Math.abs(y) < 90;
      const tx = flat ? z : 0, ty = flat ? 0 : -z, tz = flat ? -x : y;
      const l = Math.hypot(tx, ty, tz) || 1;
      const ux = y * tz - z * ty, uy = z * tx - x * tz, uz = x * ty - y * tx;
      const k = Math.hypot(ux, uy, uz) || 1;
      const j = i * 2;
      sides[j] = tx / l; sides[j + 1] = ty / l; sides[j + 2] = tz / l;
      sides[j + 3] = ux / k; sides[j + 4] = uy / k; sides[j + 5] = uz / k;
    }
  }

  /** Fits a point to the proportions of the tracked person. */
  proportion(o, arm, head) {
    const { width, torso, arms, head: big } = this.person;
    const [sx, sy] = this.joints[0];
    const side = o[0] < 0 ? -1 : 1;
    const wide = mix(width, 1, smooth(1.4, 1.5, o[1]));
    const down = o[1] < sy ? mix(torso, arms, arm) : 1;
    let x = mix(o[0] * wide, side * sx * width + o[0] - side * sx, arm);
    let y = sy + (o[1] - sy) * down;
    let z = AXIS_Z + (o[2] - AXIS_Z) * mix(wide, 1, arm);
    if (head > 0) {
      const [hx, hy, hz] = this.headPivot;
      const s = mix(1, big, head);
      x = hx + (x - hx) * s; y = hy + (y - hy) * s; z = hz + (z - hz) * s;
    }
    o[0] = x; o[1] = y; o[2] = z;
    return o;
  }

  /** New place of one point. `arm` says how much it belongs to a sleeve, `gap` how far it is from the body. */
  place(x, y, z, arm, gap, head = 0) {
    const p = this.p;
    const up = smooth(1.02, 1.22, y);
    const fade = 1 - smooth(1.3, 1.47, y);
    const wide = 1 + (mix(p.waist, p.chest, up) - 1) * fade;
    const person = 1 + (mix(p.bodyWaist, p.bodyChest, up) - 1) * fade;
    const dz = z - AXIS_Z;
    const r = Math.hypot(x, dz) || 1e-6;
    const inner = Math.max(r - gap, 0) * person;
    const radius = Math.max(r * wide, inner + Math.min(gap, 0.003 + gap * 0.25));
    const s = radius / r;
    let nx = x * s, ny = y - p.length * Math.min(1, Math.max(0, (1.28 - y) / (1.225 - this.m.cut.hem))), nz = AXIS_Z + dz * s;
    let clear = radius - inner;
    if (arm > 0.002 && this.m.cut.sleeves) {
      const { cuff, ribbed } = this.m.cut;
      const sign = x < 0 ? -1 : 1;
      const [a, b, c] = this.joints;
      const low = y < b[1];
      const [from, to] = low ? [b, c] : [a, b];
      const t = Math.min(1.3, Math.max(0, (y - from[1]) / (to[1] - from[1])));
      const cx = mix(from[0], to[0], t) * sign, cz = mix(from[2], to[2], t);
      const wider = 1 + (p.sleeveWidth - 1) * (1 - smooth(1.25, 1.42, y)) * (ribbed ? mix(0.35, 1, smooth(cuff + 0.045, cuff + 0.165, y)) : 1);
      const bend = smooth(b[1] - 0.09, b[1] + 0.09, y);
      const d1 = this.d1, d2 = this.d2;
      const along = p.sleeve * Math.min(1, Math.max(0, (1.36 - y) / (1.305 - cuff)));
      const ax = cx + (x - cx) * wider + mix(d2[0], d1[0], bend) * sign * along;
      const ay = y + mix(d2[1], d1[1], bend) * along;
      const az = cz + (z - cz) * wider + mix(d2[2], d1[2], bend) * along;
      nx = mix(nx, ax, arm); ny = mix(ny, ay, arm); nz = mix(nz, az, arm);
      clear = mix(clear, Math.max(gap + (wider - 1) * 0.05, 0.002), arm);
    }
    const o = this.out;
    o[0] = nx; o[1] = ny; o[2] = nz; o[3] = clear;
    return this.proportion(o, arm, head);
  }

  apply(size, person, creases) {
    const { base, m } = this;
    this.person = person;
    this.setCreases(creases);
    const dir = (a, b) => { const v = b.map((q, k) => q - a[k]); const l = Math.hypot(...v); return v.map((q) => q / l); };
    this.d1 = dir(this.joints[0], this.joints[1]);
    this.d2 = dir(this.joints[1], this.joints[2]);
    const p = this.p = {
      chest: size.chest / base.chest, waist: size.waist / base.waist, sleeveWidth: m.cut.sleeves ? size.sleeveWidth / base.sleeveWidth : 1,
      bodyChest: size.bodyChest / base.bodyChest, bodyWaist: size.bodyWaist / base.bodyWaist,
      length: (size.length - base.length) / 100, sleeve: m.cut.sleeves ? (size.sleeve - base.sleeve) / 100 : 0,
    };
    const { position, normal } = this.hoodie.attributes;
    const hem = new Float32Array(48).fill(9);
    const angle = (x, z) => ((Math.atan2(x, z + 0.05) + Math.PI) / (2 * Math.PI)) * 48;
    const f = this.fabric, sides = this.sides, step = 0.002;
    for (let v = 0, i = 0; v < this.fabricArm.length; v++, i += 3) {
      const arm = this.fabricArm[v], gap = m.hg[v], j = i * 2, head = this.fabricHead[v];
      let o = this.place(f[i], f[i + 1], f[i + 2], arm, gap, head);
      const x = o[0], y = o[1], z = o[2];
      o = this.place(f[i] + sides[j] * step, f[i + 1] + sides[j + 1] * step, f[i + 2] + sides[j + 2] * step, arm, gap, head);
      const ax = o[0] - x, ay = o[1] - y, az = o[2] - z;
      o = this.place(f[i] + sides[j + 3] * step, f[i + 1] + sides[j + 4] * step, f[i + 2] + sides[j + 5] * step, arm, gap, head);
      const bx = o[0] - x, by = o[1] - y, bz = o[2] - z;
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const l = 127 / (Math.hypot(nx, ny, nz) || 1);
      if (arm < 0.08 && f[i + 1] < m.cut.hem + 0.185) {
        const k = Math.min(47, Math.floor(angle(x, z)));
        hem[k] = Math.min(hem[k], Math.hypot(x, z + 0.05) / person.width);
      }
      position.array[i] = x; position.array[i + 1] = y; position.array[i + 2] = z;
      normal.array[i] = nx * l; normal.array[i + 1] = ny * l; normal.array[i + 2] = nz * l;
    }
    position.needsUpdate = normal.needsUpdate = true;
    const loose = Math.max(0.35, 1 + 2.5 * (Math.min(p.chest / p.bodyChest, p.waist / p.bodyWaist) - 1));
    for (let v = 0, i = 0; v < m.cg.length; v++, i += 3) {
      const c = this.points;
      const o = this.place(c[i], c[i + 1], c[i + 2], this.pointArm[v], this.gaps[v], this.pointHead[v]);
      m.cp[i] = o[0]; m.cp[i + 1] = o[1]; m.cp[i + 2] = o[2];
      m.cg[v] = o[3];
      m.cr[v] = this.reach[v] * mix(loose, 1, this.pointArm[v]);
    }
    this.cloth.measure();
    // The person: wrists fit inside the cuffs and trousers inside the hem, wherever those now are.
    const b = this.body, out = m.bp;
    const [shoulder, elbow, hand] = this.joints;
    const { cuff, ribbed, sleeves, skirt } = m.cut;
    for (let v = 0, i = 0; v < m.bm.length; v++, i += 3) {
      let x = b[i], y = b[i + 1], z = b[i + 2];
      if (m.bm[v] === 0 && this.bodyArm[v] > 0.25) {
        // Height above the end of the sleeve.
        const h = y + p.sleeve - cuff;
        const inside = ribbed ? 0.22 * smooth(-0.03, 0, h) + 0.35 * smooth(0.015, 0.045, h) + 0.3 * smooth(0.045, 0.075, h) : 0.6 * smooth(0, 0.06, h);
        const keep = sleeves ? 1 - inside : 1;
        const [from, to] = y < elbow[1] ? [elbow, hand] : [shoulder, elbow];
        const t = Math.min(1, Math.max(0, (y - from[1]) / (to[1] - from[1])));
        const cx = mix(from[0], to[0], t) * (x < 0 ? -1 : 1), cz = mix(from[2], to[2], t);
        x = cx + (x - cx) * keep; z = cz + (z - cz) * keep;
      } else if (m.bm[v] === 1 && !skirt) {
        const grow = 1 + (p.bodyWaist - 1) * smooth(0.72, 0.98, y);
        x *= grow; z = -0.05 + (z + 0.05) * grow;
        const h = y + p.length - m.cut.hem;
        const r = Math.hypot(x, z + 0.05) || 1e-6;
        const k = Math.floor(angle(x, z)) + 47;
        const room = Math.min(hem[k % 48], hem[(k + 1) % 48], hem[(k + 2) % 48]) - (m.cut.open ? 0.045 + 0.03 * smooth(0.005, 0.05, h) : 0.02 + 0.055 * smooth(-0.05, 0.02, h));
        const s = 1 - smooth(-0.215, -0.015, h) * Math.min(1, Math.max(0, 1 - room / r));
        x *= s; z = -0.05 + (z + 0.05) * s;
      }
      const o = this.out;
      o[0] = x; o[1] = y; o[2] = z;
      this.proportion(o, m.bm[v] === 0 ? Math.min(1, this.bodyArm[v]) : 0, this.bodyHead[v]);
      out[i] = o[0]; out[i + 1] = o[1]; out[i + 2] = o[2];
    }
    this.skin.attributes.position.needsUpdate = true;
    this.joint = Object.fromEntries(m.bones.map((name, i) => {
      const o = this.out;
      [o[0], o[1], o[2]] = m.bind[i];
      const place = this.proportion(o, /arm|hand/.test(name) ? 1 : 0, 0);
      return [name, [place[0], place[1], place[2]]];
    }));
  }
}
