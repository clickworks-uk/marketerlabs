import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Marketer Labs is a live, per-organisation data product: effectively nothing
  // on these screens is cacheable across requests, so Cache Components adds
  // ceremony without benefit. Standard dynamic rendering is used instead.
  cacheComponents: false,
  /*
   * These ship native binaries. Without this the bundler follows the package
   * entry point to the executable and tries to parse it as source, which
   * fails with "invalid utf-8 sequence" at build time.
   */
  serverExternalPackages: [
    "@electric-sql/pglite",
    "postgres",
    "ffmpeg-static",
    "@ffprobe-installer/ffprobe",
    "@ffprobe-installer/linux-x64",
  ],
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
