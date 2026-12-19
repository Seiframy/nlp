// Preserve the frozen garment silhouette by keeping the estimated body between
// the visible front and back cloth surfaces wherever they overlap.
export function fitBodyUnderGarment(positions, garment) {
  const panel = garment.children[0];
  const geo = panel?.geometry;
  const map = panel?.material.map;
  const canvas = map?.image;
  const context = canvas?.getContext?.('2d');
  if (!geo?.index || !context) return false;
  const alpha = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const points = geo.attributes.position.array;
  const uv = geo.attributes.uv.array;
  const indices = geo.index.array;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    minX = Math.min(minX, points[i]);
    maxX = Math.max(maxX, points[i]);
    minY = Math.min(minY, points[i + 1]);
    maxY = Math.max(maxY, points[i + 1]);
  }
  if (maxX - minX < 0.01 || maxY - minY < 0.01) return false;
  const size = 160;
  const front = new Float32Array(size * size).fill(-Infinity);
  const back = new Float32Array(size * size).fill(Infinity);
  const toX = (x) => (x - minX) / (maxX - minX) * (size - 1);
  const toY = (y) => (y - minY) / (maxY - minY) * (size - 1);
  const limit = (v) => Math.max(0, Math.min(size - 1, v));
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = indices.subarray(t, t + 3);
    const ax = toX(points[a * 3]), ay = toY(points[a * 3 + 1]);
    const bx = toX(points[b * 3]), by = toY(points[b * 3 + 1]);
    const cx = toX(points[c * 3]), cy = toY(points[c * 3 + 1]);
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-5) continue;
    for (let y = limit(Math.floor(Math.min(ay, by, cy))); y <= limit(Math.ceil(Math.max(ay, by, cy))); y++) {
      for (let x = limit(Math.floor(Math.min(ax, bx, cx))); x <= limit(Math.ceil(Math.max(ax, bx, cx))); x++) {
        const wa = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den;
        const wb = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den;
        const wc = 1 - wa - wb;
        if (Math.min(wa, wb, wc) < -0.001) continue;
        const u = uv[a * 2] * wa + uv[b * 2] * wb + uv[c * 2] * wc;
        const v = uv[a * 2 + 1] * wa + uv[b * 2 + 1] * wb + uv[c * 2 + 1] * wc;
        const px = Math.max(0, Math.min(canvas.width - 1, Math.floor(u * canvas.width)));
        const py = Math.max(0, Math.min(canvas.height - 1, Math.floor((map.flipY ? 1 - v : v) * canvas.height)));
        if (alpha[(py * canvas.width + px) * 4 + 3] < 128) continue;
        const z = points[a * 3 + 2] * wa + points[b * 3 + 2] * wb + points[c * 3 + 2] * wc;
        const i = y * size + x;
        front[i] = Math.max(front[i], z);
        back[i] = Math.min(back[i], z);
      }
    }
  }
  let changed = false;
  for (let i = 0; i < positions.length; i += 3) {
    const x = Math.round(toX(positions[i]));
    const y = Math.round(toY(positions[i + 1]));
    if (x < 0 || x >= size || y < 0 || y >= size) continue;
    const index = y * size + x;
    if (front[index] - back[index] < 0.012) continue;
    const z = Math.min(front[index] - 0.005, Math.max(back[index] + 0.005, positions[i + 2]));
    if (z !== positions[i + 2]) {
      positions[i + 2] = z;
      changed = true;
    }
  }
  return changed;
}
