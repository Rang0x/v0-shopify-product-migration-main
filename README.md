# Shopify Migration Tool

A modern web application for migrating products, collections, images, and metadata between Shopify stores using the GraphQL Admin API.

## Features

- **Real-time Progress Tracking**: Watch collections, products, images, and metafields migrate in real-time
- **Rate Limiting**: Built-in exponential backoff and query cost tracking to respect Shopify's 1000 points/second limit
- **Error Handling**: Graceful error handling with skip-and-warn for duplicates
- **Dry Run Mode**: Validate migration without making changes to destination store
- **Beautiful Dashboard**: Modern web interface with live logs and progress indicators

## Quick Start

### Deploy to Vercel

Click the button below to deploy directly to Vercel:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fyourname%2Fshopify-migration-tool)

Or manually:

1. Push code to GitHub
2. Connect to Vercel: https://vercel.com/new
3. Select your repository
4. Deploy

### Environment Variables

No environment variables required! The web UI accepts Shopify credentials directly.

### Local Development

```bash
# Install dependencies
pnpm install

# Run development server
pnpm dev

# Open browser
open http://localhost:3000
```

## Usage

1. **Enter Store Credentials**:
   - Source Store URL (e.g., `mystore.myshopify.com`)
   - Source Access Token (Admin API token)
   - Destination Store URL
   - Destination Access Token

2. **Configure Options**:
   - Enable/disable collections migration
   - Enable/disable metafields migration
   - Enable dry run mode to test without changes

3. **Start Migration**:
   - Click "Start Migration"
   - Monitor progress in real-time
   - View detailed logs of each operation

## API Endpoints

- `POST /api/migrate` - Start migration
- `GET /api/migrate` - Get migration status and logs
- `DELETE /api/migrate` - Reset migration state

## Performance

- Collections: ~200 per minute
- Products: ~50 per minute (including variants and images)
- Rate limiting: Automatic backoff on 429 responses
- Handles up to 1000 query points/second (Shopify limit)

## Creating Access Tokens

1. In Shopify Admin, go to Settings > Apps and Integrations
2. Click "Develop apps"
3. Create or select your app
4. Go to Configuration tab
5. Under "Admin API scopes", select:
   - `write_products`
   - `read_products`
   - `write_collections`
   - `read_collections`
   - `write_metaobjects`
   - `read_metaobjects`
6. Save and install app
7. Copy access token from "Tokens" section

## Troubleshooting

**"Invalid access token"**: Ensure your Shopify access tokens are correct and have proper scopes

**"Throttled" errors**: The app automatically retries with exponential backoff. Check your query complexity.

**Migration hangs**: Check browser console for errors. Restart the app if needed.

## Architecture

- **Frontend**: Next.js React components with TypeScript
- **Backend API**: Next.js API routes
- **Migration Logic**: Pure TypeScript/JavaScript with built-in rate limiting
- **Real-time Updates**: Polling-based status checks

## License

MIT
