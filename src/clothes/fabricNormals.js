import * as THREE from 'three';

const SIZE = 256;
const cache = new Map();

function noise(x, y, cells) {
  // Smooth value noise that repeats at the tile edges.
  const hash = (i, j) => {
    const n = Math.sin((i % cells) * 127.1 + (j % cells) * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const gx = (x / SIZE) * cells;
  const gy = (y / SIZE) * cells;
  const i = Math.floor(gx);
  const j = Math.floor(gy);
  const fx = (gx - i) ** 2 * (3 - 2 * (gx - i));
  const fy = (gy - j) ** 2 * (3 - 2 * (gy - j));
  const top = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * fx;
  const bottom = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * fx;
  return top + (bottom - top) * fy;
}

const TAU = Math.PI * 2;
const wave = (value, count) => Math.sin((value / SIZE) * TAU * count);

/** Height of the cloth surface. Every count divides the tile, so the pattern repeats cleanly. */
const HEIGHTS = {
  cotton: (x, y) => wave(x, 40) * 0.35 + wave(y, 40) * 0.35 + noise(x, y, 24) * 0.8,
  denim: (x, y) => wave(x + y, 32) * 0.9 + noise(x, y, 48) * 0.6 + noise(x, y, 10) * 0.5,
  silk: (x, y) => noise(x, y, 6) * 0.25 + wave(y, 64) * 0.05,
  fleece: (x, y) => noise(x, y, 40) * 1.5 + noise(x, y, 90) * 0.9,
  wool: (x, y) => wave(x + y, 24) * 0.4 + noise(x, y, 64) * 1.1 + noise(x, y, 20) * 0.5,
  chiffon: (x, y) => wave(x, 56) * 0.18 + wave(y, 56) * 0.18 + noise(x, y, 12) * 0.2,
  ripstop: (x, y) => (x % 32 < 3 || y % 32 < 3 ? 1.1 : 0) + wave(x, 64) * 0.12,
};

/** Returns a tiling normal map for the fabric. Repeat accounts for the two-panel atlas. */
export function getFabricNormalMap(materialType) {
  const type = HEIGHTS[materialType] ? materialType : 'cotton';
  if (cache.has(type)) return cache.get(type);

  const height = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) height[y * SIZE + x] = HEIGHTS[type](x, y);
  }
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext('2d');
  const image = context.createImageData(SIZE, SIZE);
  const at = (x, y) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * 0.9;
      const dy = (at(x, y - 1) - at(x, y + 1)) * 0.9;
      const scale = 127 / Math.hypot(dx, dy, 1);
      image.data.set([128 + dx * scale, 128 - dy * scale, 128 + scale, 255], (y * SIZE + x) * 4);
    }
  }
  context.putImageData(image, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(18, 9);
  texture.anisotropy = 8;
  cache.set(type, texture);
  return texture;
}
