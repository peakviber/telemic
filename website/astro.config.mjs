// @ts-check
import { defineConfig, fontProviders } from "astro/config";

export default defineConfig({
  // Production URL; makes og:image absolute.
  site: "https://telemic.peakviber.com",
  fonts: [
    {
      // Inter (variable) from Fontsource, Latin subset only. Downloaded at build time
      // and served from this site; no requests to a font CDN at runtime.
      provider: fontProviders.fontsource(),
      name: "Inter",
      cssVariable: "--font-inter",
      weights: ["400 700"],
      styles: ["normal"],
      subsets: ["latin"],
      fallbacks: ["-apple-system", "BlinkMacSystemFont", "Segoe UI", "Roboto", "sans-serif"],
    },
  ],
});
