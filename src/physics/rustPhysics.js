let physics;

export async function initRustPhysics(bytes) {
  if (physics) return;
  if (!bytes) {
    const response = await fetch('/wasm/cloth_physics.wasm');
    if (!response.ok) throw new Error(`Rust physics load failed (${response.status})`);
    bytes = await response.arrayBuffer();
  }
  const { instance } = await WebAssembly.instantiate(bytes);
  physics = instance.exports;
}

export function extractRustBodyRig(landmarks, aspect, mirrored, refState) {
  if (!physics) throw new Error('Rust physics is not initialized');
  const input = new Float32Array(physics.memory.buffer, physics.pose_input(), 32);
  const indices = [11, 12, 13, 14, 15, 16, 23, 24];
  for (let i = 0; i < indices.length; i++) {
    const point = landmarks[indices[i]];
    input.set(point ? [point.x, point.y, point.z ?? 0, point.visibility ?? 1] : [NaN, NaN, 0, 0], i * 4);
  }
  if (!physics.extract_pose(aspect, mirrored, !!refState, refState?.refRatio ?? 0.72, refState?.yawSign ?? 1)) {
    return null;
  }
  const output = new Float32Array(physics.memory.buffer, physics.pose_output(), 72);
  const names = ['shL', 'shR', 'hipL', 'hipR', 'biL1', 'biL2', 'elL', 'wrL',
    'biR1', 'biR2', 'elR', 'wrR', 'shMid', 'hipMid', 'right', 'down', 'forward'];
  const rig = {};
  for (let i = 0; i < names.length; i++) {
    const offset = i * 4;
    const point = { x: output[offset], y: output[offset + 1], z: output[offset + 2] };
    if (Number.isFinite(output[offset + 3])) point.v = output[offset + 3];
    rig[names[i]] = point;
  }
  rig.shoulderWidth = output[68];
  rig.torsoHeight = output[69];
  if (refState) {
    refState.refRatio = output[70];
    refState.yawSign = output[71];
  }
  return rig;
}

function configure(sim) {
  if (!physics) throw new Error('Rust physics is not initialized');
  if (!physics.configure(sim.cols, sim.rows)) throw new Error('Unsupported cloth grid size');
}

function view(id, length) {
  return new Float32Array(physics.memory.buffer, physics.buffer_ptr(id), length);
}

export function prepareRustTargets(sim, fit, rig) {
  configure(sim);
  view(11, fit.length).set(fit);
  view(12, rig.length).set(rig);
  if (!physics.prepare_targets()) throw new Error('Rust garment fitting failed');

  sim.targetPos.set(view(2, sim.targetPos.length));
  sim.pinWeight.set(view(3, sim.pinWeight.length));
  sim.restDx.set(view(4, sim.restDx.length));
  sim.restShear.set(view(5, sim.restShear.length));
  sim.restBend.set(view(6, sim.restBend.length));
  sim.restWidth.set(view(7, sim.restWidth.length));
}

export function stepRustPhysics(sim, frame) {
  configure(sim);

  view(0, sim.pos.length).set(sim.pos);
  view(1, sim.prevPos.length).set(sim.prevPos);
  view(8, frame.length).set(frame);
  if (!physics.step()) throw new Error('Rust physics step failed');

  sim.pos.set(view(0, sim.pos.length));
  sim.prevPos.set(view(1, sim.prevPos.length));
  sim.normals.set(view(9, sim.normals.length));
  sim.crinkle.set(view(10, sim.crinkle.length));
}

// The scan photos already match the mirrored, cover-cropped video coordinates.
export function buildRustAvatar(captures, garmentDepth) {
  if (!physics || captures.length !== 4) throw new Error('Four completed views are required');
  const { width, height } = captures[0];
  if (!physics.avatar_configure(width, height)) throw new Error('Invalid scan resolution');
  try {
    for (let i = 0; i < captures.length; i++) {
      const capture = captures[i];
      const { rig, aspect, demo, pixels } = capture;
      const meta = [rig.shMid, rig.right, rig.down, rig.forward]
        .flatMap(({ x, y, z }) => [x, y, z]);
      meta.push(rig.shoulderWidth, rig.torsoHeight, aspect, demo ? 0 : 1);
      new Float32Array(physics.memory.buffer, physics.avatar_meta(i), 16).set(meta);
      new Uint8Array(physics.memory.buffer, physics.avatar_pixels(i), pixels.length).set(pixels);
    }

    const front = captures[0];
    const { rig, aspect, mirrored, landmarks } = front;
    const zScale = Math.max(rig.shoulderWidth * 1.25, Math.max(aspect * 1.15, 1.15) * 0.42);
    const rigNames = mirrored ? { 11: 'shL', 12: 'shR', 13: 'elL', 14: 'elR', 15: 'wrL', 16: 'wrR', 23: 'hipL', 24: 'hipR' }
      : { 11: 'shR', 12: 'shL', 13: 'elR', 14: 'elL', 15: 'wrR', 16: 'wrL', 23: 'hipR', 24: 'hipL' };
    const points = new Float32Array(33 * 4);
    for (let i = 0; i < 33; i++) {
      const landmark = landmarks[i];
      const fitted = rig[rigNames[i]];
      if (!landmark) continue;
      const x = (mirrored ? 0.5 - landmark.x : landmark.x - 0.5) * 2 * aspect;
      const y = (0.5 - landmark.y) * 2;
      const z = -(landmark.z ?? 0) * zScale;
      const visible = landmark.x >= 0 && landmark.x <= 1 && landmark.y >= 0 && landmark.y <= 1;
      points.set([fitted?.x ?? x, fitted?.y ?? y, fitted?.z ?? z, visible ? landmark.visibility ?? 1 : 0], i * 4);
    }
    new Float32Array(physics.memory.buffer, physics.avatar_points(), points.length).set(points);
    if (!physics.avatar_generate(garmentDepth)) throw new Error('Body reconstruction failed. Try a clearer scan.');

    const buffer = (id, Type) => new Type(physics.memory.buffer, physics.avatar_mesh_ptr(id), physics.avatar_mesh_len(id)).slice();
    return { positions: buffer(0, Float32Array), normals: buffer(1, Float32Array), colors: buffer(2, Float32Array), indices: buffer(3, Uint32Array) };
  } finally {
    physics.avatar_clear();
  }
}
