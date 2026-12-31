"""Draws the materials of six liveries into public/stream (lib/stream/finnair.ts, sas.ts, easyjet.ts, british.ts, wizz.ts, transavia.ts). All drawn here, from nothing.

  rug.webp, wool.webp    Finnair: a ryijy, the Finnish knotted rug; wool.webp is only its shade, to lay over a map
  grain.webp             SAS: a mask, the grain a plank leaves in a print
  hat.webp, plait.webp   easyJet: Luton's straw plait, sewn in a coil as a hat, and in rows to lay over a map
  flag.webp, hoist.webp  British Airways: a Union Flag sewn from its 31 pieces, and the canvas and rope it hangs from
  bunting.webp, canvas.webp   the shade of flag cloth with the seam of one breadth, and of the canvas, to lay over any colour
  roof-w6|w4|w9.webp, shine.webp   Wizz Air: a roof of glazed tiles, one pattern for each of its codes, and where the glaze shines
  cut.webp               Transavia: a coast of green and white paper, sheet on sheet, each with its shadow
"""
import math, random, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = "public/stream/"
rnd = random.Random(1995)
mix = lambda a, b, t: tuple(a[i] + (b[i] - a[i]) * t for i in range(3))
tone = lambda c, k: tuple(max(0, min(255, int(v * k))) for v in c)


def noise(w, h, cx, cy, seed, tile=False):
    """Smooth noise 0..1, cx by cy cells."""
    g = np.random.default_rng(seed).random((cy + (0 if tile else 1), cx + (0 if tile else 1)))
    x, y = np.arange(w) * cx / w, np.arange(h) * cy / h
    x0, y0 = x.astype(int), y.astype(int)
    fx, fy = x - x0, y - y0
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    x1, y1 = (x0 + 1) % g.shape[1], (y0 + 1) % g.shape[0]
    a = g[np.ix_(y0, x0)] * (1 - fx) + g[np.ix_(y0, x1)] * fx
    b = g[np.ix_(y1, x0)] * (1 - fx) + g[np.ix_(y1, x1)] * fx
    return a * (1 - fy[:, None]) + b * fy[:, None]


# ---------- ryijy: each knot is a tuft of a few yarns of different wool, hanging over the row below ----------
def tuft(d, x, y, kx, ky, Z, r, inks):
    n = 7
    for k in range(n):
        t = (k + 0.5) / n
        x0 = x + (0.12 + 0.76 * t) * kx
        x1 = x + (t * 1.16 - 0.08) * kx + r.uniform(-0.2, 0.2) * kx
        y1 = y + ky * r.uniform(1.55, 2.05)
        xm = (x0 + x1) / 2 + r.uniform(-0.1, 0.1) * kx
        c = inks(r)
        w = kx * Z / n
        pts = [(x0 * Z, y * Z), (xm * Z, (y + y1) / 2 * Z), (x1 * Z, y1 * Z)]
        d.line(pts, fill=tone(c[:3], 0.58) + c[3:], width=int(w * 1.75), joint="curve")
        d.line([(a - w * 0.18, b) for a, b in pts], fill=tone(c[:3], r.uniform(0.86, 1.1)) + c[3:], width=max(1, int(w * 1.05)), joint="curve")


def rug():
    """A birch grove at night: the trunks run with the knots, the ground melts from one blue to the next."""
    W, H, kx, ky, Z = 1000, 900, 10, 10, 3
    nx, ny = W // kx, H // ky
    im = Image.new("RGB", (W * Z, H * Z), (9, 3, 40))
    d = ImageDraw.Draw(im)
    n1, n2 = noise(nx, ny, 10, 8, 4), noise(nx, ny, 30, 4, 8)
    white, ice, ink = (240, 242, 240), (168, 194, 232), (10, 4, 48)
    # x, half width, lean, how far away (0 = near)
    trees = [(3, 1.5, 0.01, 2), (21, 1.2, -0.02, 2), (34, 1.4, 0.015, 2), (47, 1.1, 0, 2), (66, 1.3, -0.01, 2), (79, 1.2, 0.02, 2), (96, 1.4, 0, 2),
             (14, 2.4, -0.015, 1), (41, 2.2, 0.02, 1), (60, 2.5, -0.02, 1), (90, 2.3, 0.015, 1),
             (27, 4.4, 0.02, 0), (74, 5.0, -0.025, 0), (7, 3.4, 0.03, 0)]
    marks = {}
    for k, (tx, hw, lean, far) in enumerate(trees):
        r, j, m = random.Random(k * 31 + 5), (k * 5) % 9, []
        while j < ny:
            side = r.choice((-1, 1))
            m.append((j, side, r.uniform(0.7, 1.5) * hw, r.choice((1, 1, 2, 3) if far == 0 else (1, 1, 2))))
            j += r.randint(4, 12) if far == 0 else r.randint(6, 15)
        marks[k] = m
    def ink_at(i, j):
        t = j / ny
        # the dusk between the trunks: light low down, dark overhead, and snow
        base = mix((14, 4, 74), (40, 92, 196), max(0, min(1, (t - 0.12) * 1.15 + (n1[j, i] - 0.5) * 0.7)))
        snow = 76 + 3.2 * math.sin(i * 0.09 + 1) + 1.4 * math.sin(i * 0.23)
        if j > snow:
            base = mix((206, 220, 242), (132, 164, 224), min(1, (j - snow) / 13 + (n2[j, i] - 0.5) * 0.9))
        for k, (tx, hw, lean, far) in enumerate(trees):
            foot = snow + (9, 4, 0.5)[far]
            c = tx + lean * (ny - j) + 0.5 * math.sin(j * 0.07 + k)
            q = (i + 0.5 - c) / hw
            if far == 0 and foot < j < foot + 5 and -0.2 < (i - c) / hw < 2.6 - (j - foot) * 0.1: base = mix(base, (70, 104, 200), 0.6)
            if abs(q) > 1 or j > foot + (1 - q * q) * 1.5: continue
            col = {0: mix(white, ice, max(0, q) * 0.95), 1: mix((176, 198, 236), (104, 138, 212), max(0, q)), 2: (72, 106, 200)}[far]
            col = mix(col, ice, n2[j, i] * 0.25)
            for mj, side, ml, mh in marks[k]:
                if mj <= j < mj + mh and (q * side) > 1 - ml / hw * (1 - (j - mj) * 0.22): col = ink if far == 0 else mix(col, ink, 0.72 if far == 1 else 0.4)
            base = col
        return base
    grid = [[ink_at(i, j) for i in range(nx)] for j in range(ny)]
    for j in range(ny):
        for i in range(nx):
            r = random.Random(i * 977 + j)
            c = grid[j][i]
            # yarns of a tuft: mostly its own colour, a few borrowed from the knots around it
            def inks(r, c=c, i=i, j=j):
                q = grid[max(0, min(ny - 1, j + r.randint(-1, 1)))][max(0, min(nx - 1, i + r.randint(-1, 1)))] if r.random() < 0.22 else c
                return tone(q, r.uniform(0.82, 1.18))
            tuft(d, i * kx + r.uniform(-0.8, 0.8), j * ky, kx, ky, Z, r, inks)
    im.resize((W, H), Image.LANCZOS).save(OUT + "rug.webp", quality=80, method=6)


def wool():
    k, Z, N = 12, 4, 32
    S = N * k
    im = Image.new("RGBA", (S * Z, (S + 3 * k) * Z), (0, 0, 0, 0))
    big = Image.new("L", (S * Z, (S + 3 * k) * Z), 60)
    d = ImageDraw.Draw(big)
    for j in range(-2, N + 3):
        for i in range(-1, N + 1):
            r = random.Random((i % N) * 977 + (j % N))
            tone_ = r.uniform(0.82, 1.12)
            tuft(d_L(d), i * k + r.uniform(-0.9, 0.9), j * k, k, k, Z, r, lambda r: (int(150 * tone_ * r.uniform(0.84, 1.18)),) * 3)
    g = np.asarray(big.resize((S, S + 3 * k), Image.LANCZOS)).astype(float)[k : k + S]
    v = (g - 140) / 140
    out = np.zeros((S, S, 4), np.uint8)
    out[..., :3] = np.where(v[..., None] > 0, (255, 250, 240), (4, 0, 34))
    out[..., 3] = np.clip(np.where(v > 0, v * 190, -v * 330), 0, 235)
    Image.fromarray(out).save(OUT + "wool.webp", quality=70, alpha_quality=70, method=6)


class d_L:
    """Lets tuft() draw on a grey picture."""
    def __init__(s, d): s.d = d
    def line(s, p, fill, width, joint): s.d.line(p, fill=fill[0], width=width, joint=joint)


# ---------- the grain of a plank: rings cut lengthways, two knots, and where the ink missed ----------
def grain():
    W = H = 1200
    y, x = np.mgrid[0:H, 0:W].astype(float)
    tau = 2 * math.pi
    wave = lambda k, ph, m=0: np.sin(tau * (k * x / W + m * y / H) + ph)
    v = y + 30 * wave(1, 0.6) + 12 * wave(2, 2, 1) + 5 * wave(5, 1, 1) + 26 * (noise(W, H, 5, 6, 21, True) - 0.5) + 5 * (noise(W, H, 34, 60, 22, True) - 0.5)
    for kx, ky, r, s in ((350, 310, 30, 74), (930, 850, 20, 50)):
        dx = (x - kx + W / 2) % W - W / 2
        dy = (y - ky + H / 2) % H - H / 2
        v -= s * np.tanh(dy / r) * np.exp(-((dx / (r * 5.5)) ** 2) - (dy / (r * 5)) ** 2)
    ph = v / H * 104 + 5 * np.sin(tau * v / H * 2 + 1) + 2 * np.sin(tau * v / H * 5)
    n = np.floor(ph)
    f = ph - n
    deep = np.modf(np.abs(np.sin(n % 104 * 12.9898) * 43758.5453))[0]
    ring = np.clip((f - (0.86 - deep * 0.42)) / 0.12, 0, 1) * np.clip((1 - f) / 0.07, 0, 1)
    fine = noise(W, H, 16, 600, 31, True)
    hair = noise(W, H, 50, 600, 32, True)
    blot = noise(W, H, 6, 8, 3, True) * 0.6 + noise(W, H, 30, 44, 5, True) * 0.4
    speck = noise(W, H, 400, 600, 9, True)
    worn = ring * (0.25 + 0.55 * deep) * (0.35 + 1.1 * blot) * (0.55 + 0.9 * hair)
    worn += np.clip(fine - 0.72 + (blot - 0.5) * 0.35, 0, 1) * 2.6 + np.clip(speck * 0.5 + hair * 0.5 - 0.72 + (blot - 0.5) * 0.3, 0, 1) * 2.2
    out = np.zeros((H, W, 4), np.uint8)
    out[..., 3] = (np.clip(1 - worn, 0.06, 1) * 255).astype(np.uint8)
    Image.fromarray(out).save(OUT + "grain.webp", quality=30, alpha_quality=45, method=6)


# ---------- straw plait ----------
STRAW, DYED = [(233, 196, 118), (214, 170, 88), (246, 216, 150)], [(255, 102, 0), (232, 84, 0), (255, 134, 40)]


def splint(d, a, b, w, c, r):
    """One flat straw from a to b: lit along one edge, with its fibres."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    L = math.hypot(dx, dy) or 1
    nx, ny = -dy / L * w / 2, dx / L * w / 2
    q = lambda s, e=0: [(a[0] + nx * s, a[1] + ny * s), (b[0] + nx * s, b[1] + ny * s)]
    d.polygon([*q(1.16), *reversed(q(-1.16))], fill=tone(c, 0.42))
    d.polygon([*q(0.95), *reversed(q(-0.95))], fill=tone(c, r.uniform(0.86, 1.04)))
    d.polygon([*q(-0.35), *reversed(q(-0.8))], fill=tone(c, 1.16))
    for _ in range(3):
        s = r.uniform(-0.85, 0.85)
        d.line(q(s), fill=tone(c, r.uniform(0.76, 0.9)), width=max(1, int(w * 0.05)))


def plait(d, at, n, half, r, ink, Z):
    """A plait along at(u, v) (u along in stitches, v across -1..1): splints folded at both edges, over and under."""
    for i in range(n):
        for side in (1, -1):
            for lane in (0, 1):
                v0, v1 = (side * -1.0, side * 0.02) if lane == 0 else (side * -0.02, side * 1.0)
                if (i + lane) % 2: continue
                a, b = at(i + (0 if lane == 0 else 1), v0), at(i + (1.08 if lane == 0 else 2.08), v1)
                splint(d, a, b, half * 0.62 * Z, ink(i, side, r), r)
    for i in range(n):
        for side in (1, -1):
            for lane in (0, 1):
                if (i + lane) % 2 == 0: continue
                v0, v1 = (side * -1.0, side * 0.02) if lane == 0 else (side * -0.02, side * 1.0)
                a, b = at(i + (0 if lane == 0 else 1), v0), at(i + (1.08 if lane == 0 else 2.08), v1)
                splint(d, a, b, half * 0.62 * Z, ink(i, side, r), r)


def hat():
    S, Z = 1100, 2  # the last ring stays inside the picture
    im = Image.new("RGBA", (S * Z, S * Z), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    c = S / 2
    rings, pitch = 20, 25.0
    r = random.Random(7)
    # from the brim inwards, so that each ring laps over the one outside it, as it is sewn
    for k in range(rings, -1, -1):
        R = 14 + k * pitch
        n = max(8, int(2 * math.pi * R / 13) // 2 * 2)
        dyed = k in (8, 9, 10)
        off = r.random() * 6
        def at(u, v, R=R, n=n, off=off):
            t = 2 * math.pi * (u / n) + off
            q = R + v * pitch * 0.62
            return ((c + math.cos(t) * q) * Z, (c + math.sin(t) * q) * Z)
        d.ellipse([(c - R - pitch * 0.66) * Z, (c - R - pitch * 0.66) * Z, (c + R + pitch * 0.66) * Z, (c + R + pitch * 0.66) * Z], fill=(96, 40, 8) if dyed else (112, 74, 26))
        def ink(i, side, r, dyed=dyed):
            return tone(r.choice(DYED if dyed else STRAW), r.uniform(0.94, 1.05))
        plait(d, at, n, pitch / 2, r, ink, Z)
    im = im.resize((S, S), Image.LANCZOS)
    # the light from the upper left: the crown stands up, the brim curls
    a = np.asarray(im).astype(float)
    y, x = np.mgrid[0:S, 0:S]
    dx, dy = (x - c) / c, (y - c) / c
    q = np.hypot(dx, dy)
    slope = np.where(q < 0.38, q * 0.35, 0) + np.exp(-(((q - 0.415) / 0.035) ** 2)) * 0.95 + np.clip((q - 0.9) / 0.1, 0, 1) * 0.3
    side = (dx + dy) / 1.414 / np.maximum(q, 0.02)
    k = 1 - side * slope * 0.62
    cast = np.exp(-(((np.hypot(dx - 0.05, dy - 0.05) - 0.45) / 0.05) ** 2)) * np.clip(side, 0, 1) * (q > 0.43) * 0.42
    a[..., :3] = np.clip(a[..., :3] * (k - cast)[..., None], 0, 255)
    Image.fromarray(a.astype(np.uint8)).save(OUT + "hat.webp", quality=78, alpha_quality=80, method=6)


def rows():
    """The plait's shade alone, in rows, to lay over any colour."""
    S, Z, pitch, n = 390, 3, 26, 30
    big = Image.new("RGB", (S * Z, (S + 2 * pitch) * Z), (70, 70, 70))
    d = ImageDraw.Draw(big)
    for k in range(-1, S // pitch + 3):
        r = random.Random(k % (S // pitch))
        at = lambda u, v, k=k: (u * S / n * Z, (k * pitch + pitch / 2 + v * pitch * 0.62) * Z)
        rr = [random.Random((k % (S // pitch)) * 997 + i) for i in range(n)]
        for band in (0, 1):
            for i in range(-3, n + 1):
                for side in (1, -1):
                    for lane in (0, 1):
                        if (i + lane) % 2 != band: continue
                        q = random.Random((k % (S // pitch)) * 997 + (i % n) * 7 + side + lane * 3)
                        v0, v1 = (side * -1.0, side * 0.02) if lane == 0 else (side * -0.02, side * 1.0)
                        splint(d, at(i + lane, v0), at(i + lane + 1.08, v1), pitch * 0.31 * Z, tone((168, 168, 168), q.uniform(0.86, 1.14)), q)
    g = np.asarray(big.resize((S, S + 2 * pitch), Image.LANCZOS).convert("L")).astype(float)[pitch : pitch + S]
    v = (g - 158) / 158
    out = np.zeros((S, S, 4), np.uint8)
    out[..., :3] = np.where(v[..., None] > 0, (255, 246, 214), (70, 30, 0))
    out[..., 3] = np.clip(np.where(v > 0, v * 330, -v * 250), 0, 225)
    Image.fromarray(out).save(OUT + "plait.webp", quality=70, alpha_quality=70, method=6)


# ---------- flag cloth: plain weave, thick and thin yarns; every piece keeps its own grain ----------
def weave(u, v, pitch, seed, slub=0.1):
    """Shade (about 1) of a plain weave whose threads run along u and v."""
    r = np.random.default_rng(seed)
    yu, yv = 1 + r.normal(0, slub, 4096), 1 + r.normal(0, slub, 4096)
    iu, iv = np.floor(u / pitch).astype(int), np.floor(v / pitch).astype(int)
    fu, fv = u / pitch - iu, v / pitch - iv
    over = (iu + iv) % 2 == 0
    a = np.sin(math.pi * fv) ** 0.7 * (0.72 + 0.28 * np.sin(math.pi * fu)) * yv[iv % 4096]
    b = np.sin(math.pi * fu) ** 0.7 * (0.72 + 0.28 * np.sin(math.pi * fv)) * yu[iu % 4096]
    return 0.66 + 0.5 * np.where(over, a, b * 0.93)


def seam(d, t, seed, wide=11.0):
    """A felled seam lying d px inside an edge, t px along it: (shade, thread 0..1). Two rows of stitches hold it down."""
    on = (d >= 0) & (d < wide)
    k = np.ones_like(d)
    k = np.where(on, 1.07 - 0.16 * np.clip((d - wide + 3.2) / 3.2, 0, 1), k)
    k *= 1 - 0.34 * np.exp(-np.abs(d) / 1.1)
    k *= 1 - 0.2 * np.exp(-np.clip(d - wide, 0, 99) / 2.2) * (d >= wide)
    k *= 1 - 0.3 * np.exp(-np.clip(-d, 0, 99) / 3.4) * (d < 0)
    n = np.floor(t / 8.0)
    j = np.modf(np.abs(np.sin(n * 12.9898 + seed) * 43758.5453))[0]
    f = t / 8.0 - n
    # the cloth draws in a little at every stitch
    k *= 1 + 0.05 * np.sin(2 * math.pi * f) * np.exp(-np.abs(d - wide / 2) / 9)
    thread = np.zeros_like(d)
    for row in (2.6, wide - 2.8):
        q = np.clip(1 - np.abs(d - row - (j - 0.5) * 0.7) / 1.35, 0, 1) * np.clip(np.minimum(f - 0.13, 0.87 - f) * 9, 0, 1)
        thread = np.maximum(thread, np.sqrt(q))
        k *= 1 - 0.5 * np.exp(-((d - row) ** 2) / 1.6) * np.clip(1 - np.minimum(f, 1 - f) * 9, 0, 1)
    return k, thread


def union():
    """The flag's 31 pieces, 1800 x 900: four quarters of five, eight white borders, one long red band and two short ones."""
    H, Z = 900, 2
    W = 2 * H
    y, x = (np.mgrid[0 : H * Z, 0 : W * Z].astype(np.float32) + 0.5) / Z
    BLUE, RED, WHITE = np.array((13, 42, 122.0)), np.array((203, 24, 42.0)), np.array((240, 238, 231.0))
    out = np.zeros((H * Z, W * Z, 3), np.float32)
    cx, cy, L = W / 2, H / 2, math.hypot(W, H)
    left, top = x < cx, y < cy
    # the two diagonals; `up` px above the one this quarter lies on
    down = left == top
    c, sn = W / L, H / L
    up = np.where(down, (x * sn - y * c), ((W - x) * sn - y * c))
    along = np.where(down, x * c + y * sn, (W - x) * c + y * sn)
    s = np.where(left, up, -up)  # counterchanged: the broad white is uppermost at the hoist, lowest at the fly
    dv, dh = np.abs(x - cx), np.abs(y - cy)
    big = noise(W * Z, H * Z, 7, 4, 5).astype(np.float32)
    soft = noise(W * Z, H * Z, 26, 13, 6).astype(np.float32)

    def lay(mask, ink, u, v, seed, edges):
        k = weave(u[mask] + 9000, v[mask] + 9000, 2.9, seed) * (0.955 + 0.03 * (seed * 7 % 4))
        th = np.zeros(k.shape, np.float32)
        for q, (d, t) in enumerate(edges):
            a, b = seam(d[mask], t[mask], seed + q)
            k, th = k * a, np.maximum(th, b)
        col = ink * k[:, None]
        thread = np.array((246, 243, 232.0)) if ink is not WHITE else np.array((214, 209, 196.0))
        out[mask] = col * (1 - th[:, None] * 0.92) + thread * th[:, None] * 0.92

    A, B, C = H / 10, H / 15, H / 30
    for q in range(4):
        m = (left == (q % 2 == 0)) & (top == (q < 2))
        lay(m & (s >= A), BLUE, x, y, 11 + q, [(A - s, along)])
        lay(m & (s < -A), BLUE, x, y, 21 + q, [(A + s, along)])
        lay(m & (s >= 0) & (s < A), WHITE, along, s, 31 + q, [(A - s, along), (-s, along)])
        lay(m & (s < 0) & (s >= -B), RED, along, s, 41 + q, [(-s, along), (s + B, along + 3)])
        lay(m & (s < -B) & (s >= -A), WHITE, along, s, 51 + q, [(s + A, along), (s + B, along)])
    R, O = H / 10, H / 10 + H / 15
    for q in range(4):
        m = (left == (q % 2 == 0)) & (top == (q < 2))
        lay(m & (dh < O) & (dh >= R) & (dv >= R), WHITE, x, y, 61 + q, [(O - dh, x), (R - dh, x)])
        lay(m & (dv < O) & (dv >= R) & (dh >= O), WHITE, y, x, 71 + q, [(O - dv, y), (R - dv, y)])
    lay((dv < R) & (dh >= R), RED, y, x, 81, [(R - dv, y), (R - dh, x)])
    lay(dh < R, RED, x, y, 91, [(R - dh, x)])
    # the shade the borders throw on the quarters under them
    q = np.minimum(np.where(dh >= O, dh - O, 999), np.where(dv >= O, dv - O, 999))
    out *= (1 - 0.3 * np.exp(-q / 4.5) * ((dh >= O) & (dv >= O)))[..., None]
    # the hems: three sides turned in twice
    for d, t in ((W - x, y), (y, x), (H - y, x)):
        a, b = seam(d - 0.8, t, 7, 17)
        near = d < 24
        out[near] = (out * a[..., None] * (1 - b[..., None] * 0.85) + np.array((244, 241, 230.0)) * b[..., None] * 0.85)[near]
    # it lies on the table, not quite flat; the lamp is at the upper left
    gy, gx = np.gradient(big * 1.0 + soft * 0.16)
    light = 0.985 - (gx + gy) * 84 * Z * 0.5
    im = np.clip(out * np.clip(light, 0.8, 1.2)[..., None], 0, 255).astype(np.uint8)
    Image.fromarray(im).resize((W, H), Image.LANCZOS).save(OUT + "flag.webp", quality=82, method=6)


def shade(k, dark, lite, a_dark, a_lite, top=235):
    """A shade (about 1) as a see-through picture."""
    v = k - 1
    o = np.zeros((*k.shape, 4), np.uint8)
    o[..., :3] = np.where(v[..., None] > 0, lite, dark)
    o[..., 3] = np.clip(np.where(v > 0, v * a_lite, -v * a_dark), 0, top)
    return Image.fromarray(o)


def bunting():
    """One breadth, 180 px, and the seam to the next. Repeats both ways."""
    W, H, Z = 540, 180, 2
    y, x = (np.mgrid[0 : H * Z, 0 : W * Z].astype(float) + 0.5) / Z
    r = np.random.default_rng(3)
    p = 3.0
    ny, nx = int(H / p), int(W / p)
    iu, iv = np.floor(x / p).astype(int), np.floor(y / p).astype(int)
    fu, fv = x / p - iu, y / p - iv
    yu, yv = 1 + r.normal(0, 0.1, nx), 1 + r.normal(0, 0.13, ny)
    a = np.sin(math.pi * fv) ** 0.7 * (0.72 + 0.28 * np.sin(math.pi * fu)) * yv[iv]
    b = np.sin(math.pi * fu) ** 0.7 * (0.72 + 0.28 * np.sin(math.pi * fv)) * yu[iu]
    k = 0.66 + 0.5 * np.where((iu + iv) % 2 == 0, a, b * 0.93)
    k = k / k.mean() * (1 + 0.1 * (noise(W * Z, H * Z, 60, 6, 12, True) - 0.5))
    s, th = seam(y - (H - 14), x * (8 * round(W / 8) / W), 2)
    k = k * np.where(y > H - 30, s, 1) * (1 - 0.12 * np.exp(-y / 3.2))
    k = k * (1 - th) + th * 1.32  # thread of the cloth's own colour: white would make it denim
    small = np.asarray(Image.fromarray(np.clip(k * 100, 0, 255).astype(np.uint8)).resize((W, H), Image.LANCZOS)).astype(float) / 100
    shade(small, (0, 6, 24), (190, 214, 255), 300, 130, 150).save(OUT + "bunting.webp", quality=70, alpha_quality=75, method=6)


def cloth(W, H, Z, seed):
    y, x = (np.mgrid[0 : H * Z, 0 : W * Z].astype(float) + 0.5) / Z
    k = weave(x, y, 4.0, seed, 0.09)
    return x, y, k / k.mean() * (1 + 0.1 * (noise(W * Z, H * Z, max(2, W // 40), max(2, H // 40), seed) - 0.5))


def canvas():
    S = 320
    x, y, k = cloth(S, S, 2, 9)
    Image.fromarray(np.clip(np.array((236, 229, 212.0)) * k[..., None], 0, 255).astype(np.uint8)).resize((S, S), Image.LANCZOS).save(OUT + "canvas.webp", quality=72, method=6)


def rope(d, x, y0, y1, w, Z):
    """Three strands laid right-handed, going down the picture."""
    r = random.Random(4)
    pitch = w * 0.62
    n = int((y1 - y0) / pitch) + 3
    d.line([(x * Z, y0 * Z), (x * Z, y1 * Z)], fill=(74, 56, 30, 255), width=int(w * Z))
    for i in range(-1, n):
        y = y0 + i * pitch
        base = tone((206, 178, 128), r.uniform(0.93, 1.06))
        for f in range(-9, 10):
            t = f / 9
            c = tone(base, (1.12 - 0.5 * abs(t + 0.25) ** 1.5) * r.uniform(0.9, 1.08))
            o = t * pitch * 0.5
            pts = [((x + w * 0.5 * q) * Z, (y - q * w * 0.36 + o * math.cos(q * 1.25)) * Z) for q in (-1, -0.6, -0.2, 0.2, 0.6, 1)]
            pts = [(a, max(y0 * Z, min(y1 * Z, b))) for a, b in pts]
            d.line(pts, fill=c + (255,), width=max(1, int(pitch * Z / 15)), joint="curve")


def hoist():
    """The canvas sleeve down the side of the flag, 100 x 1100: the flag is the middle 900. The rope runs through it."""
    W, H, Z = 100, 1100, 3
    im = Image.new("RGBA", (W * Z, H * Z), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    rope(d, 30, 0, 1100, 17, Z)
    im = im.resize((W, H), Image.LANCZOS)
    x, y, k = cloth(84, 900, 2, 17)
    ink = np.array((236, 229, 212.0))
    th = np.zeros_like(k)
    # the sleeve stands up over the rope
    k *= 1 + 0.12 * np.exp(-(((x - 24) / 7) ** 2)) - 0.17 * np.exp(-(((x - 37) / 6) ** 2))
    for q, (dd, t, w) in enumerate(((x - 0.6, y, 9), (84 - x, y, 14), (y - 0.6, x, 13), (900 - y, x, 13))):
        a, b = seam(dd, t, q, w)
        near = dd < w + 12
        k, th = np.where(near, k * a, k), np.where(near, np.maximum(th, b), th)
    # a box and a cross of stitches holds the rope at each end
    for y0 in (18, 900 - 18 - 58):
        bx, by = x - 14, y - y0
        inside = (bx > -2) & (bx < 60) & (by > -2) & (by < 60)
        for dd, t in ((bx, by), (58 - bx, by), (by, bx), (58 - by, bx), ((bx - by) / 1.414, bx + by), ((bx + by - 58) / 1.414, bx - by)):
            f = t / 7 - np.floor(t / 7)
            b = np.clip(1 - np.abs(dd) / 1.3, 0, 1) * (np.minimum(f, 1 - f) > 0.12) * inside
            th = np.maximum(th, b)
            k *= 1 - 0.2 * np.exp(-np.abs(dd) / 2) * inside
    a = ink * k[..., None] * (1 - th[..., None]) + np.array((120, 104, 78.0)) * th[..., None]
    part = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).resize((84, 900), Image.LANCZOS)
    im.paste(part, (6, 100))
    im.save(OUT + "hoist.webp", quality=84, alpha_quality=85, method=6)


# ---------- glazed roof tiles, each with a round end lying over the two below; repeats every 1080 x 888 ----------
def roof(code=None):
    TW, RH, L, CO, RO, Z = 60, 37, 88, 18, 24, 2
    pink, violet, blue = ((212, 9, 127), (122, 42, 154), (36, 51, 166))
    own = {"w6": (31, 143, 106), "w4": (226, 168, 60), "w9": (169, 205, 240)}
    W, H = CO * TW, RO * RH
    y, x = np.mgrid[0 : H * Z, 0 : W * Z] / Z
    grain, slow = noise(W * Z, H * Z, 360, 296, 5, True), noise(W * Z, H * Z, 12, 10, 6, True)
    dice = np.random.default_rng(11).random((RO, CO))
    layers = {k: np.zeros((H * Z, W * Z, 3)) for k in own}
    shine = np.zeros((H * Z, W * Z))
    wrap = lambda a: np.pad(a, 24, mode="wrap")
    # twice round, from the bottom row up, so that the rows over the seam lie right too
    for n in range(RO + 4, -1, -1):
        r = n % RO
        off = (r % 2) / 2
        c = np.floor(x / TW - off)
        u, v = (x / TW - off - c) * 2 - 1, (y - (n - 3) * RH) / L
        end = 1 - (1 - np.sqrt(np.clip(1 - (u * 0.97) ** 2, 0, 1))) * (TW / 2 / L)
        m = (v >= 0) & (v <= end) & (np.abs(u) < 0.955)
        if not m.any():
            continue
        # the shadow on what lies below
        s = Image.fromarray((wrap(m) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(5 * Z / 2))
        shade = 1 - 0.62 * np.roll(np.asarray(s, float)[24:-24, 24:-24] / 255, (4 * Z, 2 * Z), (0, 1))
        rr = dice[r, c.astype(int) % CO]
        nx = u * 0.55 + (grain - 0.5) * 0.05 + (rr - 0.5) * 0.16
        e = np.clip((end - v) * L / 7, 0, 1)
        ny = (v - 0.62) * 0.5 + (slow - 0.5) * 0.25 + (rr - 0.5) * 0.1 + (1 - e) * 0.55
        nz = np.sqrt(np.clip(1 - nx**2 - ny**2, 0.05, 1))
        light, gloss = np.clip(-0.45 * nx - 0.5 * ny + 0.74 * nz, 0, 1), np.clip(-0.25 * nx - 0.42 * ny + 0.87 * nz, 0, 1)
        lustre = 0.5 + 0.5 * np.sin(6 * (nx * 1.1 + ny * 1.6) + rr * 5 + slow * 4)
        lustre = np.stack([0.95 * lustre + 0.2, 0.7 - 0.35 * lustre, 0.95 - 0.3 * lustre], -1)
        # dark in the seam between the two tiles above
        rim = (0.55 + 0.45 * np.clip((end - v) * L / 2.2, 0, 1)) * np.clip((v * L - 20) / 12, 0.25, 1)
        # how far a tile is from the middle of its figure: in tiles across, and in half tiles down
        a, q = np.abs((c + off) % 6 - 3), r % 12
        b, z, j = abs(q - 5.5) / 2, (a + q / 2) % 6, abs(q - 6)
        star = ((j == 0) & (a > 0.5) & (a < 2.5)) | ((j in (2, 4)) & (a < 0.25)) | ((j in (1, 2, 3)) & (np.abs(a - j / 2) < 0.25))
        star = np.where(star, 0, 1 + np.hypot(a, j * 0.62))
        for k in own:
            d, steps = {"w6": (a + b, (0.9, 2.6, 3.4, 4.4)), "w4": (star, (0.5, 3.45, 3.95, 4.4)), "w9": (z, (0.9, 2.9, 3.9, 5.4))}[k]
            inks = (own[k], pink, violet, blue, violet) if k == "w9" else (own[k], pink, blue, violet, pink if k == "w6" else blue)
            col = np.array(inks, float)[np.digitize(d, steps)] / 255 * (0.8 + 0.35 * rr)[..., None] * (0.32 + 0.95 * light)[..., None]
            col = col * 0.8 + lustre * 0.2 * (light**2)[..., None] * (0.4 + col) + (gloss**90 * 0.95 + gloss**16 * 0.16)[..., None]
            layers[k] = np.where(m[..., None], col * rim[..., None], layers[k] * shade[..., None])
        shine = np.where(m, (gloss**10 * 0.55 + gloss**60) * rim * (0.35 + 0.65 * light), shine * shade)
    put = lambda a, name, q: Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).resize((W, H), Image.LANCZOS).save(OUT + name, quality=q, method=6)
    for k in own:
        put(layers[k], f"roof-{k}.webp", 84)
    put(shine[..., None] * np.array([1, 0.93, 0.82]), "shine.webp", 70)


# ---------- cut paper: the heights of a soft hill, one sheet for each ----------
def sheets():
    W, H, Z = 1040, 912, 2
    g = np.random.default_rng(1966)

    def soft(r):
        """Even noise without a grid in it: white noise blurred to blots of about r px."""
        h, w = H + 600, W + 600
        fy, fx = np.fft.fftfreq(h)[:, None], np.fft.fftfreq(w)[None]
        a = np.fft.ifft2(np.fft.fft2(g.standard_normal((h, w))) * np.exp(-2 * (math.pi * r) ** 2 * (fx**2 + fy**2))).real[300:300 + H, 300:300 + W]
        a = (a - a.mean()) / a.std()
        return np.asarray(Image.fromarray(a.astype("float32")).resize((W * Z, H * Z), Image.BICUBIC))

    y, x = np.mgrid[0:H * Z, 0:W * Z] / Z
    hill = 0.66 * soft(110) + 0.09 * soft(50) + (x / W - 0.5) * 1.5 + (y / H - 0.5) * 1.7
    hill = (hill - hill.min()) / (hill.max() - hill.min())
    inks = ["#dcf8e8", "#ecfcf3", "#fbfffc", "#00d66c", "#00bd63", "#00a058", "#00814a", "#00623c", "#054a31"]
    cuts = [0.15, 0.24, 0.33, 0.40, 0.475, 0.55, 0.625, 0.70, 0.79]
    im = Image.new("RGB", (W * Z, H * Z), "#c9f3dc")
    fibre = Image.fromarray((np.clip(g.normal(128, 26, (H * Z, W * Z)), 0, 255)).astype("uint8")).filter(ImageFilter.GaussianBlur(1.3))
    for ink, at in zip(inks, cuts):
        # an edge one pixel soft
        gy, gx = np.gradient(hill)
        a = np.clip((hill - at) / np.maximum(np.hypot(gx, gy), 1e-6) + 0.5, 0, 1)
        sheet = Image.fromarray((a * 255).astype("uint8"))
        for dx, dy, blur, dark in ((7, 12, 11, 0.42), (2, 3, 2, 0.26)):
            sh = Image.new("L", im.size, 0)
            sh.paste(sheet, (dx * Z, dy * Z))
            sh = sh.filter(ImageFilter.GaussianBlur(blur * Z)).point(lambda v, k=dark: int(v * k))
            im.paste(Image.new("RGB", im.size, "#00301c"), (0, 0), sh)
        im.paste(Image.new("RGB", im.size, ink), (0, 0), sheet)
    px = np.asarray(im).astype("float32") + (np.asarray(fibre).astype("float32")[..., None] - 128) * 0.35
    Image.fromarray(np.clip(px, 0, 255).astype("uint8")).resize((W, H), Image.LANCZOS).save(OUT + "cut.webp", quality=86, method=6)


ALL = {"cut": sheets, "rug": rug, "wool": wool, "grain": grain, "hat": hat, "plait": rows, "flag": union, "bunting": bunting, "canvas": canvas, "hoist": hoist, "roof": roof}
for k in sys.argv[1:] or ALL:
    ALL[k]()
