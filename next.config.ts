import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import { networkInterfaces } from "node:os";
import { securityHeaders } from "./src/lib/security-headers";

/**
 * Development only: let phones on the same Wi-Fi use the dev server through this computer's local address
 * (e.g. http://192.168.1.5:3000). Without this, Next.js blocks its dev scripts for them, so pages show but no
 * button works. Read at start-up because the Wi-Fi address can change.
 */
const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((a) => a && a.family === "IPv4" && !a.internal)
  .map((a) => a!.address);

const nextConfig: NextConfig = {
  allowedDevOrigins: lanAddresses,
  // Phase 8: CSP and the usual safety headers on every response (see src/lib/security-headers.ts).
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders(process.env.NODE_ENV === "development") }];
  },
  poweredByHeader: false,
  cacheComponents: true,
  // The booking PDF reads its fonts from disk at run time; ship them with that route.
  outputFileTracingIncludes: {
    "/business/\\[businessId\\]/export/pdf": ["./src/server/export/fonts/**/*"],
  },
  partialPrefetching: true,
  // pdfkit reads its own data files from node_modules at run time, so it must not be bundled.
  serverExternalPackages: ["pdfkit"],
  experimental: {
    // Vehicle photos are uploaded through a server action (max 5 MB each, checked on the server).
    serverActions: { bodySizeLimit: "6mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

/**
 * Sentry (error monitoring): uploads source maps at build time on Vercel when SENTRY_AUTH_TOKEN, SENTRY_ORG and
 * SENTRY_PROJECT are set, so errors show our real code; without them the build just skips the upload.
 */
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  telemetry: false,
});
