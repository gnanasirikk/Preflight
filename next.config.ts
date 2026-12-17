import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The analyzers use fs/path with runtime paths, so tracing can't scope them and pulls in the
  // whole project. Keep the dataset clones, ML artifacts, fixtures and scripts out of the functions.
  outputFileTracingExcludes: {
    "/api/**": ["./dataset/**", "./ml/**", "./test-fixtures/**", "./scripts/**"],
  },
};

export default nextConfig;
