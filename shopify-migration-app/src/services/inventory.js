import { queryDestination, mutateDestination } from './shopifyGraphQL.js';
import { logger } from '../utils/logger.js';
import { buildVariantIdMapping, isVariantInventoryTracked } from '../utils/variantMapping.js';

/**
 * Inventory sync after variants exist on the destination product.
 *
 * Tracking: we mirror source Shopify tracking (inventoryItem.tracked / inventoryManagement SHOPIFY).
 * Untracked variants must not call inventory quantity APIs — Shopify rejects or misbehaves if we try.
 *
 * Depends on: write_inventory scope on the destination token; variants already created with correct tracked flag.
 */

const LOCATIONS_QUERY = `
  query LocationsForMigration($first: Int!) {
    locations(first: $first) {
      edges {
        node {
          id
          name
          isActive
          fulfillsOnlineOrders
        }
      }
    }
  }
`;

const PRODUCT_VARIANTS_INVENTORY_QUERY = `
  query ProductVariantsForInventory($id: ID!) {
    product(id: $id) {
      variants(first: 100) {
        edges {
          node {
            id
            sku
            inventoryItem {
              id
              tracked
            }
          }
        }
      }
    }
  }
`;

const INVENTORY_SET_ON_HAND_MUTATION = `
  mutation InventorySetOnHandQuantities($input: InventorySetOnHandQuantitiesInput!) {
    inventorySetOnHandQuantities(input: $input) {
      userErrors {
        field
        message
      }
    }
  }
`;

let cachedLocationId = null;

export function resetInventoryLocationCache() {
  cachedLocationId = null;
}

/**
 * Single destination location used for migrated on-hand counts (multi-location parity not in scope).
 */
export async function getPrimaryLocationId() {
  if (cachedLocationId) return cachedLocationId;

  const data = await queryDestination(LOCATIONS_QUERY, { first: 50 });
  const nodes = (data.locations?.edges || []).map((e) => e.node);
  const active = nodes.filter((n) => n.isActive !== false);
  const preferred =
    active.find((n) => n.fulfillsOnlineOrders) || active[0] || nodes[0];

  if (!preferred?.id) {
    throw new Error('No location found in destination store for inventory');
  }

  cachedLocationId = preferred.id;
  logger.debug('Primary destination location for inventory', {
    locationId: cachedLocationId,
    name: preferred.name,
  });
  return cachedLocationId;
}

async function fetchDestVariantsWithInventory(destProductId) {
  const data = await queryDestination(PRODUCT_VARIANTS_INVENTORY_QUERY, {
    id: destProductId,
  });
  return (data.product?.variants?.edges || []).map((e) => e.node);
}

/**
 * Set absolute on-hand quantity for each tracked variant. Logs failures per variant; does not throw.
 * @returns {{ set: number, failures: Array<{ sku?: string, sourceVariantId?: string, message: string }> }}
 */
export async function syncProductInventoryOnHand(destProductId, sourceVariants) {
  const failures = [];
  let set = 0;

  let locationId;
  try {
    locationId = await getPrimaryLocationId();
  } catch (e) {
    logger.error('Inventory: could not resolve destination location', {
      destProductId,
      error: e.message,
    });
    return {
      set: 0,
      failures: [{ message: `location: ${e.message}` }],
    };
  }

  const destVariants = await fetchDestVariantsWithInventory(destProductId);
  const idMap = buildVariantIdMapping(sourceVariants, destVariants);

  for (const src of sourceVariants) {
    const tracked = isVariantInventoryTracked(src);
    if (!tracked) {
      continue;
    }

    const destVariantId = idMap.get(src.id);
    const destNode = destVariants.find((v) => v.id === destVariantId);
    const inventoryItemId = destNode?.inventoryItem?.id;

    if (!inventoryItemId) {
      failures.push({
        sku: src.sku,
        sourceVariantId: src.id,
        message: 'missing inventoryItem on destination variant',
      });
      logger.error('Inventory update skipped: no inventoryItemId', {
        destProductId,
        sku: src.sku,
      });
      continue;
    }

    const qty = Math.max(0, Math.floor(Number(src.inventoryQuantity ?? 0)));
    if (!Number.isFinite(qty)) {
      failures.push({
        sku: src.sku,
        sourceVariantId: src.id,
        message: 'invalid inventoryQuantity',
      });
      continue;
    }

    try {
      const data = await mutateDestination(INVENTORY_SET_ON_HAND_MUTATION, {
        input: {
          reason: 'correction',
          setQuantities: [
            {
              inventoryItemId,
              locationId,
              quantity: qty,
            },
          ],
        },
      });

      const errs = data.inventorySetOnHandQuantities?.userErrors || [];
      if (errs.length > 0) {
        const msg = errs.map((u) => u.message).join('; ');
        failures.push({
          sku: src.sku,
          sourceVariantId: src.id,
          message: msg,
        });
        logger.error('Inventory set on hand failed', {
          destProductId,
          sku: src.sku,
          inventoryItemId,
          errors: errs,
        });
      } else {
        set += 1;
      }
    } catch (err) {
      failures.push({
        sku: src.sku,
        sourceVariantId: src.id,
        message: err.message,
      });
      logger.error('Inventory set on hand exception', {
        destProductId,
        sku: src.sku,
        error: err.message,
      });
    }
  }

  return { set, failures };
}
