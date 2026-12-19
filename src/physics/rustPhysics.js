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
