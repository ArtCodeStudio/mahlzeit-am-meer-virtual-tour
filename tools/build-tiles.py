#!/usr/bin/env python3
"""Re-tile the krpano cube faces into a pyramid Marzipano can load.

krpano stores each face at 512, 956 and 1910 px with 512 px tiles, so the
last row and column of tiles are partial (444 / 374 px). Marzipano's
CubeGeometry gives every tile the same share of the face and requires each
level to be a multiple of the one below, so neither the krpano tiles nor
stitched 956/1910 faces work. This stitches the 1910 px face, scales it to
2048 px and cuts levels of 512, 1024 and 2048 px into 512 px tiles:
panos/<scene>.mz/l<N>/<face>/<row>/l<N>_<face>_<row>_<col>.jpg (1-based).

Run from the repo root: python3 -I tools/build-tiles.py
"""
import os
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FACES = "fblrud"
SRC_SIZE, SRC_TILE, SRC_GRID = 1910, 512, 4
LEVELS = {1: 512, 2: 1024, 3: 2048}
TILE = 512


def stitch(scene, face):
    img = Image.new("RGB", (SRC_SIZE, SRC_SIZE))
    for row in range(1, SRC_GRID + 1):
        for col in range(1, SRC_GRID + 1):
            path = os.path.join(ROOT, "panos", f"{scene}.tiles", face, "l3", str(row),
                                f"l3_{face}_{row}_{col}.jpg")
            img.paste(Image.open(path).convert("RGB"), ((col - 1) * SRC_TILE, (row - 1) * SRC_TILE))
    return img


def main():
    scenes = sorted(d[:-len(".tiles")] for d in os.listdir(os.path.join(ROOT, "panos"))
                    if d.endswith(".tiles"))
    written = 0
    for scene in scenes:
        for face in FACES:
            full = stitch(scene, face)
            for level, size in LEVELS.items():
                img = full.resize((size, size), Image.Resampling.LANCZOS)
                grid = size // TILE
                for row in range(1, grid + 1):
                    out_dir = os.path.join(ROOT, "panos", f"{scene}.mz", f"l{level}", face, str(row))
                    os.makedirs(out_dir, exist_ok=True)
                    for col in range(1, grid + 1):
                        box = ((col - 1) * TILE, (row - 1) * TILE, col * TILE, row * TILE)
                        img.crop(box).save(os.path.join(out_dir, f"l{level}_{face}_{row}_{col}.jpg"),
                                           "JPEG", quality=85, optimize=True, progressive=True)
                        written += 1
    print(f"scenes={len(scenes)} tiles={written}")


if __name__ == "__main__":
    sys.exit(main())
