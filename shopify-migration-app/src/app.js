import 'dotenv/config';
import express from 'express';
import { startMigration, getStatus, healthCheck } from './controllers/migrationController.js';
import { errorHandlerMiddleware } from './utils/errorHandler.js';
import { logger } from './utils/logger.js';

/**
 * Shopify Migration App
 * 
 * A modular Express application for migrating products between Shopify stores
 * using the GraphQL Admin API.
 * 
 * Features:
 * - Migrate collections with ID mapping
 * - Migrate products with variants and images
 * - Migrate metafield definitions and values
 * - Handle rate limiting with exponential backoff
 * - Comprehensive logging
 * 
 * Endpoints:
 * - POST /migrate - Start migration (body: { dryRun: boolean })
 * - GET /migrate/status - Get current migration status
 * - GET /health - Health check
 */

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());

// Request logging middleware
app.use((req, res, next) => {
  logger.debug(`${req.method} ${req.path}`, {
    body: req.body,
    query: req.query,
  });
  next();
});

// Routes
app.get('/health', healthCheck);
app.post('/migrate', startMigration);
app.get('/migrate/status', getStatus);

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: 'Not Found',
    message: `Route ${req.method} ${req.path} not found`,
  });
});

// Error handler
app.use(errorHandlerMiddleware);

// Start server
app.listen(PORT, () => {
  logger.info('='.repeat(60));
  logger.info('Shopify Migration App started');
  logger.info('='.repeat(60));
  logger.info(`Server running on http://localhost:${PORT}`);
  logger.info('');
  logger.info('Available endpoints:');
  logger.info(`  POST /migrate        - Start migration`);
  logger.info(`  POST /migrate        - Dry run: { "dryRun": true }`);
  logger.info(`  GET  /migrate/status - Get migration status`);
  logger.info(`  GET  /health         - Health check`);
  logger.info('');
  logger.info('Make sure to configure .env with your Shopify credentials');
  logger.info('='.repeat(60));
});

export default app;
