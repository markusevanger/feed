import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === 'development';

const nextConfig: NextConfig = {
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  allowedDevOrigins: ['work.sunfish-ide.ts.net'],
  // Umami, first-party so ad blockers leave it alone (same as markusevanger.no)
  rewrites: async () => [
    { source: "/x/s.js", destination: "https://analytics.markusevanger.no/script.js" },
    { source: "/x/api/send", destination: "https://analytics.markusevanger.no/api/send" },
  ],
  images: {
    dangerouslyAllowLocalIP: isDev,
    remotePatterns: [
      {
        hostname: 'cdn.sanity.io',
      },
      {
        hostname: 'localhost',
      },
      {
        hostname: 'cdn.markusevanger.no',
      },
    ],
  },
};

export default nextConfig;
