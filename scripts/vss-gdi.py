"""Measure the width fixture with Win32 GDI. This does not run VisualSubSync."""
import ctypes as c
from ctypes import wintypes as w
import json
from pathlib import Path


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
delete_font = bind("DeleteObject", w.BOOL, w.HANDLE)
delete_dc = bind("DeleteDC", w.BOOL, w.HDC)


def require(result, operation):
    if not result:
        raise RuntimeError(f"GDI {operation} failed")
    return result


def measure(dc, family, dpi):
    # Same requested height, weight and zero-valued flags as the Pascal LOGFONT.
    height = -((18 * dpi + 36) // 72)
    font = require(create_font(height, 0, 0, 0, 700, *([0] * 8), family), "CreateFont")
    try:
        previous = require(select(dc, font), "SelectObject")
        try:
            actual = c.create_unicode_buffer(64)
            require(face(dc, len(actual), actual), "GetTextFace")
            rows = {}
            for block in (ROOT / "width.srt").read_text(encoding="utf-8").strip().split("\n\n"):
                cue, _, *lines = block.splitlines()
                widths = []
                for line in lines:
                    # Only these two tags occur in this fixture.
                    text = line.replace("<i>", "").replace("</i>", "")
                    size = w.SIZE()
                    units = len(text.encode("utf-16-le")) // 2
                    require(extent(dc, text, units, c.byref(size)), "GetTextExtentPoint32")
                    widths.append(size.cx)
                rows[cue] = widths
            return {"face": actual.value, "rawPixels": rows}
        finally:
            select(dc, previous)
    finally:
        delete_font(font)


if __name__ == "__main__":
    display = require(create_dc("DISPLAY", None, None, None), "CreateDC")
    try:
        dpi = require(caps(display, 90), "LOGPIXELSY")
        print(json.dumps({"dpi": dpi, **{name: measure(display, name, dpi)
                                         for name in ("Arial", "VSF Absent Font")}}))
    finally:
        delete_dc(display)
