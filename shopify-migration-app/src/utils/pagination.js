/**
 * Pagination utilities for GraphQL cursor-based pagination
 */

/**
 * Extract pagination info from GraphQL response
 * @param {Object} pageInfo - The pageInfo object from GraphQL response
 * @returns {Object} - Pagination details
 */
export function extractPageInfo(pageInfo) {
  return {
    hasNextPage: pageInfo?.hasNextPage || false,
    endCursor: pageInfo?.endCursor || null,
    hasPreviousPage: pageInfo?.hasPreviousPage || false,
    startCursor: pageInfo?.startCursor || null,
  };
}

/**
 * Generic paginated fetch function
 * Handles cursor-based pagination automatically
 * 
 * @param {Function} fetchFn - Async function that accepts (cursor) and returns { items, pageInfo }
 * @param {Object} options - Pagination options
 * @returns {AsyncGenerator} - Yields batches of items
 */
export async function* paginatedFetch(fetchFn, options = {}) {
  const { maxPages = Infinity } = options;
  
  let cursor = null;
  let pageCount = 0;

  while (pageCount < maxPages) {
    const { items, pageInfo } = await fetchFn(cursor);
    
    if (items && items.length > 0) {
      yield items;
    }

    pageCount++;

    if (!pageInfo?.hasNextPage) {
      break;
    }

    cursor = pageInfo.endCursor;
  }
}

/**
 * Collect all items from paginated fetch into a single array
 * 
 * @param {Function} fetchFn - Async function that accepts (cursor) and returns { items, pageInfo }
 * @param {Object} options - Pagination options
 * @returns {Promise<Array>} - All items collected
 */
export async function fetchAllPages(fetchFn, options = {}) {
  const allItems = [];

  for await (const batch of paginatedFetch(fetchFn, options)) {
    allItems.push(...batch);
  }

  return allItems;
}
