// /llms.txt (https://llmstxt.org): the page's facts as Markdown for AI tools.
import type { APIRoute } from "astro";
import { url, repo, download, brew, summary, uses, steps, facts, comparison, faq, pages } from "../site";

export const GET: APIRoute = () => {
  const text = [
    "# Telemic",
    "",
    `> ${summary}`,
    "",
    ...uses.map(({ title, text }) => `- **${title}:** ${text}`),
    "",
    "## Set up",
    "",
    `Install Telemic on both computers: \`${brew}\`, or download it from ${new URL(download, url)}.`,
    "",
    ...steps.map(({ text }, i) => `${i + 1}. ${text}`),
    "",
    "## Details",
    "",
    ...facts.map(({ term, text }) => `- **${term}:** ${text}`),
    "",
    `## ${comparison.title}`,
    "",
    comparison.intro,
    "",
    "| | Telemic | SonoBus + BlackHole |",
    "|---|---|---|",
    ...comparison.rows.map(({ label, telemic, other }) => `| ${label} | ${telemic} | ${other} |`),
    "",
    "## FAQ",
    "",
    ...faq.flatMap(({ q, a }) => [`### ${q}`, "", a, ""]),
    "## Guides",
    "",
    ...pages.map(({ path, title, text }) => `- [${title}](${new URL(path, url)}): ${text}`),
    "",
    "## Links",
    "",
    `- [Website](${url}/)`,
    `- [Download](${new URL(download, url)})`,
    `- [Source code and releases](${repo})`,
    `- [License (MIT)](${repo}/blob/main/LICENSE)`,
    "",
  ].join("\n");
  return new Response(text);
};
