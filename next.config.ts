// Security headers for every page, and a Content-Security-Policy whose connect-src lists what AI Connect calls from
// the browser: this site (the MCP route), the web accounts, and the TensorPass app's loopback ports on Android.

import type { NextConfig } from 'next';
import { LOCAL_CONNECT_SOURCES } from '@tensorpass/aiconnect/local-connection';

const dev = process.env.NODE_ENV !== 'production';
const connectSources = ["'self'", 'https://openrouter.ai', 'https://plan.tensorpass.app', ...LOCAL_CONNECT_SOURCES];

const csp = [
  "default-src 'self'",
  // Next.js inlines its bootstrap scripts; development also needs eval for fast refresh.
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src ${connectSources.join(' ')}${dev ? ' ws://localhost:* ws://127.0.0.1:*' : ''}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const nextConfig: NextConfig = {
  turbopack: { root: import.meta.dirname },
  outputFileTracingRoot: import.meta.dirname,
  serverExternalPackages: ['undici'],
  poweredByHeader: false,
  // A self-contained server for the container image (see Dockerfile).
  output: 'standalone',
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
      ],
    }];
  },
};

export default nextConfig;
