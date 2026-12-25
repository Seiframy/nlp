import assert from 'node:assert/strict';
import { GARMENT_CATALOG } from '../src/clothes/garmentCatalog.js';
import { createGarmentFromPrompt } from '../src/clothes/garmentStylist.js';

const origin = process.env.STYLIST_ORIGIN || 'http://localhost:5173';
const fetchRequest = globalThis.fetch;
globalThis.fetch = (path, options) => fetchRequest(new URL(path, origin), options);

// Original prompt-based garment generation regression cases.
{
  const hoodie = await createGarmentFromPrompt('A cherry red oversized hoodie');
  assert.equal(hoodie.garment.silhouette, 'hoodie');
  assert.equal(hoodie.garment.palette.base, '#c94343');
  assert.ok(hoodie.garment.fit.shoulderScale > GARMENT_CATALOG.find((item) => item.id === 'charcoal-hoodie').fit.shoulderScale);

  const blouse = await createGarmentFromPrompt('An ivory cropped silk blouse');
  assert.notEqual(blouse.garment.id, 'silk-blouse');
  assert.equal(blouse.garment.materialType, 'silk');
  assert.ok(blouse.garment.fit.torsoLength < GARMENT_CATALOG.find((item) => item.id === 'silk-blouse').fit.torsoLength);

  const stripedShirt = await createGarmentFromPrompt('A navy cotton shirt with thin stripes');
  assert.equal(stripedShirt.garment.silhouette, 'blouse');
  assert.equal(stripedShirt.garment.pattern, 'stripes');
  assert.equal(stripedShirt.garment.palette.base, '#23395b');

  const dottedTee = await createGarmentFromPrompt('A white tee with navy polka dots');
  assert.equal(dottedTee.garment.pattern, 'dots');
  assert.equal(dottedTee.garment.patternColor, '#23395b');

  assert.equal((await createGarmentFromPrompt('black pants')).garment, null);
  assert.equal((await createGarmentFromPrompt('red or blue hoodie')).garment, null);

  // V1 requirements: open-ended requests recommend one catalog garment.
  assert.ok((await createGarmentFromPrompt('something nice')).garment);
  assert.equal((await createGarmentFromPrompt('Give me something formal')).garment.silhouette, 'blazer');
}

// Every canonical silhouette can be delivered through the existing adapter.
{
  const prompts = [
    ['green tee', 'tshirt'],
    ['red hoodie', 'hoodie'],
    ['denim jacket', 'jacket'],
    ['silk blouse', 'blouse'],
    ['varsity jacket', 'varsity'],
    ['midi dress', 'dress'],
    ['tailored blazer', 'blazer'],
    ['ripstop vest', 'vest'],
  ];
  const ids = new Set();
  for (const [prompt, silhouette] of prompts) {
    const { garment } = await createGarmentFromPrompt(prompt);
    assert.equal(garment.silhouette, silhouette);
    ids.add(garment.id);
  }
  assert.equal(ids.size, prompts.length);
  const concurrent = await Promise.all([
    createGarmentFromPrompt('red hoodie'),
    createGarmentFromPrompt('red hoodie'),
  ]);
  assert.notEqual(concurrent[0].garment.id, concurrent[1].garment.id);
}

console.log('Stylist integration regression tests passed.');
