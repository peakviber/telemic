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
    // telemic.app is the site; telemic.peakviber.com stays attached so old links keep working
    // (a Cloudflare redirect rule sends it on to telemic.app).
    domains: ["telemic.app", "telemic.peakviber.com"],
    // Serve only at the custom domain: no telemic-website.<account>.workers.dev copy.
    workersDev: false,
    // Per-version preview links (used by PR preview builds) stay on.
    previewUrls: true,
  },
});
