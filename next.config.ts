import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Marketer Labs is a live, per-organisation data product: effectively nothing
  // on these screens is cacheable across requests, so Cache Components adds
  // ceremony without benefit. Standard dynamic rendering is used instead.
  cacheComponents: false,
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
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
