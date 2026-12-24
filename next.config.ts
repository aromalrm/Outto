import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // ffmpeg-static finds its binary next to its own file, so keep it out of the bundle
  serverExternalPackages: ["ffmpeg-static"],
  // voice notes senders record are uploaded through a server action (Vercel caps requests at 4.5 MB)
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
  // the scheduler converts voice notes to .m4a; ship the binary with that function only
  outputFileTracingIncludes: {
    "/api/cron/tick": ["./node_modules/ffmpeg-static/ffmpeg", "./node_modules/.pnpm/ffmpeg-static@*/node_modules/ffmpeg-static/ffmpeg"],
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
