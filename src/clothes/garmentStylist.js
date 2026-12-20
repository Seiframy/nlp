import { GARMENT_CATALOG } from './garmentCatalog.js';

function isColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidGarment(garment) {
  if (!garment || typeof garment !== 'object') return false;

  const template = GARMENT_CATALOG.find((item) => item.silhouette === garment.silhouette);
  if (!template || garment.category !== template.category) return false;

  const textFields = ['id', 'name', 'subtitle', 'tag'];
  if (!textFields.every((key) => isText(garment[key]))) return false;
  if (!garment.id.startsWith('generated-')) return false;
  if (!GARMENT_CATALOG.some((item) => item.materialType === garment.materialType)) return false;
  if (![null, 'stripes', 'dots', 'checks'].includes(garment.pattern)) return false;
  if (!isColor(garment.patternColor)) return false;

  if (!Array.isArray(garment.swatch) || garment.swatch.length !== 2 || !garment.swatch.every(isColor)) return false;
  if (!garment.palette || !Object.keys(template.palette).every((key) => isColor(garment.palette[key]))) return false;

  for (const field of ['physics', 'fit']) {
    if (!garment[field]) return false;
    if (!Object.keys(template[field]).every((key) => Number.isFinite(garment[field][key]))) return false;
  }
  return true;
}

export async function createGarmentFromPrompt(description) {
  const prompt = description.trim();
  const response = await fetch('/api/stylist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });

  if (!response.ok) {
    throw new Error(`Stylist service returned HTTP ${response.status}`);
  }

  const result = await response.json();
  if (!result || !isText(result.reply) || (result.garment !== null && !isValidGarment(result.garment))) {
    throw new Error('Invalid stylist service response');
  }
  return result;
}
