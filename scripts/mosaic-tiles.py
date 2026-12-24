"""Draws public/stream/stones.webp: the grout and shade laid over a map in 16 px squares (lib/stream/jordan.ts)."""
import random
from PIL import Image, ImageDraw

N, C, Z = 32, 16, 4  # stones a side, px a stone, drawn this much larger
random.seed(1963)
W = N * C * Z
corner = [[(random.uniform(-1.3, 1.3), random.uniform(-1.3, 1.3)) for _ in range(N)] for _ in range(N)]
im = Image.new("RGBA", (W, W), (28, 25, 23, 235))
d = ImageDraw.Draw(im)
at = lambda i, j: ((i * C + corner[j % N][i % N][0]) * Z, (j * C + corner[j % N][i % N][1]) * Z)
for j in range(-1, N + 1):
    for i in range(-1, N + 1):
        r = random.Random((i % N) * 101 + (j % N))
        v = r.random()
        shade = (0, 0, 0, int(v * 62)) if v < 0.6 else (255, 244, 220, int((v - 0.6) * 130)) if v < 0.93 else (120, 60, 30, 70)
        g = r.uniform(0.7, 1.15) * Z
        a, b, c, e = at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)
        d.polygon([(a[0] + g, a[1] + g), (b[0] - g, b[1] + g), (c[0] - g, c[1] - g), (e[0] + g, e[1] - g)], fill=shade)
im.resize((N * C, N * C), Image.LANCZOS).save("public/stream/stones.webp", quality=60, alpha_quality=45, method=6)
