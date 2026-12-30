/** Shoulder joints to hip joints is about one and a half times the distance between the shoulder joints. */
export const SHOULDER_PER_TORSO = 0.665;
// Depth as the pose rig counts it, against the height of the picture.
const DEPTH = 1.15;

/**
 * Trackers guess depth from one picture and overshoot when someone turns: shoulders can come out
 * half as wide again as the body allows. This squeezes all depth until the shoulders fit.
 * `known` is the measured shoulder width, when there is one, in halves of the picture height.
 */
export function settleDepth(landmarks, aspect, known = null) {
  const [ls, rs, lh, rh] = [11, 12, 23, 24].map((i) => landmarks[i]);
  if (![ls, rs, lh, rh].every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.z))) return landmarks;
  const seen = [lh, rh].every((p) => (p.visibility ?? 1) > 0.25);
  if (!known && !seen) return landmarks;
  const torso = Math.hypot((ls.x + rs.x - lh.x - rh.x) * aspect, ls.y + rs.y - lh.y - rh.y);
  const most = (known ?? torso * SHOULDER_PER_TORSO) * 1.05;
  const flat = Math.hypot((ls.x - rs.x) * 2 * aspect, (ls.y - rs.y) * 2);
  const deep = Math.abs(ls.z - rs.z) * aspect * DEPTH;
  if (Math.hypot(flat, deep) <= most) return landmarks;
  const share = Math.max(0.25, Math.sqrt(Math.max(most * most - flat * flat, 0)) / deep);
  if (share >= 1) return landmarks;
  const settled = landmarks.map((p) => ({ ...p, z: p.z * share }));
  settled.face = landmarks.face;
  settled.hands = landmarks.hands;
  return settled;
}
