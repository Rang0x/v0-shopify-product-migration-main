import { mutateDestination, queryDestination } from './shopifyGraphQL.js';
import { logger } from '../utils/logger.js';
import { retryWithBackoff, sleep } from '../utils/errorHandler.js';

/**
 * Images service
 * Handles downloading images from source and uploading to destination store
 * 
 * Shopify requires staging uploads through their Files API, then attaching to products
 */

// GraphQL Mutations
const STAGE_UPLOAD_MUTATION = `
  mutation StageUpload($input: [StagedUploadInput!]!) {
    stagedUploadsCreate(input: $input) {
      stagedTargets {
        url
        resourceUrl
        parameters {
          name
          value
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const CREATE_FILE_MUTATION = `
  mutation CreateFile($files: [FileCreateInput!]!) {
    fileCreate(files: $files) {
      files {
        id
        alt
        ... on MediaImage {
          image {
            url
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

const PRODUCT_UPDATE_MEDIA_MUTATION = `
  mutation ProductUpdateMedia($productId: ID!, $media: [UpdateMediaInput!]!) {
    productUpdateMedia(productId: $productId, media: $media) {
      media {
        id
        alt
        ... on MediaImage {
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
`;

const PRODUCT_CREATE_MEDIA_MUTATION = `
  mutation ProductCreateMedia($productId: ID!, $media: [CreateMediaInput!]!) {
    productCreateMedia(productId: $productId, media: $media) {
      media {
        id
        alt
        ... on MediaImage {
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
`;

/**
 * Prepare images for product creation
 * For productCreate, we can pass image URLs directly via media input
 * This is the simplest approach for product migration
 * 
 * @param {Array} sourceImages - Array of source image objects
 * @returns {Array} - Array of image objects ready for migration
 */
export function prepareImagesForProductCreate(sourceImages) {
  return sourceImages.map(image => ({
    url: image.url,
    altText: image.altText || '',
    sourceId: image.id,
  }));
}

/**
 * Stage an upload to Shopify's CDN
 * This creates a presigned URL where we can upload the file
 * 
 * @param {string} filename - Filename for the upload
 * @param {string} mimeType - MIME type of the file
 * @param {number} fileSize - Size of the file in bytes
 * @returns {Promise<Object>} - Staged upload target
 */
export async function stageUpload(filename, mimeType, fileSize) {
  const data = await mutateDestination(STAGE_UPLOAD_MUTATION, {
    input: [{
      filename,
      mimeType,
      httpMethod: 'POST',
      resource: 'IMAGE',
    }],
  });
  
  if (data.stagedUploadsCreate.userErrors.length > 0) {
    const errors = data.stagedUploadsCreate.userErrors.map(e => e.message).join(', ');
    throw new Error(`Failed to stage upload: ${errors}`);
  }
  
  return data.stagedUploadsCreate.stagedTargets[0];
}

/**
 * Download an image from a URL
 * @param {string} url - Image URL to download
 * @returns {Promise<{buffer: Buffer, contentType: string}>} - Downloaded image data
 */
export async function downloadImage(url) {
  return retryWithBackoff(async () => {
    const response = await fetch(url);
    
    if (!response.ok) {
      throw new Error(`Failed to download image: ${response.statusText}`);
    }
    
    const buffer = await response.arrayBuffer();
    const contentType = response.headers.get('content-type') || 'image/jpeg';
    
    return {
      buffer: Buffer.from(buffer),
      contentType,
    };
  }, {
    maxRetries: 3,
    initialDelay: 1000,
  });
}

/**
 * Upload an image to a staged URL
 * @param {Object} stagedTarget - Staged upload target from stageUpload
 * @param {Buffer} imageBuffer - Image data buffer
 * @param {string} contentType - MIME type of the image
 * @returns {Promise<string>} - Resource URL of the uploaded image
 */
export async function uploadToStagedUrl(stagedTarget, imageBuffer, contentType) {
  const formData = new FormData();
  
  // Add all required parameters from the staged target
  for (const param of stagedTarget.parameters) {
    formData.append(param.name, param.value);
  }
  
  // Add the file
  const blob = new Blob([imageBuffer], { type: contentType });
  formData.append('file', blob);
  
  const response = await fetch(stagedTarget.url, {
    method: 'POST',
    body: formData,
  });
  
  if (!response.ok) {
    throw new Error(`Failed to upload to staged URL: ${response.statusText}`);
  }
  
  return stagedTarget.resourceUrl;
}

/**
 * Create a file in Shopify from a staged upload
 * @param {string} resourceUrl - Resource URL from staged upload
 * @param {string} alt - Alt text for the image
 * @returns {Promise<Object>} - Created file object
 */
export async function createFileFromStaged(resourceUrl, alt = '') {
  const data = await mutateDestination(CREATE_FILE_MUTATION, {
    files: [{
      originalSource: resourceUrl,
      alt,
      contentType: 'IMAGE',
    }],
  });
  
  if (data.fileCreate.userErrors.length > 0) {
    const errors = data.fileCreate.userErrors.map(e => e.message).join(', ');
    throw new Error(`Failed to create file: ${errors}`);
  }
  
  return data.fileCreate.files[0];
}

/**
 * Add media to an existing product
 * @param {string} productId - Destination product ID
 * @param {Array} images - Array of image objects with url and altText
 * @returns {Promise<Array>} - Created media objects
 */
export async function addMediaToProduct(productId, images) {
  if (!images || images.length === 0) {
    return [];
  }
  
  const media = images.map(img => ({
    originalSource: img.url,
    alt: img.altText || '',
    mediaContentType: 'IMAGE',
  }));
  
  const data = await mutateDestination(PRODUCT_CREATE_MEDIA_MUTATION, {
    productId,
    media,
  });
  
  if (data.productCreateMedia.mediaUserErrors.length > 0) {
    const errors = data.productCreateMedia.mediaUserErrors.map(e => e.message).join(', ');
    logger.warn(`Media upload warnings: ${errors}`);
  }
  
  return data.productCreateMedia.media;
}

/**
 * Migrate images for a product
 * Downloads from source URLs and prepares for destination
 * 
 * For simplicity and reliability, we pass source URLs directly to Shopify
 * Shopify will handle downloading and re-hosting the images
 * 
 * @param {Array} sourceImages - Array of source image objects
 * @returns {Promise<Array>} - Array of prepared image objects
 */
export async function migrateProductImages(sourceImages) {
  if (!sourceImages || sourceImages.length === 0) {
    return [];
  }
  
  const preparedImages = [];
  
  for (const image of sourceImages) {
    try {
      // Validate the source URL is accessible
      const response = await fetch(image.url, { method: 'HEAD' });
      
      if (response.ok) {
        preparedImages.push({
          url: image.url,
          altText: image.altText || '',
          sourceId: image.id,
        });
      } else {
        logger.warn(`Image URL not accessible: ${image.url}`);
      }
    } catch (error) {
      logger.warn(`Failed to validate image: ${image.url}`, { error: error.message });
    }
  }
  
  logger.debug(`Prepared ${preparedImages.length}/${sourceImages.length} images for migration`);
  return preparedImages;
}

/**
 * Build mapping of source image IDs to destination image IDs
 * @param {Array} sourceImages - Source product images
 * @param {Array} destImages - Destination product images
 * @returns {Map<string, string>} - ID mapping
 */
export function buildImageIdMapping(sourceImages, destImages) {
  const mapping = new Map();
  
  // Match by position (order should be preserved)
  for (let i = 0; i < sourceImages.length && i < destImages.length; i++) {
    mapping.set(sourceImages[i].id, destImages[i].id);
  }
  
  return mapping;
}
