// @ts-check
import { defineConfig, fontProviders } from "astro/config";

export default defineConfig({
  // TODO(#5): set the production URL once the domain is chosen; it makes og:image absolute.
  // site: "https://telemic.example",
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
