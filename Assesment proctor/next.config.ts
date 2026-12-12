import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // Allow Node's built-in node:sqlite module in Server Components and Route Handlers
  serverExternalPackages: ["node:sqlite"],
  outputFileTracingRoot: path.join(__dirname),
};

export default nextConfig;
