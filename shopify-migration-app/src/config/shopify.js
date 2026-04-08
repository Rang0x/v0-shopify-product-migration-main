import 'dotenv/config';

/**
 * Shopify store configuration
 * Contains credentials and settings for both source and destination stores
 */

// Validate required environment variables
const requiredEnvVars = [
  'SOURCE_SHOP_URL',
  'SOURCE_ACCESS_TOKEN',
  'DESTINATION_SHOP_URL',
  'DESTINATION_ACCESS_TOKEN',
];

for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    console.error(`Missing required environment variable: ${envVar}`);
    console.error('Please copy .env.example to .env and fill in your credentials');
    process.exit(1);
  }
}

/**
 * Source store configuration
 */
export const sourceStore = {
  shopUrl: process.env.SOURCE_SHOP_URL,
  accessToken: process.env.SOURCE_ACCESS_TOKEN,
  apiVersion: '2024-01',
  get graphqlEndpoint() {
    return `https://${this.shopUrl}/admin/api/${this.apiVersion}/graphql.json`;
  },
};

/**
 * Destination store configuration
 */
export const destinationStore = {
  shopUrl: process.env.DESTINATION_SHOP_URL,
  accessToken: process.env.DESTINATION_ACCESS_TOKEN,
  apiVersion: '2024-01',
  get graphqlEndpoint() {
    return `https://${this.shopUrl}/admin/api/${this.apiVersion}/graphql.json`;
  },
};

/**
 * Migration settings
 */
export const migrationConfig = {
  batchSize: parseInt(process.env.BATCH_SIZE || '50', 10),
  maxRetries: 5,
  initialRetryDelay: 1000,
  maxRetryDelay: 30000,
};

/**
 * Helper to get store config by type
 */
export function getStoreConfig(storeType) {
  if (storeType === 'source') {
    return sourceStore;
  }
  if (storeType === 'destination') {
    return destinationStore;
  }
  throw new Error(`Invalid store type: ${storeType}. Use 'source' or 'destination'.`);
}
