import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pin the workspace root: a stray lockfile above this repo otherwise makes
  // Turbopack infer the wrong one.
  turbopack: {
    root: path.resolve(import.meta.dirname),
  },
  // The dev-only overlay button floats over the sandbox stage.
  devIndicators: false,
};

export default nextConfig;
