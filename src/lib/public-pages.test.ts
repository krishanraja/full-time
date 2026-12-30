import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pages = readdirSync("src/routes")
  .filter((file) => file.endsWith(".tsx"))
  .map((file) => ({ file, source: readFileSync(`src/routes/${file}`, "utf8") }));
const sitemap = readFileSync("src/routes/sitemap[.]xml.ts", "utf8");

describe("public pages agree with each other", () => {
  it("separates every page title from the brand the same way", () => {
    const titles = pages.flatMap(({ file, source }) =>
      [...source.matchAll(/title: ["`]([^"`]*Full Time[^"`]*)["`]/g)].map(([, title]) => ({
        file,
        title,
      })),
    );
    expect(titles.length).toBeGreaterThan(10);
    expect(
      titles.filter(({ title }) => /Full Time\s*[|:–-]|[|:–-]\s*Full Time/.test(title)),
    ).toEqual([]);
  });

  it("lists no page in the sitemap that asks engines to skip it", () => {
    const listed = [...sitemap.matchAll(/urlXml\("([^"]+)"/g)].map(([, path]) => path);
    const hidden = pages
      .filter(({ source }) => source.includes("noindex: true"))
      .map(({ file }) => `/${file.replace(/\.tsx$/, "").replaceAll(".", "/")}`);
    expect(listed).toContain("/");
    expect(hidden).toContain("/settings");
    expect(listed.filter((path) => hidden.includes(path))).toEqual([]);
  });
});
