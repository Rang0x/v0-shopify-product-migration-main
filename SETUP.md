# Shopify Migration Tool - Setup Guide

## Backend Service Setup

The web app connects to a Node.js backend service that handles the actual Shopify GraphQL migrations.

### 1. Start the Backend Service

```bash
cd shopify-migration-app
npm install
npm start
```

The backend will run on `http://localhost:3001` (port 3001 by default).

### 2. Configure Backend URL (Optional)

If your backend runs on a different port or server, set the environment variable:

**In development (v0 preview):**
```
BACKEND_API_URL=http://localhost:3001
```

**In production (Vercel):**
Set via the v0 Settings > Vars menu or Vercel dashboard

### 3. Get Shopify Admin API Credentials

#### For Source Store:
1. Go to `https://your-store.myshopify.com/admin`
2. Navigate to **Settings > Apps and integrations > Develop apps**
3. Create a new app and install it
4. Generate an Admin API access token in **Configuration**
5. Copy the token and store URL

#### For Destination Store:
Repeat the same process for the destination store

### 4. Use the Web Dashboard

1. Enter source store URL and access token
2. Enter destination store URL and access token
3. Configure migration options (include collections, metafields, etc.)
4. Click **Start Migration**
5. Watch real-time progress and logs

## What Gets Migrated

- **Collections** - All product collections with IDs mapped
- **Products** - All products with variants
- **Images** - Product images (Shopify re-hosts them)
- **Metafields** - Custom product fields (definitions + values)

## Troubleshooting

### Backend Connection Failed
- Ensure backend service is running: `npm start` in `shopify-migration-app/`
- Check that `BACKEND_API_URL` is correctly set (default: `http://localhost:3001`)
- Check browser console for connection errors

### Migration Shows No Progress
- Check the logs in the dashboard for specific error messages
- Verify access tokens have proper permissions in Shopify
- Ensure source store has products to migrate

### Rate Limiting
- The tool automatically retries with exponential backoff
- Shopify allows 1000 points/second - large migrations may take time
- Check logs for specific rate-limit messages

### Invalid Image URLs
- Some images may fail if the source URLs are inaccessible
- The tool skips invalid images and continues migration
- These appear as errors in the log viewer
