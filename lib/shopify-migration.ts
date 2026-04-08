import fetch from 'node-fetch'
import {
  normalizeVariantPrices,
  isVariantInventoryTracked,
  buildVariantIdMapping,
} from './variantMapping'

let cachedInventoryLocationId: string | null = null

export function resetInventoryLocationCache() {
  cachedInventoryLocationId = null
}

class RateLimitError extends Error {
  constructor(retryAfter = 1000) {
    super('Rate limited by Shopify API');
    this.retryAfter = retryAfter;
    this.name = 'RateLimitError';
  }
}

class ShopifyAPIError extends Error {
  constructor(message, status, errors = []) {
    super(message);
    this.status = status;
    this.errors = errors;
    this.name = 'ShopifyAPIError';
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function retryWithBackoff(
  fn,
  { maxRetries = 3, initialDelay = 1000, maxDelay = 10000, onRetry = null } = {}
) {
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (error instanceof RateLimitError) {
        const waitTime = error.retryAfter || initialDelay;
        if (onRetry) onRetry(error, attempt + 1);
        await sleep(waitTime);
        continue;
      }

      if (attempt < maxRetries && error.retries !== false) {
        const delay = Math.min(initialDelay * Math.pow(2, attempt), maxDelay);
        if (onRetry) onRetry(error, attempt + 1);
        await sleep(delay);
        continue;
      }

      throw error;
    }
  }

  throw lastError;
}

// Rate limiting state
const rateLimitState = {
  source: { available: 1000, lastUpdated: Date.now() },
  destination: { available: 1000, lastUpdated: Date.now() },
}

function updateRateLimitState(storeType: string, throttleStatus: any) {
  if (throttleStatus) {
    rateLimitState[storeType as keyof typeof rateLimitState] = {
      available: throttleStatus.currentlyAvailable,
      lastUpdated: Date.now(),
    }
  }
}

async function waitForRateLimit(storeType: string, estimatedCost = 50) {
  const state = rateLimitState[storeType as keyof typeof rateLimitState]

  const elapsed = Date.now() - state.lastUpdated
  const restored = Math.floor(elapsed)
  state.available = Math.min(1000, state.available + restored)
  state.lastUpdated = Date.now()

  if (state.available < estimatedCost) {
    const waitTime = Math.ceil(estimatedCost - state.available)
    await sleep(waitTime)
    state.available = 1000
  }

  state.available -= estimatedCost
}

export async function executeGraphQL(
  storeType: string,
  query: string,
  variables = {},
  { accessToken, url }: { accessToken: string; url: string }
) {
  await waitForRateLimit(storeType, 50)

  return retryWithBackoff(async () => {
    const response = await fetch(`https://${url}/admin/api/2024-01/graphql.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': accessToken,
      },
      body: JSON.stringify({ query, variables }),
    })

    if (response.status === 429) {
      const retryAfter = parseInt(response.headers.get('Retry-After') || '1', 10) * 1000
      throw new RateLimitError(retryAfter)
    }

    if (!response.ok) {
      throw new ShopifyAPIError(`GraphQL request failed: ${response.statusText}`, response.status)
    }

    const result = await response.json()

    if (result.extensions?.cost?.throttleStatus) {
      updateRateLimitState(storeType, result.extensions.cost.throttleStatus)
    }

    if (result.errors && result.errors.length > 0) {
      const errorMessages = result.errors.map((e: any) => e.message).join(', ')
      if (errorMessages.includes('Throttled')) {
        throw new RateLimitError(2000)
      }
      throw new ShopifyAPIError(`GraphQL errors: ${errorMessages}`, 400, result.errors)
    }

    return result.data
  })
}

// Fetch collections from source
export async function fetchSourceCollections(sourceConfig: { url: string; accessToken: string }) {
  const query = `
    query {
      collections(first: 250) {
        edges {
          node {
            id
            handle
            title
            description
          }
        }
      }
    }
  `

  const data = await executeGraphQL('source', query, {}, sourceConfig)
  return data.collections.edges.map((e: any) => e.node)
}

// Create collection in destination
export async function createDestinationCollection(
  collection: any,
  destConfig: { url: string; accessToken: string }
) {
  const mutation = `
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
  `

  const data = await executeGraphQL(
    'destination',
    mutation,
    {
      input: {
        title: collection.title,
        handle: collection.handle,
        descriptionHtml: collection.description || '',
      },
    },
    destConfig
  )

  if (data.collectionCreate.userErrors.length > 0) {
    const error = data.collectionCreate.userErrors[0]
    // If handle already exists, try to fetch the existing collection
    if (error.message.includes('Handle has already been taken')) {
      try {
        const existingQuery = `
          query {
            collections(first: 250, query: "handle:${collection.handle}") {
              edges {
                node {
                  id
                  handle
                  title
                }
              }
            }
          }
        `
        const existing = await executeGraphQL('destination', existingQuery, {}, destConfig)
        if (existing.collections.edges.length > 0) {
          return existing.collections.edges[0].node
        }
      } catch (e) {
        // Fall through to throw the original error
      }
    }
    throw new Error(error.message)
  }

  return data.collectionCreate.collection
}

// Fetch products from source with all fields
export async function fetchSourceProducts(sourceConfig: { url: string; accessToken: string }) {
  const query = `
    query {
      products(first: 250) {
        edges {
          node {
            id
            handle
            title
            descriptionHtml
            tags
            vendor
            productType
            status
            collections(first: 50) {
              edges {
                node {
                  id
                  handle
                  title
                }
              }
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
            variants(first: 100) {
              edges {
                node {
                  id
                  title
                  sku
                  barcode
                  price
                  compareAtPrice
                  inventoryPolicy
                  inventoryQuantity
                  inventoryItem {
                    id
                    tracked
                    measurement {
                      weight {
                        value
                        unit
                      }
                    }
                  }
                  selectedOptions {
                    name
                    value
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
            options {
              name
              values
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
          }
        }
      }
    }
  `

  const data = await executeGraphQL('source', query, {}, sourceConfig)
  return data.products.edges.map((e: any) => {
    const n = e.node
    return {
      ...n,
      metafields: (n.metafields?.edges || []).map((m: any) => m.node),
      variants: (n.variants?.edges || []).map((ve: any) => ({
        ...ve.node,
        metafields: (ve.node.metafields?.edges || []).map((me: any) => me.node),
      })),
    }
  })
}

async function getPrimaryLocationId(destConfig: { url: string; accessToken: string }) {
  if (cachedInventoryLocationId) return cachedInventoryLocationId
  const query = `
    query {
      locations(first: 50) {
        edges {
          node {
            id
            isActive
            fulfillsOnlineOrders
          }
        }
      }
    }
  `
  const data = await executeGraphQL('destination', query, {}, destConfig)
  const nodes = (data.locations?.edges || []).map((e: any) => e.node)
  const active = nodes.filter((n: any) => n.isActive !== false)
  const loc =
    active.find((n: any) => n.fulfillsOnlineOrders) || active[0] || nodes[0]
  if (!loc?.id) {
    throw new Error('No location found in destination store for inventory')
  }
  cachedInventoryLocationId = loc.id
  return cachedInventoryLocationId
}

/**
 * Sets absolute on-hand counts via inventorySetOnHandQuantities.
 * Untracked variants are skipped — no inventory APIs run for them.
 */
export async function syncDestinationInventoryOnHand(
  destConfig: { url: string; accessToken: string },
  destProductId: string,
  sourceVariants: any[]
): Promise<{ set: number; failures: Array<{ sku?: string; message: string }> }> {
  const failures: Array<{ sku?: string; message: string }> = []
  let set = 0

  let locationId: string
  try {
    locationId = await getPrimaryLocationId(destConfig)
  } catch (e: any) {
    return { set: 0, failures: [{ message: e?.message || 'location error' }] }
  }

  const destVariants = await fetchDestinationProductVariants(destProductId, destConfig)
  const idMap = buildVariantIdMapping(sourceVariants, destVariants)

  const mutation = `
    mutation InventorySetOnHandQuantities($input: InventorySetOnHandQuantitiesInput!) {
      inventorySetOnHandQuantities(input: $input) {
        userErrors {
          field
          message
        }
      }
    }
  `

  for (const src of sourceVariants) {
    if (!isVariantInventoryTracked(src)) continue

    const destId = idMap.get(src.id)
    const destNode = destVariants.find((v: any) => v.id === destId)
    const inventoryItemId = destNode?.inventoryItem?.id
    if (!inventoryItemId) {
      failures.push({
        sku: src.sku,
        message: 'missing inventoryItem on destination variant',
      })
      continue
    }

    const qty = Math.max(0, Math.floor(Number(src.inventoryQuantity ?? 0)))
    if (!Number.isFinite(qty)) {
      failures.push({ sku: src.sku, message: 'invalid inventoryQuantity' })
      continue
    }

    try {
      const data = await executeGraphQL(
        'destination',
        mutation,
        {
          input: {
            reason: 'correction',
            setQuantities: [
              { inventoryItemId, locationId, quantity: qty },
            ],
          },
        },
        destConfig
      )
      const errs = data.inventorySetOnHandQuantities?.userErrors || []
      if (errs.length > 0) {
        failures.push({
          sku: src.sku,
          message: errs.map((u: any) => u.message).join('; '),
        })
      } else {
        set += 1
      }
    } catch (e: any) {
      failures.push({ sku: src.sku, message: e?.message || 'inventory error' })
    }
  }

  return { set, failures }
}

async function setMetafieldsResilient(
  destConfig: { url: string; accessToken: string },
  ownerId: string,
  metafields: any[]
): Promise<{ set: number; failed: number }> {
  let set = 0
  let failed = 0
  const mutation = `
    mutation metafieldsSet($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields {
          id
          namespace
          key
        }
        userErrors {
          field
          message
        }
      }
    }
  `

  for (const m of metafields || []) {
    try {
      const data = await executeGraphQL(
        'destination',
        mutation,
        {
          metafields: [
            {
              ownerId,
              namespace: m.namespace,
              key: m.key,
              value: m.value,
              type: m.type,
            },
          ],
        },
        destConfig
      )
      const errs = data.metafieldsSet.userErrors || []
      if (errs.length > 0) {
        failed += 1
        console.warn('Metafield set failed (type/value)', {
          ownerId,
          namespace: m.namespace,
          key: m.key,
          type: m.type,
          errs,
        })
      } else {
        set += 1
      }
    } catch (e) {
      failed += 1
      console.warn('Metafield exception', m.namespace, m.key, e)
    }
  }

  return { set, failed }
}

// Create product in destination with all fields
export async function createDestinationProduct(
  product: any,
  destConfig: { url: string; accessToken: string },
  collectionIdMap?: Map<string, string>, // Maps source collection ID to destination collection ID
  options?: { writeMetafields?: boolean }
) {
  const writeMetafields = options?.writeMetafields === true
  const sourceVariants: any[] = Array.isArray(product.variants)
    ? product.variants
    : (product.variants?.edges || []).map((e: any) => e.node)

  const createMutation = `
    mutation CreateProduct($input: ProductInput!) {
      productCreate(input: $input) {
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
        }
        userErrors {
          field
          message
        }
      }
    }
  `

  const productInput: any = {
    title: product.title,
    handle: product.handle,
    descriptionHtml: product.descriptionHtml || '',
    tags: product.tags || [],
    vendor: product.vendor || undefined,
    productType: product.productType || undefined,
    status: product.status || 'ACTIVE',
  }

  const createData = await executeGraphQL(
    'destination',
    createMutation,
    { input: productInput },
    destConfig
  )

  if (createData.productCreate.userErrors.length > 0) {
    throw new Error(createData.productCreate.userErrors[0].message)
  }

  const createdProduct = createData.productCreate.product
  let variantIdMap: Map<string, string> | undefined

  const bulkUpdateMutation = `
    mutation productVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        productVariants {
          id
          title
          price
          compareAtPrice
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
  `

  if (sourceVariants.length > 0) {
    const destEdges = createdProduct.variants?.edges || []

    if (destEdges.length > 0 && sourceVariants.length > 0) {
      const firstVariant = sourceVariants[0]
      const destFirstVariant = destEdges[0].node
      const { price, compareAtPrice } = normalizeVariantPrices(
        firstVariant.price,
        firstVariant.compareAtPrice
      )

      const variantsBulkInput = [
        {
          id: destFirstVariant.id,
          sku: firstVariant.sku || null,
          barcode: firstVariant.barcode || null,
          price,
          compareAtPrice,
          inventoryPolicy: firstVariant.inventoryPolicy || 'DENY',
          inventoryItem: { tracked: isVariantInventoryTracked(firstVariant) },
        },
      ]

      try {
        const result = await executeGraphQL(
          'destination',
          bulkUpdateMutation,
          {
            productId: createdProduct.id,
            variants: variantsBulkInput,
          },
          destConfig
        )

        if (result.productVariantsBulkUpdate?.userErrors?.length > 0) {
          console.warn('Variant update errors:', result.productVariantsBulkUpdate.userErrors)
        }
      } catch (e) {
        console.warn('Failed to bulk update first variant:', e)
      }
    }

    if (sourceVariants.length > 1) {
      const createVariantMutation = `
        mutation productVariantsBulkCreate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
          productVariantsBulkCreate(productId: $productId, variants: $variants) {
            productVariants {
              id
              title
              price
            }
            userErrors {
              field
              message
            }
          }
        }
      `

      const additionalVariants = sourceVariants.slice(1).map((variant: any) => {
        const { price, compareAtPrice } = normalizeVariantPrices(
          variant.price,
          variant.compareAtPrice
        )
        return {
          sku: variant.sku || null,
          barcode: variant.barcode || null,
          price,
          compareAtPrice,
          inventoryPolicy: variant.inventoryPolicy || 'DENY',
          inventoryItem: { tracked: isVariantInventoryTracked(variant) },
          optionValues:
            variant.selectedOptions?.map((o: any) => ({
              optionName: o.name,
              name: o.value,
            })) || [],
        }
      })

      if (additionalVariants.length > 0) {
        try {
          await executeGraphQL(
            'destination',
            createVariantMutation,
            {
              productId: createdProduct.id,
              variants: additionalVariants,
            },
            destConfig
          )
        } catch (e) {
          console.warn('Failed to bulk create additional variants:', e)
        }
      }
    }

    const allDestVariants = await fetchDestinationProductVariants(
      createdProduct.id,
      destConfig
    )
    const idMap = buildVariantIdMapping(sourceVariants, allDestVariants)
    variantIdMap = idMap
    const allUpdates: any[] = []
    for (const src of sourceVariants) {
      const destId = idMap.get(src.id)
      if (!destId) continue
      const { price, compareAtPrice } = normalizeVariantPrices(
        src.price,
        src.compareAtPrice
      )
      allUpdates.push({
        id: destId,
        sku: src.sku || null,
        barcode: src.barcode || null,
        price,
        compareAtPrice,
        inventoryPolicy: src.inventoryPolicy || 'DENY',
        inventoryItem: { tracked: isVariantInventoryTracked(src) },
      })
    }

    if (allUpdates.length > 0) {
      try {
        const upd = await executeGraphQL(
          'destination',
          bulkUpdateMutation,
          {
            productId: createdProduct.id,
            variants: allUpdates,
          },
          destConfig
        )
        if (upd.productVariantsBulkUpdate?.userErrors?.length > 0) {
          console.warn('Bulk variant align errors:', upd.productVariantsBulkUpdate.userErrors)
        }
      } catch (e) {
        console.warn('Failed final bulk variant update:', e)
      }
    }

    const invResult = await syncDestinationInventoryOnHand(
      destConfig,
      createdProduct.id,
      sourceVariants
    )
    if (invResult.failures.length > 0) {
      console.warn('Inventory on-hand failures (tracked variants only):', invResult.failures)
    }
  }

  // Add images via productCreateMedia if there are images
  const images = product.images?.edges || []
  if (images.length > 0) {
    const mediaMutation = `
      mutation productCreateMedia($media: [CreateMediaInput!]!, $productId: ID!) {
        productCreateMedia(media: $media, productId: $productId) {
          media {
            ... on MediaImage {
              id
              image {
                url
              }
            }
          }
          mediaUserErrors {
            field
            message
          }
        }
      }
    `

    const mediaInput = images.map((e: any) => ({
      originalSource: e.node.url || e.node.src,
      alt: e.node.altText || '',
      mediaContentType: 'IMAGE',
    }))

    try {
      const mediaData = await executeGraphQL(
        'destination',
        mediaMutation,
        {
          productId: createdProduct.id,
          media: mediaInput,
        },
        destConfig
      )

      if (mediaData.productCreateMedia.mediaUserErrors.length > 0) {
        console.warn('Image upload warning:', mediaData.productCreateMedia.mediaUserErrors[0].message)
      }
    } catch (imageError) {
      console.warn('Failed to upload images for product:', product.title, imageError)
    }
  }

  // Step 4: Add product to collections if collection mapping provided
  if (collectionIdMap && product.collections?.edges?.length > 0) {
    for (const collectionEdge of product.collections.edges) {
      const sourceCollectionId = collectionEdge.node.id
      const destCollectionId = collectionIdMap.get(sourceCollectionId)
      
      if (destCollectionId) {
        try {
          await addProductToCollection(createdProduct.id, destCollectionId, destConfig)
        } catch (collError) {
          console.warn('Failed to add product to collection:', collError)
        }
      }
    }
  }

  /*
   * Metafields depend on definitions existing on the destination (synced when includeMetafields is on).
   * Only write values when the UI opted into metafield migration.
   */
  if (writeMetafields) {
    if (product.metafields?.length > 0) {
      await setMetafieldsResilient(
        destConfig,
        createdProduct.id,
        product.metafields
      )
    }
    if (variantIdMap && sourceVariants.length > 0) {
      for (const srcVariant of sourceVariants) {
        const destVariantId = variantIdMap.get(srcVariant.id)
        const vmf = srcVariant.metafields
        if (destVariantId && vmf?.length > 0) {
          await setMetafieldsResilient(destConfig, destVariantId, vmf)
        }
      }
    }
  }

  return createdProduct
}

// Add product to collection
export async function addProductToCollection(
  productId: string,
  collectionId: string,
  destConfig: { url: string; accessToken: string }
) {
  const mutation = `
    mutation collectionAddProducts($id: ID!, $productIds: [ID!]!) {
      collectionAddProducts(id: $id, productIds: $productIds) {
        collection {
          id
          title
        }
        userErrors {
          field
          message
        }
      }
    }
  `

  const data = await executeGraphQL(
    'destination',
    mutation,
    {
      id: collectionId,
      productIds: [productId],
    },
    destConfig
  )

  if (data.collectionAddProducts.userErrors.length > 0) {
    throw new Error(data.collectionAddProducts.userErrors[0].message)
  }

  return data.collectionAddProducts.collection
}

// Fetch destination collections to build ID mapping
export async function fetchDestinationCollections(destConfig: { url: string; accessToken: string }) {
  const query = `
    query {
      collections(first: 250) {
        edges {
          node {
            id
            handle
            title
          }
        }
      }
    }
  `

  const data = await executeGraphQL('destination', query, {}, destConfig)
  return data.collections.edges.map((e: any) => e.node)
}

// Fetch destination product variants
export async function fetchDestinationProductVariants(
  productId: string,
  destConfig: { url: string; accessToken: string }
) {
  const query = `
    query ProductVariantsForMigration($id: ID!) {
      product(id: $id) {
        variants(first: 100) {
          edges {
            node {
              id
              title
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
  `

  const data = await executeGraphQL(
    'destination',
    query,
    { id: productId },
    destConfig
  )
  return data.product?.variants?.edges?.map((e: any) => e.node) || []
}

// Fetch metafield definitions from source store
export async function fetchSourceMetafieldDefinitions(
  sourceConfig: { url: string; accessToken: string },
  ownerType: 'PRODUCT' | 'PRODUCTVARIANT' = 'PRODUCT'
) {
  const query = `
    query MetafieldDefsByOwner($ownerType: MetafieldOwnerType!) {
      metafieldDefinitions(first: 250, ownerType: $ownerType) {
        edges {
          node {
            id
            name
            namespace
            key
            type {
              name
            }
            description
            ownerType
            validations {
              name
              value
            }
          }
        }
      }
    }
  `

  const data = await executeGraphQL(
    'source',
    query,
    { ownerType },
    sourceConfig
  )
  return data.metafieldDefinitions.edges.map((e: any) => e.node)
}

// Create metafield definition in destination
export async function createDestinationMetafieldDefinition(
  definition: any,
  destConfig: { url: string; accessToken: string }
) {
  const mutation = `
    mutation CreateMetafieldDefinition($definition: MetafieldDefinitionInput!) {
      metafieldDefinitionCreate(definition: $definition) {
        createdDefinition {
          id
          name
          namespace
          key
        }
        userErrors {
          field
          message
        }
      }
    }
  `

  const definitionInput: any = {
    name: definition.name,
    namespace: definition.namespace,
    key: definition.key,
    type: definition.type.name,
    ownerType: definition.ownerType || 'PRODUCT',
    description: definition.description || undefined,
  }

  // Add validations if present
  if (definition.validations && definition.validations.length > 0) {
    definitionInput.validations = definition.validations.map((v: any) => ({
      name: v.name,
      value: v.value,
    }))
  }

  try {
    const data = await executeGraphQL(
      'destination',
      mutation,
      { definition: definitionInput },
      destConfig
    )

    if (data.metafieldDefinitionCreate.userErrors.length > 0) {
      const error = data.metafieldDefinitionCreate.userErrors[0]
      // Skip if already exists
      if (error.message.includes('already exists') || error.message.includes('taken')) {
        return { skipped: true, namespace: definition.namespace, key: definition.key }
      }
      throw new Error(error.message)
    }

    return data.metafieldDefinitionCreate.createdDefinition
  } catch (e) {
    console.warn('Failed to create metafield definition:', e)
    return { skipped: true, error: e }
  }
}

// Fetch product metafields from source
export async function fetchSourceProductMetafields(sourceConfig: { url: string; accessToken: string }) {
  const query = `
    query {
      products(first: 250) {
        edges {
          node {
            id
            handle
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
    }
  `

  const data = await executeGraphQL('source', query, {}, sourceConfig)
  return data.products.edges.map((e: any) => ({
    id: e.node.id,
    handle: e.node.handle,
    metafields: e.node.metafields.edges.map((m: any) => m.node),
  }))
}

// Set metafields on destination product (one mutation per field for isolated errors)
export async function setDestinationProductMetafields(
  productId: string,
  metafields: any[],
  destConfig: { url: string; accessToken: string }
) {
  if (!metafields || metafields.length === 0) return { set: 0, failed: 0 }

  const r = await setMetafieldsResilient(destConfig, productId, metafields)
  return { set: r.set, failed: r.failed }
}

// Fetch destination products for metafield mapping
export async function fetchDestinationProducts(destConfig: { url: string; accessToken: string }) {
  const query = `
    query {
      products(first: 250) {
        edges {
          node {
            id
            handle
          }
        }
      }
    }
  `

  const data = await executeGraphQL('destination', query, {}, destConfig)
  return data.products.edges.map((e: any) => e.node)
}
