import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
    // Coolify runs the Dockerfile, and the runner stage boots `node server.js`
    // from .next/standalone — that file only exists with this output mode.
    output: 'standalone',
    images: { unoptimized: true }
};

export default nextConfig;
