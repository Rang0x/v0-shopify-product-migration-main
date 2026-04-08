import { logger } from '../utils/logger.js';
import { testConnections } from './shopifyGraphQL.js';
import { migrateCollections, fetchSourceCollections, buildProductCollectionMapping } from './collections.js';
import { fetchSourceProducts, createDestinationProduct, addProductToCollections, buildVariantIdMapping } from './products.js';
import { migrateProductImages, prepareImagesForProductCreate } from './images.js';
import { migrateMetafieldDefinitions, migrateProductMetafields, migrateVariantMetafields } from './metafields.js';
import { syncProductInventoryOnHand } from './inventory.js';

/**
 * Migration orchestration service
 * Coordinates the full migration process between stores
 */

/**
 * Migration state tracking
 */
const migrationState = {
  status: 'idle',
  startTime: null,
  endTime: null,
  stats: {
    collections: { total: 0, migrated: 0, skipped: 0, failed: 0 },
    products: { total: 0, migrated: 0, skipped: 0, failed: 0 },
    images: { total: 0, migrated: 0, failed: 0 },
    inventory: { quantitiesSet: 0, failed: 0 },
    metafields: { definitions: 0, values: 0, failed: 0 },
  },
  errors: [],
};

/**
 * Reset migration state
 */
function resetMigrationState() {
  migrationState.status = 'idle';
  migrationState.startTime = null;
  migrationState.endTime = null;
  migrationState.stats = {
    collections: { total: 0, migrated: 0, skipped: 0, failed: 0 },
    products: { total: 0, migrated: 0, skipped: 0, failed: 0 },
    images: { total: 0, migrated: 0, failed: 0 },
    inventory: { quantitiesSet: 0, failed: 0 },
    metafields: { definitions: 0, values: 0, failed: 0 },
  };
  migrationState.errors = [];
}

/**
 * Get current migration status
 */
export function getMigrationStatus() {
  return { ...migrationState };
}

/**
 * Run the full migration process
 * 
 * Migration order:
 * 1. Test connections to both stores
 * 2. Migrate collections and store ID mappings
 * 3. Build product-collection relationships from source
 * 4. Migrate metafield definitions (PRODUCT + PRODUCTVARIANT)
 * 5. Fetch all products from source
 * 6. For each product:
 *    - Prepare images
 *    - Create product in destination (pricing + inventoryItem.tracked via bulk update)
 *    - Assign to collections
 *    - Set on-hand inventory for tracked variants only (inventorySetOnHandQuantities)
 *    - Migrate product metafields, then variant metafields (resilient per field)
 * 
 * @returns {Promise<Object>} - Migration result with stats
 */
export async function runMigration() {
  // Prevent concurrent migrations
  if (migrationState.status === 'running') {
    throw new Error('Migration already in progress');
  }
  
  resetMigrationState();
  migrationState.status = 'running';
  migrationState.startTime = new Date();
  
  logger.info('='.repeat(60));
  logger.info('Starting Shopify store migration');
  logger.info('='.repeat(60));
  
  try {
    // Step 1: Test connections
    logger.info('Step 1: Testing connections to both stores...');
    const stores = await testConnections();
    logger.info(`Source: ${stores.source.name}`);
    logger.info(`Destination: ${stores.destination.name}`);
    
    // Step 2: Migrate collections
    logger.info('-'.repeat(60));
    logger.info('Step 2: Migrating collections...');
    const collectionIdMapping = await migrateCollections();
    migrationState.stats.collections.total = collectionIdMapping.size;
    migrationState.stats.collections.migrated = collectionIdMapping.size;
    
    // Step 3: Build product-collection relationships
    logger.info('-'.repeat(60));
    logger.info('Step 3: Building product-collection relationships...');
    const sourceCollections = await fetchSourceCollections();
    const productCollectionMapping = await buildProductCollectionMapping(sourceCollections);
    
    // Step 4: Migrate metafield definitions
    logger.info('-'.repeat(60));
    logger.info('Step 4: Migrating metafield definitions...');
    await migrateMetafieldDefinitions('PRODUCT');
    await migrateMetafieldDefinitions('PRODUCTVARIANT');
    
    // Step 5: Fetch all products from source
    logger.info('-'.repeat(60));
    logger.info('Step 5: Fetching products from source store...');
    const sourceProducts = await fetchSourceProducts();
    migrationState.stats.products.total = sourceProducts.length;
    
    // Step 6: Migrate each product
    logger.info('-'.repeat(60));
    logger.info(`Step 6: Migrating ${sourceProducts.length} products...`);
    
    // Track product ID mapping for potential future use
    const productIdMapping = new Map();
    const variantIdMapping = new Map();
    
    for (let i = 0; i < sourceProducts.length; i++) {
      const product = sourceProducts[i];
      
      try {
        // Prepare images
        const preparedImages = prepareImagesForProductCreate(product.images);
        migrationState.stats.images.total += product.images.length;
        
        // Create product with images
        const destProduct = await createDestinationProduct(product, preparedImages);
        productIdMapping.set(product.id, destProduct.id);
        
        // Build variant ID mapping
        const destVariants = destProduct.variants?.edges?.map(e => e.node) || [];
        const productVariantMapping = buildVariantIdMapping(product.variants, destVariants);
        for (const [srcId, destId] of productVariantMapping) {
          variantIdMapping.set(srcId, destId);
        }
        
        // Assign to collections
        const sourceCollectionIds = productCollectionMapping.get(product.id) || [];
        const destCollectionIds = sourceCollectionIds
          .map(srcId => collectionIdMapping.get(srcId))
          .filter(Boolean);
        
        if (destCollectionIds.length > 0) {
          await addProductToCollections(destProduct.id, destCollectionIds);
        }

        // On-hand quantities: only for Shopify-tracked variants (see inventory.js)
        const inv = await syncProductInventoryOnHand(destProduct.id, product.variants || []);
        migrationState.stats.inventory.quantitiesSet += inv.set;
        migrationState.stats.inventory.failed += inv.failures.length;
        for (const f of inv.failures) {
          logger.error('Inventory on-hand update failed', {
            productId: destProduct.id,
            ...f,
          });
        }

        // Product metafields (definitions must exist — migrated in step 4)
        if (product.metafields && product.metafields.length > 0) {
          const pm = await migrateProductMetafields(destProduct.id, product.metafields);
          migrationState.stats.metafields.values += pm.set;
          migrationState.stats.metafields.failed += pm.failed;
        }

        // Variant metafields
        for (const srcVariant of product.variants || []) {
          const destVariantId = productVariantMapping.get(srcVariant.id);
          const vmf = srcVariant.metafields;
          if (destVariantId && vmf && vmf.length > 0) {
            const vm = await migrateVariantMetafields(destVariantId, vmf);
            migrationState.stats.metafields.values += vm.set;
            migrationState.stats.metafields.failed += vm.failed;
          }
        }
        
        migrationState.stats.products.migrated++;
        migrationState.stats.images.migrated += preparedImages.length;
        
        // Log progress every 10 products
        if ((i + 1) % 10 === 0 || i === sourceProducts.length - 1) {
          logger.progress(i + 1, sourceProducts.length, 'products');
        }
      } catch (error) {
        logger.error(`Failed to migrate product: ${product.handle}`, {
          sourceId: product.id,
          error: error.message,
        });
        migrationState.stats.products.failed++;
        migrationState.errors.push({
          type: 'product',
          id: product.id,
          handle: product.handle,
          error: error.message,
        });
      }
    }
    
    // Migration complete
    migrationState.status = 'completed';
    migrationState.endTime = new Date();
    
    const duration = (migrationState.endTime - migrationState.startTime) / 1000;
    
    logger.info('='.repeat(60));
    logger.info('Migration completed!');
    logger.info('='.repeat(60));
    logger.info(`Duration: ${duration.toFixed(2)} seconds`);
    logger.info('Statistics:');
    logger.info(`  Collections: ${migrationState.stats.collections.migrated} migrated`);
    logger.info(`  Products: ${migrationState.stats.products.migrated}/${migrationState.stats.products.total} migrated`);
    logger.info(`  Images: ${migrationState.stats.images.migrated} migrated`);
    logger.info(
      `  Inventory quantities set: ${migrationState.stats.inventory.quantitiesSet} (${migrationState.stats.inventory.failed} failures)`
    );
    logger.info(
      `  Metafield values set: ${migrationState.stats.metafields.values} (${migrationState.stats.metafields.failed} failures)`
    );
    
    if (migrationState.errors.length > 0) {
      logger.warn(`Errors: ${migrationState.errors.length} items failed to migrate`);
    }
    
    return getMigrationStatus();
  } catch (error) {
    migrationState.status = 'failed';
    migrationState.endTime = new Date();
    migrationState.errors.push({
      type: 'migration',
      error: error.message,
      stack: error.stack,
    });
    
    logger.error('Migration failed', { error: error.message });
    throw error;
  }
}

/**
 * Run a dry-run migration (fetch and validate without creating)
 * Useful for testing connectivity and checking data
 * 
 * @returns {Promise<Object>} - Dry run results
 */
export async function runDryRun() {
  logger.info('Starting dry-run migration...');
  
  try {
    // Test connections
    const stores = await testConnections();
    
    // Fetch source data
    const collections = await fetchSourceCollections();
    const products = await fetchSourceProducts();
    
    // Calculate totals
    let totalVariants = 0;
    let totalImages = 0;
    let totalMetafields = 0;
    
    for (const product of products) {
      totalVariants += product.variants?.length || 0;
      totalImages += product.images?.length || 0;
      totalMetafields += product.metafields?.length || 0;
      for (const v of product.variants || []) {
        totalMetafields += v.metafields?.length || 0;
      }
    }
    
    const result = {
      status: 'dry-run-complete',
      source: stores.source.name,
      destination: stores.destination.name,
      counts: {
        collections: collections.length,
        products: products.length,
        variants: totalVariants,
        images: totalImages,
        metafields: totalMetafields,
      },
    };
    
    logger.info('Dry-run complete:');
    logger.info(`  Collections: ${result.counts.collections}`);
    logger.info(`  Products: ${result.counts.products}`);
    logger.info(`  Variants: ${result.counts.variants}`);
    logger.info(`  Images: ${result.counts.images}`);
    logger.info(`  Metafields: ${result.counts.metafields}`);
    
    return result;
  } catch (error) {
    logger.error('Dry-run failed', { error: error.message });
    throw error;
  }
}
