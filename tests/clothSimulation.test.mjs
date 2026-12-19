import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initRustPhysics, buildRustAvatar } from '../src/physics/rustPhysics.js';
import { fitBodyUnderGarment } from '../src/avatar/garmentClearance.js';
import { GARMENT_CATALOG } from '../src/clothes/garmentCatalog.js';
import { createGarmentFromPrompt } from '../src/clothes/garmentStylist.js';
import { ClothSimulation } from '../src/physics/clothSimulation.js';
import { KinectFittingController } from '../src/vision/kinectControls.js';
import { OneEuroFilter, PoseLandmarkSmoother } from '../src/vision/oneEuroFilter.js';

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

// 3. 3D Front+Back+Side-Width topology, shoulder alignment & crinkle response across garments
{
  for (const garment of GARMENT_CATALOG) {
    const sim = new ClothSimulation();
    assert.equal(sim.count, sim.sheetCount * 2, 'Back panel must have exact same vertex count as Front');
    // Connect representative left/right torso boundary edges without adding vertices
    sim.setSideEdges([
      { a: 10, b: 10 + (sim.cols + 1), flip: false },
      { a: 22, b: 22 + (sim.cols + 1), flip: true },
    ]);
    assert.equal(sim.sideIndices.length, 12, 'Side edges should emit direct Front<->Back triangles with 0 extra vertices');

    let maxCrinkle = 0;
    let lastRig = null;

    for (let frame = 0; frame < 90; frame++) {
      const t = frame * (1 / 60);
      const lm = makeSyntheticLandmarks(t);
      lastRig = sim.step(lm, garment, {
        dt: 1 / 60,
        aspect: 16 / 9,
        mirrored: true,
        userOptions: { sizeScale: 1.0, lengthScale: 1.0, crinkleIntensity: 1.0, windStrength: 0.12 },
      });
      assert.ok(lastRig, `Simulation step failed for ${garment.id}`);
    }

    // Verify shoulder seam (v=0.175) sits near shMid.y so collar sits up on the collarbone/shoulders
    const shoulderSeamRow = Math.round(0.175 * sim.rows);
    const centerCol = Math.round(0.5 * sim.cols);
    const seamIdx = shoulderSeamRow * (sim.cols + 1) + centerCol;
    const seamY = sim.pos[seamIdx * 3 + 1];
    assert.ok(
      Math.abs(seamY - lastRig.shMid.y) < 0.05,
      `Shoulder seam (v=0.175) should align with shMid.y for ${garment.id}: seamY=${seamY}, shMidY=${lastRig.shMid.y}`
    );

    for (let i = 0; i < sim.pos.length; i++) {
      assert.ok(Number.isFinite(sim.pos[i]), `Non-finite vertex position in ${garment.id}`);
      assert.ok(Number.isFinite(sim.normals[i]), `Non-finite normal in ${garment.id}`);
    }
    for (let i = 0; i < sim.crinkle.length; i++) {
      assert.ok(Number.isFinite(sim.crinkle[i]), `Non-finite crinkle in ${garment.id}`);
      if (sim.crinkle[i] > maxCrinkle) maxCrinkle = sim.crinkle[i];
    }

    assert.ok(
      maxCrinkle > 0.02,
      `Expected measurable crinkle strain during movement for ${garment.id}, got ${maxCrinkle}`
    );
  }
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

// 5. Prompt-based garment generation
{
  const hoodie = await createGarmentFromPrompt('A cherry red oversized hoodie', GARMENT_CATALOG);
  assert.equal(hoodie.garment.silhouette, 'hoodie');
  assert.equal(hoodie.garment.palette.base, '#c94343');
  assert.ok(hoodie.garment.fit.shoulderScale > GARMENT_CATALOG.find((item) => item.id === 'charcoal-hoodie').fit.shoulderScale);

  const blouse = await createGarmentFromPrompt('An ivory cropped silk blouse', GARMENT_CATALOG);
  assert.notEqual(blouse.garment.id, 'silk-blouse');
  assert.equal(blouse.garment.materialType, 'silk');
  assert.ok(blouse.garment.fit.torsoLength < GARMENT_CATALOG.find((item) => item.id === 'silk-blouse').fit.torsoLength);

  const stripedShirt = await createGarmentFromPrompt('A navy cotton shirt with thin stripes', GARMENT_CATALOG);
  assert.equal(stripedShirt.garment.silhouette, 'blouse');
  assert.equal(stripedShirt.garment.pattern, 'stripes');
  assert.equal(stripedShirt.garment.palette.base, '#23395b');

  const dottedTee = await createGarmentFromPrompt('A white tee with navy polka dots', GARMENT_CATALOG);
  assert.equal(dottedTee.garment.pattern, 'dots');
  assert.equal(dottedTee.garment.patternColor, '#23395b');

  assert.equal((await createGarmentFromPrompt('black pants', GARMENT_CATALOG)).garment, null);
  assert.equal((await createGarmentFromPrompt('something nice', GARMENT_CATALOG)).garment, null);
}

// 6. Four-view avatar reconstruction uses actual geometry and separate photo colors.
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

console.log(`All cloth simulation, pose rig and four-view avatar tests passed (${GARMENT_CATALOG.length} garments verified).`);
