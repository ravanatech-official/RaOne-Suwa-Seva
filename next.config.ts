// Static-export config for zero-cost Firebase Hosting.
// Changes vs the previous (Cloud Run) config:
//   output: "standalone"  ->  output: "export"   (emits static out/)
//   + trailingSlash: true  (out/dashboard/index.html; matches firebase.json
//                           "trailingSlash": true; PWA/deep links stable)
//   + images.unoptimized   (no Image Optimization server in static export;
//                           no next/image usage found in fetched pages, but
//                           this keeps any future <Image> from breaking build)
//   - headers() REMOVED    (unsupported with output:"export"; the same
//                           security headers + CSP now live in firebase.json)
//   - allowedDevOrigins *.run.app REMOVED (Cloud Run retired; keep localhost
//                           dev origins only if needed)
//
// Build will still FAIL until app/api/**/route.ts POST handlers are removed
// (route handlers are incompatible with static export) — see ASSESSMENT.md.
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  poweredByHeader: false,
};

export default nextConfig;
