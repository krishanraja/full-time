#!/usr/bin/env python3
"""Write src/lib/pundit/card-glyphs.json: letter outlines for the per-show share image.

The share image (src/lib/pundit/share-card.server.ts) is drawn by sharp, whose
SVG renderer cannot load a web font. So the letters are drawn as outlines, and
this script cuts them once from the two families the site already ships:

  serif700  Ancizar Serif at weight 700     the AI Pundit's name and the title
  sans500   Schibsted Grotesk at weight 500  the portable line and the date
  sans700   Schibsted Grotesk at weight 700  "Full Time"

Both are SIL OFL 1.1 (public/licenses/). The outlines come from the installed
@fontsource-variable packages, so run `pnpm install --frozen-lockfile` first.

Character set: Basic Latin, Latin-1 and Latin Extended-A (U+0020 to U+017F)
plus the typographic marks in EXTRA. A character outside the set has no
outline; the card draws a visible box for it, never a silent gap.

Each face keeps, per character, its advance width and its outline as an SVG
path in font units (y up), and the kerning of every pair of characters that
come from the same font file, stored by class. A browser kerns the same way:
the Latin and the Latin Extended files are separate fonts to it.

Run from the repository root, then commit the JSON:

    python3 scripts/generate-card-glyphs.py

Needs fontTools with brotli (pip install "fonttools[woff]"). Rerun it only
when a font package version changes; the output is deterministic.
"""

import json
import sys
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "lib" / "pundit" / "card-glyphs.json"
PACKAGES = ROOT / "node_modules" / "@fontsource-variable"

FACES = [
    ("serif700", "ancizar-serif", 700),
    ("sans500", "schibsted-grotesk", 500),
    ("sans700", "schibsted-grotesk", 700),
]
SUBSETS = ["latin", "latin-ext"]

# Dashes, quotation marks, bullet, ellipsis, euro and the minus sign.
EXTRA = [0x2013, 0x2014, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E, 0x2022, 0x2026, 0x20AC, 0x2212]
CODEPOINTS = [cp for cp in range(0x20, 0x180) if cp not in range(0x7F, 0xA1)] + [0xA0] + EXTRA


def package_version(family):
    return json.loads((PACKAGES / family / "package.json").read_text())["version"]


def load(family, subset, weight):
    path = PACKAGES / family / "files" / f"{family}-{subset}-wght-normal.woff2"
    return instantiateVariableFont(TTFont(path), {"wght": weight})


def pair_lookups(font):
    """The pair-positioning subtables of the 'kern' feature, grouped by lookup."""
    if "GPOS" not in font:
        return []
    table = font["GPOS"].table
    wanted = []
    for record in table.FeatureList.FeatureRecord:
        if record.FeatureTag == "kern":
            for index in record.Feature.LookupListIndex:
                if index not in wanted:
                    wanted.append(index)
    lookups = []
    for index in sorted(wanted):
        subtables = []
        for subtable in table.LookupList.Lookup[index].SubTable:
            if subtable.LookupType == 9:
                subtable = subtable.ExtSubTable
            if subtable.LookupType == 2:
                subtables.append(subtable)
        if subtables:
            lookups.append(subtables)
    return lookups


def x_advance(value):
    return getattr(value, "XAdvance", 0) or 0 if value is not None else 0


def kern(lookups, first, second):
    """Kerning between two glyph names, as OpenType applies it: in each lookup
    the first subtable that covers the first glyph and knows the pair wins."""
    total = 0
    for subtables in lookups:
        for subtable in subtables:
            coverage = subtable.Coverage.glyphs
            if first not in coverage:
                continue
            if subtable.Format == 1:
                pairs = subtable.PairSet[coverage.index(first)].PairValueRecord
                match = next((p for p in pairs if p.SecondGlyph == second), None)
                if match is None:
                    continue
                total += x_advance(match.Value1)
                break
            class1 = subtable.ClassDef1.classDefs.get(first, 0)
            class2 = subtable.ClassDef2.classDefs.get(second, 0)
            total += x_advance(subtable.Class1Record[class1].Class2Record[class2].Value1)
            break
    return total


def face(family, weight):
    fonts = [load(family, subset, weight) for subset in SUBSETS]
    units = {font["head"].unitsPerEm for font in fonts}
    if len(units) != 1:
        sys.exit(f"{family}: the font files disagree on units per em")
    chars, advances, paths, home = [], [], [], []
    for cp in CODEPOINTS:
        for index, font in enumerate(fonts):
            name = font.getBestCmap().get(cp)
            if name is None:
                continue
            glyphs = font.getGlyphSet()
            pen = SVGPathPen(glyphs, ntos=lambda n: str(round(n)))
            glyphs[name].draw(pen)
            chars.append(chr(cp))
            advances.append(round(glyphs[name].width))
            paths.append(pen.getCommands())
            home.append((index, name))
            break
    # Kerning, stored by class: characters that kern alike as the first of a
    # pair share a row, and those that kern alike as the second share a column.
    # Class 0 is "no kerning", and a pair from two font files falls there.
    size = len(chars)
    grid = [[0] * size for _ in range(size)]
    for index, font in enumerate(fonts):
        lookups = pair_lookups(font)
        members = [i for i, (where, _) in enumerate(home) if where == index]
        for a in members:
            for b in members:
                grid[a][b] = kern(lookups, home[a][1], home[b][1])

    def classes(vectors):
        ids, seen = [], {tuple([0] * size): 0}
        for vector in vectors:
            ids.append(seen.setdefault(tuple(vector), len(seen)))
        return ids, len(seen)

    left, rows = classes(grid)
    right, columns = classes([[grid[a][b] for a in range(size)] for b in range(size)])
    table = [[0] * columns for _ in range(rows)]
    for a in range(size):
        for b in range(size):
            table[left[a]][right[b]] = grid[a][b]
    missing = [f"U+{cp:04X}" for cp in CODEPOINTS if chr(cp) not in chars]
    return {
        "unitsPerEm": units.pop(),
        "chars": "".join(chars),
        "advances": advances,
        "paths": paths,
        "kernLeft": left,
        "kernRight": right,
        "kernTable": table,
    }, missing


def main():
    data = {
        "note": "Generated by scripts/generate-card-glyphs.py. Do not edit by hand.",
        "sources": {
            family: f"@fontsource-variable/{family}@{package_version(family)}, SIL OFL 1.1"
            for family in sorted({family for _, family, _ in FACES})
        },
        "faces": {},
    }
    for key, family, weight in FACES:
        data["faces"][key], missing = face(family, weight)
        built = data["faces"][key]
        print(
            f"{key}: {len(built['chars'])} characters, kerning {len(built['kernTable'])} by {len(built['kernTable'][0])} classes"
            + (f", no outline for {' '.join(missing)}" if missing else "")
        )
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}, {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    main()
