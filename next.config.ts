import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    root: process.cwd(),
  },
  serverExternalPackages: [
    "@arcadiasystems/morse-sdk",
    "@mysten/sui",
    "@mysten/walrus",
    "@mysten/seal",
    "viem",
    "ox",
  ],
};

export default nextConfig;
