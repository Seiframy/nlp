const TYPES = { u1: Uint8Array, i1: Int8Array, u2: Uint16Array, u4: Uint32Array, f4: Float32Array };

/**
 * Unzips in a worker. On the main thread it would compete with body tracking, and on a slow
 * computer a garment could then take minutes to appear.
 */
function unzip(packed) {
  const code = `onmessage = async ({ data }) => {
    try {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
      const buffer = await new Response(stream).arrayBuffer();
      postMessage({ buffer }, [buffer]);
    } catch (error) { postMessage({ error: String(error) }); }
  }`;
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  const worker = new Worker(url);
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data.buffer));
    worker.onerror = (event) => reject(new Error(event.message));
    worker.postMessage(packed, [packed]);
  }).finally(() => {
    worker.terminate();
    URL.revokeObjectURL(url);
  });
}

/** Reads a packed garment: header length, JSON header, then gzipped arrays. */
export async function loadGarment(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Garment model load failed (${response.status})`);
  const file = await response.arrayBuffer();
  const headerLength = new DataView(file).getUint32(0, true);
  const { arrays, ...garment } = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, headerLength)));
  const buffer = await unzip(file.slice(4 + headerLength));
  for (const [name, [offset, count, type]] of Object.entries(arrays)) garment[name] = new TYPES[type](buffer, offset, count);
  // A garment without a separate calm shape uses the same one for both.
  for (const name of ['hp', 'hn', 'hao']) garment[`${name}2`] ??= garment[name];
  garment.cut ??= { hem: 0.935, cuff: 0.915, ribbed: true, sleeves: true, skirt: false };
  garment.uvPerMeter ??= 1.19;
  for (const name of ['detail', 'bump']) {
    if (garment[name]) garment[name] = await createImageBitmap(new Blob([garment[name]], { type: 'image/webp' }));
  }
  return garment;
}
