/**
 * Flat pattern of a garment panel in texture coordinates (0..1).
 * The texture painter and the sewn 3D mesh both use these measurements.
 */
export function getGarmentPattern(silhouette, isBack = false) {
  const isLongSleeve = ['hoodie', 'jacket', 'varsity', 'blazer', 'blouse'].includes(silhouette);
  const isSleeveless = silhouette === 'vest';
  const topY = 0.105;
  const pitY = 0.34;
  const neckDips = { blouse: 0.22, dress: 0.185, blazer: 0.245, vest: 0.18 };
  const waistL = { dress: 0.315, blazer: 0.295 }[silhouette] ?? 0.29;
  const hemL = { dress: 0.165, blazer: 0.27, hoodie: 0.28 }[silhouette] ?? 0.288;
  const sleeveEndL = isSleeveless ? 0.26 : isLongSleeve ? 0.035 : 0.125;
  return {
    shL: 0.285,
    topY,
    pitY,
    waistY: 0.56,
    hemY: { dress: 0.94, blazer: 0.89 }[silhouette] ?? 0.79,
    neckW: silhouette === 'blouse' || silhouette === 'dress' ? 0.092 : 0.082,
    neckDip: isBack ? 0.135 : neckDips[silhouette] ?? 0.15,
    vNeck: !isBack && ['blouse', 'blazer', 'vest'].includes(silhouette),
    waistL,
    hemL,
    sleeveEndL,
    sleeveTopY: isSleeveless ? topY + 0.015 : isLongSleeve ? 0.26 : 0.195,
    sleeveBotY: isSleeveless ? pitY - 0.01 : isLongSleeve ? 0.40 : 0.34,
    isLongSleeve,
    isSleeveless,
  };
}
