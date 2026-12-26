"""Makes public/stream/lights.webp from NASA's picture of the Earth at night, for the lit tiles on Wizz Air's map (lib/stream/lights.ts).

  python3 scripts/city-lights.py City_Lights_2012_-_Flat_map_crop.jpg

The picture: NASA Earth Observatory, Suomi NPP, April to October 2012, public domain
(https://commons.wikimedia.org/wiki/File:City_Lights_2012_-_Flat_map_crop.jpg, 11358 x 6075). It has 33.75 px to a degree, the
Pole to the Pole, and is cut in the west: it starts at 156.5 W (Hawaii isn't on it). Checked against thirty cities: within 0.2 degrees.

lights.webp is 0.1 degrees to a pixel, 180 W to 180 E and 75 N to 60 S. A pixel is the share of its ground that is lit, 0 to 255.
"""
import sys
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
PX, WEST = 33.75, 5282
# the ground is dark blue, only the lights have red in them
red = np.asarray(Image.open(sys.argv[1]).convert("RGB").split()[0])
assert red.shape == (6075, 11358), red.shape
lit = (red >= 90).astype(np.float64)
# whole sums, so that a pixel of ours counts the exact part of each of theirs
total = np.pad(lit.cumsum(0).cumsum(1), ((1, 0), (1, 0)))


def at(y, x):
    y, x = np.clip(y, 0, 6075), np.clip(x, 0, 11358)
    y0, x0 = np.minimum(y.astype(int), 6074), np.minimum(x.astype(int), 11357)
    fy, fx = (y - y0)[:, None], (x - x0)[None]
    t = lambda a, b: total[np.ix_(y0 + a, x0 + b)]
    return (t(0, 0) * (1 - fx) + t(0, 1) * fx) * (1 - fy) + (t(1, 0) * (1 - fx) + t(1, 1) * fx) * fy


y = (90 - np.linspace(75, -60, 1351)) * PX
x = np.linspace(-180, 180, 3601) * PX + WEST
s = at(y, x)
share = (s[1:, 1:] - s[:-1, 1:] - s[1:, :-1] + s[:-1, :-1]) / (PX / 10) ** 2
Image.fromarray(np.clip(share * 255 + 0.5, 0, 255).astype(np.uint8)).save("public/stream/lights.webp", lossless=True, method=6)
