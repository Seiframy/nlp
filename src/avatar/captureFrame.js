export function coverCrop(source, width, height) {
  const sw = source.videoWidth || source.width;
  const sh = source.videoHeight || source.height;
  if (!sw || !sh) throw new Error('Camera frame is unavailable');
  const aspect = width / height;
  let cropW = sw;
  let cropH = sh;
  if (sw / sh > aspect) cropW = sh * aspect;
  else cropH = sw / aspect;
  return { sw, sh, sx: (sw - cropW) / 2, sy: (sh - cropH) / 2, cropW, cropH };
}

export function drawCaptureFrame(source, width, height, mirrored) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const crop = coverCrop(source, width, height);
  if (mirrored) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(source, crop.sx, crop.sy, crop.cropW, crop.cropH, 0, 0, width, height);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { canvas, crop };
}

export function capturePixels(source, aspect, mirrored, mask, size = 384) {
  // Square storage is deliberate. The image is sampled in normalized viewport coordinates.
  const width = Math.round(size * aspect);
  const height = size;
  const { canvas, crop } = drawCaptureFrame(source, width, height, mirrored);
  const ctx = canvas.getContext('2d');
  const image = ctx.getImageData(0, 0, width, height);
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const sourceX = Math.min(width - 1, Math.floor(u * width));
      const sourceY = Math.min(height - 1, Math.floor(v * height));
      const src = (sourceY * width + sourceX) * 4;
      const dst = (y * size + x) * 4;
      pixels.set(image.data.subarray(src, src + 3), dst);
      if (mask) {
        const mx = (crop.sx + (mirrored ? 1 - u : u) * crop.cropW) / crop.sw;
        const my = (crop.sy + v * crop.cropH) / crop.sh;
        const ix = Math.min(mask.width - 1, Math.max(0, Math.floor(mx * mask.width)));
        const iy = Math.min(mask.height - 1, Math.max(0, Math.floor(my * mask.height)));
        pixels[dst + 3] = Math.round(Math.max(0, Math.min(1, mask.data[iy * mask.width + ix])) * 255);
      }
    }
  }
  return { pixels, width: size, height: size, thumbnail: canvas.toDataURL('image/jpeg', 0.75) };
}

export function toBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error('Could not encode the photo'));
  }, 'image/png'));
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
