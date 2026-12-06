import type { NextConfig } from 'next';

// Static export: every page is plain HTML + JS served by Vercel next to the API function
// (api/v2/index.ts). Pages talk to /api/v2 from the browser; nothing renders on a server.
const config: NextConfig = {
  output: 'export',
  images: { unoptimized: true },
  poweredByHeader: false,
  reactStrictMode: true
};

export default config;
