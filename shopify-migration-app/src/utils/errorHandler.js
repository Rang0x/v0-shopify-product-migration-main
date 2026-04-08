import { logger } from './logger.js';

/**
 * Custom error class for Shopify API errors
 */
export class ShopifyAPIError extends Error {
  constructor(message, statusCode, errors = []) {
    super(message);
    this.name = 'ShopifyAPIError';
    this.statusCode = statusCode;
    this.errors = errors;
  }
}

/**
 * Custom error class for rate limit errors
 */
export class RateLimitError extends Error {
  constructor(retryAfter = 1000) {
    super('Rate limit exceeded');
    this.name = 'RateLimitError';
    this.retryAfter = retryAfter;
  }
}

/**
 * Custom error class for migration errors
 */
export class MigrationError extends Error {
  constructor(message, entity, sourceId, originalError = null) {
    super(message);
    this.name = 'MigrationError';
    this.entity = entity;
    this.sourceId = sourceId;
    this.originalError = originalError;
  }
}

/**
 * Sleep utility for delays
 */
export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Retry a function with exponential backoff
 * @param {Function} fn - Async function to retry
 * @param {Object} options - Retry options
 * @returns {Promise<any>} - Result of the function
 */
export async function retryWithBackoff(fn, options = {}) {
  const {
    maxRetries = 5,
    initialDelay = 1000,
    maxDelay = 30000,
    factor = 2,
    onRetry = null,
  } = options;

  let lastError;
  let delay = initialDelay;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      // Check if this is a rate limit error
      const isRateLimitError = 
        error instanceof RateLimitError ||
        error.statusCode === 429 ||
        (error.message && error.message.includes('Throttled'));

      // Check if we should retry
      const shouldRetry = isRateLimitError || 
        (error.message && error.message.includes('ECONNRESET')) ||
        (error.message && error.message.includes('ETIMEDOUT'));

      if (!shouldRetry || attempt === maxRetries) {
        throw error;
      }

      // Calculate delay (use retry-after header if available)
      const waitTime = error.retryAfter ? error.retryAfter : delay;

      logger.warn(`Attempt ${attempt} failed, retrying in ${waitTime}ms...`, {
        error: error.message,
        attempt,
        maxRetries,
      });

      if (onRetry) {
        onRetry(error, attempt);
      }

      await sleep(waitTime);
      delay = Math.min(delay * factor, maxDelay);
    }
  }

  throw lastError;
}

/**
 * Express error handler middleware
 */
export function errorHandlerMiddleware(err, req, res, next) {
  logger.error('Request error', {
    path: req.path,
    method: req.method,
    error: err.message,
    stack: err.stack,
  });

  if (err instanceof ShopifyAPIError) {
    return res.status(err.statusCode || 500).json({
      error: 'Shopify API Error',
      message: err.message,
      errors: err.errors,
    });
  }

  if (err instanceof MigrationError) {
    return res.status(500).json({
      error: 'Migration Error',
      message: err.message,
      entity: err.entity,
      sourceId: err.sourceId,
    });
  }

  res.status(500).json({
    error: 'Internal Server Error',
    message: err.message,
  });
}
