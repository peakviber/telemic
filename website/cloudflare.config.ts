// Cloudflare config for the `cf` CLI: an assets-only Worker (no server code).
// Cloudflare Workers Builds (Git integration) builds with Astro and deploys
// the output with `cf deploy ./dist`; see README.md.
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "telemic-website",
    compatibilityDate: "2026-12-01",
    assets: {
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "404-page",
    },
    // TODO(#5): once the domain is chosen, add e.g.
    // domains: ["telemic.example"],
  },
});
