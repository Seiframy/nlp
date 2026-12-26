const TYPES = { u1: Uint8Array, i1: Int8Array, u2: Uint16Array, u4: Uint32Array, f4: Float32Array };

/** Reads a packed garment: header length, JSON header, then gzipped arrays. */
export async function loadGarment(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Garment model load failed (${response.status})`);
  const file = await response.arrayBuffer();
  const headerLength = new DataView(file).getUint32(0, true);
  const { arrays, ...garment } = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, headerLength)));
  const packed = new Blob([new Uint8Array(file, 4 + headerLength)]);
  const buffer = await new Response(packed.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  for (const [name, [offset, count, type]] of Object.entries(arrays)) garment[name] = new TYPES[type](buffer, offset, count);
  return garment;
}
