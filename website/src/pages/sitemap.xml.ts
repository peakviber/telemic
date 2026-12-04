// /sitemap.xml: every page except 404. New pages under src/pages show up here by themselves.
import type { APIRoute } from "astro";

const pages = Object.keys(import.meta.glob("./**/*.astro"))
  .filter((file) => !file.endsWith("/404.astro"))
  .map((file) => file.slice(1).replace(/(index)?\.astro$/, ""))
  .map((path) => (path.endsWith("/") ? path : `${path}/`));

export const GET: APIRoute = ({ site }) => {
  // Cloudflare rebuilds the site only when website/ changes, so build time is when it last changed.
  const lastmod = new Date().toISOString().slice(0, 10);
  const urls = pages
    .map((path) => `  <url><loc>${new URL(path, site)}</loc><lastmod>${lastmod}</lastmod></url>`)
    .join("\n");
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
  );
};
