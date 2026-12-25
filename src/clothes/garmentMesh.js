import { getGarmentPattern } from './garmentPattern.js';

/**
 * Builds one sewn garment mesh from a front and a back panel.
 *
 * Panels share particles along the shoulder, side and sleeve seams, so the torso and
 * sleeves become closed tubes. The neck, hem and cuffs stay open. A seam particle has
 * one front and one back render vertex because each panel has its own texture area.
 */
const SHOULDER_COLS = 8;
const NECK_COLS = 14;
const ARMHOLE_ROWS = 11;
const BODY_ROWS = 24;
const DRESS_ROWS = 32;

export const PARTICLE_STRIDE = 8;
export const SPRING = { warp: 0, weft: 1, shear: 2, bend: 3 };

const lerp = (a, b, t) => a + (b - a) * t;
const quad = (a, b, c, t) => lerp(lerp(a, b, t), lerp(b, c, t), t);

function neckline(pattern, x) {
  // x runs from -1 to 1 across the neck opening.
  const depth = pattern.neckDip - pattern.topY;
  return pattern.topY + (pattern.vNeck ? depth * (1 - Math.abs(x)) : depth * 0.5 * (1 - x * x));
}

export function buildGarmentMesh(silhouette, override = null) {
  const front = { ...getGarmentPattern(silhouette, false), ...override };
  const back = { ...getGarmentPattern(silhouette, true), ...override, neckDip: getGarmentPattern(silhouette, true).neckDip, vNeck: false };
  const ribbed = silhouette === 'varsity' || silhouette === 'hoodie';
  const bodyRows = silhouette === 'dress' ? DRESS_ROWS : BODY_ROWS;
  const rows = ARMHOLE_ROWS + bodyRows;
  const cols = SHOULDER_COLS * 2 + NECK_COLS;
  const sleeveCols = front.isSleeveless ? 0 : front.isLongSleeve ? 26 : 13;

  const params = [];
  const uvs = [];
  const renderMap = [];
  const triangles = [];
  const springs = new Map();

  /** Adds a particle. Fields: part, side, across, armhole, height, width, along, flags. */
  function addParticle(part, side, across, armhole, height, width, along, flags = 0) {
    params.push(part, side, across, armhole, height, width, along, flags);
    return params.length / PARTICLE_STRIDE - 1;
  }

  function addSpring(a, b, type) {
    if (a === b) return;
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (!springs.has(key)) springs.set(key, [a, b, type]);
  }

  const shoulderEnd = front.topY + 0.025;
  // An uploaded image can start higher or lower. On the body the shoulder seam stays in place.
  const standardTop = getGarmentPattern(silhouette).topY;
  const bodyHeight = (y) => (y >= front.pitY ? y
    : lerp(standardTop, front.pitY, (y - front.topY) / (front.pitY - front.topY)));
  const colX = (c) => {
    // Position across the top edge: shoulder seam, neck opening, shoulder seam.
    if (c <= SHOULDER_COLS) return lerp(front.shL, 0.5 - front.neckW, c / SHOULDER_COLS);
    if (c <= SHOULDER_COLS + NECK_COLS) return 0.5 + front.neckW * (((c - SHOULDER_COLS) / NECK_COLS) * 2 - 1);
    return lerp(0.5 + front.neckW, 1 - front.shL, (c - SHOULDER_COLS - NECK_COLS) / SHOULDER_COLS);
  };
  const inNeck = (c) => c > SHOULDER_COLS && c < SHOULDER_COLS + NECK_COLS;
  const edgeX = (k) => {
    if (k <= ARMHOLE_ROWS) return front.shL + 0.01 * (k / ARMHOLE_ROWS);
    const y = lerp(front.pitY, front.hemY, (k - ARMHOLE_ROWS) / bodyRows);
    if (y <= front.waistY) return quad(front.shL + 0.01, front.shL + 0.01, front.waistL, (y - front.pitY) / (front.waistY - front.pitY));
    const t = (y - front.waistY) / (front.hemY - front.waistY);
    return lerp(front.waistL, front.hemL, silhouette === 'dress' ? Math.sin(t * Math.PI * 0.5) : t);
  };

  const torso = [];
  for (const [pattern, side] of [[front, 1], [back, -1]]) {
    const grid = [];
    for (let k = 0; k <= rows; k++) {
      const row = [];
      const left = edgeX(k);
      for (let c = 0; c <= cols; c++) {
        const topX = colX(c);
        const across = (topX - 0.5) / (0.5 - front.shL);
        const x = 0.5 + across * (0.5 - left);
        const top = inNeck(c)
          ? neckline(pattern, (topX - 0.5) / front.neckW)
          : lerp(front.topY, shoulderEnd, (Math.abs(topX - 0.5) - front.neckW) / (0.5 - front.shL - front.neckW));
        const armhole = Math.min(1, k / ARMHOLE_ROWS);
        const y = k <= ARMHOLE_ROWS ? lerp(top, front.pitY, armhole)
          : lerp(front.pitY, front.hemY, (k - ARMHOLE_ROWS) / bodyRows);

        const shoulderSeam = k === 0 && !inNeck(c);
        const sideSeam = (c === 0 || c === cols) && (k >= ARMHOLE_ROWS || k === 0);
        let id;
        if (side === -1 && (shoulderSeam || sideSeam)) {
          id = torso[0][k][c].id;
        } else {
          const seamHeight = lerp(front.topY, shoulderEnd, Math.min(1, Math.abs(across)));
          const depth = Math.min(1, Math.max(0, (y - seamHeight) / (front.pitY - seamHeight)));
          let flags = shoulderSeam || (side === -1 && k === 0) ? 1 : 0;
          if (ribbed && k >= rows - 2) flags += 2;
          id = addParticle(0, side, across, depth, bodyHeight(y), (0.5 - left) / (0.5 - front.shL), 0, flags);
        }
        row.push({ id, vertex: renderMap.length });
        renderMap.push(id);
        uvs.push((x + (side === 1 ? 0 : 1)) * 0.5, y);
      }
      grid.push(row);
    }
    torso.push(grid);
  }

  const grids = [[torso[0], 1], [torso[1], -1]];
  for (const isLeft of sleeveCols ? [true, false] : []) {
    let frontGrid = null;
    for (const [panel, side] of [[0, 1], [1, -1]]) {
      const grid = [];
      for (let j = 0; j <= ARMHOLE_ROWS; j++) {
        const row = [];
        const t = j / ARMHOLE_ROWS;
        for (let i = 0; i <= sleeveCols; i++) {
          const s = i / sleeveCols;
          const topPoint = [quad(front.shL, (front.shL + front.sleeveEndL) * 0.5, front.sleeveEndL, s), quad(shoulderEnd, front.topY + 0.055, front.sleeveTopY, s)];
          const bottomPoint = [lerp(front.shL + 0.01, front.sleeveEndL + 0.015, s), quad(front.pitY, front.pitY + 0.01, front.sleeveBotY, s)];
          const x = lerp(topPoint[0], bottomPoint[0], t);
          const y = lerp(topPoint[1], bottomPoint[1], t);
          let id;
          if (i === 0) id = torso[panel][j][isLeft ? 0 : cols].id;
          else if (side === -1 && (j === 0 || j === ARMHOLE_ROWS)) id = frontGrid[j][i].id;
          else id = addParticle(isLeft ? 1 : 2, side, isLeft ? -1 : 1, t, y, 1, s, ribbed && i >= sleeveCols - 2 ? 2 : 0);
          row.push({ id, vertex: renderMap.length });
          renderMap.push(id);
          uvs.push(((isLeft ? x : 1 - x) + (side === 1 ? 0 : 1)) * 0.5, y);
        }
        grid.push(row);
      }
      if (side === 1) frontGrid = grid;
      // The left sleeve grows toward screen left, so its winding is reversed.
      grids.push([grid, isLeft ? -side : side]);
    }
  }

  for (const [grid, winding] of grids) {
    const isSleeve = grid.length === ARMHOLE_ROWS + 1;
    for (let r = 0; r < grid.length; r++) {
      for (let c = 0; c < grid[r].length; c++) {
        const a = grid[r][c];
        const right = grid[r][c + 1];
        const down = grid[r + 1]?.[c];
        if (right) addSpring(a.id, right.id, isSleeve ? SPRING.warp : SPRING.weft);
        if (down) addSpring(a.id, down.id, isSleeve ? SPRING.weft : SPRING.warp);
        if (!right || !down) continue;
        const e = grid[r + 1][c + 1];
        addSpring(a.id, e.id, SPRING.shear);
        addSpring(right.id, down.id, SPRING.shear);
        // Alternate diagonals to avoid folds that favor one direction.
        const faces = (r + c) % 2 ? [[a, down, right], [right, down, e]] : [[a, down, e], [a, e, right]];
        for (const [p, q, s] of faces) {
          triangles.push(...(winding === 1 ? [p, q, s] : [p, s, q]).map((point) => point.vertex));
        }
      }
    }
  }

  // Bending acts between the two far corners of triangles that share an edge, also across seams.
  const edges = new Map();
  const bends = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const ids = [0, 1, 2].map((i) => renderMap[triangles[t + i]]);
    for (let i = 0; i < 3; i++) {
      const a = ids[i];
      const b = ids[(i + 1) % 3];
      const far = ids[(i + 2) % 3];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (edges.has(key)) bends.push([edges.get(key), far]);
      else edges.set(key, far);
    }
  }
  for (const [grid] of grids) {
    for (let r = 0; r < grid.length; r++) {
      for (let c = 0; c < grid[r].length; c++) {
        if (grid[r][c + 2]) bends.push([grid[r][c].id, grid[r][c + 2].id]);
        if (grid[r + 2]) bends.push([grid[r][c].id, grid[r + 2][c].id]);
      }
    }
  }
  for (const [a, b] of bends) addSpring(a, b, SPRING.bend);

  // The lining is visible at the openings only. Next to a sewn armhole and along the sleeve it is
  // shaded like the outside, which hides small gaps between folds.
  const lining = renderMap.map((id) => {
    const [part, side, across, , height, , along] = params.slice(id * PARTICLE_STRIDE, (id + 1) * PARTICLE_STRIDE);
    if (part > 0) return along > 0.85 ? 1 : 0;
    // The inside of the back collar sits behind the neck and is not drawn.
    if (side === -1 && height < 0.21 && Math.abs(across) < 0.42) return 2;
    return !front.isSleeveless && Math.abs(across) > 0.7 && height < front.pitY + 0.06 ? 0 : 1;
  });

  return {
    lining: new Float32Array(lining),
    params: new Float32Array(params),
    renderMap: new Uint32Array(renderMap),
    uvs: new Float32Array(uvs),
    triangles: new Uint32Array(triangles),
    springs: new Uint32Array([...springs.values()].sort((a, b) => a[2] - b[2]).flat()),
  };
}
