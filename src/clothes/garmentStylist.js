const GARMENT_TYPES = [
  { terms: ['hoodie', 'sweatshirt'], id: 'charcoal-hoodie', label: 'Hoodie' },
  { terms: ['denim jacket', 'jean jacket'], id: 'indigo-denim', label: 'Denim Jacket' },
  { terms: ['bomber', 'varsity jacket'], id: 'varsity-bomber', label: 'Bomber Jacket' },
  { terms: ['blazer', 'trench coat', 'tailored coat'], id: 'tailored-trench', label: 'Blazer' },
  { terms: ['jacket', 'coat'], id: 'indigo-denim', label: 'Jacket' },
  { terms: ['vest', 'gilet'], id: 'techwear-vest', label: 'Vest' },
  { terms: ['dress', 'gown'], id: 'floral-dress', label: 'Dress' },
  { terms: ['blouse', 'button down'], id: 'silk-blouse', label: 'Blouse' },
  { terms: ['t shirt', 'tee', 'top'], id: 'cyber-tee', label: 'Tee' },
  { terms: ['shirt'], id: 'silk-blouse', label: 'Shirt' },
];

const UNSUPPORTED_TYPES = ['pants', 'trouser', 'short', 'skirt', 'shoe', 'boot', 'hat', 'scarf'];

const COLORS = [
  { terms: ['light blue', 'sky blue'], name: 'Sky Blue', hex: '#78b9e8' },
  { terms: ['navy blue', 'navy'], name: 'Navy', hex: '#23395b' },
  { terms: ['forest green', 'dark green'], name: 'Forest Green', hex: '#285943' },
  { terms: ['emerald green', 'emerald'], name: 'Emerald', hex: '#16845b' },
  { terms: ['mint green', 'mint'], name: 'Mint', hex: '#8acdb0' },
  { terms: ['olive green', 'olive'], name: 'Olive', hex: '#77733c' },
  { terms: ['burgundy', 'maroon'], name: 'Burgundy', hex: '#782f40' },
  { terms: ['hot pink', 'fuchsia'], name: 'Fuchsia', hex: '#d9468f' },
  { terms: ['blush'], name: 'Blush', hex: '#e8a9b5' },
  { terms: ['terracotta'], name: 'Terracotta', hex: '#b84f39' },
  { terms: ['charcoal'], name: 'Charcoal', hex: '#343944' },
  { terms: ['cream', 'ivory'], name: 'Ivory', hex: '#eee8d8' },
  { terms: ['beige'], name: 'Beige', hex: '#c9b895' },
  { terms: ['camel'], name: 'Camel', hex: '#c49b6c' },
  { terms: ['orange'], name: 'Orange', hex: '#e77b36' },
  { terms: ['yellow'], name: 'Yellow', hex: '#e5c441' },
  { terms: ['gold'], name: 'Gold', hex: '#d2a443' },
  { terms: ['green'], name: 'Green', hex: '#3e8b57' },
  { terms: ['teal'], name: 'Teal', hex: '#238b8b' },
  { terms: ['cyan'], name: 'Cyan', hex: '#26b9c4' },
  { terms: ['blue'], name: 'Blue', hex: '#426fa8' },
  { terms: ['purple'], name: 'Purple', hex: '#8055a5' },
  { terms: ['lavender'], name: 'Lavender', hex: '#a99bd1' },
  { terms: ['pink'], name: 'Pink', hex: '#d9799c' },
  { terms: ['red'], name: 'Red', hex: '#c94343' },
  { terms: ['brown'], name: 'Brown', hex: '#79543b' },
  { terms: ['black'], name: 'Black', hex: '#20232a' },
  { terms: ['white'], name: 'White', hex: '#f2f1ec' },
  { terms: ['gray', 'grey'], name: 'Gray', hex: '#858a93' },
];

const FABRICS = [
  { terms: ['denim', 'jean'], type: 'denim', name: 'Denim' },
  { terms: ['silk', 'satin'], type: 'silk', name: 'Silk' },
  { terms: ['fleece'], type: 'fleece', name: 'Fleece' },
  { terms: ['wool'], type: 'wool', name: 'Wool' },
  { terms: ['chiffon'], type: 'chiffon', name: 'Chiffon' },
  { terms: ['ripstop'], type: 'ripstop', name: 'Ripstop' },
  { terms: ['linen', 'cotton'], type: 'cotton', name: 'Cotton' },
];

const SURFACE_PATTERNS = [
  { terms: ['stripe', 'striped', 'pinstripe'], type: 'stripes', label: 'Striped' },
  { terms: ['dot', 'dotted', 'polka'], type: 'dots', label: 'Dotted' },
  { terms: ['check', 'checked', 'plaid', 'tartan'], type: 'checks', label: 'Checked' },
];

const FIT_MODIFIERS = [
  { terms: ['oversize', 'oversized', 'baggy', 'relaxed'], label: 'Oversized' },
  { terms: ['crop', 'cropped'], label: 'Cropped' },
  { terms: ['longline'], label: 'Longline' },
];

let generatedId = 0;
let nlpModulePromise;

function loadNlp() {
  if (!nlpModulePromise) {
    nlpModulePromise = import('compromise').then(({ default: nlp }) => nlp);
  }
  return nlpModulePromise;
}

async function getNormalizedTerms(prompt) {
  const nlp = await loadNlp();
  const parsed = nlp(prompt);
  return parsed.terms().json().flatMap(({ terms }) =>
    terms.flatMap((term) => {
      const word = nlp(term.text);
      let normalized;
      if (term.tags.includes('Verb')) {
        normalized = word.verbs().toInfinitive().out('text').toLowerCase() || term.normal.toLowerCase();
      } else if (term.tags.includes('Plural')) {
        normalized = word.nouns().toSingular().out('text').toLowerCase() || term.normal.toLowerCase();
      } else {
        normalized = term.normal.toLowerCase();
      }
      return normalized.split(/[\s-]+/).filter(Boolean);
    })
  );
}

function containsTerm(tokens, term) {
  const phrase = term.toLowerCase().split(/[\s-]+/).filter(Boolean);
  return tokens.some((_, index) => phrase.every((word, offset) => tokens[index + offset] === word));
}

function findMentions(tokens, prompt, entries) {
  const matches = [];
  for (const entry of entries) {
    for (const term of entry.terms) {
      if (!containsTerm(tokens, term)) continue;
      const index = prompt.toLowerCase().indexOf(term);
      matches.push({ entry, term, index: index < 0 ? Number.MAX_SAFE_INTEGER : index });
    }
  }
  matches.sort((a, b) => a.index - b.index || b.term.length - a.term.length);

  const found = [];
  for (const match of matches) {
    if (!found.some(({ entry }) => entry === match.entry)) found.push(match);
  }
  return found;
}

function mixHex(hex, target, amount) {
  const sourceRgb = hex.match(/[0-9a-f]{2}/gi).map((part) => parseInt(part, 16));
  const targetRgb = target.match(/[0-9a-f]{2}/gi).map((part) => parseInt(part, 16));
  return `#${sourceRgb
    .map((channel, index) => Math.round(channel + (targetRgb[index] - channel) * amount)
      .toString(16)
      .padStart(2, '0'))
    .join('')}`;
}

function makePalette(template, colorHex) {
  return {
    ...template.palette,
    base: colorHex,
    secondary: mixHex(colorHex, '#111827', 0.22),
    trim: mixHex(colorHex, '#ffffff', 0.2),
    stitch: mixHex(colorHex, '#111827', 0.34),
  };
}

export async function createGarmentFromPrompt(description, catalog) {
  const prompt = description.trim();
  if (!prompt) {
    return {
      garment: null,
      reply: 'Describe a top, hoodie, jacket, vest, blazer, or dress and I’ll make a try-on version.',
    };
  }

  const tokens = await getNormalizedTerms(prompt);
  if (UNSUPPORTED_TYPES.some((term) => containsTerm(tokens, term))) {
    return {
      garment: null,
      reply: 'This try-on studio currently supports tops, hoodies, jackets, vests, blazers, and dresses. Try describing one of those.',
    };
  }

  const type = findMentions(tokens, prompt, GARMENT_TYPES)[0]?.entry;
  const fabric = findMentions(tokens, prompt, FABRICS)[0]?.entry;
  const colors = findMentions(tokens, prompt, COLORS);
  const patterns = findMentions(tokens, prompt, SURFACE_PATTERNS);
  const fitModifiers = findMentions(tokens, prompt, FIT_MODIFIERS);
  const colorHex = prompt.match(/#[0-9a-f]{6}\b/i)?.[0].toLowerCase();

  if (!type && !fabric) {
    return {
      garment: null,
      reply: 'Tell me the clothing shape you want—like a hoodie, tee, jacket, blouse, vest, blazer, or dress.',
    };
  }

  const templateId = type?.id || (fabric?.type === 'silk' ? 'silk-blouse' : 'cyber-tee');
  const template = catalog.find((item) => item.id === templateId);
  if (!template) {
    throw new Error(`Missing garment template: ${templateId}`);
  }

  const fit = { ...template.fit };
  const fitWords = fitModifiers.map(({ entry }) => entry.label);
  if (fitWords.includes('Oversized')) fit.shoulderScale = Math.min(fit.shoulderScale + 0.1, 1.4);
  if (fitWords.includes('Cropped')) fit.torsoLength = Math.max(fit.torsoLength - 0.16, 0.86);
  if (fitWords.includes('Longline')) fit.torsoLength = Math.min(fit.torsoLength + 0.14, 1.35);

  const color = colors[0]?.entry;
  const finalColor = colorHex
    ? { name: null, hex: colorHex }
    : color || { name: null, hex: template.palette.base };
  const surfacePattern = patterns[0]?.entry || null;
  const patternColor = colors[1]?.entry.hex || '#f2f1ec';
  const garmentName = [
    finalColor.name || (colorHex ? 'Custom' : ''),
    ...fitWords,
    surfacePattern?.label,
    type?.label || (fabric?.type === 'silk' ? 'Blouse' : 'Tee'),
  ].filter(Boolean).join(' ');
  const material = fabric || { type: template.materialType, name: template.tag };
  const details = [material.name, surfacePattern?.label].filter(Boolean).join(' · ');
  const garment = {
    ...template,
    id: `generated-${++generatedId}`,
    name: garmentName,
    subtitle: `Generated from your description · ${details}`,
    tag: material.name,
    swatch: [finalColor.hex, surfacePattern ? patternColor : template.palette.accent],
    palette: makePalette(template, finalColor.hex),
    materialType: material.type,
    pattern: surfacePattern?.type || null,
    patternColor,
    fit,
    physics: { ...template.physics },
  };

  return {
    garment,
    reply: `${garment.name} is ready and applied. I interpreted the garment and design details from your description.`,
  };
}
