import { NextRequest, NextResponse } from 'next/server'
import {
  fetchSourceCollections,
  createDestinationCollection,
  fetchSourceProducts,
  createDestinationProduct,
  fetchDestinationCollections,
  fetchSourceMetafieldDefinitions,
  createDestinationMetafieldDefinition,
  fetchSourceProductMetafields,
  setDestinationProductMetafields,
  fetchDestinationProducts,
  resetInventoryLocationCache,
} from '@/lib/shopify-migration'

// Store collection ID mapping (source ID -> destination ID)
let collectionIdMap: Map<string, string> = new Map()

interface ShopifyConfig {
  url: string
  accessToken: string
}

interface MigrationRequest {
  source: ShopifyConfig
  destination: ShopifyConfig
  options: {
    includeCollections: boolean
    includeProducts: boolean
    includeImages: boolean
    includeMetafields: boolean
    dryRun: boolean
    maxProducts?: number | null
  }
}

// Stop signal for migration
let shouldStopMigration = false

interface ProgressItem {
  processed: number
  total: number
  skipped: number
  errors: number
}

interface MigrationProgress {
  status: 'idle' | 'running' | 'completed' | 'failed'
  progress: {
    collections: ProgressItem
    products: ProgressItem
    images: ProgressItem
    metafields: ProgressItem
  }
  logs: Array<{
    id: string
    timestamp: string
    level: 'info' | 'success' | 'warning' | 'error'
    message: string
  }>
  startTime?: string
  endTime?: string
}

// In-memory store for migration state
const migrationState: MigrationProgress = {
  status: 'idle',
  progress: {
    collections: { processed: 0, total: 0, skipped: 0, errors: 0 },
    products: { processed: 0, total: 0, skipped: 0, errors: 0 },
    images: { processed: 0, total: 0, skipped: 0, errors: 0 },
    metafields: { processed: 0, total: 0, skipped: 0, errors: 0 },
  },
  logs: [],
}

function addLog(level: 'info' | 'success' | 'warning' | 'error', message: string) {
  migrationState.logs.push({
    id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
    level,
    message,
  })
}

async function migrateMetafieldDefinitionsForOwnerTypes(
  request: MigrationRequest,
  ownerTypes: Array<'PRODUCT' | 'PRODUCTVARIANT'>
) {
  let definitionsCreated = 0
  let definitionsSkipped = 0

  for (const ownerType of ownerTypes) {
    const definitions = await fetchSourceMetafieldDefinitions(request.source, ownerType)
    addLog('info', `Metafield definitions (${ownerType}): ${definitions.length} from source`)

    for (const def of definitions) {
      if (shouldStopMigration) return { definitionsCreated, definitionsSkipped, stopped: true }
      if (!request.options.dryRun) {
        const result = await createDestinationMetafieldDefinition(def, request.destination)
        if (result && typeof result === 'object' && 'skipped' in result && result.skipped) {
          definitionsSkipped++
        } else {
          definitionsCreated++
        }
      }
    }
  }

  return { definitionsCreated, definitionsSkipped, stopped: false }
}

async function performMigration(request: MigrationRequest) {
  shouldStopMigration = false
  resetInventoryLocationCache()

  try {
    addLog('info', `Starting migration from ${request.source.url} to ${request.destination.url}`)
    
    const enabledOptions = []
    if (request.options.includeCollections) enabledOptions.push('Collections')
    if (request.options.includeProducts) enabledOptions.push('Products')
    if (request.options.includeImages) enabledOptions.push('Images')
    if (request.options.includeMetafields) enabledOptions.push('Metafields')
    addLog('info', `Selected: ${enabledOptions.join(', ')}${request.options.dryRun ? ' (DRY RUN)' : ''}`)

    if (request.options.dryRun) {
      addLog('info', 'Running in DRY RUN mode - no changes will be made')
    }

    // Fetch and migrate collections
    if (request.options.includeCollections) {
      if (shouldStopMigration) {
        addLog('warning', 'Migration stopped by user')
        migrationState.status = 'failed'
        migrationState.endTime = new Date().toISOString()
        return
      }
      
      addLog('info', 'Fetching collections from source store...')
      const collections = await fetchSourceCollections(request.source)
      migrationState.progress.collections.total = collections.length
      addLog('info', `Found ${collections.length} collections`)

      // Clear previous collection mapping
      collectionIdMap = new Map()

      for (let i = 0; i < collections.length; i++) {
        if (shouldStopMigration) {
          addLog('warning', 'Migration stopped by user')
          migrationState.status = 'failed'
          migrationState.endTime = new Date().toISOString()
          return
        }
        
        try {
          if (!request.options.dryRun) {
            const destCollection = await createDestinationCollection(collections[i], request.destination)
            // Store mapping for product-collection assignment
            collectionIdMap.set(collections[i].id, destCollection.id)
          }
          migrationState.progress.collections.processed++
          addLog('success', `Collection ${i + 1}/${collections.length}: ${collections[i].title}`)
        } catch (error) {
          migrationState.progress.collections.errors++
          addLog('error', `Collection ${i + 1}: ${error instanceof Error ? error.message : 'Unknown error'}`)
        }
      }
      
      addLog('success', `Collections migration complete: ${migrationState.progress.collections.processed} migrated, ${migrationState.progress.collections.errors} errors`)
    }
    
    // If products are being migrated but collections weren't, try to build collection mapping from existing destination collections
    if (request.options.includeProducts && !request.options.includeCollections) {
      try {
        addLog('info', 'Building collection mapping from existing destination collections...')
        const sourceCollections = await fetchSourceCollections(request.source)
        const destCollections = await fetchDestinationCollections(request.destination)
        
        collectionIdMap = new Map()
        for (const srcCol of sourceCollections) {
          const matchingDest = destCollections.find((d: any) => d.handle === srcCol.handle)
          if (matchingDest) {
            collectionIdMap.set(srcCol.id, matchingDest.id)
          }
        }
        addLog('info', `Mapped ${collectionIdMap.size} collections for product assignment`)
      } catch (err) {
        addLog('warning', 'Could not build collection mapping, products will not be assigned to collections')
      }
    }

    // Fetch and migrate products
    if (request.options.includeProducts) {
      if (shouldStopMigration) {
        addLog('warning', 'Migration stopped by user')
        migrationState.status = 'failed'
        migrationState.endTime = new Date().toISOString()
        return
      }
      
      addLog('info', 'Fetching products from source store...')
      let products = await fetchSourceProducts(request.source)
      
      // Limit products if maxProducts is set
      if (request.options.maxProducts && request.options.maxProducts > 0) {
        addLog('info', `Limiting to ${request.options.maxProducts} products for testing`)
        products = products.slice(0, request.options.maxProducts)
      }
      
      migrationState.progress.products.total = products.length

      if (request.options.includeMetafields && !request.options.dryRun) {
        addLog(
          'info',
          'Syncing PRODUCT + PRODUCTVARIANT metafield definitions before creating products...'
        )
        const defResult = await migrateMetafieldDefinitionsForOwnerTypes(request, [
          'PRODUCT',
          'PRODUCTVARIANT',
        ])
        if (defResult.stopped) {
          addLog('warning', 'Migration stopped by user')
          migrationState.status = 'failed'
          migrationState.endTime = new Date().toISOString()
          return
        }
        addLog(
          'success',
          `Metafield definitions: ${defResult.definitionsCreated} created, ${defResult.definitionsSkipped} skipped`
        )
      }
      
      if (request.options.includeImages) {
        migrationState.progress.images.total = products.reduce((sum: number, p: any) => sum + (p.images?.edges?.length || 0), 0)
        addLog('info', `Found ${products.length} products with ${migrationState.progress.images.total} images`)
      } else {
        addLog('info', `Found ${products.length} products (images skipped)`)
      }

      for (let i = 0; i < products.length; i++) {
        if (shouldStopMigration) {
          addLog('warning', 'Migration stopped by user')
          migrationState.status = 'failed'
          migrationState.endTime = new Date().toISOString()
          return
        }
        
        try {
          if (!request.options.dryRun) {
            // If images are disabled, remove them from the product before creating
            const productData = request.options.includeImages 
              ? products[i] 
              : { ...products[i], images: { edges: [] } }
            
            // Pass collection mapping for product-collection assignment
            await createDestinationProduct(
              productData,
              request.destination,
              collectionIdMap,
              { writeMetafields: request.options.includeMetafields }
            )
            
            if (request.options.includeImages) {
              const imageCount = products[i].images?.edges?.length || 0
              migrationState.progress.images.processed += imageCount
            }
          }
          migrationState.progress.products.processed++
          
          // Show more details in log
          const variantCount = Array.isArray(products[i].variants)
            ? products[i].variants.length
            : products[i].variants?.edges?.length || 0
          const collectionCount = products[i].collections?.edges?.length || 0
          const tags = products[i].tags?.length || 0
          addLog('success', `Product ${i + 1}/${products.length}: ${products[i].title} (${variantCount} variants, ${tags} tags, ${collectionCount} collections)`)
        } catch (error) {
          migrationState.progress.products.errors++
          addLog('error', `Product ${i + 1} (${products[i].title}): ${error instanceof Error ? error.message : 'Unknown error'}`)
        }
      }
      
      addLog('success', `Products migration complete: ${migrationState.progress.products.processed} migrated, ${migrationState.progress.products.errors} errors`)
    }

    // Metafields-only path (no product migration): definitions + product-level values by handle
    if (request.options.includeMetafields && !request.options.includeProducts) {
      if (shouldStopMigration) {
        addLog('warning', 'Migration stopped by user')
        migrationState.status = 'failed'
        migrationState.endTime = new Date().toISOString()
        return
      }

      try {
        addLog('info', 'Metafields-only migration: syncing definitions...')
        const defResult = await migrateMetafieldDefinitionsForOwnerTypes(request, [
          'PRODUCT',
          'PRODUCTVARIANT',
        ])
        if (defResult.stopped) {
          addLog('warning', 'Migration stopped by user')
          migrationState.status = 'failed'
          migrationState.endTime = new Date().toISOString()
          return
        }
        addLog(
          'success',
          `Metafield definitions: ${defResult.definitionsCreated} created, ${defResult.definitionsSkipped} skipped`
        )

        addLog('info', 'Fetching product metafields from source store...')
        const sourceProductsWithMetafields = await fetchSourceProductMetafields(request.source)
        const destProducts = await fetchDestinationProducts(request.destination)

        const handleToDestId = new Map<string, string>()
        for (const p of destProducts) {
          handleToDestId.set(p.handle, p.id)
        }

        let metafieldsSet = 0
        let metafieldsFailed = 0
        let productsWithMetafields = 0

        for (const srcProduct of sourceProductsWithMetafields) {
          if (shouldStopMigration) {
            addLog('warning', 'Migration stopped by user')
            migrationState.status = 'failed'
            migrationState.endTime = new Date().toISOString()
            return
          }

          if (srcProduct.metafields && srcProduct.metafields.length > 0) {
            const destProductId = handleToDestId.get(srcProduct.handle)

            if (destProductId && !request.options.dryRun) {
              const result = await setDestinationProductMetafields(
                destProductId,
                srcProduct.metafields,
                request.destination
              )
              metafieldsSet += result.set
              metafieldsFailed += result.failed ?? 0
              productsWithMetafields++
            }
          }
        }

        migrationState.progress.metafields.processed = metafieldsSet
        migrationState.progress.metafields.total = metafieldsSet
        addLog(
          'success',
          `Product metafields: ${metafieldsSet} values set (${metafieldsFailed} failed) across ${productsWithMetafields} products`
        )
      } catch (error) {
        migrationState.progress.metafields.errors++
        addLog(
          'error',
          `Metafields migration error: ${error instanceof Error ? error.message : 'Unknown error'}`
        )
      }
    } else if (request.options.includeMetafields && request.options.includeProducts) {
      addLog(
        'info',
        'Metafield values for products and variants were applied during product migration.'
      )
    }

    if (shouldStopMigration) {
      addLog('warning', 'Migration stopped by user')
      migrationState.status = 'failed'
    } else {
      migrationState.status = 'completed'
      addLog('success', 'Migration completed successfully!')
    }
    migrationState.endTime = new Date().toISOString()
  } catch (error) {
    migrationState.status = 'failed'
    migrationState.endTime = new Date().toISOString()
    addLog('error', `Migration failed: ${error instanceof Error ? error.message : 'Unknown error'}`)
  }
}

export async function POST(request: NextRequest) {
  try {
    const body: MigrationRequest = await request.json()

    // Validate request
    if (!body.source?.url || !body.source?.accessToken) {
      return NextResponse.json({ error: 'Source store configuration is required' }, { status: 400 })
    }
    if (!body.destination?.url || !body.destination?.accessToken) {
      return NextResponse.json({ error: 'Destination store configuration is required' }, { status: 400 })
    }

    if (migrationState.status === 'running') {
      return NextResponse.json({ error: 'Migration already in progress' }, { status: 409 })
    }

    // Reset progress
    migrationState.status = 'running'
    migrationState.startTime = new Date().toISOString()
    migrationState.progress = {
      collections: { processed: 0, total: 0, skipped: 0, errors: 0 },
      products: { processed: 0, total: 0, skipped: 0, errors: 0 },
      images: { processed: 0, total: 0, skipped: 0, errors: 0 },
      metafields: { processed: 0, total: 0, skipped: 0, errors: 0 },
    }
    migrationState.logs = []

    // Start migration in background (non-blocking)
    performMigration(body)

    return NextResponse.json({
      message: 'Migration started',
      status: 'running',
    })
  } catch (error) {
    migrationState.status = 'failed'
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Failed to start migration',
      },
      { status: 500 }
    )
  }
}

export async function GET() {
  return NextResponse.json({
    status: migrationState.status,
    progress: migrationState.progress,
    logs: migrationState.logs,
    startTime: migrationState.startTime,
    endTime: migrationState.endTime,
  })
}

// Stop migration endpoint
export async function PUT() {
  if (migrationState.status !== 'running') {
    return NextResponse.json({ error: 'No migration in progress' }, { status: 400 })
  }
  
  shouldStopMigration = true
  return NextResponse.json({ message: 'Stop signal sent' })
}

export async function DELETE() {
  shouldStopMigration = false
  migrationState.status = 'idle'
  migrationState.progress = {
    collections: { processed: 0, total: 0, skipped: 0, errors: 0 },
    products: { processed: 0, total: 0, skipped: 0, errors: 0 },
    images: { processed: 0, total: 0, skipped: 0, errors: 0 },
    metafields: { processed: 0, total: 0, skipped: 0, errors: 0 },
  }
  migrationState.logs = []
  migrationState.startTime = undefined
  migrationState.endTime = undefined

  return NextResponse.json({ message: 'Migration state reset' })
}

