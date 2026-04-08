export function normalizeVariantPrices(
  price: string | number | null | undefined,
  compareAtPrice: string | number | null | undefined
): { price: string; compareAtPrice: string | null } {
  const priceStr =
    price != null && price !== '' ? String(price) : null
  if (!priceStr) {
    return { price: '0', compareAtPrice: null }
  }
  let cap: string | null = null
  if (compareAtPrice != null && compareAtPrice !== '') {
    const p = parseFloat(priceStr)
    const c = parseFloat(String(compareAtPrice))
    if (Number.isFinite(p) && Number.isFinite(c) && c > p) {
      cap = String(compareAtPrice)
    }
  }
  return { price: priceStr, compareAtPrice: cap }
}

export function isVariantInventoryTracked(variant: any): boolean {
  if (variant?.inventoryManagement === 'SHOPIFY') return true
  if (variant?.inventoryItem?.tracked === true) return true
  return false
}

export function buildVariantIdMapping(
  sourceVariants: any[],
  destVariants: any[]
): Map<string, string> {
  const mapping = new Map<string, string>()
  const usedDestIds = new Set<string>()

  for (let i = 0; i < sourceVariants.length; i++) {
    const sourceVariant = sourceVariants[i]

    if (sourceVariant.sku) {
      const matchBySku = destVariants.find(
        (v) => v.sku === sourceVariant.sku && !usedDestIds.has(v.id)
      )
      if (matchBySku) {
        mapping.set(sourceVariant.id, matchBySku.id)
        usedDestIds.add(matchBySku.id)
        continue
      }
    }

    const byPosition = destVariants[i]
    if (byPosition && !usedDestIds.has(byPosition.id)) {
      mapping.set(sourceVariant.id, byPosition.id)
      usedDestIds.add(byPosition.id)
    }
  }

  return mapping
}
