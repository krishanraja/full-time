import { describe, expect, it, vi } from "vitest";

// Stand in for the live server, which has no fonts installed. This must be set
// before the image library loads.
vi.hoisted(async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const folder = mkdtempSync(join(tmpdir(), "ft-no-fonts-"));
  const file = join(folder, "fonts.conf");
  writeFileSync(
    file,
    `<?xml version="1.0"?><fontconfig><dir>${folder}</dir><cachedir>${folder}</cachedir></fontconfig>`,
  );
  process.env.FONTCONFIG_FILE = file;
});

import sharp from "sharp";
import { renderPunditShareCard } from "./share-card.server";

const card = (title: string, portableLine = "One line.") =>
  renderPunditShareCard({ punditId: "zen", title, portableLine, coverageDate: "2026-08-08" });

describe("pundit share cards", () => {
  it("prints letters, not empty boxes, on a server with no fonts", async () => {
    // This must run first: a loaded font stays loaded for the whole process.
    // Without a font every letter is the same box, so these would be identical.
    const boxes = (text: string) =>
      sharp(
        Buffer.from(
          `<svg width="300" height="80"><text y="60" font-size="60" font-family="Nowhere">${text}</text></svg>`,
        ),
      )
        .png()
        .toBuffer();
    expect(await boxes("HIH")).toEqual(await boxes("OXO"));
    expect(Buffer.from(await card("HIH"))).not.toEqual(Buffer.from(await card("OXO")));
    // Names with letters outside plain English need their own shapes too.
    expect(Buffer.from(await card("Šešo"))).not.toEqual(Buffer.from(await card("Ødeő")));
  });

  it("renders a valid 1200 by 630 PNG and escapes source text", async () => {
    const metadata = await sharp(
      await card(
        "A measured <verdict>",
        "The score is a receipt, not an explanation & not a shortcut.",
      ),
    ).metadata();
    expect(metadata.format).toBe("png");
    expect(metadata.width).toBe(1200);
    expect(metadata.height).toBe(630);
  });
});
