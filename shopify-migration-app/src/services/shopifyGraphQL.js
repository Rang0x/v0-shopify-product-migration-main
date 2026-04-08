import { sourceStore, destinationStore, migrationConfig } from '../config/shopify.js';
import { logger } from '../utils/logger.js';
import { RateLimitError, ShopifyAPIError, retryWithBackoff, sleep } from '../utils/errorHandler.js';

/**
 * Shopify GraphQL API service
 * Handles all GraphQL requests with built-in rate limiting and retry logic
 */

/**
 * Track query costs for rate limiting
 * Shopify GraphQL API has a limit of 1000 points per second
 */
const rateLimitState = {
  source: { available: 1000, lastUpdated: Date.now() },
  destination: { available: 1000, lastUpdated: Date.now() },
};

/**
 * Update rate limit state based on API response
 */
function updateRateLimitState(storeType, throttleStatus) {
  if (throttleStatus) {
    rateLimitState[storeType] = {
      available: throttleStatus.currentlyAvailable,
      lastUpdated: Date.now(),
    };
    
    logger.debug('Rate limit status updated', {
      store: storeType,
      available: throttleStatus.currentlyAvailable,
      maximum: throttleStatus.maximumAvailable,
    });
  }
}

/**
 * Wait if we're approaching rate limit
 */
async function waitForRateLimit(storeType, estimatedCost = 50) {
  const state = rateLimitState[storeType];
  
  // Restore points over time (1000 points per second)
  const elapsed = Date.now() - state.lastUpdated;
  const restored = Math.floor(elapsed);
  state.available = Math.min(1000, state.available + restored);
  state.lastUpdated = Date.now();
  
  // If we don't have enough points, wait
  if (state.available < estimatedCost) {
    const waitTime = Math.ceil((estimatedCost - state.available));
    logger.debug(`Waiting ${waitTime}ms for rate limit`, { store: storeType });
    await sleep(waitTime);
    state.available = 1000;
  }
  
  // Deduct estimated cost
  state.available -= estimatedCost;
}

/**
 * Execute a GraphQL query against a Shopify store
 * 
 * @param {string} storeType - 'source' or 'destination'
 * @param {string} query - GraphQL query string
 * @param {Object} variables - Query variables
 * @param {Object} options - Additional options
 * @returns {Promise<Object>} - GraphQL response data
 */
export async function executeGraphQL(storeType, query, variables = {}, options = {}) {
  const store = storeType === 'source' ? sourceStore : destinationStore;
  const { estimatedCost = 50 } = options;
  
  // Wait for rate limit if needed
  await waitForRateLimit(storeType, estimatedCost);
  
  return retryWithBackoff(async () => {
    const response = await fetch(store.graphqlEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': store.accessToken,
      },
      body: JSON.stringify({ query, variables }),
    });
    
    // Handle rate limiting
    if (response.status === 429) {
      const retryAfter = parseInt(response.headers.get('Retry-After') || '1', 10) * 1000;
      throw new RateLimitError(retryAfter);
    }
    
    if (!response.ok) {
      throw new ShopifyAPIError(
        `GraphQL request failed: ${response.statusText}`,
        response.status
      );
    }
    
    const result = await response.json();
    
    // Update rate limit state from response
    if (result.extensions?.cost?.throttleStatus) {
      updateRateLimitState(storeType, result.extensions.cost.throttleStatus);
    }
    
    // Check for GraphQL errors
    if (result.errors && result.errors.length > 0) {
      const errorMessages = result.errors.map(e => e.message).join(', ');
      
      // Check if it's a throttling error
      if (errorMessages.includes('Throttled')) {
        throw new RateLimitError(2000);
      }
      
      throw new ShopifyAPIError(
        `GraphQL errors: ${errorMessages}`,
        400,
        result.errors
      );
    }
    
    return result.data;
  }, {
    maxRetries: migrationConfig.maxRetries,
    initialDelay: migrationConfig.initialRetryDelay,
    maxDelay: migrationConfig.maxRetryDelay,
    onRetry: (error, attempt) => {
      logger.warn(`GraphQL request retry`, {
        store: storeType,
        attempt,
        error: error.message,
      });
    },
  });
}

/**
 * Execute a query on the source store
 */
export function querySource(query, variables = {}, options = {}) {
  return executeGraphQL('source', query, variables, options);
}

/**
 * Execute a query on the destination store
 */
export function queryDestination(query, variables = {}, options = {}) {
  return executeGraphQL('destination', query, variables, options);
}

/**
 * Execute a mutation on the destination store
 */
export function mutateDestination(mutation, variables = {}, options = {}) {
  return executeGraphQL('destination', mutation, variables, options);
}

/**
 * Test connection to both stores
 */
export async function testConnections() {
  const testQuery = `
    query {
      shop {
        name
        primaryDomain {
          url
        }
      }
    }
  `;
  
  logger.info('Testing connection to source store...');
  const sourceResult = await querySource(testQuery);
  logger.info(`Connected to source store: ${sourceResult.shop.name}`);
  
  logger.info('Testing connection to destination store...');
  const destResult = await queryDestination(testQuery);
  logger.info(`Connected to destination store: ${destResult.shop.name}`);
  
  return {
    source: sourceResult.shop,
    destination: destResult.shop,
  };
}
