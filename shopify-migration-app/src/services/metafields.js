import { querySource, queryDestination, mutateDestination } from './shopifyGraphQL.js';
import { fetchAllPages } from '../utils/pagination.js';
import { logger } from '../utils/logger.js';
import { migrationConfig } from '../config/shopify.js';

/**
 * Metafields service
 * Handles migrating metafield definitions and values
 * 
 * Important: Metafield definitions must exist in the destination store
 * before values can be set on products
 */

// GraphQL Queries
const FETCH_METAFIELD_DEFINITIONS_QUERY = `
  query FetchMetafieldDefinitions($ownerType: MetafieldOwnerType!, $first: Int!, $after: String) {
    metafieldDefinitions(ownerType: $ownerType, first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          id
          namespace
          key
          name
          description
          type {
            name
          }
          validations {
            name
            type
            value
          }
          ownerType
          pinnedPosition
        }
      }
    }
  }
`;

const FIND_METAFIELD_DEFINITION_QUERY = `
  query FindMetafieldDefinition($ownerType: MetafieldOwnerType!, $namespace: String!, $key: String!) {
    metafieldDefinitions(ownerType: $ownerType, first: 1, namespace: $namespace, key: $key) {
      edges {
        node {
          id
          namespace
          key
          name
          type {
            name
          }
        }
      }
    }
  }
`;

const CREATE_METAFIELD_DEFINITION_MUTATION = `
  mutation CreateMetafieldDefinition($definition: MetafieldDefinitionInput!) {
    metafieldDefinitionCreate(definition: $definition) {
      createdDefinition {
        id
        namespace
        key
        name
        type {
          name
        }
      }
      userErrors {
        field
        message
        code
      }
    }
  }
`;

const SET_METAFIELDS_MUTATION = `
  mutation SetMetafields($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields {
        id
        namespace
        key
        value
      }
      userErrors {
        field
        message
        code
      }
    }
  }
`;

/**
 * Fetch all metafield definitions for a specific owner type from source store
 * @param {string} ownerType - Owner type (PRODUCT, VARIANT, COLLECTION, etc.)
 * @returns {Promise<Array>} - Array of metafield definitions
 */
export async function fetchSourceMetafieldDefinitions(ownerType = 'PRODUCT') {
  logger.info(`Fetching ${ownerType} metafield definitions from source...`);
  
  const definitions = await fetchAllPages(async (cursor) => {
    const data = await querySource(FETCH_METAFIELD_DEFINITIONS_QUERY, {
      ownerType,
      first: migrationConfig.batchSize,
      after: cursor,
    });
    
    return {
      items: data.metafieldDefinitions.edges.map(edge => edge.node),
      pageInfo: data.metafieldDefinitions.pageInfo,
    };
  });
  
  logger.info(`Fetched ${definitions.length} ${ownerType} metafield definitions`);
  return definitions;
}

/**
 * Check if a metafield definition exists in the destination store
 * @param {string} ownerType - Owner type
 * @param {string} namespace - Metafield namespace
 * @param {string} key - Metafield key
 * @returns {Promise<Object|null>} - Existing definition or null
 */
export async function findDestinationMetafieldDefinition(ownerType, namespace, key) {
  try {
    const data = await queryDestination(FIND_METAFIELD_DEFINITION_QUERY, {
      ownerType,
      namespace,
      key,
    });
    
    if (data.metafieldDefinitions.edges.length > 0) {
      return data.metafieldDefinitions.edges[0].node;
    }
    return null;
  } catch (error) {
    logger.debug(`Metafield definition not found: ${namespace}.${key}`);
    return null;
  }
}

/**
 * Create a metafield definition in the destination store
 * @param {Object} definition - Source metafield definition
 * @returns {Promise<Object>} - Created definition
 */
export async function createDestinationMetafieldDefinition(definition) {
  const input = {
    namespace: definition.namespace,
    key: definition.key,
    name: definition.name,
    description: definition.description || '',
    type: definition.type.name,
    ownerType: definition.ownerType,
  };
  
  // Add validations if present
  if (definition.validations && definition.validations.length > 0) {
    input.validations = definition.validations.map(v => ({
      name: v.name,
      value: v.value,
    }));
  }
  
  const data = await mutateDestination(CREATE_METAFIELD_DEFINITION_MUTATION, {
    definition: input,
  });
  
  if (data.metafieldDefinitionCreate.userErrors.length > 0) {
    const errors = data.metafieldDefinitionCreate.userErrors;
    
    // Check if it's a duplicate error (which is okay)
    const isDuplicate = errors.some(e => e.code === 'TAKEN');
    if (isDuplicate) {
      logger.debug(`Metafield definition already exists: ${definition.namespace}.${definition.key}`);
      return null;
    }
    
    const errorMessages = errors.map(e => `${e.field}: ${e.message}`).join(', ');
    throw new Error(`Failed to create metafield definition: ${errorMessages}`);
  }
  
  logger.info(`Created metafield definition: ${definition.namespace}.${definition.key}`);
  return data.metafieldDefinitionCreate.createdDefinition;
}

/**
 * Ensure all metafield definitions from source exist in destination
 * @param {string} ownerType - Owner type to migrate definitions for
 * @returns {Promise<void>}
 */
export async function migrateMetafieldDefinitions(ownerType = 'PRODUCT') {
  logger.migrationStart(`${ownerType} metafield definitions`);
  
  const sourceDefinitions = await fetchSourceMetafieldDefinitions(ownerType);
  
  let created = 0;
  let skipped = 0;
  
  for (const definition of sourceDefinitions) {
    try {
      // Check if definition already exists
      const existing = await findDestinationMetafieldDefinition(
        ownerType,
        definition.namespace,
        definition.key
      );
      
      if (existing) {
        // Verify type matches
        if (existing.type.name !== definition.type.name) {
          logger.error(`Type mismatch for metafield ${definition.namespace}.${definition.key}`, {
            sourceType: definition.type.name,
            destType: existing.type.name,
          });
        }
        skipped++;
        continue;
      }
      
      // Create the definition
      await createDestinationMetafieldDefinition(definition);
      created++;
    } catch (error) {
      logger.error(`Failed to migrate metafield definition: ${definition.namespace}.${definition.key}`, {
        error: error.message,
      });
    }
  }
  
  logger.migrationComplete(`${ownerType} metafield definitions`, created);
  logger.info(`Metafield definitions: ${created} created, ${skipped} skipped`);
}

/**
 * Set metafield values on a resource in the destination store
 * @param {string} ownerId - Resource ID (product, variant, etc.)
 * @param {Array} metafields - Array of metafield objects with namespace, key, value, type
 * @returns {Promise<Array>} - Set metafields
 */
export async function setMetafields(ownerId, metafields) {
  if (!metafields || metafields.length === 0) {
    return [];
  }

  const metafieldInputs = metafields.map((mf) => ({
    ownerId,
    namespace: mf.namespace,
    key: mf.key,
    value: mf.value,
    type: mf.type,
  }));

  const data = await mutateDestination(SET_METAFIELDS_MUTATION, {
    metafields: metafieldInputs,
  });

  if (data.metafieldsSet.userErrors.length > 0) {
    const errors = data.metafieldsSet.userErrors
      .map((e) => `${e.field}: ${e.message}`)
      .join(', ');
    logger.warn(`Metafield set warnings: ${errors}`);
  }

  return data.metafieldsSet.metafields;
}

/**
 * One metafield per metafieldsSet call so type/value errors are isolated and migration continues.
 * @returns {{ set: number, failed: number }}
 */
export async function setMetafieldsResilient(ownerId, metafields) {
  let set = 0;
  let failed = 0;

  for (const mf of metafields || []) {
    try {
      const data = await mutateDestination(SET_METAFIELDS_MUTATION, {
        metafields: [
          {
            ownerId,
            namespace: mf.namespace,
            key: mf.key,
            value: mf.value,
            type: mf.type,
          },
        ],
      });

      const errs = data.metafieldsSet.userErrors || [];
      if (errs.length > 0) {
        failed += 1;
        logger.error('Metafield set failed (type mismatch or invalid value)', {
          ownerId,
          namespace: mf.namespace,
          key: mf.key,
          type: mf.type,
          errors: errs,
        });
      } else {
        set += 1;
      }
    } catch (error) {
      failed += 1;
      logger.error('Metafield set exception', {
        ownerId,
        namespace: mf.namespace,
        key: mf.key,
        type: mf.type,
        error: error.message,
      });
    }
  }

  return { set, failed };
}

/**
 * Migrate metafields for a product (resilient per field)
 * @returns {Promise<{ set: number, failed: number }>}
 */
export async function migrateProductMetafields(destProductId, sourceMetafields) {
  if (!sourceMetafields || sourceMetafields.length === 0) {
    return { set: 0, failed: 0 };
  }

  const result = await setMetafieldsResilient(destProductId, sourceMetafields);
  logger.debug(`Migrated product metafields`, {
    productId: destProductId,
    ...result,
  });
  return result;
}

/**
 * Migrate metafields for a variant (resilient per field)
 * @returns {Promise<{ set: number, failed: number }>}
 */
export async function migrateVariantMetafields(destVariantId, sourceMetafields) {
  if (!sourceMetafields || sourceMetafields.length === 0) {
    return { set: 0, failed: 0 };
  }

  const result = await setMetafieldsResilient(destVariantId, sourceMetafields);
  logger.debug(`Migrated variant metafields`, {
    variantId: destVariantId,
    ...result,
  });
  return result;
}

/**
 * Get unique metafield definitions from products
 * Useful for determining which definitions need to exist
 * @param {Array} products - Array of products with metafields
 * @returns {Array} - Unique metafield type definitions
 */
export function extractUniqueMetafieldTypes(products) {
  const seen = new Set();
  const unique = [];
  
  for (const product of products) {
    for (const mf of product.metafields || []) {
      const key = `${mf.namespace}:${mf.key}:${mf.type}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push({
          namespace: mf.namespace,
          key: mf.key,
          type: mf.type,
        });
      }
    }
  }
  
  return unique;
}
