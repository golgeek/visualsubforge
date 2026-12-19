"""Compare whole lines and sums of isolated character widths with Win32 GDI.

Run on Windows with Python 3. No fonts or pack tables are read from disk by
this script. The display DC uses installed fonts. This does not run VSS.
"""
import ctypes as c
from ctypes import wintypes as w
import json
from pathlib import Path
import platform
import sys


ROOT = Path(__file__).resolve().parents[1] / "tests/fixtures/plugins/vss-reference"
gdi = c.WinDLL("gdi32")


def bind(name, result, *args):
    function = getattr(gdi, name)
    function.argtypes = args
    function.restype = result
    return function


create_dc = bind("CreateDCW", w.HDC, w.LPCWSTR, w.LPCWSTR, w.LPCWSTR, c.c_void_p)
caps = bind("GetDeviceCaps", c.c_int, w.HDC, c.c_int)
create_font = bind("CreateFontW", w.HFONT, *([c.c_int] * 5), *([w.DWORD] * 8), w.LPCWSTR)
select = bind("SelectObject", w.HANDLE, w.HDC, w.HANDLE)
face = bind("GetTextFaceW", c.c_int, w.HDC, c.c_int, w.LPWSTR)
extent = bind("GetTextExtentPoint32W", w.BOOL, w.HDC, w.LPCWSTR, c.c_int, c.POINTER(w.SIZE))
glyphs = bind("GetGlyphIndicesW", w.DWORD, w.HDC, w.LPCWSTR, c.c_int,
              c.POINTER(w.WORD), w.DWORD)
delete_font = bind("DeleteObject", w.BOOL, w.HANDLE)
delete_dc = bind("DeleteDC", w.BOOL, w.HDC)


def require(result, operation):
    if not result:
        raise RuntimeError(f"GDI {operation} failed")
    return result


def fixture():
    rows = {}
    for block in (ROOT / "width.srt").read_text(encoding="utf-8").strip().split("\n\n"):
        cue, _, *lines = block.splitlines()
        # Only these two tags occur in this fixture.
        rows[cue] = [line.replace("<i>", "").replace("</i>", "") for line in lines]
    return rows


def characters(rows):
    # Printable Latin-1 including NBSP and soft hyphen, French punctuation
    # and additional Windows Latin, Cyrillic and Greek characters. The
    # fixture supplies the Japanese sample. Keep the output in Unicode order.
    chars = set("".join(line for lines in rows.values() for line in lines))
    # CJK punctuation, hiragana and katakana. GDI can use linked fonts.
    chars.update(chr(i) for i in range(0x3000, 0x3100))
    chars.update("‐‑‒–—‘’“”…\u202f")
    chars.update(bytes(range(32, 127)).decode("ascii"))
    chars.update(bytes(range(160, 256)).decode("latin-1"))
    for codepage in ("cp1250", "cp1251", "cp1252", "cp1253", "cp1254", "cp1255", "cp1256", "cp1257", "cp1258"):
        chars.update(bytes(range(128, 256)).decode(codepage, errors="ignore"))
    return "".join(sorted(chars))


def pixels(dc, text):
    size = w.SIZE()
    units = len(text.encode("utf-16-le")) // 2
    require(extent(dc, text, units, c.byref(size)), "GetTextExtentPoint32")
    return size.cx


def missing_glyphs(dc, chars):
    # The selected face need not contain the glyph actually drawn by GDI.
    # GetGlyphIndicesW maps one UTF-16 code unit per slot for our BMP sample.
    if any(ord(char) > 0xffff for char in chars):
        raise ValueError("This font coverage probe requires BMP characters")
    indices = (w.WORD * len(chars))()
    if glyphs(dc, chars, len(chars), indices, 1) != len(chars):  # GGI_MARK_NONEXISTING_GLYPHS
        raise RuntimeError("GDI GetGlyphIndices failed")
    return "".join(char for char, index in zip(chars, indices) if index == 0xffff)


def measure(dc, family, dpi, rows):
    # Same requested height, weight and zero-valued flags as the Pascal LOGFONT.
    height = -((18 * dpi + 36) // 72)
    font = require(create_font(height, 0, 0, 0, 700, *([0] * 8), family), "CreateFont")
    try:
        previous = require(select(dc, font), "SelectObject")
        try:
            actual = c.create_unicode_buffer(64)
            require(face(dc, len(actual), actual), "GetTextFace")
            chars = characters(rows)
            advances = {char: pixels(dc, char) for char in chars}
            whole = {}
            sums = {}
            for cue, lines in rows.items():
                whole[cue] = [pixels(dc, line) for line in lines]
                sums[cue] = [sum(advances[char] for char in line) for line in lines]
            return {
                "face": actual.value,
                "missingInFace": missing_glyphs(dc, chars),
                "rawPixels": whole,
                "sumPixels": sums,
                "sumsMatch": whole == sums,
                "advances": advances,
            }
        finally:
            select(dc, previous)
    finally:
        delete_font(font)


def capture(dc, dpi):
    rows = fixture()
    arial = measure(dc, "Arial", dpi, rows)
    absent = measure(dc, "VSF Absent Font", dpi, rows)
    # Avoid duplicating several hundred identical observations in CI logs.
    if absent["advances"] == arial["advances"]:
        del absent["advances"]
        absent["sameAdvancesAs"] = "Arial"
    return {
        "dpi": dpi,
        "pointSize": 18,
        "weight": 700,
        "sameRawPixels": arial["rawPixels"] == absent["rawPixels"],
        "Arial": arial,
        "VSF Absent Font": absent,
    }


def profile(report):
    """Fixed, bounded 96 DPI advances, grouped by pixel count for the helper."""
    if (report["dpi"], report["Arial"]["face"], report["weight"], report["pointSize"]) != (96, "Arial", 700, 18):
        raise ValueError("Expected 18 pt Arial Bold at 96 DPI")
    widths = {}
    for c, width in report["Arial"]["advances"].items():
        # Han use a full em by default, independent of the fixture vocabulary.
        if not (0x4e00 <= ord(c) <= 0x9fff):
            widths[width] = widths.get(width, "") + c
    return json.dumps(widths, indent=2, sort_keys=True)


if __name__ == "__main__":
    display = require(create_dc("DISPLAY", None, None, None), "CreateDC")
    try:
        dpi = require(caps(display, 90), "LOGPIXELSY")
        report = {"windows": platform.version(), **capture(display, dpi)}
        if dpi != 96:
            # Request the 96-DPI character height on this same device.
            report["at96DpiHeight"] = capture(display, 96)
        if sys.argv[1:] == ["--profile"]:
            print(profile(report))
        else:
            print(json.dumps(report, separators=(",", ":")))
    finally:
        delete_dc(display)
