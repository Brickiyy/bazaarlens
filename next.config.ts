import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // a second dev server (e.g. testing PUBLIC_MODE locally) needs its own build folder
  distDir: process.env.NEXT_DIST_DIR || '.next',
  serverExternalPackages: ['better-sqlite3', 'prismarine-nbt', 'tar'],
  // config/*.json is read at runtime with fs: make sure Vercel ships it
  outputFileTracingIncludes: { '/**': ['./config/**'] },
};

export default nextConfig;
