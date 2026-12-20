import assert from 'node:assert/strict';
import { GARMENT_CATALOG } from '../src/clothes/garmentCatalog.js';
import { createGarmentFromPrompt } from '../src/clothes/garmentStylist.js';

const garment = {
  ...structuredClone(GARMENT_CATALOG[0]),
  id: 'generated-test',
  pattern: null,
  patternColor: '#f2f1ec',
};
const result = { garment, reply: 'Your garment is ready.' };
const fetchRequest = globalThis.fetch;

try {
  globalThis.fetch = async (path, options) => {
    assert.equal(path, '/api/stylist');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), { prompt: 'A red tee' });
    return Response.json(result);
  };
  assert.deepEqual(await createGarmentFromPrompt('  A red tee  '), result);

  const clarification = { garment: null, reply: 'Please describe a garment.' };
  globalThis.fetch = async () => Response.json(clarification);
  assert.deepEqual(await createGarmentFromPrompt('something nice'), clarification);

  globalThis.fetch = async () => new Response('Server error', { status: 500 });
  await assert.rejects(createGarmentFromPrompt('A red tee'), /HTTP 500/);

  globalThis.fetch = async () => new Response('<html>invalid JSON</html>');
  await assert.rejects(createGarmentFromPrompt('A red tee'), SyntaxError);

  const malformed = [
    null,
    {},
    { reply: 'Missing garment' },
    { garment: null, reply: '' },
    { ...result, garment: {} },
    { ...result, garment: { ...garment, silhouette: 'unknown' } },
    { ...result, garment: { ...garment, materialType: 'unknown' } },
    { ...result, garment: { ...garment, fit: { ...garment.fit, torsoLength: '1' } } },
    { ...result, garment: { ...garment, physics: {} } },
    { ...result, garment: { ...garment, palette: {} } },
    { ...result, garment: { ...garment, patternColor: 'red' } },
    { ...result, garment: { ...garment, pattern: 'unknown' } },
    { ...result, garment: { ...garment, swatch: ['#ffffff'] } },
  ];
  for (const payload of malformed) {
    globalThis.fetch = async () => Response.json(payload);
    await assert.rejects(createGarmentFromPrompt('A red tee'), /Invalid stylist service response/);
  }

  globalThis.fetch = async () => {
    throw new TypeError('Network unavailable');
  };
  await assert.rejects(createGarmentFromPrompt('A red tee'), /Network unavailable/);
} finally {
  globalThis.fetch = fetchRequest;
}

console.log('Stylist service adapter tests passed.');
