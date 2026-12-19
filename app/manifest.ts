import type { MetadataRoute } from "next";

// Required for output: "export" — emit manifest.webmanifest at build time.
export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "RaOne Suwa Seva — Enterprise Pharmacy POS",
    short_name: "Suwa Seva",
    description:
      "Enterprise Pharmacy Point-of-Sale, FEFO Batch Control, Clinical Safety & Offline Inventory Platform by Ravana Tech.",
    start_url: "/dashboard/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#031024",
    theme_color: "#031024",
    categories: ["medical", "business", "productivity"],
    icons: [
      {
        src: "/pwa-192x192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa-maskable-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
