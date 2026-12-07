// Cloudflare config for the `cf` CLI: an assets-only Worker serving public/.
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "telemic-send",
    compatibilityDate: "2026-12-01",
    assets: { htmlHandling: "auto-trailing-slash" },
    domains: ["send.telemic.app"],
    workersDev: false,
    previewUrls: true,
  },
});
