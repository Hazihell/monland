#!/usr/bin/env python3
# src/fonts/Chips.woff2: 64 blank glyphs, 1 to 64 quarters of an em wide, for each of a draft's 1000 chips (lib/chip.ts)
from pathlib import Path
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib.tables._g_l_y_f import Glyph

FIRST, IDS, WIDTHS, EM = 0x100000, 1000, 64, 1000
glyphs = [f"w{n}" for n in range(1, WIDTHS + 1)]

font = FontBuilder(EM, isTTF=True)
font.setupGlyphOrder([".notdef", *glyphs])
font.setupCharacterMap({FIRST + i * WIDTHS + n: glyph for i in range(IDS) for n, glyph in enumerate(glyphs)})
# browsers refuse a font that draws nothing at all
dot = TTGlyphPen(None)
dot.moveTo((0, 0))
dot.lineTo((0, 10))
dot.lineTo((10, 10))
dot.closePath()
font.setupGlyf({".notdef": dot.glyph(), **{glyph: Glyph() for glyph in glyphs}})
font.setupHorizontalMetrics({".notdef": (0, 0), **{glyph: ((n + 1) * EM // 4, 0) for n, glyph in enumerate(glyphs)}})
font.setupHorizontalHeader(ascent=800, descent=-200)
font.setupNameTable({"familyName": "Chips", "styleName": "Regular"})
font.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
font.setupPost(keepGlyphNames=False)
font.font.flavor = "woff2"
font.save(Path(__file__).parent / "src/fonts/Chips.woff2")
