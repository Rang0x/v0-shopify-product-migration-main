/**
 * Variant pricing, inventory tracking detection, and source→destination matching.
 */

/**
 * Preserve source price; only include compareAtPrice when it is strictly greater than price.
 * @returns {{ price: string, compareAtPrice: string|null }}
 */
export function normalizeVariantPrices(price, compareAtPrice) {
  const priceStr =
    price != null && price !== '' ? String(price) : null;
  if (!priceStr) {
    return { price: '0', compareAtPrice: null };
  }
  let cap = null;
  if (compareAtPrice != null && compareAtPrice !== '') {
    const p = parseFloat(priceStr);
    const c = parseFloat(String(compareAtPrice));
    if (Number.isFinite(p) && Number.isFinite(c) && c > p) {
      cap = String(compareAtPrice);
    }
  }
  return { price: priceStr, compareAtPrice: cap };
}

/**
 * Shopify-tracked inventory: REST inventoryManagement SHOPIFY aligns with inventoryItem.tracked true.
 * Null / not SHOPIFY / tracked false → not tracked.
 */
export function isVariantInventoryTracked(variant) {
  if (variant?.inventoryManagement === 'SHOPIFY') return true;
  if (variant?.inventoryItem?.tracked === true) return true;
  return false;
}

/**
 * Match source variants to destination variants by SKU first, then list position.
 * @param {Array} sourceVariants
 * @param {Array} destVariants
 * @returns {Map<string, string>} source variant id → destination variant id
 */
export function buildVariantIdMapping(sourceVariants, destVariants) {
  const mapping = new Map();
  const usedDestIds = new Set();

  for (let i = 0; i < sourceVariants.length; i++) {
    const sourceVariant = sourceVariants[i];

    if (sourceVariant.sku) {
      const matchBySku = destVariants.find(
        (v) => v.sku === sourceVariant.sku && !usedDestIds.has(v.id)
      );
      if (matchBySku) {
        mapping.set(sourceVariant.id, matchBySku.id);
        usedDestIds.add(matchBySku.id);
        continue;
      }
    }

    const byPosition = destVariants[i];
    if (byPosition && !usedDestIds.has(byPosition.id)) {
      mapping.set(sourceVariant.id, byPosition.id);
      usedDestIds.add(byPosition.id);
    }
  }

  return mapping;
}
