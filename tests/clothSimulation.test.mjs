import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initRustPhysics, buildRustAvatar, rustClothStretch } from '../src/physics/rustPhysics.js';
import { fitBodyUnderGarment } from '../src/avatar/garmentClearance.js';
import { buildGarmentMesh } from '../src/clothes/garmentMesh.js';
import { GARMENT_CATALOG } from '../src/clothes/garmentCatalog.js';
import { ClothSimulation } from '../src/physics/clothSimulation.js';
import { KinectFittingController } from '../src/vision/kinectControls.js';
import { OneEuroFilter, PoseLandmarkSmoother } from '../src/vision/oneEuroFilter.js';
import { settleDepth } from '../src/vision/bodyShape.js';
import { sortParts } from '../src/vision/maskParts.js';
import { Silhouette } from '../src/vision/silhouette.js';
import { GarmentCloth } from '../src/garment3d/garmentCloth.js';
import { FasterDelegate } from '../src/vision/fasterDelegate.js';
import { sleevesAreClothes } from '../src/vision/maskParts.js';
import { LivePoseTracker } from '../src/vision/livePoseTracker.js';

await initRustPhysics(readFileSync(new URL('../public/wasm/cloth_physics.wasm', import.meta.url)));

function makeSyntheticLandmarks(t = 0) {
  const sway = Math.sin(t * 2.0) * 0.06;
  const armLift = Math.max(0, Math.sin(t * 3.0)) * 0.25;
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.9 }));

  lm[11] = { x: 0.62 + sway, y: 0.30, z: -0.05, visibility: 0.99 };
  lm[12] = { x: 0.38 + sway, y: 0.31, z: 0.04, visibility: 0.99 };
  lm[13] = { x: 0.69 + sway, y: 0.48 - armLift, z: -0.08, visibility: 0.95 };
  lm[14] = { x: 0.31 + sway, y: 0.49, z: 0.02, visibility: 0.95 };
  lm[15] = { x: 0.72 + sway, y: 0.63 - armLift * 1.4, z: -0.14, visibility: 0.95 };
  lm[16] = { x: 0.28 + sway, y: 0.64, z: -0.02, visibility: 0.95 };
  lm[23] = { x: 0.58 + sway * 0.6, y: 0.67, z: 0.0, visibility: 0.96 };
  lm[24] = { x: 0.42 + sway * 0.6, y: 0.67, z: 0.0, visibility: 0.96 };
  return lm;
}

// 1. OneEuroFilter tests
{
  const filter = new OneEuroFilter({ minCutoff: 1.5, beta: 0.05 });
  const a = filter.filter(0.5, 0.0);
  const b = filter.filter(0.55, 0.016);
  const c = filter.filter(0.51, 0.033);
  assert.ok(Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c));
  assert.ok(Math.abs(b - 0.5) < 0.05, 'Filter should damp sudden spike');

  const smoother = new PoseLandmarkSmoother(33);
  const smoothed = smoother.smooth(makeSyntheticLandmarks(0.1), 0.1);
  assert.equal(smoothed.length, 33);
  assert.ok(Number.isFinite(smoothed[11].x));
}

// 2. Body rig extraction (mirrored, unmirrored, 3D 360-degree orientation & 2 bicep points per arm)
{
  const lm = makeSyntheticLandmarks(0);
  const rigMirrored = ClothSimulation.extractBodyRig(lm, 16 / 9, true);
  assert.ok(rigMirrored, 'Should extract mirrored rig');
  assert.ok(rigMirrored.shL.x < rigMirrored.shR.x, 'Mirrored shL should be screen-left of shR');
  assert.ok(rigMirrored.forward.z > 0, 'Facing camera should have forward.z > 0');

  // Verify 2 bicep stations per arm at 1/3 and 2/3 between shoulder and elbow
  assert.ok(rigMirrored.biL1 && rigMirrored.biL2, 'Should include 2 left bicep points');
  assert.ok(rigMirrored.biR1 && rigMirrored.biR2, 'Should include 2 right bicep points');
  const midL1 = rigMirrored.shL.y + (rigMirrored.elL.y - rigMirrored.shL.y) * 0.33;
  assert.ok(Math.abs(rigMirrored.biL1.y - midL1) < 1e-4, 'biL1 should lie 1/3 along left upper arm');

  // 90-degree profile turn: shoulders overlap in X, separated in Z
  const lmSide = makeSyntheticLandmarks(0);
  lmSide[11] = { x: 0.51, y: 0.30, z: -0.22, visibility: 0.99 };
  lmSide[12] = { x: 0.49, y: 0.30, z: 0.22, visibility: 0.99 };
  const rigSide = ClothSimulation.extractBodyRig(lmSide, 16 / 9, true);
  assert.ok(Math.abs(rigSide.forward.x) > 0.7, 'Profile turn should rotate forward vector sideways');
  assert.ok(rigSide.shoulderWidth > 0.25, '3D shoulder width should not collapse in side view');

  // 180-degree back turn: left & right shoulders swap screen sides
  const lmBack = makeSyntheticLandmarks(0);
  lmBack[11] = { x: 0.38, y: 0.30, z: 0.02, visibility: 0.99 };
  lmBack[12] = { x: 0.62, y: 0.30, z: -0.02, visibility: 0.99 };
  const rigBack = ClothSimulation.extractBodyRig(lmBack, 16 / 9, true);
  assert.ok(rigBack.forward.z < 0, 'Turning 180° around should point forward.z away from camera');

  const rigUnmirrored = ClothSimulation.extractBodyRig(lm, 16 / 9, false);
  assert.ok(rigUnmirrored.shL.x < rigUnmirrored.shR.x, 'Unmirrored shL should still be screen-left');
}

// 3. Sewn garment meshes, drape, body collision and fabric behavior
{
  const options = { sizeScale: 1, lengthScale: 1, crinkleIntensity: 1, windStrength: 0.12 };

  /** Largest depth of torso cloth inside the chest and waist, in shoulder widths. */
  function torsoPenetration(sim, mesh, rig) {
    let deepest = 0;
    for (let v = 0; v < mesh.renderMap.length; v++) {
      if (mesh.params[mesh.renderMap[v] * 8] !== 0) continue;
      const d = [sim.pos[v * 3] - rig.shMid.x, sim.pos[v * 3 + 1] - rig.shMid.y, sim.pos[v * 3 + 2] - rig.shMid.z];
      const along = (axis) => d[0] * axis.x + d[1] * axis.y + d[2] * axis.z;
      const below = along(rig.down) / rig.torsoHeight;
      if (below < 0.3 || below > 0.9) continue;
      const S = sim.smoothedShoulderW;
      // The narrowest half-width and half-depth of the torso in this range.
      const e = Math.hypot(along(rig.right) / (0.395 * S), along(rig.forward) / (0.25 * S));
      deepest = Math.max(deepest, (1 - e) * 0.25);
    }
    return deepest;
  }

  for (const garment of GARMENT_CATALOG) {
    const mesh = buildGarmentMesh(garment.silhouette);

    // Only the neck, hem and cuffs (or vest armholes) may have open edges.
    const edges = new Map();
    for (let t = 0; t < mesh.triangles.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const a = mesh.renderMap[mesh.triangles[t + k]];
        const b = mesh.renderMap[mesh.triangles[t + ((k + 1) % 3)]];
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    assert.ok([...edges.values()].every((uses) => uses <= 2), `${garment.id} should be a clean surface`);
    const next = new Map();
    for (const [key, uses] of edges) {
      if (uses !== 1) continue;
      const [a, b] = key.split('_');
      next.set(a, [...(next.get(a) ?? []), b]);
      next.set(b, [...(next.get(b) ?? []), a]);
    }
    let openings = 0;
    const seen = new Set();
    for (const start of next.keys()) {
      if (seen.has(start)) continue;
      openings++;
      const stack = [start];
      while (stack.length) {
        const point = stack.pop();
        if (seen.has(point)) continue;
        seen.add(point);
        stack.push(...next.get(point));
      }
    }
    assert.equal(openings, 4, `${garment.id} should open only at the neck, hem and two arms`);

    // Moving at 60 FPS and at a slow 15 FPS must both stay stable.
    for (const dt of [1 / 60, 1 / 15]) {
      const sim = new ClothSimulation();
      sim.setMesh(mesh);
      let rig = null;
      for (let t = 0; t < 1.5; t += dt) {
        rig = sim.step(makeSyntheticLandmarks(t), garment, { dt, aspect: 16 / 9, mirrored: true, userOptions: options });
        assert.ok(rig, `Simulation step failed for ${garment.id}`);
      }
      assert.ok(sim.pos.every(Number.isFinite) && sim.normals.every(Number.isFinite) && sim.crinkle.every(Number.isFinite));
      assert.ok(Math.max(...sim.crinkle) > 0.02, `Expected folds in ${garment.id}`);
      const depth = torsoPenetration(sim, mesh, rig);
      assert.ok(depth < 0.02, `${garment.id} should stay outside the body, got ${depth}`);

      let hem = Infinity;
      let top = -Infinity;
      for (let i = 1; i < sim.pos.length; i += 3) {
        hem = Math.min(hem, sim.pos[i]);
        top = Math.max(top, sim.pos[i]);
      }
      assert.ok(top > rig.shMid.y && top < rig.shMid.y + rig.shoulderWidth * 0.6, `${garment.id} should sit on the shoulders`);
      assert.ok(hem < rig.shMid.y - rig.torsoHeight * 0.8, `${garment.id} should reach the hips`);
      assert.ok(hem > rig.shMid.y - rig.torsoHeight * 2.4, `${garment.id} should not stretch to the floor`);
    }
  }

  // Sleeves stay on the arms, and the garment keeps its size, during a full turn with moving arms.
  for (const garment of GARMENT_CATALOG) {
    const mesh = buildGarmentMesh(garment.silhouette);
    for (const fps of garment.silhouette === 'blouse' ? [15, 60, 144] : [15, 60]) {
      const sim = new ClothSimulation();
      sim.setMesh(mesh);
      let size = null;
      for (let f = 0; f < fps * 5; f++) {
        const t = f / fps;
        const turn = Math.max(0, t - 0.7) * 1.4;
        const lift = 0.3 + 1.1 * (1 - Math.cos(t * 2.5));
        const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.9 }));
        const place = (i, x, y) => {
          lm[i] = { x: 0.5 + (x * Math.cos(turn)) / (16 / 9), y, z: (x * Math.sin(turn)) / (16 / 9), visibility: 0.99 };
        };
        for (const [side, shoulder, elbow, wrist, hip] of [[1, 11, 13, 15, 23], [-1, 12, 14, 16, 24]]) {
          place(shoulder, side * 0.13, 0.3);
          place(elbow, side * (0.13 + Math.sin(lift) * 0.17), 0.3 + Math.cos(lift) * 0.17);
          place(wrist, side * (0.13 + Math.sin(lift) * 0.33), 0.3 + Math.cos(lift) * 0.33);
          place(hip, side * 0.08, 0.62);
        }
        const rig = sim.step(lm, garment, { dt: 1 / fps, aspect: 16 / 9, mirrored: true, userOptions: options });
        assert.ok(rig, `${garment.id} failed at ${fps} FPS`);
        // The size is measured during the first half second and then stays fixed.
        if (t > 0.7) size ??= sim.smoothedShoulderW;
        assert.ok(rustClothStretch(0.9) < 1.12, `${garment.id} stretches too much at ${fps} FPS: ${rustClothStretch(0.9)}`);
        if (size) assert.ok(sim.smoothedShoulderW === size, `${garment.id} changed size during the turn: ${sim.smoothedShoulderW / size} at ${f / fps} s`);

        let farthest = 0;
        for (let v = 0; v < mesh.renderMap.length; v++) {
          const part = mesh.params[mesh.renderMap[v] * 8];
          if (!part) continue;
          const [shoulder, elbow, wrist] = part === 1 ? [rig.shL, rig.elL, rig.wrL] : [rig.shR, rig.elR, rig.wrR];
          // Distance on screen, where the arm position is reliable.
          const distance = Math.min(...[[shoulder, elbow], [elbow, wrist]].map(([a, b]) => {
            const [dx, dy] = [b.x - a.x, b.y - a.y];
            const [px, py] = [sim.pos[v * 3] - a.x, sim.pos[v * 3 + 1] - a.y];
            const along = Math.min(1, Math.max(0, (px * dx + py * dy) / Math.max(dx * dx + dy * dy, 1e-9)));
            return Math.hypot(px - dx * along, py - dy * along);
          }));
          farthest = Math.max(farthest, distance / sim.smoothedShoulderW);
        }
        assert.ok(farthest < 0.6, `${garment.id} sleeve left the arm at ${fps} FPS: ${farthest}`);
      }
    }
  }

  // A sudden change of pose must not leave the hem folded upward.
  for (const garment of GARMENT_CATALOG) {
    const mesh = buildGarmentMesh(garment.silhouette);
    const sim = new ClothSimulation();
    sim.setMesh(mesh);
    const vertex = new Map();
    mesh.renderMap.forEach((particle, v) => vertex.set(particle, v));
    const threads = [];
    for (let i = 0; i < mesh.springs.length; i += 3) {
      const [a, b, type] = mesh.springs.subarray(i, i + 3);
      const [heightA, heightB] = [mesh.params[a * 8 + 4], mesh.params[b * 8 + 4]];
      if (type !== 0 || mesh.params[a * 8] || mesh.params[b * 8] || heightA < 0.5) continue;
      threads.push(heightA < heightB ? [vertex.get(a), vertex.get(b)] : [vertex.get(b), vertex.get(a)]);
    }
    for (let f = 0; f < 480; f++) {
      // Jumps between two poses every second, with the body shifted, leaning and lifted.
      const jump = Math.floor(f / 60) % 2;
      const lm = makeSyntheticLandmarks(jump ? 2.1 : 0).map((point) => ({
        ...point, x: point.x + jump * 0.08, y: point.y - jump * 0.05 }));
      assert.ok(sim.step(lm, garment, { dt: 1 / 60, userOptions: options }));
      if (f % 60 !== 59) continue;
      const folded = threads.filter(([upper, lower]) => sim.pos[lower * 3 + 1] > sim.pos[upper * 3 + 1]).length;
      assert.ok(folded < threads.length * 0.03, `${garment.id} hem stays folded: ${folded} of ${threads.length}`);
    }
  }

  // A light, soft fabric moves more in the wind than heavy denim in the same cut.
  const mesh = buildGarmentMesh('dress');
  const dress = GARMENT_CATALOG.find((item) => item.silhouette === 'dress');
  const movement = ['chiffon', 'denim'].map((materialType) => {
    const sim = new ClothSimulation();
    sim.setMesh(mesh);
    let total = 0;
    for (let f = 0; f < 150; f++) {
      const before = sim.pos.slice();
      sim.step(makeSyntheticLandmarks(0), { ...dress, materialType }, { userOptions: { ...options, windStrength: 0.12 } });
      if (f > 60) for (let i = 0; i < before.length; i++) total += Math.abs(sim.pos[i] - before[i]);
    }
    return total;
  });
  assert.ok(movement[0] > movement[1] * 1.5, `Chiffon should move more than denim: ${movement}`);
}

// 4. Kinect Fitting Mode dwell & two-hand stretch tests
{
  const noop = () => {};
  const mockCtx = {
    setTransform: noop,
    clearRect: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    roundRect: noop,
    fill: noop,
    stroke: noop,
    arc: noop,
    moveTo: noop,
    lineTo: noop,
    setLineDash: noop,
    fillText: noop,
    measureText: () => ({ width: 80 }),
  };
  const mockCanvas = {
    width: 0,
    height: 0,
    classList: { toggle: noop },
    getContext: () => mockCtx,
    getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 }),
  };

  let options = { sizeScale: 1.0, lengthScale: 1.0, crinkleIntensity: 1.0 };
  let stepped = 0;

  const kinect = new KinectFittingController(mockCanvas, {
    getOptions: () => options,
    onAdjustOptions: (patch) => {
      options = { ...options, ...patch };
    },
    onResetOptions: () => {
      options = { sizeScale: 1.0, lengthScale: 1.0, crinkleIntensity: 1.0 };
    },
    onStepGarment: (delta) => {
      stepped += delta;
    },
  });

  kinect.resize(800, 600);
  kinect.setEnabled(true);

  const fitPlus = kinect.tiles.find((t) => t.id === 'fit-plus');
  assert.ok(fitPlus, 'Expected fit-plus tile');

  // Position left hand over fit-plus tile (mirrored = true => lm15.x = 1 - nx)
  const lm = makeSyntheticLandmarks(0);
  const targetNx = (fitPlus.x + fitPlus.w * 0.5) / 800;
  const targetNy = (fitPlus.y + fitPlus.h * 0.5) / 600;
  lm[15] = { x: 1 - targetNx, y: targetNy, z: 0, visibility: 0.99 };
  lm[19] = { x: 1 - targetNx, y: targetNy, z: 0, visibility: 0.99 };
  lm[16] = { x: 0.5, y: 0.8, z: 0, visibility: 0.99 };
  lm[20] = { x: 0.5, y: 0.8, z: 0, visibility: 0.99 };

  for (let i = 0; i < 45; i++) {
    kinect.update(lm, { dt: 0.02, mirrored: true, userOptions: options, garmentName: 'Test' });
  }
  assert.ok(options.sizeScale > 1.0, `Expected dwell on fit-plus to increase sizeScale, got ${options.sizeScale}`);

  // Two-hand stretch test
  kinect.triggerTile('reset-fit');
  assert.equal(options.sizeScale, 1.0);
  // Put both hands in initial stretch position first
  lm[15] = { x: 0.72, y: 0.35, z: 0, visibility: 0.99 };
  lm[19] = { x: 0.72, y: 0.35, z: 0, visibility: 0.99 };
  lm[16] = { x: 0.28, y: 0.35, z: 0, visibility: 0.99 };
  lm[20] = { x: 0.28, y: 0.35, z: 0, visibility: 0.99 };
  kinect.update(lm, { dt: 0.02, mirrored: true, userOptions: options, garmentName: 'Test' });
  kinect.activateStretch(options);
  // Spread hands further apart & lower slightly
  lm[15] = { x: 0.92, y: 0.48, z: 0, visibility: 0.99 };
  lm[19] = { x: 0.92, y: 0.48, z: 0, visibility: 0.99 };
  lm[16] = { x: 0.08, y: 0.48, z: 0, visibility: 0.99 };
  lm[20] = { x: 0.08, y: 0.48, z: 0, visibility: 0.99 };
  kinect.update(lm, { dt: 0.02, mirrored: true, userOptions: options, garmentName: 'Test' });
  assert.ok(options.sizeScale > 1.0, 'Spreading hands should increase sizeScale');
  assert.ok(options.lengthScale > 1.0, 'Lowering hands in stretch mode should increase lengthScale');

  kinect.triggerTile('next-garment');
  assert.equal(stepped, 1);
}

// 5. Four-view avatar reconstruction uses actual geometry and separate photo colors.
{
  const landmarks = makeSyntheticLandmarks(0);
  landmarks[0] = { x: 0.5, y: 0.16, z: 0, visibility: 0.99 };
  landmarks[25] = { x: 0.58, y: 0.80, z: 0, visibility: 0.99 };
  landmarks[26] = { x: 0.42, y: 0.80, z: 0, visibility: 0.99 };
  landmarks[27] = { x: 0.58, y: 0.96, z: 0, visibility: 0.99 };
  landmarks[28] = { x: 0.42, y: 0.96, z: 0, visibility: 0.99 };
  const front = ClothSimulation.extractBodyRig(landmarks, 16 / 9, true);
  const directions = [
    [{ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }],
    [{ x: 0, y: 0, z: -1 }, { x: 1, y: 0, z: 0 }],
    [{ x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }],
    [{ x: 0, y: 0, z: 1 }, { x: -1, y: 0, z: 0 }],
  ];
  const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];
  const captures = directions.map(([right, forward], index) => {
    const pixels = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < pixels.length; i += 4) pixels.set([...colors[index], 255], i);
    return { width: 64, height: 64, pixels, rig: { ...front, right, forward, down: { x: 0, y: -1, z: 0 } },
      landmarks, mirrored: true, aspect: 16 / 9, demo: false };
  });
  const mesh = buildRustAvatar(captures, 0.12);
  assert.ok(mesh.positions.length > 1000, 'Rust should build a volumetric body mesh');
  assert.equal(mesh.positions.length, mesh.normals.length);
  assert.equal(mesh.positions.length, mesh.colors.length);
  assert.ok(mesh.indices.every((i) => i < mesh.positions.length / 3), 'All triangle indices must be valid');
  assert.ok(mesh.positions.every(Number.isFinite));
  assert.ok(mesh.colors.every((value) => Number.isFinite(value) && value >= 0 && value <= 1));
  let red = false, green = false, blue = false, yellow = false;
  for (let i = 0; i < mesh.colors.length; i += 3) {
    const [r, g, b] = mesh.colors.subarray(i, i + 3);
    red ||= r > 0.8 && g < 0.2 && b < 0.2;
    green ||= g > 0.8 && r < 0.2 && b < 0.2;
    blue ||= b > 0.8 && r < 0.2 && g < 0.2;
    yellow ||= r > 0.8 && g > 0.8 && b < 0.2;
  }
  assert.ok(red && green && blue && yellow, 'All four photo views must contribute surface colors');
  assert.throws(() => buildRustAvatar(captures.slice(0, 3), 0.12), /Four completed/);
}

// A frozen garment should hide intersections from the estimated body beneath it.
{
  const positions = new Float32Array([0, 0, 0.5, 2, 0, 0.5]);
  const panel = {
    geometry: {
      index: { array: new Uint16Array([0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6]) },
      attributes: {
        position: { array: new Float32Array([-1,-1,0.2, 1,-1,0.2, -1,1,0.2, 1,1,0.2, -1,-1,-0.2, 1,-1,-0.2, -1,1,-0.2, 1,1,-0.2]) },
        uv: { array: new Float32Array([0,0, 1,0, 0,1, 1,1, 0,0, 1,0, 0,1, 1,1]) },
      },
    },
    material: { map: { flipY: false, image: { width: 2, height: 2, getContext: () => ({ getImageData: () => ({ data: new Uint8Array(16).fill(255) }) }) } } },
  };
  assert.ok(fitBodyUnderGarment(positions, { children: [panel] }));
  assert.ok(positions[2] < 0.2, 'Body inside the shirt should be behind its surface');
  assert.equal(positions[5], 0.5, 'Exposed body geometry should stay in place');
}

// Live tracking keeps one inference in flight, discards stale poses and synchronizes scans.
{
  const globals = ['Worker', 'OffscreenCanvas', 'createImageBitmap'];
  const saved = globals.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  let worker;
  try {
    globalThis.Worker = class {
      // The first worker tracks the body, the second one makes the cut-out.
      constructor() { worker ??= this; this.messages = []; }
      postMessage(data) {
        this.messages.push(data);
        if (data.type === 'init' && worker === this) this.onmessage({ data: { type: 'ready', delegate: 'GPU' } });
      }
      terminate() {}
    };
    globalThis.OffscreenCanvas = class {};
    globalThis.createImageBitmap = async () => ({ close() {} });
    const tracker = new LivePoseTracker();
    await tracker.init();
    const video = { readyState: 2, currentTime: 1 };
    const pose = makeSyntheticLandmarks(0);
    const frames = () => worker.messages.filter((message) => message.type === 'frame');

    assert.equal(tracker.detect(video, 100), null);
    await Promise.resolve();
    assert.equal(frames().length, 1);
    worker.onmessage({ data: { type: 'pose', pose, generation: frames()[0].generation, timestamp: 100 } });
    assert.equal(tracker.detect(video, 120), pose);
    video.currentTime = 2;
    assert.equal(tracker.detect(video, 140), pose);
    video.currentTime = 3;
    tracker.detect(video, 160);
    await Promise.resolve();
    assert.equal(frames().length, 2, 'Only one frame may be in flight');
    assert.equal(tracker.detect(video, 1700), null, 'A stalled worker must not keep a stale pose visible');

    tracker.reset();
    worker.onmessage({ data: { type: 'pose', pose, generation: frames()[1].generation, timestamp: 140 } });
    assert.equal(tracker.detect(video, 1720), null, 'A previous source must not restore its pose');
    await Promise.resolve();
    tracker.local.init = async () => { tracker.local.ready = true; };
    tracker.local.setScanMode = async (enabled) => { tracker.local.scanMode = enabled; };
    tracker.local.detect = () => pose;
    await tracker.setScanMode(true);
    assert.equal(tracker.detect(video, 1740, true), pose, 'A scan must use the synchronous tracker');
    await tracker.setScanMode(false);
    assert.equal(tracker.detect(video, 1760), null);
    tracker.dispose();
  } finally {
    globals.forEach((name, i) => {
      if (saved[i]) Object.defineProperty(globalThis, name, saved[i]);
      else delete globalThis[name];
    });
  }
}

// A dark door beside a dark top must not widen the garment or pull it sideways.
{
  const size = 100;
  const data = new Uint8Array(size * size * 4);
  const fill = (from, to) => { for (let y = 20; y < 95; y++) for (let x = from; x < to; x++) data[(y * size + x) * 4 + 3] = 255; };
  const pose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.1, visibility: 0 }));
  [[11, 0.62, 0.25], [12, 0.38, 0.25], [23, 0.57, 0.62], [24, 0.43, 0.62]].forEach(([i, x, y]) => { pose[i] = { x, y, visibility: 1 }; });
  const measure = (to) => {
    data.fill(0);
    fill(38, to);
    const silhouette = new Silhouette();
    for (let i = 0; i < 60; i++) silhouette.update({ data, size, crop: [0, 0, 1, 1] }, pose, 1, 0.24);
    return silhouette;
  };
  const [plain, door] = [measure(62), measure(74)];
  assert.ok(door.girth.waist < plain.girth.waist * 1.15, 'The door must not count as body');
  assert.ok(Math.abs(door.offset) < 0.24 * 0.08, 'The garment must stay on the shoulders');
}

// A slow graphics card is compared with the processor once, and the faster one stays.
{
  const run = (gpu, cpu) => {
    const choice = new FasterDelegate(40);
    let delegate = 'GPU';
    for (let i = 0; i < 40; i++) delegate = choice.add(delegate, delegate === 'GPU' ? gpu : cpu) ?? delegate;
    return delegate;
  };
  assert.equal(run(20, 5), 'GPU');
  assert.equal(run(120, 60), 'CPU');
  assert.equal(run(120, 300), 'GPU');
}

// Dark sleeves that were labeled as skin become clothes, skin in the shade stays skin.
{
  const colors = { skin: [0.8, 0.6, 0.5], middle: [0.1, 0.1, 0.12], sides: null };
  const data = new Uint8Array([0, 200, 0, 20, 0, 200, 0, 20]);
  sleevesAreClothes(data, [30, 28, 32, 255, 110, 82, 69, 255], colors, () => false);
  assert.deepEqual([...data], [0, 0, 0, 220, 0, 200, 0, 20]);
}

// A person who stands slightly turned is measured once, and the garment is not recut again.
{
  const sim = new ClothSimulation();
  const turned = (width) => ({
    shoulderWidth: width, torsoHeight: 0.7, forward: { x: -0.28, y: -0.14, z: 0.95 },
    ...Object.fromEntries(['shL', 'elL', 'wrL', 'shR', 'elR', 'wrR'].map((name, i) => [name, { x: i * 0.1, y: 0, z: 0 }])),
  });
  for (let i = 0; i < 30; i++) sim.measure(turned(0.55), 1 / 30);
  assert.ok(sim.locked);
  const size = sim.smoothedShoulderW;
  for (let i = 0; i < 60; i++) sim.measure(turned(0.55 + Math.sin(i) * 0.02), 1 / 30);
  assert.equal(sim.smoothedShoulderW, size);
}

// Fabric swings a little after a sudden stop, then rests within half a second at any picture rate.
for (const rate of [12, 30, 60]) {
  const cloth = new GarmentCloth({
    cg: Float32Array.of(0, 0), cr: Float32Array.of(0.3, 0.3), cp: Float32Array.of(0, 1, 0, 0, 0.9, 0), cn: Float32Array.of(0, 0, 1, 0, 0, 1),
    csi: Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0), csw: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0), sa: Uint16Array.of(0, 1), sb: Uint16Array.of(),
  });
  const bone = (x) => Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1);
  for (let i = 0; i <= rate; i++) cloth.step(bone(Math.min(0.2, (i / rate) * 0.8)), 1 / rate, 1);
  assert.ok(Math.abs(cloth.pos[3] - 0.2) < 0.004, `cloth still moves at ${rate} pictures per second`);
}

// The person's own width is read from the mask.
{
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 60; y < 250; y++) for (let x = 0; x < size; x++) if (Math.abs(x - 128) < 30) data[(y * size + x) * 4 + 3] = 255;
  const pose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }));
  Object.assign(pose[11], { x: 0.6, y: 0.3 });
  Object.assign(pose[12], { x: 0.4, y: 0.3 });
  for (const [i, x] of [[23, 0.56], [24, 0.44]]) Object.assign(pose[i], { x, y: 0.6 });
  const silhouette = new Silhouette();
  for (let i = 0; i < 60; i++) silhouette.update({ data, size, crop: [0, 0, 1, 1] }, pose, 1);
  assert.ok(silhouette.girth.chest > 1.15 && silhouette.girth.chest <= 1.3);
}

// Beards stay part of the face, held things stay with the hand, and bare arms are told from sleeves.
{
  const size = 200;
  const pose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.95, visibility: 1 }));
  const put = (points) => Object.entries(points).forEach(([i, [x, y]]) => Object.assign(pose[i], { x, y }));
  put({ 2: [0.53, 0.2], 5: [0.47, 0.2], 7: [0.57, 0.22], 8: [0.43, 0.22], 9: [0.52, 0.26], 10: [0.48, 0.26] });
  put({ 11: [0.65, 0.4], 13: [0.72, 0.6], 15: [0.72, 0.8], 17: [0.71, 0.86], 19: [0.73, 0.86] });
  put({ 12: [0.35, 0.4], 14: [0.28, 0.6], 16: [0.42, 0.44], 18: [0.45, 0.41], 20: [0.46, 0.42] });
  const make = (sleeve) => {
    const data = new Uint8Array(size * size * 4);
    const other = new Float32Array(size * size);
    const paint = (x0, x1, y0, y1, channel) => {
      for (let y = y0 * size; y < y1 * size; y++) for (let x = x0 * size; x < x1 * size; x++) {
        const i = Math.round(y) * size + Math.round(x);
        data.fill(0, i * 4, i * 4 + 4);
        data[i * 4 + channel] = 255;
      }
    };
    paint(0.35, 0.65, 0.38, 0.95, 3);
    paint(0.68, 0.76, 0.4, 0.62, sleeve);
    paint(0.68, 0.76, 0.62, 0.9, sleeve);
    paint(0.45, 0.55, 0.15, 0.25, 2);
    paint(0.46, 0.54, 0.25, 0.3, 3); // a beard labeled as clothes
    paint(0.44, 0.47, 0.36, 0.41, 3); // a phone in the raised hand
    for (let y = 72; y < 82; y++) for (let x = 88; x < 94; x++) other[y * size + x] = 1;
    return [{ data, size, crop: [0, 0, 1, 1] }, other];
  };
  const at = ({ data }, x, y) => [...data.slice((Math.round(y * size) * size + Math.round(x * size)) * 4).slice(0, 4)];
  const [bare, things] = make(1);
  const { sleeves: arms, ends } = sortParts(bare, things, pose, 1);
  assert.ok(ends[0] < 0.4);
  assert.deepEqual(at(bare, 0.5, 0.28), [0, 0, 255, 0]);
  assert.deepEqual(at(bare, 0.455, 0.385), [0, 255, 0, 0]);
  assert.deepEqual(at(bare, 0.5, 0.7), [0, 0, 0, 255]);
  assert.equal(arms[0][1], 0);
  const covered = sortParts(...make(3), pose, 1);
  assert.equal(covered.sleeves[0][1], 1);
  assert.equal(covered.ends[0], null);
}

// Someone who turns sideways keeps believable shoulders, however deep the tracker guesses.
{
  const pose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  Object.assign(pose[11], { x: 0.24, y: 0.5, z: 0.38 });
  Object.assign(pose[12], { x: 0.16, y: 0.43, z: -0.24 });
  Object.assign(pose[23], { x: 0.26, y: 1.11, z: 0.16 });
  Object.assign(pose[24], { x: 0.18, y: 1.08, z: -0.16 });
  const aspect = 16 / 9;
  const settled = settleDepth(pose, aspect);
  const width = Math.hypot(0.08 * 2 * aspect, 0.14, (settled[11].z - settled[12].z) * aspect * 1.15);
  assert.ok(width < 0.95 && width > 0.75, `shoulders are ${width}`);
  // Facing the camera, nothing changes.
  Object.assign(pose[11], { x: 0.6, y: 0.3, z: 0.01 });
  Object.assign(pose[12], { x: 0.4, y: 0.3, z: -0.01 });
  assert.equal(settleDepth(pose, aspect), pose);
}

console.log(`All cloth simulation, pose rig and four-view avatar tests passed (${GARMENT_CATALOG.length} garments verified).`);
