const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const [SKIN, FACE, CLOTHES] = [1, 2, 3];

/** Distance from a point to a line between two points. */
function toLine(x, y, a, b) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / Math.max(dx * dx + dy * dy, 1e-9), 0, 1);
  return Math.hypot(x - a.x - dx * t, y - a.y - dy * t);
}

/** The part of the picture around the body, as x, y, width and height from 0 to 1. */
export function cropAround(pose) {
  const seen = pose.filter((point) => (point.visibility ?? 1) > 0.3);
  if (seen.length < 4) return [0, 0, 1, 1];
  const xs = seen.map((point) => point.x);
  const ys = seen.map((point) => point.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [w, h] = [right - left, bottom - top];
  const x0 = Math.max(0, left - w * 0.22 - 0.04);
  const x1 = Math.min(1, right + w * 0.22 + 0.04);
  const y0 = Math.max(0, top - h * 0.28);
  const y1 = Math.min(1, bottom + h * 0.12);
  return x1 - x0 > 0.05 && y1 - y0 > 0.05 ? [x0, y0, x1 - x0, y1 - y0] : [0, 0, 1, 1];
}

/** The face from above the brows to the chin, as a line with a radius. Beards are often labeled as clothes. */
export function faceShape(point) {
  const [eyes, mouth] = [[2, 5], [9, 10]].map(([a, b]) => ({ x: (point(a).x + point(b).x) / 2, y: (point(a).y + point(b).y) / 2 }));
  const [dx, dy] = [mouth.x - eyes.x, mouth.y - eyes.y];
  const size = Math.max(Math.hypot(dx, dy), Math.hypot(point(7).x - point(8).x, point(7).y - point(8).y) * 0.42);
  const length = Math.hypot(dx, dy) || 1;
  const at = (from, share) => ({ x: from.x + (dx / length) * size * share, y: from.y + (dy / length) * size * share });
  return { a: at(eyes, -0.7), b: at(mouth, -0.3), radius: size * 1.15 };
}

/** Both hands as circles around the knuckles, wide enough for fingers and what they hold. */
export function handShapes(point, seen, shoulder) {
  return [[15, 17, 19], [16, 18, 20]].filter(([wrist]) => seen(wrist)).map(([wrist, little, index]) => {
    const x = (point(little).x + point(index).x) / 2;
    const y = (point(little).y + point(index).y) / 2;
    const reach = Math.hypot(x - point(wrist).x, y - point(wrist).y);
    return { x: x + (x - point(wrist).x) * 0.3, y: y + (y - point(wrist).y) * 0.3, radius: Math.max(reach * 1.5, shoulder * 0.2) };
  });
}

/**
 * A dark sleeve in poor light is often labeled as skin. Its color tells: skin in the shade is only darker
 * than the face, while the sleeve has the color of the top.
 */
export function sleevesAreClothes(data, pixels, colors, keep) {
  const { skin, middle, sides } = colors ?? {};
  const top = [middle, sides].filter(Boolean);
  const away = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  if (!skin || !top.length || away(skin, top[0]) < 0.22) return;
  const tone = skin[0] ** 2 + skin[1] ** 2 + skin[2] ** 2;
  const c = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + SKIN] < 60) continue;
    for (let k = 0; k < 3; k++) c[k] = pixels[i + k] / 255;
    const light = clamp((c[0] * skin[0] + c[1] * skin[1] + c[2] * skin[2]) / tone, 0.5, 1.15);
    const toSkin = away(c, skin.map((value) => value * light));
    const toTop = Math.min(...top.map((color) => away(c, color)));
    if (toTop > 0.2 || toTop > toSkin * 0.6 || keep(i / 4)) continue;
    data[i + CLOTHES] = Math.min(255, data[i + CLOTHES] + data[i + SKIN]);
    data[i + SKIN] = 0;
  }
}

/**
 * Corrects the labels with what the tracked body tells about each place, and finds real sleeves.
 * `data` holds hair, skin, face and clothes for each pixel, `other` the small things that have no label.
 * Returns for the person's left and right arm how much of the upper arm and forearm is covered,
 * and where a short sleeve ends.
 */
export function sortParts({ data, size, crop }, other, pose, aspect, pixels = null, colors = null) {
  const point = (i) => ({ x: pose[i].x * aspect, y: pose[i].y });
  const seen = (i) => (pose[i].visibility ?? 1) > 0.5;
  const shoulder = Math.hypot(point(11).x - point(12).x, point(11).y - point(12).y);
  const toX = (column) => (crop[0] + ((column + 0.5) / size) * crop[2]) * aspect;
  const toY = (row) => crop[1] + ((row + 0.5) / size) * crop[3];
  const column = (x) => ((x / aspect - crop[0]) / crop[2]) * size;
  const row = (y) => ((y - crop[1]) / crop[3]) * size;
  const area = (x0, x1, y0, y1, visit) => {
    for (let y = Math.max(0, Math.floor(row(y0))); y < Math.min(size, row(y1)); y++) {
      for (let x = Math.max(0, Math.floor(column(x0))); x < Math.min(size, column(x1)); x++) visit(y * size + x, toX(x), toY(y));
    }
  };

  if ([2, 5, 9, 10].every(seen)) {
    const { a, b, radius } = faceShape(point);
    area(Math.min(a.x, b.x) - radius, Math.max(a.x, b.x) + radius, Math.min(a.y, b.y) - radius, Math.max(a.y, b.y) + radius, (i, x, y) => {
      if (toLine(x, y, a, b) > radius) return;
      data[i * 4 + FACE] = Math.min(255, data[i * 4 + FACE] + data[i * 4 + CLOTHES]);
      data[i * 4 + CLOTHES] = 0;
    });
  }
  const hands = handShapes(point, seen, shoulder);
  if (pixels) {
    sleevesAreClothes(data, pixels, colors, (i) => {
      const [x, y] = [toX(i % size), toY(Math.floor(i / size))];
      return hands.some((hand) => Math.hypot(x - hand.x, y - hand.y) < hand.radius * 0.8);
    });
  }
  // A phone or a cup belongs to the hand that holds it.
  for (const { x: hx, y: hy, radius } of hands) {
    area(hx - radius, hx + radius, hy - radius, hy + radius, (i, x, y) => {
      if (Math.hypot(x - hx, y - hy) > radius) return;
      const held = Math.min(data[i * 4 + CLOTHES], other[i] * 255);
      data[i * 4 + SKIN] = Math.min(255, data[i * 4 + SKIN] + held);
      data[i * 4 + CLOTHES] -= held;
    });
  }

  // Tracked joints can be off by half an arm, so skin anywhere across the arm counts as bare.
  const covered = (a, b, from, to) => {
    const [dx, dy] = [point(b).x - point(a).x, point(b).y - point(a).y];
    const length = Math.hypot(dx, dy) || 1;
    let [bare, dressed] = [0, 0];
    for (let k = 0; k <= 10; k++) {
      const t = from + ((to - from) * k) / 10;
      let [skin, clothes] = [0, 0];
      for (let n = -3; n <= 3; n++) {
        const away = (n / 3) * shoulder * 0.16;
        const x = Math.round(column(point(a).x + dx * t - (dy / length) * away));
        const y = Math.round(row(point(a).y + dy * t + (dx / length) * away));
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        skin = Math.max(skin, data[(y * size + x) * 4 + SKIN]);
        clothes = Math.max(clothes, data[(y * size + x) * 4 + CLOTHES]);
      }
      if (skin > 140) bare++;
      else if (clothes > 140) dressed++;
    }
    return bare + dressed > 4 ? dressed / (bare + dressed) : null;
  };
  // Where the skin of the arm begins: 0 at the shoulder, 1 at the elbow, null without any skin.
  const bareFrom = (top, elbow, wrist) => {
    for (let t = 0.25, run = 0; t < 1.3; t += 0.05) {
      const [a, b, share] = t < 1 ? [top, elbow, t] : [elbow, wrist, t - 1];
      const [dx, dy] = [point(b).x - point(a).x, point(b).y - point(a).y];
      const length = Math.hypot(dx, dy) || 1;
      let skin = 0;
      for (let n = -2; n <= 2; n++) {
        const away = n * shoulder * 0.1;
        const x = Math.round(column(point(a).x + dx * share - (dy / length) * away));
        const y = Math.round(row(point(a).y + dy * share + (dx / length) * away));
        if (x >= 0 && y >= 0 && x < size && y < size) skin = Math.max(skin, data[(y * size + x) * 4 + SKIN]);
      }
      run = skin > 140 ? run + 1 : 0;
      if (run === 3) return t - 0.1;
    }
    return null;
  };
  const arms = [[11, 13, 15], [12, 14, 16]];
  return {
    sleeves: arms.map(([top, elbow, wrist]) => [
      seen(elbow) ? covered(top, elbow, 0.6, 0.95) : null,
      seen(elbow) && seen(wrist) ? covered(elbow, wrist, 0.2, 0.8) : null,
    ]),
    ends: arms.map(([top, elbow, wrist]) => (seen(wrist) ? bareFrom(top, elbow, wrist) : null)),
  };
}
