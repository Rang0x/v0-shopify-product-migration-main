import { querySource, queryDestination, mutateDestination } from './shopifyGraphQL.js';
import { fetchAllPages } from '../utils/pagination.js';
import { logger } from '../utils/logger.js';
import { migrationConfig } from '../config/shopify.js';
import {
  normalizeVariantPrices,
  isVariantInventoryTracked,
  buildVariantIdMapping,
} from '../utils/variantMapping.js';

export { buildVariantIdMapping };

/**
 * Products service
 * Handles fetching and migrating products with variants
 */

// GraphQL Queries
const FETCH_PRODUCTS_QUERY = `
  query FetchProducts($first: Int!, $after: String) {
    products(first: $first, after: $after) {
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
          vendor
          productType
          tags
          status
          options {
            name
            values
          }
          variants(first: 100) {
            edges {
              node {
                id
                title
                sku
                price
                compareAtPrice
                barcode
                weight
                weightUnit
                inventoryQuantity
                inventoryPolicy
                inventoryItem {
                  id
                  tracked
                }
                taxable
                taxCode
                selectedOptions {
                  name
                  value
                }
                image {
                  url
                  altText
                }
                metafields(first: 50) {
                  edges {
                    node {
                      id
                      namespace
                      key
                      value
                      type
                    }
                  }
                }
              }
            }
          }
          images(first: 100) {
            edges {
              node {
                id
                url
                altText
              }
            }
          }
          metafields(first: 100) {
            edges {
              node {
                id
                namespace
                key
                value
                type
              }
            }
          }
          seo {
            title
            description
          }
        }
      }
    }
  }
`;

const FIND_PRODUCT_BY_HANDLE_QUERY = `
  query FindProductByHandle($handle: String!) {
    productByHandle(handle: $handle) {
      id
      handle
      title
    }
  }
`;

const CREATE_PRODUCT_MUTATION = `
  mutation CreateProduct($input: ProductInput!, $media: [CreateMediaInput!]) {
    productCreate(input: $input, media: $media) {
      product {
        id
        handle
        title
        variants(first: 100) {
          edges {
            node {
              id
              title
              sku
              inventoryItem {
                id
              }
            }
          }
        }
        images(first: 100) {
          edges {
            node {
              id
              url
            }
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const UPDATE_PRODUCT_VARIANTS_MUTATION = `
  mutation UpdateProductVariants($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      productVariants {
        id
        title
        sku
        inventoryItem {
          id
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const ADD_PRODUCT_TO_COLLECTION_MUTATION = `
  mutation AddProductToCollection($id: ID!, $productIds: [ID!]!) {
    collectionAddProducts(id: $id, productIds: $productIds) {
      collection {
        id
      }
      userErrors {
        field
        message
      }
    }
  }
`;

/**
 * Fetch all products from the source store
 * @returns {Promise<Array>} - Array of products with all details
 */
export async function fetchSourceProducts() {
  logger.migrationStart('products');

  const products = await fetchAllPages(async (cursor) => {
    const data = await querySource(
      FETCH_PRODUCTS_QUERY,
      {
        first: migrationConfig.batchSize,
        after: cursor,
      },
      { estimatedCost: 100 }
    );

    const items = data.products.edges.map((edge) => ({
      ...edge.node,
      variants: edge.node.variants.edges.map((v) => ({
        ...v.node,
        metafields: v.node.metafields.edges.map((m) => m.node),
      })),
      images: edge.node.images.edges.map((i) => i.node),
      metafields: edge.node.metafields.edges.map((m) => m.node),
    }));

    return {
      items,
      pageInfo: data.products.pageInfo,
    };
  });

  logger.info(`Fetched ${products.length} products from source store`);
  return products;
}

/**
 * Check if a product already exists in the destination store
 * @param {string} handle - Product handle to check
 * @returns {Promise<Object|null>} - Existing product or null
 */
export async function findDestinationProductByHandle(handle) {
  try {
    const data = await queryDestination(FIND_PRODUCT_BY_HANDLE_QUERY, { handle });
    return data.productByHandle;
  } catch (error) {
    logger.debug(`Product not found by handle: ${handle}`);
    return null;
  }
}

/**
 * Generate a unique handle if the original is taken
 * @param {string} originalHandle - Original product handle
 * @returns {Promise<string>} - Unique handle
 */
async function generateUniqueHandle(originalHandle) {
  let handle = originalHandle;
  let suffix = 1;

  while (await findDestinationProductByHandle(handle)) {
    handle = `${originalHandle}-${suffix}`;
    suffix++;

    if (suffix > 100) {
      throw new Error(`Could not generate unique handle for: ${originalHandle}`);
    }
  }

  if (handle !== originalHandle) {
    logger.warn(`Using unique handle: ${handle} (original: ${originalHandle})`);
  }

  return handle;
}

function buildVariantCreateInput(variant) {
  const { price, compareAtPrice } = normalizeVariantPrices(
    variant.price,
    variant.compareAtPrice
  );
  const tracked = isVariantInventoryTracked(variant);

  return {
    sku: variant.sku || undefined,
    price,
    compareAtPrice: compareAtPrice ?? undefined,
    barcode: variant.barcode || undefined,
    weight: variant.weight,
    weightUnit: variant.weightUnit,
    taxable: variant.taxable,
    taxCode: variant.taxCode || undefined,
    inventoryPolicy: variant.inventoryPolicy,
    inventoryItem: { tracked },
    options: variant.selectedOptions?.map((opt) => opt.value) || [],
  };
}

function buildVariantBulkUpdateInput(variant, destVariantId) {
  const { price, compareAtPrice } = normalizeVariantPrices(
    variant.price,
    variant.compareAtPrice
  );
  const tracked = isVariantInventoryTracked(variant);

  return {
    id: destVariantId,
    sku: variant.sku || null,
    barcode: variant.barcode || null,
    price,
    compareAtPrice,
    inventoryPolicy: variant.inventoryPolicy || 'DENY',
    inventoryItem: { tracked },
  };
}

/**
 * Create a product in the destination store
 * @param {Object} product - Source product data
 * @param {Array} uploadedImages - Array of uploaded image URLs/IDs
 * @returns {Promise<Object>} - Created product
 */
export async function createDestinationProduct(product, uploadedImages = []) {
  const handle = await generateUniqueHandle(product.handle);

  const input = {
    handle,
    title: product.title,
    descriptionHtml: product.descriptionHtml,
    vendor: product.vendor,
    productType: product.productType,
    tags: product.tags,
    status: product.status,
  };

  if (product.options && product.options.length > 0) {
    input.options = product.options.map((opt) => opt.name);
  }

  if (product.seo) {
    input.seo = {
      title: product.seo.title,
      description: product.seo.description,
    };
  }

  if (product.variants && product.variants.length > 0) {
    input.variants = product.variants.map((v) => buildVariantCreateInput(v));
  }

  const media = uploadedImages.map((img) => ({
    originalSource: img.url,
    alt: img.altText || '',
    mediaContentType: 'IMAGE',
  }));

  const data = await mutateDestination(CREATE_PRODUCT_MUTATION, { input, media });

  if (data.productCreate.userErrors.length > 0) {
    const errors = data.productCreate.userErrors
      .map((e) => `${e.field}: ${e.message}`)
      .join(', ');
    throw new Error(`Failed to create product: ${errors}`);
  }

  const createdProduct = data.productCreate.product;

  logger.info(`Created product: ${product.title}`, {
    sourceId: product.id,
    destinationId: createdProduct.id,
    handle,
  });

  /**
   * productCreate may not apply every variant field reliably; bulk update aligns
   * price, compare-at, and inventoryItem.tracked with the source store.
   */
  if (product.variants && product.variants.length > 0) {
    const destVariantNodes =
      createdProduct.variants?.edges?.map((e) => e.node) || [];
    const idMap = buildVariantIdMapping(product.variants, destVariantNodes);
    const bulkVariants = [];
    for (const src of product.variants) {
      const destId = idMap.get(src.id);
      if (destId) {
        bulkVariants.push(buildVariantBulkUpdateInput(src, destId));
      }
    }

    if (bulkVariants.length > 0) {
      const upd = await mutateDestination(UPDATE_PRODUCT_VARIANTS_MUTATION, {
        productId: createdProduct.id,
        variants: bulkVariants,
      });

      if (upd.productVariantsBulkUpdate.userErrors.length > 0) {
        logger.warn('productVariantsBulkUpdate userErrors', {
          productId: createdProduct.id,
          errors: upd.productVariantsBulkUpdate.userErrors,
        });
      }
    }
  }

  return createdProduct;
}

/**
 * Add a product to collections in the destination store
 * @param {string} productId - Destination product ID
 * @param {Array<string>} collectionIds - Array of destination collection IDs
 */
export async function addProductToCollections(productId, collectionIds) {
  for (const collectionId of collectionIds) {
    try {
      const data = await mutateDestination(ADD_PRODUCT_TO_COLLECTION_MUTATION, {
        id: collectionId,
        productIds: [productId],
      });

      if (data.collectionAddProducts.userErrors.length > 0) {
        const errors = data.collectionAddProducts.userErrors
          .map((e) => e.message)
          .join(', ');
        logger.warn(`Could not add product to collection: ${errors}`, {
          productId,
          collectionId,
        });
      } else {
        logger.debug(`Added product to collection`, { productId, collectionId });
      }
    } catch (error) {
      logger.error(`Failed to add product to collection`, {
        productId,
        collectionId,
        error: error.message,
      });
    }
  }
}
