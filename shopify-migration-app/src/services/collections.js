import { querySource, queryDestination, mutateDestination } from './shopifyGraphQL.js';
import { fetchAllPages } from '../utils/pagination.js';
import { logger } from '../utils/logger.js';
import { migrationConfig } from '../config/shopify.js';

/**
 * Collections service
 * Handles fetching and migrating collections between stores
 */

// GraphQL Queries
const FETCH_COLLECTIONS_QUERY = `
  query FetchCollections($first: Int!, $after: String) {
    collections(first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          id
          handle
          title
          descriptionHtml
          sortOrder
          image {
            url
            altText
          }
          seo {
            title
            description
          }
          ruleSet {
            appliedDisjunctively
            rules {
              column
              relation
              condition
            }
          }
        }
      }
    }
  }
`;

const FIND_COLLECTION_BY_HANDLE_QUERY = `
  query FindCollectionByHandle($handle: String!) {
    collectionByHandle(handle: $handle) {
      id
      handle
      title
    }
  }
`;

const CREATE_COLLECTION_MUTATION = `
  mutation CreateCollection($input: CollectionInput!) {
    collectionCreate(input: $input) {
      collection {
        id
        handle
        title
      }
      userErrors {
        field
        message
      }
    }
  }
`;

/**
 * Fetch all collections from the source store
 * @returns {Promise<Array>} - Array of collections
 */
export async function fetchSourceCollections() {
  logger.migrationStart('collections');
  
  const collections = await fetchAllPages(async (cursor) => {
    const data = await querySource(FETCH_COLLECTIONS_QUERY, {
      first: migrationConfig.batchSize,
      after: cursor,
    });
    
    return {
      items: data.collections.edges.map(edge => edge.node),
      pageInfo: data.collections.pageInfo,
    };
  });
  
  logger.info(`Fetched ${collections.length} collections from source store`);
  return collections;
}

/**
 * Check if a collection already exists in the destination store
 * @param {string} handle - Collection handle to check
 * @returns {Promise<Object|null>} - Existing collection or null
 */
export async function findDestinationCollectionByHandle(handle) {
  try {
    const data = await queryDestination(FIND_COLLECTION_BY_HANDLE_QUERY, { handle });
    return data.collectionByHandle;
  } catch (error) {
    logger.debug(`Collection not found by handle: ${handle}`);
    return null;
  }
}

/**
 * Create a collection in the destination store
 * @param {Object} collection - Source collection data
 * @returns {Promise<Object>} - Created collection
 */
export async function createDestinationCollection(collection) {
  // Build input object for collection creation
  const input = {
    handle: collection.handle,
    title: collection.title,
    descriptionHtml: collection.descriptionHtml,
    sortOrder: collection.sortOrder,
  };
  
  // Add SEO if present
  if (collection.seo) {
    input.seo = {
      title: collection.seo.title,
      description: collection.seo.description,
    };
  }
  
  // Add rule set for smart collections
  if (collection.ruleSet) {
    input.ruleSet = {
      appliedDisjunctively: collection.ruleSet.appliedDisjunctively,
      rules: collection.ruleSet.rules.map(rule => ({
        column: rule.column,
        relation: rule.relation,
        condition: rule.condition,
      })),
    };
  }
  
  const data = await mutateDestination(CREATE_COLLECTION_MUTATION, { input });
  
  if (data.collectionCreate.userErrors.length > 0) {
    const errors = data.collectionCreate.userErrors.map(e => `${e.field}: ${e.message}`).join(', ');
    throw new Error(`Failed to create collection: ${errors}`);
  }
  
  logger.info(`Created collection: ${collection.title}`, {
    sourceId: collection.id,
    destinationId: data.collectionCreate.collection.id,
  });
  
  return data.collectionCreate.collection;
}

/**
 * Migrate all collections from source to destination
 * Returns a mapping of source collection IDs to destination collection IDs
 * 
 * @returns {Promise<Map<string, string>>} - ID mapping (source -> destination)
 */
export async function migrateCollections() {
  const idMapping = new Map();
  
  // Fetch all source collections
  const sourceCollections = await fetchSourceCollections();
  
  let created = 0;
  let skipped = 0;
  
  for (const collection of sourceCollections) {
    try {
      // Check if collection already exists in destination
      const existing = await findDestinationCollectionByHandle(collection.handle);
      
      if (existing) {
        logger.warn(`Skipping existing collection: ${collection.handle}`, {
          sourceId: collection.id,
          destinationId: existing.id,
        });
        idMapping.set(collection.id, existing.id);
        skipped++;
        continue;
      }
      
      // Create collection in destination
      const created_collection = await createDestinationCollection(collection);
      idMapping.set(collection.id, created_collection.id);
      created++;
      
      logger.progress(created + skipped, sourceCollections.length, 'collections');
    } catch (error) {
      logger.error(`Failed to migrate collection: ${collection.handle}`, {
        sourceId: collection.id,
        error: error.message,
      });
      // Continue with other collections
    }
  }
  
  logger.migrationComplete('collections', created);
  logger.info(`Collections summary: ${created} created, ${skipped} skipped`);
  
  return idMapping;
}

/**
 * Get products in a collection (for assigning products after migration)
 */
const GET_COLLECTION_PRODUCTS_QUERY = `
  query GetCollectionProducts($id: ID!, $first: Int!, $after: String) {
    collection(id: $id) {
      products(first: $first, after: $after) {
        pageInfo {
          hasNextPage
          endCursor
        }
        edges {
          node {
            id
          }
        }
      }
    }
  }
`;

/**
 * Fetch all product IDs in a source collection
 * @param {string} collectionId - Source collection ID
 * @returns {Promise<Array<string>>} - Array of product IDs
 */
export async function fetchCollectionProductIds(collectionId) {
  const productIds = await fetchAllPages(async (cursor) => {
    const data = await querySource(GET_COLLECTION_PRODUCTS_QUERY, {
      id: collectionId,
      first: migrationConfig.batchSize,
      after: cursor,
    });
    
    return {
      items: data.collection.products.edges.map(edge => edge.node.id),
      pageInfo: data.collection.products.pageInfo,
    };
  });
  
  return productIds;
}

/**
 * Build a mapping of source product IDs to their collection IDs
 * @param {Array} collections - Source collections
 * @returns {Promise<Map<string, Array<string>>>} - Map of product ID to collection IDs
 */
export async function buildProductCollectionMapping(collections) {
  const productToCollections = new Map();
  
  for (const collection of collections) {
    const productIds = await fetchCollectionProductIds(collection.id);
    
    for (const productId of productIds) {
      if (!productToCollections.has(productId)) {
        productToCollections.set(productId, []);
      }
      productToCollections.get(productId).push(collection.id);
    }
  }
  
  logger.info(`Built product-collection mapping for ${productToCollections.size} products`);
  return productToCollections;
}
