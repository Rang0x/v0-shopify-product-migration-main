/**
 * Logger utility for consistent logging across the application
 * Logs include timestamps and log levels for easier debugging
 */

const LOG_LEVELS = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

const currentLevel = LOG_LEVELS[process.env.LOG_LEVEL || 'info'];

/**
 * Format a log message with timestamp and level
 */
function formatMessage(level, message, context = {}) {
  const timestamp = new Date().toISOString();
  const contextStr = Object.keys(context).length > 0 
    ? ` | ${JSON.stringify(context)}` 
    : '';
  return `[${timestamp}] [${level.toUpperCase()}] ${message}${contextStr}`;
}

export const logger = {
  error(message, context = {}) {
    if (currentLevel >= LOG_LEVELS.error) {
      console.error(formatMessage('error', message, context));
    }
  },

  warn(message, context = {}) {
    if (currentLevel >= LOG_LEVELS.warn) {
      console.warn(formatMessage('warn', message, context));
    }
  },

  info(message, context = {}) {
    if (currentLevel >= LOG_LEVELS.info) {
      console.log(formatMessage('info', message, context));
    }
  },

  debug(message, context = {}) {
    if (currentLevel >= LOG_LEVELS.debug) {
      console.log(formatMessage('debug', message, context));
    }
  },

  /**
   * Log migration progress with percentage
   */
  progress(current, total, entity) {
    const percentage = Math.round((current / total) * 100);
    this.info(`Migration progress: ${current}/${total} ${entity} (${percentage}%)`);
  },

  /**
   * Log migration start
   */
  migrationStart(entity) {
    this.info(`Starting migration of ${entity}...`);
  },

  /**
   * Log migration complete
   */
  migrationComplete(entity, count) {
    this.info(`Completed migration of ${count} ${entity}`);
  },
};
