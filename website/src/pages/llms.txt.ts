// /llms.txt (https://llmstxt.org): the site's facts as Markdown for AI tools.
import type { APIRoute } from "astro";
import { url, sendApp, repo, download, brew } from "../site";
import { en } from "../i18n/en";

export const GET: APIRoute = () => {
  const sendLines = en.hero.sendPlatforms.map(
    ({ device, method, note }) => `- **${device}:** ${method}${note ? ` (${note})` : ""}`,
  );
  const text = [
    "# Telemic",
    "",
    `> ${en.summary}`,
    "",
    "## Supported Platforms",
    "",
    "### Send",
    ...sendLines,
    "",
    en.hero.sendFootnote,
    "",
    "### Network",
    ...en.hero.networkItems.map((item) => `- ${item}`),
    "",
    "### Receive",
    ...en.hero.receiveItems.map((item) => `- ${item}`),
    "",
    `## ${en.applications.heading}`,
    "",
    ...en.applications.items.map(({ title, text }) => `- **${title}:** ${text}`),
    "",
    `## ${en.howTo.heading}`,
    "",
    `Install Telemic on the receiving Mac: \`${brew}\`, or download it from ${new URL(download, url)}.`,
    "",
    ...en.howTo.steps.map(({ title, text }, i) => `${i + 1}. **${title}:** ${text}`),
    "",
    `## ${en.compare.heading}`,
    "",
    en.compare.intro,
    "",
    `| | ${en.compare.telemicCol} | ${en.compare.otherCol} |`,
    "|---|---|---|",
    ...en.compare.rows.map(({ label, telemic, other }) => `| ${label} | ${telemic} | ${other} |`),
    "",
    `## ${en.faq.heading}`,
    "",
    ...en.faq.items.flatMap(({ q, a }) => [`### ${q}`, "", a, ""]),
    "## Guides",
    "",
    ...en.guides.items.map(({ path, title, text }) => `- [${title}](${new URL(path, url)}): ${text}`),
    "",
    "## Links",
    "",
    `- [Website (English)](${url}/)`,
    `- [Website (简体中文)](${url}/zh/)`,
    `- [Browser Sender](${sendApp})`,
    `- [Download for macOS](${new URL(download, url)})`,
    `- [Source code and releases](${repo})`,
    `- [License (MIT)](${repo}/blob/main/LICENSE)`,
    "",
  ].join("\n");
  return new Response(text, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
