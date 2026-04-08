import { runMigration, runDryRun, getMigrationStatus } from '../services/migration.js';
import { logger } from '../utils/logger.js';

/**
 * Migration controller
 * Handles HTTP requests for migration operations
 */

/**
 * Start a new migration
 * POST /migrate
 */
export async function startMigration(req, res, next) {
  const { dryRun = false } = req.body || {};
  
  logger.info('Migration request received', { dryRun });
  
  try {
    if (dryRun) {
      // Run dry-run mode
      const result = await runDryRun();
      return res.json({
        success: true,
        message: 'Dry-run completed successfully',
        data: result,
      });
    }
    
    // Start the actual migration
    // Note: This runs synchronously and may take a long time
    // For production, consider using a job queue
    const result = await runMigration();
    
    res.json({
      success: true,
      message: 'Migration completed',
      data: result,
    });
  } catch (error) {
    logger.error('Migration request failed', { error: error.message });
    next(error);
  }
}

/**
 * Get current migration status
 * GET /migrate/status
 */
export function getStatus(req, res) {
  const status = getMigrationStatus();
  res.json({
    success: true,
    data: status,
  });
}

/**
 * Health check endpoint
 * GET /health
 */
export function healthCheck(req, res) {
  res.json({
    success: true,
    message: 'Shopify Migration App is running',
    timestamp: new Date().toISOString(),
  });
}
