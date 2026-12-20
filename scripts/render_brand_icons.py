#!/usr/bin/env python3
# /// script
# dependencies = ["pillow>=12.1.0", "resvg-py==0.5.0"]
# ///
"""Regenerate every raster brand icon from the supplied VoiceCheapStudio emblem.

Run after changing the mark: uv run --offline scripts/render_brand_icons.py
resvg rasterizes the SVG on any OS; the macOS ICNS needs iconutil, so it is
rebuilt only on macOS.
"""
import hashlib
import io
import pathlib
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

import resvg_py
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE = ROOT / "electron/public/favicon.svg"
ICONS = ROOT / "electron/build/icons"
ICO_SIZES = [16, 24, 32, 48, 64, 256]
EMBLEM = SOURCE.parent / "brand/emblem-light.svg"


def write_tiles():
    root = ET.parse(EMBLEM).getroot()
    paths = [path.attrib["d"] for path in root.findall(".//{*}path")]
    digest = hashlib.sha256("\n".join(paths).encode()).hexdigest()
    if (root.get("viewBox") != "0 0 830 478.04" or len(paths) != 2 or
            digest != "05dc3bd4e8b87f3f1e5e61f343b33ca7062d6ae61cc840e6f68080f467a70057"):
        raise ValueError("Expected the two original VoiceCheapStudio emblem paths")

    # Centre the original curves with just over 1/4 of their height clear on each side.
    artwork = "\n".join(f'    <path d="{d}"/>' for d in paths)
    tile = f'''<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  <title>VoiceCheapStudio</title>
  <rect x="1" y="1" width="126" height="126" rx="28" fill="#09090b"/>
  <g transform="translate(15.445 36.03466) scale(.117)" fill="#f7f7f7">
{artwork}
  </g>
'''
    dot = '  <circle cx="102" cy="104" r="10" fill="#ef4444" stroke="#f7f7f7" stroke-width="3"/>\n'
    SOURCE.write_text(tile + "</svg>\n", encoding="utf-8")
    (ICONS / "trayTemplate.svg").write_text(tile + "</svg>\n", encoding="utf-8")
    (ICONS / "trayRecordingTemplate.svg").write_text(tile + dot + "</svg>\n", encoding="utf-8")


def rasterize(svg):
    png = resvg_py.svg_to_bytes(svg_string=svg.read_text(encoding="utf-8"), width=1024, height=1024)
    return Image.open(io.BytesIO(bytes(png))).convert("RGBA")


def scaled(master, size):
    return master.resize((size, size), Image.LANCZOS)


def macos_master(master):
    # Apple's icon grid: the tile spans the centred 824 px of a 1024 px canvas,
    # so the icon matches other apps in the Dock, Launchpad and Finder (#2744).
    # The logo carries its own margin, so fit its visible tile, not the canvas.
    tile = master.crop(master.getchannel("A").point(lambda a: 255 if a > 20 else 0).getbbox())
    canvas = Image.new("RGBA", master.size, (0, 0, 0, 0))
    body = round(master.width * 824 / 1024)
    tile = tile.resize((body, body), Image.LANCZOS)
    offset = (master.width - body) // 2
    canvas.paste(tile, (offset, offset))
    return canvas


def icns(master, work, target):
    iconset = work / "icon.iconset"
    iconset.mkdir()
    for size in (16, 32, 128, 256, 512):
        scaled(master, size).save(iconset / f"icon_{size}x{size}.png")
        scaled(master, size * 2).save(iconset / f"icon_{size}x{size}@2x.png")
    subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(target)], check=True)


def main():
    write_tiles()
    master = rasterize(SOURCE)
    scaled(master, 512).save(ICONS / "icon.png")
    scaled(master, 32).save(ICONS / "32x32.png")
    mac = macos_master(master)
    mac.save(ICONS / "icon-macos.png")
    scaled(rasterize(ICONS / "trayRecordingTemplate.svg"), 32).save(ICONS / "tray-recording.png")
    for template in ("trayTemplate", "trayRecordingTemplate"):
        scaled(rasterize(ICONS / f"{template}.svg"), 40).save(ICONS / f"{template}.png")
    master.save(ICONS / "icon.ico", sizes=[(size, size) for size in ICO_SIZES])
    if sys.platform == "darwin" and shutil.which("iconutil"):
        with tempfile.TemporaryDirectory() as tmp:
            icns(mac, pathlib.Path(tmp), ICONS / "icon.icns")
    else:
        print("Skipped icon.icns: rebuild it on macOS (iconutil)")


if __name__ == "__main__":
    main()
