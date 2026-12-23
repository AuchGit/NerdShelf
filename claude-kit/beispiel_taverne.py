#!/usr/bin/env python3
"""Beispiel: Waldtaverne "Zum Moosigen Krug" auf einer Lichtung - komplett als .nsmap.

40 x 30 Felder (1 Feld = 5 ft), 70 px pro Feld -> Bilder 2800 x 2100.
Ebenen: Erdgeschoss (floor 0), Obergeschoss (1), Keller (-1).

Zeigt:
  - Texturen: Holzdielen mit Maserung, Steinplatten, Gras, Waldboden, Erdwege,
    Wasser mit Tiefe, Schindeln, Schlagschatten und Schatten an Waenden
  - runde Waende aus vielen Punkten (Erker, Gewoelbekammer, Pavillon, Brunnen)
  - frei gedrehte, nicht eingerastete Dinge (Steg, Tische, Kisten, Menhire)
  - Fenster auf runden Wandstuecken (segment), Tueren nur auf geraden Stuecken
  - sichtbare Hindernisse (Level.obstacle): Buesche, Fuhrwerk, Felsen, Saeulen,
    Menhire - man sieht sie, Schatten und Sichtblock nur dahinter
  - Tageslicht: milchige Fenster, Sonne aus NW passend zu den gemalten Schatten,
    kurze Welt-Schatten (shadowLength)
  - Stile (STILE, stilisieren): standard, pergament, aquarell, duester, pixel,
    blaupause - als Nachbearbeitung jedes Ebenenbildes
  - weitere Texturen: tex_sand, tex_snow, tex_cave, tex_cobble

Grundsatz: Die ganze Geometrie steht EINMAL in Feld-Koordinaten weiter unten.
Daraus werden die Bilder gezeichnet UND die Kartendatei geschrieben.

  python beispiel_taverne.py [taverne.nsmap] [--stil pergament]
      -> .nsmap + _vorschau.png
Braucht Pillow, numpy und nsmap.py im selben Ordner.
"""
import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nsmap import NsMap, preview, circle, arc, box, segment  # noqa: E402

COLS, ROWS, PPG = 40, 30, 70
W, H = COLS * PPG, ROWS * PPG
rng = np.random.default_rng(7)
rnd = random.Random(7)


def px(v):
    return v * PPG


def P(p):
    return (p[0] * PPG, p[1] * PPG)


def PP(pts):
    return [P(p) for p in pts]


def local(c, angle, dx, dy):
    """Punkt (dx, dy) relativ zu c, um angle Grad gedreht."""
    a = math.radians(angle)
    return (c[0] + dx * math.cos(a) - dy * math.sin(a), c[1] + dx * math.sin(a) + dy * math.cos(a))


def in_poly(x, y, poly):
    inside = False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            inside = not inside
    return inside


# ================================================================ Geometrie
# Lichtung, Teich, Steg, Brunnen, Pavillon, Buesche, Feenring
CLEAR_C, CLEAR_R = (20, 15.5), (17, 13)
POND_C, POND_R = (29.5, 22.5), (3.5, 3.0)
JETTY_C, JETTY_ANGLE = (27.0, 22.1), 12
JETTY = box(JETTY_C, 2.3, 0.8, JETTY_ANGLE)                 # schraeg, nicht eingerastet
WELL_C, WELL_R = (9.5, 21.5), 0.8
GAZ_C, GAZ_R = (6.5, 12.5), 2.4                             # runder Pavillon
GAZ_PILLARS = [box(local(GAZ_C, a, GAZ_R, 0), 0.34, 0.34, a) for a in (30, 90, 150, 210, 270, 330)]
GAZ_RAIL = arc(GAZ_C, GAZ_R, 30, 330)                       # Gelaender, Eingang im Osten
BUSHES = [((9.0, 7.6), 1.0), ((31.8, 12.2), 1.1), ((13.6, 24.6), 0.9), ((22.8, 20.7), 0.75), ((34.4, 18.2), 0.9)]
RING = (24.5, 23.5)                                         # Feenring, Portal-Feld (24, 23)
WOODPILE = (28.15, 14.2, 28.95, 16.8)
WAGON_C, WAGON_ANGLE = (25.6, 19.7), -16
WAGON = box(WAGON_C, 2.2, 1.1, WAGON_ANGLE)                 # Fuhrwerk: sichtbares Hindernis


def rock_shape(c, r, angle, seed):
    """Felsumriss als fast konvexes Vieleck (fuer Bild UND Wand dieselben Punkte)."""
    rr = random.Random(seed)
    return [local(c, angle + i * 45 + rr.uniform(-8, 8), r * rr.uniform(0.86, 1.0), 0) for i in range(8)]


ROCKS = [rock_shape((5.4, 18.6), 0.75, 20, 1), rock_shape((33.6, 9.2), 0.9, 70, 2),
         rock_shape((12.6, 21.4), 0.55, 140, 3)]

# Taverne: Aussenwand mit rundem Erker im Westen (EIN geschlossener Linienzug)
BAY_C, BAY_R = (12, 14.5), 2.5
BAY = arc(BAY_C, BAY_R, 90, 270, n=8)                       # (12,17) -> (9.5,14.5) -> (12,12)
OUTER_EG = [(12, 6), (28, 6), (28, 18), (12, 18)] + BAY
OUTER_OG = [(12, 6), (28, 6), (28, 18), (12, 18)]
EG_WALLS = [[(12, 10), (28, 10)], [(24, 6), (24, 18)]]
EG_DOORS = [((18, 18), (20, 18)),   # Haupteingang (doppelt)
            ((17, 10), (18, 10)),   # Schankraum -> Flur
            ((24, 15), (24, 16)),   # Schankraum -> Kueche
            ((25, 10), (26, 10)),   # Kueche -> Lager
            ((24, 7), (24, 8)),     # Flur -> Lager
            ((20, 6), (21, 6))]     # Hintertuer
EG_WINDOWS = [((14, 18), (15, 18)), ((22, 18), (23, 18)), ((28, 12), (28, 13)),
              ((15.5, 6), (16.5, 6)),                                         # nicht auf Feldgrenze
              segment(BAY, 2, closed=False), segment(BAY, 5, closed=False)]  # im runden Erker

OG_WALLS = [[(16, 10), (28, 10)], [(12, 13), (28, 13)], [(16, 6), (16, 10)], [(22, 6), (22, 10)],
            [(18, 13), (18, 18)], [(23, 13), (23, 18)]]
OG_DOORS = [((19, 10), (20, 10)), ((24, 10), (25, 10)), ((14, 13), (15, 13)), ((20, 13), (21, 13))]
OG_LOCKED = [((25, 13), (26, 13))]                          # Wirtsstube
OG_WINDOWS = [((18, 6), (19, 6)), ((25, 6), (26, 6)), ((14, 18), (15, 18)), ((20, 18), (21, 18)),
              ((25, 18), (26, 18)), ((28, 11), (28, 12)), ((12, 7.5), (12, 8.5))]

# Keller unter dem Lager + runde Gewoelbekammer mit Steinkreis, ueber einen Gang verbunden
KELLER = [(20, 6), (28, 6), (28, 14), (20, 14)]             # geschlossen
VAULT_C, VAULT_R = (15.5, 10.5), 3.0
_va = math.degrees(math.asin(0.5 / VAULT_R))                # Gang 1 Feld breit
VAULT = [(20, 11)] + arc(VAULT_C, VAULT_R, _va, 360 - _va) + [(20, 10)]
KELLER_DOORS = [((20, 10), (20, 11))]
STONES = [box(local(VAULT_C, a, 1.9, 0), 0.32, 0.5, a) for a in (10, 61, 113, 164, 216, 267, 319)]

STAIRS = (13, 6.6, 15, 9)            # Treppe, Uebergang auf Feld (14, 8)
LADDER = (26, 7)                     # Leiter, ein Feld


# ================================================================ Texturen
def noise(w, h, cell, octaves=4, ax=1.0, ay=1.0):
    """Glattes Rauschen 0..1; cell = Groesse der groebsten Struktur in px,
    ax/ay strecken es (ax gross = lange Streifen in x-Richtung, z. B. Holzmaserung)."""
    out = np.zeros((h, w), np.float32)
    amp, tot, c = 1.0, 0.0, float(cell)
    for _ in range(octaves):
        gx = max(2, int(w / max(1.0, c * ax)) + 2)
        gy = max(2, int(h / max(1.0, c * ay)) + 2)
        small = Image.fromarray(rng.random((gy, gx), dtype=np.float32))
        out += np.asarray(small.resize((w, h), Image.BICUBIC)) * amp
        tot += amp
        amp *= 0.5
        c /= 2
        if c < 1.5:
            break
    out /= tot
    lo, hi = np.percentile(out, 1), np.percentile(out, 99)
    return np.clip((out - lo) / (hi - lo + 1e-6), 0, 1)


def mix(n, c0, c1):
    c0 = np.array(c0, np.float32)
    c1 = np.array(c1, np.float32)
    return c0 + (c1 - c0) * n[..., None]


def to_img(a):
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def grain(h, w, s=4):
    return rng.normal(0, s, (h, w, 1)).astype(np.float32)


def tex_grass(w, h):
    n1, n2 = noise(w, h, px(5), 3), noise(w, h, px(0.7), 3)
    a = mix(n1, (72, 102, 46), (118, 148, 66)) * (0.86 + 0.28 * n2)[..., None] + grain(h, w)
    img = to_img(a)
    d = ImageDraw.Draw(img)
    for _ in range(int(w * h / 240)):                       # Grashalme
        x, y = rnd.uniform(0, w), rnd.uniform(0, h)
        ln, ang = rnd.uniform(4, 10), math.radians(rnd.uniform(-125, -55))
        g = rnd.randint(-28, 28)
        d.line([(x, y), (x + ln * math.cos(ang), y + ln * math.sin(ang))], fill=(92 + g, 130 + g, 56 + g // 2))
    for _ in range(int(w * h / 9000)):                      # kleine Blueten
        x, y = rnd.uniform(0, w), rnd.uniform(0, h)
        d.ellipse([x - 2, y - 2, x + 2, y + 2], fill=rnd.choice([(236, 226, 120), (240, 240, 236), (196, 150, 220)]))
    return img


def tex_forest(w, h):
    n1, n2 = noise(w, h, px(3), 4), noise(w, h, px(0.4), 2)
    a = mix(n1, (32, 42, 24), (60, 68, 36)) * (0.85 + 0.3 * n2)[..., None] + grain(h, w)
    img = to_img(a)
    d = ImageDraw.Draw(img)
    for _ in range(int(w * h / 700)):                       # Laub
        x, y, r = rnd.uniform(0, w), rnd.uniform(0, h), rnd.uniform(1.5, 3.5)
        d.ellipse([x - r, y - r * 0.6, x + r, y + r * 0.6],
                  fill=rnd.choice([(92, 70, 34), (110, 84, 40), (70, 60, 30), (84, 90, 40)]))
    return img


def tex_dirt(w, h):
    n1, n2 = noise(w, h, px(1.5), 4), noise(w, h, px(0.25), 2)
    a = mix(n1, (110, 86, 56), (152, 124, 86)) * (0.88 + 0.24 * n2)[..., None] + grain(h, w)
    img = to_img(a)
    d = ImageDraw.Draw(img)
    for _ in range(int(w * h / 1400)):                      # Kiesel
        x, y, r = rnd.uniform(0, w), rnd.uniform(0, h), rnd.uniform(1.5, 4)
        g = rnd.randint(-20, 20)
        d.ellipse([x - r, y - r, x + r, y + r], fill=(128 + g, 120 + g, 108 + g))
    return img


def tex_planks(w, h, base=(150, 104, 62), plank=0.3, vertical=False):
    """Holzdielen: Maserung, Farbunterschied je Diele, Fugen, versetzte Stoesse, Astloecher."""
    if vertical:
        return tex_planks(h, w, base, plank).transpose(Image.ROTATE_90)
    ph = max(6, int(px(plank)))
    g1 = noise(w, h, px(3), 4, ax=8, ay=0.12)
    g2 = noise(w, h, px(0.8), 2, ax=10, ay=0.08)
    rows = np.arange(h) // ph
    var = rng.normal(0, 11, rows.max() + 2).astype(np.float32)
    a = np.array(base, np.float32)[None, None, :] * (0.78 + 0.24 * g1 + 0.1 * g2)[..., None]
    a += var[rows][:, None, None]
    yy = np.arange(h) % ph
    a[yy == 0] *= 0.5
    a[yy == 1] *= 0.82
    a[yy == ph - 1] *= 1.06
    img = to_img(a)
    d = ImageDraw.Draw(img)
    dark = tuple(int(c * 0.48) for c in base)
    for r in range(rows.max() + 1):
        x = rnd.uniform(0, px(3))
        while x < w:
            d.line([(x, r * ph + 1), (x, r * ph + ph - 1)], fill=dark, width=2)
            x += rnd.uniform(px(2.2), px(4.2))
        if rnd.random() < 0.3:
            kx, ky = rnd.uniform(0, w), r * ph + ph / 2
            d.ellipse([kx - 5, ky - 2.5, kx + 5, ky + 2.5], fill=tuple(int(c * 0.6) for c in base))
    return img


def tex_flags(w, h, base=(118, 114, 104), size=0.9, mortar=(58, 54, 50), irregular=0.35):
    """Steinplatten: unregelmaessige Platten, Fugen, Kanten hell/dunkel."""
    img = Image.new("RGB", (w, h), mortar)
    d = ImageDraw.Draw(img)
    s = px(size)
    g = max(2, int(s * 0.05))
    y = -rnd.uniform(0, s * 0.5)
    while y < h:
        rh = s * rnd.uniform(1 - irregular * 0.6, 1 + irregular * 0.6)
        x = -rnd.uniform(0, s)
        while x < w:
            rw = s * rnd.uniform(1 - irregular, 1 + irregular)
            v = rnd.randint(-18, 18)
            c = tuple(max(0, min(255, cc + v)) for cc in base)
            x0, y0, x1, y1 = x + g, y + g, x + rw - g, y + rh - g
            if x1 > x0 + 2 and y1 > y0 + 2:
                d.rounded_rectangle([x0, y0, x1, y1], radius=g * 1.5, fill=c)
                d.line([(x0 + g, y0 + 1), (x1 - g, y0 + 1)], fill=tuple(min(255, cc + 24) for cc in c), width=2)
                d.line([(x0 + g, y1 - 1), (x1 - g, y1 - 1)], fill=tuple(int(cc * 0.7) for cc in c), width=2)
            x += rw
        y += rh
    n = noise(w, h, px(0.5), 3)
    a = np.asarray(img).astype(np.float32) * (0.84 + 0.28 * n)[..., None] + grain(h, w)
    return to_img(a)


def tex_rock(w, h):
    n1, n2 = noise(w, h, px(2), 4), noise(w, h, px(0.3), 2)
    a = mix(n1, (16, 15, 14), (40, 37, 34)) * (0.8 + 0.4 * n2)[..., None] + grain(h, w, 3)
    return to_img(a)


def tex_shingles(w, h, base=(112, 58, 44)):
    img = Image.new("RGB", (w, h), tuple(int(c * 0.5) for c in base))
    d = ImageDraw.Draw(img)
    sw, sh = px(0.32), px(0.22)
    for j, y in enumerate(np.arange(0, h + sh, sh)):
        off = sw / 2 if j % 2 else 0
        for x in np.arange(-sw, w + sw, sw):
            v = rnd.randint(-14, 14)
            c = tuple(max(0, min(255, cc + v)) for cc in base)
            d.rounded_rectangle([x + off + 1, y, x + off + sw - 1, y + sh * 1.3], radius=4, fill=c)
    a = np.asarray(img).astype(np.float32) * (0.88 + 0.2 * noise(w, h, px(1), 3))[..., None]
    return to_img(a)


def tex_water(w, h, depth):
    rip = noise(w, h, px(0.5), 3, ax=3.5, ay=1)
    a = mix(depth, (84, 128, 112), (22, 58, 92)) + (np.clip(rip - 0.7, 0, 1) * 160)[..., None] + grain(h, w, 3)
    return to_img(a)


def rotated(texfn, angle):
    """Textur um angle Grad (Uhrzeigersinn) gedreht, fuer schraeg liegende Dinge."""
    def f(w, h):
        s = int(math.hypot(w, h)) + 2
        t = texfn(s, s).rotate(-angle, resample=Image.BICUBIC)
        lft, top = (s - w) // 2, (s - h) // 2
        return t.crop((lft, top, lft + w, top + h))
    return f


# ================================================================ Zeichnen
def darken(img, mask, strength):
    a = np.asarray(img).astype(np.float32)
    m = np.asarray(mask).astype(np.float32)[..., None] / 255.0
    return to_img(a * (1 - strength * m))


def paste_poly(img, pts_cells, texfn, outline=None, ow=2):
    pts = PP(pts_cells)
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    x0, y0, x1, y1 = int(min(xs)) - 1, int(min(ys)) - 1, int(max(xs)) + 2, int(max(ys)) + 2
    m = Image.new("L", (x1 - x0, y1 - y0), 0)
    ImageDraw.Draw(m).polygon([(x - x0, y - y0) for x, y in pts], fill=255)
    img.paste(texfn(x1 - x0, y1 - y0), (x0, y0), m)
    if outline:
        ImageDraw.Draw(img).polygon(pts, outline=outline, width=ow)


def paste_mask(img, mask, texfn):
    bb = mask.getbbox()
    if bb:
        img.paste(texfn(bb[2] - bb[0], bb[3] - bb[1]), bb[:2], mask.crop(bb))


def ellipse_pts(c, rx, ry=None, n=40):
    ry = rx if ry is None else ry
    return [(c[0] + rx * math.cos(2 * math.pi * i / n), c[1] + ry * math.sin(2 * math.pi * i / n)) for i in range(n)]


class Shadows:
    """Sammelt Umrisse und legt sie als weichen Schlagschatten (Licht von Nordwesten) aufs Bild."""
    def __init__(self):
        self.m = Image.new("L", (W, H), 0)
        self.d = ImageDraw.Draw(self.m)

    def poly(self, pts):
        self.d.polygon(PP(pts), fill=255)

    def ell(self, c, rx, ry=None):
        ry = rx if ry is None else ry
        self.d.ellipse([px(c[0] - rx), px(c[1] - ry), px(c[0] + rx), px(c[1] + ry)], fill=255)

    def line(self, pts, w):
        self.d.line(PP(pts), fill=255, width=int(px(w)), joint="curve")

    def apply(self, img, off=(0.07, 0.09), blur=0.06, strength=0.45):
        sh = Image.new("L", (W, H), 0)
        sh.paste(self.m, (int(px(off[0])), int(px(off[1]))))
        return darken(img, sh.filter(ImageFilter.GaussianBlur(px(blur))), strength)


def draw_walls(img, walls, doors, windows, tex=None):
    """walls = [(punkte, geschlossen, staerke_in_feldern)]. Malt Mauern mit Textur,
    Schatten am Boden entlang der Waende, Tuerblaetter und Fensterglas."""
    m = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(m)
    wmax = 0
    for pts, closed, wt in walls:
        q = PP(list(pts) + ([pts[0]] if closed else []))
        d.line(q, fill=255, width=int(px(wt)))
        r = px(wt) / 2
        for x, y in q:
            d.ellipse([x - r, y - r, x + r, y + r], fill=255)
        wmax = max(wmax, wt)
    for a, b in doors:                                        # Tueroeffnungen frei
        d.line([P(a), P(b)], fill=0, width=int(px(wmax)) + 6)
    img = darken(img, m.filter(ImageFilter.GaussianBlur(px(0.22))), 0.5)
    paste_mask(img, m, tex or (lambda w, h: tex_flags(w, h, (128, 122, 112), 0.3, (66, 62, 58), 0.5)))
    inner = np.asarray(m.filter(ImageFilter.MinFilter(5))).astype(np.int16)
    edge = Image.fromarray((np.asarray(m).astype(np.int16) - inner).clip(0, 255).astype(np.uint8))
    img = darken(img, edge, 0.55)
    dr = ImageDraw.Draw(img)
    for a, b in doors:                                        # Tuerblaetter
        ln = math.hypot(b[0] - a[0], b[1] - a[1])
        ang = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
        mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        dr.polygon(PP(box(mid, ln * 0.96, 0.13, ang)), fill=(128, 84, 44), outline=(64, 40, 20))
        if ln > 1.5:                                          # Doppeltuer: Mittelfuge
            dr.polygon(PP(box(mid, 0.03, 0.15, ang)), fill=(64, 40, 20))
        for t in (0.15, 0.85):
            hx, hy = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
            dr.ellipse([px(hx) - 2.5, px(hy) - 2.5, px(hx) + 2.5, px(hy) + 2.5], fill=(40, 36, 32))
    for a, b in windows:                                      # Fensterglas + Rahmen
        dr.line([P(a), P(b)], fill=(64, 52, 40), width=int(px(0.14)))
        dr.line([P(a), P(b)], fill=(178, 210, 224), width=int(px(0.08)))
        dr.line([P(a), P(b)], fill=(230, 244, 250), width=1)
        ang = math.atan2(b[1] - a[1], b[0] - a[0])
        nx, ny = -math.sin(ang) * px(0.12), math.cos(ang) * px(0.12)
        for x, y in (P(a), P(b), P(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2))):
            dr.line([(x - nx, y - ny), (x + nx, y + ny)], fill=(64, 52, 40), width=3)
    return img


def barrel(d, c, r=0.34):
    x, y, R = px(c[0]), px(c[1]), px(r)
    d.ellipse([x - R, y - R, x + R, y + R], fill=(112, 74, 40), outline=(52, 34, 18), width=3)
    for i in range(10):
        a = i * math.pi / 5
        d.line([(x + R * 0.35 * math.cos(a), y + R * 0.35 * math.sin(a)),
                (x + R * 0.95 * math.cos(a), y + R * 0.95 * math.sin(a))], fill=(84, 54, 28), width=1)
    d.ellipse([x - R * 0.72, y - R * 0.72, x + R * 0.72, y + R * 0.72], outline=(70, 70, 74), width=3)
    d.ellipse([x - R * 0.38, y - R * 0.38, x + R * 0.38, y + R * 0.38], fill=(136, 94, 54), outline=(84, 54, 28))


def crate(img, c, s=0.75, angle=0.0):
    pts = box(c, s, s, angle)
    paste_poly(img, pts, rotated(lambda w, h: tex_planks(w, h, (156, 118, 72), 0.18), angle),
               outline=(70, 48, 24), ow=3)
    d = ImageDraw.Draw(img)
    q = PP(pts)
    d.line([q[0], q[2]], fill=(92, 64, 34), width=3)
    d.line([q[1], q[3]], fill=(92, 64, 34), width=3)


def sack(d, c, r=0.3):
    x, y, R = px(c[0]), px(c[1]), px(r)
    d.ellipse([x - R, y - R * 0.85, x + R, y + R * 0.85], fill=(186, 164, 120), outline=(120, 100, 70), width=2)
    d.ellipse([x - R * 0.35, y - R * 0.95, x + R * 0.35, y - R * 0.55], fill=(150, 128, 90))


def stool(d, c, r=0.2):
    x, y, R = px(c[0]), px(c[1]), px(r)
    d.ellipse([x - R, y - R, x + R, y + R], fill=(126, 86, 48), outline=(64, 42, 22), width=2)


def table_rect(img, c, w, h, angle=0.0):
    paste_poly(img, box(c, w, h, angle), rotated(lambda a, b: tex_planks(a, b, (134, 92, 52), 0.22), angle),
               outline=(64, 42, 22), ow=3)


def table_round(img, c, r):
    paste_poly(img, ellipse_pts(c, r), lambda w, h: tex_planks(w, h, (134, 92, 52), 0.2), outline=(64, 42, 22), ow=3)


def bed(img, c, w, h, angle=0.0, blanket=(120, 46, 46)):
    d = ImageDraw.Draw(img)
    d.polygon(PP(box(c, w, h, angle)), fill=(96, 62, 34), outline=(52, 32, 16))
    d.polygon(PP(box(c, w - 0.12, h - 0.12, angle)), fill=blanket)
    fold = tuple(min(255, int(v * 1.25)) for v in blanket)
    if w >= h:      # Kopfende rechts
        d.polygon(PP(box(local(c, angle, w / 2 - 0.62, 0), 0.14, h - 0.14, angle)), fill=fold)
        d.polygon(PP(box(local(c, angle, w / 2 - 0.27, 0), 0.32, h - 0.3, angle)), fill=(236, 230, 214), outline=(180, 170, 150))
    else:           # Kopfende oben
        d.polygon(PP(box(local(c, angle, 0, -(h / 2 - 0.62)), w - 0.14, 0.14, angle)), fill=fold)
        d.polygon(PP(box(local(c, angle, 0, -(h / 2 - 0.27)), w - 0.3, 0.32, angle)), fill=(236, 230, 214), outline=(180, 170, 150))


def stairs(d, x0, y0, x1, y1):
    n = 9
    for i in range(n):
        yy0 = px(y0) + i * (px(y1) - px(y0)) / n
        yy1 = yy0 + (px(y1) - px(y0)) / n
        v = 110 + i * 9
        d.rectangle([px(x0) + 6, yy0, px(x1) - 6, yy1 - 2], fill=(v, int(v * 0.72), int(v * 0.45)))
        d.line([(px(x0) + 6, yy1 - 2), (px(x1) - 6, yy1 - 2)], fill=(60, 40, 22), width=2)
    d.rectangle([px(x0), px(y0), px(x0) + 6, px(y1)], fill=(80, 54, 30))
    d.rectangle([px(x1) - 6, px(y0), px(x1), px(y1)], fill=(80, 54, 30))


def ladder(d, c):
    x, y = px(c[0]), px(c[1])
    col = (164, 124, 74)
    d.line([(x + 15, y + 4), (x + 15, y + PPG - 4)], fill=col, width=6)
    d.line([(x + PPG - 15, y + 4), (x + PPG - 15, y + PPG - 4)], fill=col, width=6)
    for i in range(1, 6):
        yy = y + i * PPG / 6
        d.line([(x + 15, yy), (x + PPG - 15, yy)], fill=col, width=5)


def blob_canopy(d, c, r, base=(46, 86, 40)):
    """Baumkrone/Busch von oben: ueberlappende Kugeln, hell oben links."""
    blobs = [(c[0] + rnd.uniform(-0.45, 0.45) * r, c[1] + rnd.uniform(-0.45, 0.45) * r, r * rnd.uniform(0.45, 0.68))
             for _ in range(6)]
    blobs.append((c[0], c[1], r * 0.72))
    for bx, by, br in blobs:
        for k in range(7):
            t = k / 6
            rr = br * (1 - 0.6 * t)
            o = -br * 0.28 * t
            f = 0.62 + 0.62 * t
            d.ellipse([px(bx + o - rr), px(by + o - rr), px(bx + o + rr), px(by + o + rr)],
                      fill=tuple(min(255, int(v * f)) for v in base))


def glow(img, c, r, color, strength=0.6):
    """Dezenter eingezeichneter Lichtschein (das echte Licht rechnet der Spieltisch)."""
    m = Image.new("L", (W, H), 0)
    ImageDraw.Draw(m).ellipse([px(c[0] - r), px(c[1] - r), px(c[0] + r), px(c[1] + r)], fill=int(255 * strength))
    m = m.filter(ImageFilter.GaussianBlur(px(r) / 2))
    img.paste(Image.new("RGB", (W, H), color), (0, 0), m)


def wagon(img, c, angle):
    """Fuhrwerk von oben: Ladeflaeche aus Brettern, Raeder, Deichsel."""
    d = ImageDraw.Draw(img)
    for u in (-0.62, 0.62):                                   # Raeder
        for v in (-0.6, 0.6):
            d.polygon(PP(box(local(c, angle, u, v), 0.55, 0.16, angle)), fill=(52, 40, 30), outline=(24, 18, 12))
    paste_poly(img, box(c, 2.2, 1.1, angle),
               rotated(lambda w, h: tex_planks(w, h, (146, 104, 60), 0.18, vertical=True), angle),
               outline=(60, 40, 20), ow=4)
    d = ImageDraw.Draw(img)
    d.polygon(PP(box(c, 2.0, 0.9, angle)), outline=(92, 62, 34))   # Bordwand innen
    for v in (-0.2, 0.2):                                     # Deichsel
        d.line([P(local(c, angle, 1.1, v)), P(local(c, angle, 2.0, v * 0.4))], fill=(96, 66, 36), width=int(px(0.08)))
    for k, (u, v) in enumerate(((-0.5, -0.15), (0.1, 0.2), (0.55, -0.2))):    # Ladung
        if k == 2:
            barrel(d, local(c, angle, u, v), 0.26)
        else:
            sack(d, local(c, angle, u, v), 0.24)


def felsen(d, pts, base=(124, 118, 108)):
    """Felsbrocken von oben: dunkle Kante, helle Oberseite oben links, Risse."""
    cx, cy = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    r = max(math.hypot(p[0] - cx, p[1] - cy) for p in pts)
    d.polygon(PP(pts), fill=tuple(int(v * 0.72) for v in base), outline=(46, 44, 40))
    top = [(cx + (x - cx) * 0.72 - r * 0.1, cy + (y - cy) * 0.72 - r * 0.1) for x, y in pts]
    d.polygon(PP(top), fill=base)
    hi = [(cx + (x - cx) * 0.35 - r * 0.22, cy + (y - cy) * 0.35 - r * 0.22) for x, y in pts]
    d.polygon(PP(hi), fill=tuple(min(255, int(v * 1.15)) for v in base))
    d.line([P((cx - r * 0.3, cy + r * 0.1)), P((cx + r * 0.05, cy - r * 0.05)), P((cx + r * 0.3, cy + r * 0.25))],
           fill=(70, 66, 60), width=2)


# ================================================================ weitere Texturen
def tex_sand(w, h):
    n1, n2 = noise(w, h, px(2), 4), noise(w, h, px(0.3), 2)
    a = mix(n1, (196, 172, 124), (226, 204, 156)) * (0.9 + 0.18 * n2)[..., None] + grain(h, w, 5)
    a *= (0.94 + 0.08 * noise(w, h, px(0.6), 2, ax=4, ay=0.6))[..., None]      # Rippel
    return to_img(a)


def tex_snow(w, h):
    n1, n2 = noise(w, h, px(3), 4), noise(w, h, px(0.4), 2)
    return to_img(mix(n1, (206, 216, 230), (246, 249, 252)) * (0.94 + 0.08 * n2)[..., None] + grain(h, w, 3))


def tex_cave(w, h):
    """Hoehlenboden mit Geroell (heller als tex_rock)."""
    n1, n2 = noise(w, h, px(1.5), 4), noise(w, h, px(0.3), 2)
    img = to_img(mix(n1, (74, 68, 62), (112, 104, 94)) * (0.85 + 0.3 * n2)[..., None] + grain(h, w, 4))
    d = ImageDraw.Draw(img)
    for _ in range(int(w * h / 1800)):
        x, y, r = rnd.uniform(0, w), rnd.uniform(0, h), rnd.uniform(2, 6)
        g = rnd.randint(-14, 14)
        d.ellipse([x - r, y - r * 0.8, x + r, y + r * 0.8], fill=(96 + g, 90 + g, 82 + g), outline=(56, 52, 48))
    return img


def tex_cobble(w, h, base=(126, 120, 110)):
    """Kopfsteinpflaster."""
    img = Image.new("RGB", (w, h), (52, 48, 44))
    d = ImageDraw.Draw(img)
    s = px(0.22)
    for row, y in enumerate(np.arange(0, h + s, s * 0.86)):
        for x in np.arange(-s / 2 if row % 2 else 0, w + s, s):
            r = s * rnd.uniform(0.38, 0.5)
            v = rnd.randint(-18, 18)
            c = tuple(max(0, min(255, cc + v)) for cc in base)
            d.ellipse([x - r, y - r * 0.85, x + r, y + r * 0.85], fill=c)
    return to_img(np.asarray(img).astype(np.float32) * (0.88 + 0.2 * noise(w, h, px(1), 3))[..., None])


# ================================================================ Stile
# Das Zeichnen oben ist der Standard-Stil. Andere Stile entstehen als
# Nachbearbeitung des fertigen Ebenenbildes; Geometrie, Waende und Datei
# bleiben gleich. Eigene Stile: Farben/Texturen anpassen und/oder hier einen
# weiteren Filter ergaenzen.
STILE = {
    "standard": "gezeichnet, warm, texturiert (wie die Beispiel-Taverne)",
    "pergament": "Tusche auf altem Papier, Sepia, wie eine handgezeichnete Abenteuerkarte",
    "aquarell": "weiche Farbflaechen, ausgefranste Kanten, Papierstruktur",
    "duester": "entsaettigt, dunkel, kuehl, schmutzig (Horror, Grimdark)",
    "pixel": "Pixel-Art, grobe Pixel und wenige Farben",
    "blaupause": "weisse Linien auf blauem Papier, sehr uebersichtlich",
}


def _kanten(img, blur=1.2, lo=0.06, hi=0.22):
    e = img.convert("L").filter(ImageFilter.GaussianBlur(blur)).filter(ImageFilter.FIND_EDGES)
    e = np.asarray(e).astype(np.float32) / 255
    return np.clip((e - lo) / (hi - lo), 0, 1)


def _papier(w, h, c0, c1):
    a = mix(noise(w, h, px(4), 4), c0, c1) * (0.95 + 0.07 * noise(w, h, px(0.15), 2))[..., None]
    fasern = noise(w, h, px(0.6), 2, ax=6, ay=0.15)
    return a * (0.97 + 0.05 * fasern)[..., None]


def stilisieren(img, stil="standard"):
    """Fertiges Ebenenbild in einen anderen Stil bringen (siehe STILE)."""
    stil = (stil or "standard").lower()
    if stil == "standard":
        return img
    w, h = img.size
    a = np.asarray(img).astype(np.float32)
    lum = (0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]) / 255
    if stil == "pergament":
        paper = _papier(w, h, (214, 192, 146), (238, 222, 184))
        shade = (0.22 + 0.78 * lum ** 1.05)[..., None]
        out = paper * shade * 0.8 + a * 0.2 * (0.6 + 0.4 * lum[..., None])
        ink = _kanten(img, 1.2, 0.03, 0.12)[..., None]
        out = out * (1 - 0.85 * ink) + np.array((46, 30, 16), np.float32) * 0.85 * ink
        return to_img(out)
    if stil == "aquarell":
        smooth = img.filter(ImageFilter.MedianFilter(7)).filter(ImageFilter.GaussianBlur(2))
        s = np.asarray(smooth).astype(np.float32)
        grau = s.mean(axis=2, keepdims=True)
        s = grau + (s - grau) * 0.85                                   # etwas weniger Saettigung
        s = s * 0.82 + 255 * 0.18                                      # aufhellen wie Lasur
        rand = _kanten(smooth, 2.5, 0.03, 0.14)[..., None]
        s = s * (1 - 0.28 * rand)                                      # Pigment sammelt sich an Kanten
        return to_img(s * (_papier(w, h, (232, 228, 218), (250, 247, 240)) / 245))
    if stil == "duester":
        grau = lum[..., None] * 255
        out = (grau + (a - grau) * 0.45) * 0.74
        out += np.array((-8, -2, 8), np.float32)
        out *= (0.82 + 0.18 * noise(w, h, px(2.5), 4))[..., None]      # Schmutz
        return to_img(out)
    if stil == "pixel":
        step = max(2, PPG // 14)                                       # ca. 14 Pixel pro Feld
        small = img.resize((w // step, h // step), Image.BOX).quantize(48).convert("RGB")
        return small.resize((w, h), Image.NEAREST)
    if stil == "blaupause":
        bg = _papier(w, h, (22, 58, 112), (34, 76, 138))
        out = bg * (0.8 + 0.35 * lum[..., None])
        lines = np.maximum(_kanten(img, 1.0, 0.03, 0.11), 0.6 * _kanten(img, 3.0, 0.02, 0.08))[..., None]
        return to_img(out * (1 - lines) + np.array((236, 244, 255), np.float32) * lines)
    raise ValueError("unbekannter Stil %r (%s)" % (stil, ", ".join(STILE)))


# ================================================================ Ebenen
def field(c, r, perturb, cell):
    """Maske einer verbeulten Ellipse: Array 0..1 und L-Bild."""
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32) / PPG
    dist = ((xx - c[0]) / r[0]) ** 2 + ((yy - c[1]) / r[1]) ** 2
    dist += (noise(W, H, cell, 3) - 0.5) * perturb
    arr = np.clip((1.0 - dist) * 8, 0, 1)
    return arr, Image.fromarray((arr * 255).astype(np.uint8))


POND = {}


def ground_image():
    img = tex_forest(W, H)
    _, clear = field(CLEAR_C, CLEAR_R, 0.35, px(4))
    img.paste(tex_grass(W, H), (0, 0), clear.filter(ImageFilter.GaussianBlur(px(0.5))))
    # Wege
    pm = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(pm)
    d.line(PP([(19.5, 18.2), (19.2, 22), (20.3, 26), (19.8, 31)]), fill=255, width=int(px(1.5)), joint="curve")
    d.line(PP([(20.5, 6), (20.6, 4.6), (25.5, 3.9), (30.2, 5.2), (31.0, 10), (30.6, 19.2)]),
           fill=255, width=int(px(0.9)), joint="curve")
    d.line(PP([(28.2, 16.8), (29.8, 17.5), (30.6, 19.2)]), fill=255, width=int(px(0.8)), joint="curve")
    pm = pm.filter(ImageFilter.GaussianBlur(px(0.25)))
    pm = Image.fromarray((np.clip(np.asarray(pm) / 255.0 * (0.7 + 0.6 * noise(W, H, px(0.6), 3)), 0, 1) * 255)
                         .astype(np.uint8))
    img.paste(tex_dirt(W, H), (0, 0), pm)
    # Teich: Uferschlamm, Wasser nach Tiefe, Glanzlichter, Seerosen, Schilf
    arr, mask = field(POND_C, POND_R, 0.3, px(2))
    POND["arr"] = arr
    shore = mask.filter(ImageFilter.GaussianBlur(px(0.3))).point(lambda v: min(255, v * 5))
    paste_mask(img, shore, lambda w, h: to_img(mix(noise(w, h, px(0.5), 3), (70, 62, 40), (104, 92, 60)) + grain(h, w)))
    bb = mask.getbbox()
    depth = np.asarray(mask.crop(bb).filter(ImageFilter.GaussianBlur(px(1.0)))).astype(np.float32) / 255
    img.paste(tex_water(bb[2] - bb[0], bb[3] - bb[1], depth), bb[:2], mask.crop(bb))
    d = ImageDraw.Draw(img)
    for _ in range(9):
        a, rr = rnd.uniform(0, 2 * math.pi), rnd.uniform(0.3, 0.8)
        x, y = POND_C[0] + POND_R[0] * rr * math.cos(a), POND_C[1] + POND_R[1] * rr * math.sin(a)
        if math.hypot(x - JETTY_C[0], y - JETTY_C[1]) < 1.4:
            continue
        R = px(rnd.uniform(0.15, 0.25))
        s0 = rnd.uniform(0, 360)
        d.pieslice([px(x) - R, px(y) - R, px(x) + R, px(y) + R], s0, s0 + 320, fill=(64, 118, 52), outline=(40, 80, 34))
    for _ in range(90):
        a = rnd.uniform(0, 2 * math.pi)
        x = POND_C[0] + (POND_R[0] + rnd.uniform(-0.1, 0.25)) * math.cos(a)
        y = POND_C[1] + (POND_R[1] + rnd.uniform(-0.1, 0.25)) * math.sin(a)
        if math.hypot(x - JETTY_C[0], y - JETTY_C[1]) < 1.6:
            continue                                         # Steg frei lassen
        for _k in range(3):
            d.line([P((x, y)), (px(x) + rnd.randint(-8, 8), px(y) - rnd.randint(10, 20))],
                   fill=(132 + rnd.randint(-20, 20), 146, 62), width=2)
    # Flaches: Steg, Brunnen, Pavillonboden (erst Schatten, dann zeichnen)
    s = Shadows()
    s.poly(JETTY)
    s.ell(WELL_C, WELL_R)
    s.ell(GAZ_C, GAZ_R + 0.15)
    img = s.apply(img, off=(0.05, 0.07), strength=0.4)
    paste_poly(img, JETTY, rotated(lambda w, h: tex_planks(w, h, (140, 106, 66), 0.2, vertical=True), JETTY_ANGLE),
               outline=(70, 50, 28), ow=3)
    d = ImageDraw.Draw(img)
    for u in (-1.05, 1.05):                                  # Pfaehle
        for t in (-0.38, 0.38):
            x, y = local(JETTY_C, JETTY_ANGLE, u, t)
            d.ellipse([px(x) - 5, px(y) - 5, px(x) + 5, px(y) + 5], fill=(80, 56, 32))
    paste_poly(img, circle(WELL_C, WELL_R, n=32), lambda w, h: tex_flags(w, h, (132, 128, 120), 0.25, (70, 66, 62), 0.5))
    d = ImageDraw.Draw(img)
    d.ellipse([px(WELL_C[0] - 0.5), px(WELL_C[1] - 0.5), px(WELL_C[0] + 0.5), px(WELL_C[1] + 0.5)], fill=(18, 30, 40))
    d.line([P((WELL_C[0] - 0.95, WELL_C[1])), P((WELL_C[0] + 0.95, WELL_C[1]))], fill=(96, 66, 36), width=int(px(0.12)))
    paste_poly(img, circle(GAZ_C, GAZ_R + 0.12, n=48), lambda w, h: tex_planks(w, h, (156, 116, 74), 0.24),
               outline=(84, 60, 34), ow=4)
    # Hohes: Saeulen, Gelaender, Buesche, Holzstapel, dann Pilze obendrauf
    s = Shadows()
    for p in GAZ_PILLARS:
        s.poly(p)
    s.line(GAZ_RAIL, 0.1)
    for c, r in BUSHES:
        s.ell(c, r)
    s.d.rectangle([px(WOODPILE[0]), px(WOODPILE[1]), px(WOODPILE[2]), px(WOODPILE[3])], fill=255)
    s.poly(WAGON)
    for rk in ROCKS:
        s.poly(rk)
    img = s.apply(img, off=(0.12, 0.16), blur=0.1, strength=0.45)
    wagon(img, WAGON_C, WAGON_ANGLE)
    d = ImageDraw.Draw(img)
    for rk in ROCKS:
        felsen(d, rk)
    d.line(PP(GAZ_RAIL), fill=(70, 46, 24), width=int(px(0.16)), joint="curve")
    d.line(PP(GAZ_RAIL), fill=(176, 132, 80), width=int(px(0.07)), joint="curve")
    for p in GAZ_PILLARS:
        d.polygon(PP(p), fill=(170, 164, 150), outline=(96, 92, 84))
    for c, r in BUSHES:
        blob_canopy(d, c, r, base=(54, 98, 44))
    for i, y in enumerate(np.arange(WOODPILE[1] + 0.12, WOODPILE[3] - 0.1, 0.2)):
        for x in np.arange(WOODPILE[0] + 0.12 + (0.1 if i % 2 else 0), WOODPILE[2] - 0.08, 0.2):
            d.ellipse([px(x) - 6, px(y) - 6, px(x) + 6, px(y) + 6], fill=(176, 136, 86), outline=(96, 66, 36), width=2)
    for i in range(11):
        x, y = local(RING, i * 360 / 11, 0.48, 0)
        d.ellipse([px(x) - 8, px(y) - 8, px(x) + 8, px(y) + 8], fill=(204, 50, 46), outline=(120, 30, 26))
        d.ellipse([px(x) - 4, px(y) - 5, px(x) - 1, px(y) - 2], fill=(250, 244, 236))
        d.ellipse([px(x) + 2, px(y) - 1, px(x) + 4, px(y) + 1], fill=(250, 244, 236))
    # Baeume ausserhalb der Lichtung, mit Schatten
    trees = []
    for _ in range(170):
        x, y = rnd.uniform(-1.5, COLS + 1.5), rnd.uniform(-1.5, ROWS + 1.5)
        if ((x - CLEAR_C[0]) / CLEAR_R[0]) ** 2 + ((y - CLEAR_C[1]) / CLEAR_R[1]) ** 2 < 1.12:
            continue
        if 17 < x < 23 and y > 25:
            continue
        trees.append(((x, y), rnd.uniform(1.2, 2.2)))
    s = Shadows()
    for c, r in trees:
        s.ell(c, r * 0.9)
    img = s.apply(img, off=(0.45, 0.55), blur=0.35, strength=0.5)
    d = ImageDraw.Draw(img)
    for c, r in sorted(trees, key=lambda t: t[0][1]):
        blob_canopy(d, c, r, base=(40 + rnd.randint(-6, 6), 78 + rnd.randint(-10, 10), 36))
    return img


TAPROOM_TABLES = [("round", (15.6, 13.4), 0.55, 0), ("rect", (18.6, 13.0), (1.9, 0.9), 10),
                  ("rect", (16.2, 16.1), (2.0, 0.9), -14), ("round", (19.6, 16.0), 0.5, 0)]
THEKE = [(21.5, 11.2), (22.3, 11.2), (22.3, 15.4), (21.5, 15.4)]
KITCHEN_TABLE = ((25.6, 12.3), 1.6, 0.8, 6)
HERD = (26.3, 15.6, 27.85, 17.85)


def eg_image(ground):
    img = ground.copy()
    # Boeden
    paste_poly(img, OUTER_EG, lambda w, h: tex_planks(w, h, (152, 106, 64)))
    paste_poly(img, [(12, 6), (24, 6), (24, 10), (12, 10)], lambda w, h: tex_planks(w, h, (140, 98, 58), vertical=True))
    paste_poly(img, [(24, 10), (28, 10), (28, 18), (24, 18)], lambda w, h: tex_flags(w, h, (138, 128, 112), 0.75))
    paste_poly(img, [(24, 6), (28, 6), (28, 10), (24, 10)], lambda w, h: tex_flags(w, h, (108, 102, 94), 0.6, irregular=0.2))
    d = ImageDraw.Draw(img)
    d.ellipse([px(12.9), px(11.0), px(15.5), px(12.25)], fill=(118, 46, 40), outline=(196, 160, 88), width=4)  # Teppich
    d.ellipse([px(13.2), px(11.18), px(15.2), px(12.07)], outline=(196, 160, 88), width=2)
    # Schatten der Moebel, dann Moebel
    s = Shadows()
    for kind, c, sz, ang in TAPROOM_TABLES:
        if kind == "round":
            s.ell(c, sz)
        else:
            s.poly(box(c, sz[0], sz[1], ang))
    s.ell((10.9, 14.5), 0.65)
    s.poly(THEKE)
    s.poly(box(*KITCHEN_TABLE))
    s.d.rectangle([px(HERD[0]), px(HERD[1]), px(HERD[2]), px(HERD[3])], fill=255)
    img = s.apply(img)
    d = ImageDraw.Draw(img)
    # Kamin an der Nordwand des Schankraums
    d.rectangle([px(13.2), px(10.0), px(15.2), px(10.8)], fill=(116, 110, 102), outline=(64, 60, 56), width=3)
    d.rectangle([px(13.6), px(10.0), px(14.8), px(10.5)], fill=(30, 22, 18))
    for _ in range(26):
        x, y = rnd.uniform(13.7, 14.7), rnd.uniform(10.1, 10.45)
        d.ellipse([px(x) - 3, px(y) - 3, px(x) + 3, px(y) + 3], fill=rnd.choice([(240, 120, 40), (255, 180, 60), (200, 70, 30)]))
    # Theke, Faesser dahinter, Hocker davor
    paste_poly(img, THEKE, lambda w, h: tex_planks(w, h, (110, 70, 38), 0.2, vertical=True), outline=(54, 34, 18), ow=3)
    d = ImageDraw.Draw(img)
    for y in (11.7, 12.5, 13.3):
        barrel(d, (23.4, y), 0.36)
    for y in (11.8, 12.8, 13.8, 14.8):
        stool(d, (21.05, y))
    for kind, c, sz, ang in TAPROOM_TABLES:
        if kind == "round":
            table_round(img, c, sz)
            d = ImageDraw.Draw(img)
            for k in range(4):
                stool(d, local(c, 45 + k * 90 + rnd.uniform(-15, 15), sz + 0.28, 0))
        else:
            table_rect(img, c, sz[0], sz[1], ang)
            d = ImageDraw.Draw(img)
            for u in (-0.45, 0.45):
                for v in (-1, 1):
                    stool(d, local(c, ang, u * sz[0] + rnd.uniform(-0.05, 0.05), v * (sz[1] / 2 + 0.25)))
    # Erker: geschwungene Bank entlang der Rundung + runder Tisch
    bench = arc(BAY_C, BAY_R - 0.42, 112, 248)
    d.line(PP(bench), fill=(96, 62, 32), width=int(px(0.34)), joint="curve")
    d.line(PP(bench), fill=(128, 86, 48), width=int(px(0.2)), joint="curve")
    table_round(img, (10.9, 14.5), 0.65)
    # Kueche
    d = ImageDraw.Draw(img)
    d.rectangle([px(HERD[0]), px(HERD[1]), px(HERD[2]), px(HERD[3])], fill=(108, 102, 96), outline=(60, 56, 52), width=3)
    d.rectangle([px(26.55), px(15.9), px(27.6), px(17.55)], fill=(34, 26, 22))
    for _ in range(18):
        x, y = rnd.uniform(26.7, 27.45), rnd.uniform(16.9, 17.45)
        d.ellipse([px(x) - 3, px(y) - 3, px(x) + 3, px(y) + 3], fill=rnd.choice([(240, 120, 40), (255, 170, 60)]))
    d.ellipse([px(26.75), px(16.0), px(27.4), px(16.65)], fill=(46, 44, 46), outline=(20, 20, 22), width=3)  # Kessel
    table_rect(img, *KITCHEN_TABLE)
    d = ImageDraw.Draw(img)
    d.rectangle([px(26.4), px(10.12), px(27.85), px(10.5)], fill=(104, 70, 38), outline=(60, 40, 20), width=2)  # Regal
    for x in np.arange(26.55, 27.8, 0.22):
        d.ellipse([px(x) - 5, px(10.2), px(x) + 5, px(10.42)], fill=rnd.choice([(180, 170, 150), (120, 90, 60), (90, 120, 90)]))
    for c in ((27.4, 13.5), (27.55, 14.25)):
        sack(d, c)
    barrel(d, (24.6, 17.3), 0.34)
    # Lager
    d.rectangle([px(25.85), px(6.85), px(27.15), px(8.15)], fill=(26, 20, 16), outline=(96, 66, 36), width=5)  # Falltuer
    ladder(d, LADDER)
    for c in ((24.5, 9.45), (24.5, 8.75)):
        barrel(d, c)
    crate(img, (27.45, 9.25), 0.75, 10)
    crate(img, (26.7, 9.4), 0.55, -6)
    crate(img, (27.5, 6.6), 0.6, 0)
    d = ImageDraw.Draw(img)
    sack(d, (25.0, 6.55))
    # Flur
    stairs(d, *STAIRS)
    d.rectangle([px(16.6), px(6.25), px(18.6), px(6.75)], fill=(110, 74, 40), outline=(60, 40, 20), width=2)  # Bank
    crate(img, (21.9, 6.65), 0.6, 4)
    img = draw_walls(img, [(OUTER_EG, True, 0.3)] + [(w, False, 0.2) for w in EG_WALLS], EG_DOORS, EG_WINDOWS)
    glow(img, (14.2, 10.6), 1.2, (255, 150, 60), 0.35)
    return img


BEDS = [((16.8, 7.3), 1.0, 2.0, 0), ((21.2, 7.3), 1.0, 2.0, 0), ((22.8, 7.3), 1.0, 2.0, 0), ((27.2, 7.4), 1.0, 2.0, 3),
        ((13.4, 17.2), 2.0, 1.0, 0), ((19.3, 17.2), 2.0, 1.0, 0), ((21.75, 17.2), 2.0, 1.0, -4), ((27.2, 16.6), 1.0, 2.0, 0)]
BLANKETS = [(120, 46, 46), (54, 84, 120), (70, 104, 60), (120, 96, 46), (100, 60, 110), (54, 84, 120), (120, 46, 46), (150, 120, 50)]


def og_image(ground):
    img = ground.point(lambda v: int(v * 0.42)).filter(ImageFilter.GaussianBlur(1.5))
    paste_poly(img, BAY, tex_shingles)                                     # Erkerdach von oben
    paste_poly(img, OUTER_OG, lambda w, h: tex_planks(w, h, (140, 98, 60)))
    paste_poly(img, [(16, 10), (28, 10), (28, 13), (16, 13)], lambda w, h: tex_planks(w, h, (132, 92, 56), vertical=True))
    d = ImageDraw.Draw(img)
    d.rectangle([px(16.4), px(10.9), px(27.6), px(12.1)], fill=(122, 38, 38), outline=(200, 160, 80), width=3)  # Laeufer
    d.rectangle([px(24.3), px(14.3), px(26.4), px(15.6)], fill=(60, 74, 112), outline=(190, 170, 110), width=3)
    s = Shadows()
    for c, w, h, a in BEDS:
        s.poly(box(c, w, h, a))
    s.poly(box((16.6, 14.4), 0.9, 0.9, 8))
    s.poly(box((24.4, 17.2), 1.8, 0.7, -5))
    img = s.apply(img)
    stairs(ImageDraw.Draw(img), *STAIRS)
    for (c, w, h, a), col in zip(BEDS, BLANKETS):
        bed(img, c, w, h, a, col)
    crate(img, (19.0, 6.45), 0.6, 0)                                          # Truhen
    crate(img, (25.0, 6.45), 0.6, 0)
    table_round(img, (24.9, 8.6), 0.4)
    table_rect(img, (16.6, 14.4), 0.9, 0.9, 8)
    d = ImageDraw.Draw(img)
    d.rectangle([px(12.25), px(13.2), px(13.9), px(13.75)], fill=(92, 60, 32), outline=(50, 32, 16), width=2)  # Schrank
    table_rect(img, (24.4, 17.2), 1.8, 0.7, -5)
    crate(img, (27.4, 13.6), 0.55, 0)                                         # Geldtruhe
    img = draw_walls(img, [(OUTER_OG, True, 0.3)] + [(w, False, 0.18) for w in OG_WALLS],
                     OG_DOORS + OG_LOCKED, OG_WINDOWS)
    return img


KELLER_BARRELS = [(20.7, 6.7), (21.45, 6.7), (22.2, 6.7), (20.7, 7.45), (27.35, 9.0), (27.35, 9.75), (27.35, 10.5)]


def keller_image():
    img = tex_rock(W, H)
    floor = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(floor)
    d.polygon(PP(KELLER), fill=255)
    d.polygon(PP(VAULT), fill=255)
    paste_mask(img, floor, lambda w, h: tex_flags(w, h, (92, 88, 80), 0.6, (40, 37, 34)))
    d = ImageDraw.Draw(img)
    d.ellipse([px(VAULT_C[0] - 1.3), px(VAULT_C[1] - 1.3), px(VAULT_C[0] + 1.3), px(VAULT_C[1] + 1.3)],
              outline=(110, 190, 190), width=3)                                # Runenkreis
    for k in range(12):
        x, y = local(VAULT_C, k * 30, 1.15, 0)
        d.line([(px(x) - 4, px(y) - 4), (px(x) + 4, px(y) + 4)], fill=(110, 190, 190), width=2)
    s = Shadows()
    for st in STONES:
        s.poly(st)
    for c in KELLER_BARRELS:
        s.ell(c, 0.34)
    img = s.apply(img, off=(0.1, 0.13), strength=0.55)
    d = ImageDraw.Draw(img)
    for st, a in zip(STONES, (10, 61, 113, 164, 216, 267, 319)):
        d.polygon(PP(st), fill=(150, 150, 160), outline=(84, 84, 92))
        cx, cy = sum(p[0] for p in st) / 4, sum(p[1] for p in st) / 4
        d.polygon(PP(box((cx - 0.04, cy - 0.04), 0.16, 0.3, a)), fill=(182, 182, 192))
    for c in KELLER_BARRELS:
        barrel(d, c)
    d.rectangle([px(23), px(8.4), px(25.6), px(9.0)], fill=(96, 66, 38), outline=(54, 36, 18), width=2)  # Regal
    for x in np.arange(23.15, 25.5, 0.25):
        d.ellipse([px(x) - 6, px(8.5), px(x) + 6, px(8.9)], fill=rnd.choice([(170, 160, 140), (120, 90, 60), (160, 60, 50)]))
    crate(img, (21.2, 13.2), 0.7, 12)
    crate(img, (22.0, 13.35), 0.6, -8)
    d = ImageDraw.Draw(img)
    for c in ((26.6, 13.3), (27.3, 13.2)):
        sack(d, c)
    ladder(d, LADDER)
    img = draw_walls(img, [(KELLER, True, 0.36), (VAULT, False, 0.36)], KELLER_DOORS, [],
                     tex=lambda w, h: tex_flags(w, h, (104, 98, 90), 0.28, (48, 44, 40), 0.5))
    glow(img, VAULT_C, 1.4, (120, 220, 230), 0.25)
    return img


# ================================================================ Datei
def pond_cells():
    """Teichfelder als schwieriges Gelaende, ohne die Felder, die der Steg bedeckt."""
    arr = POND["arr"]
    cells = []
    for c in range(COLS):
        for r in range(ROWS):
            if arr[int(px(r + 0.5)), int(px(c + 0.5))] <= 0.5:
                continue
            on_jetty = sum(in_poly(c + u, r + v, JETTY) for u in (0.2, 0.5, 0.8) for v in (0.2, 0.5, 0.8))
            if on_jetty < 3:
                cells.append((c, r))
    return cells


def build(stil="standard"):
    ground = ground_image()
    m = NsMap('Waldtaverne "Zum Moosigen Krug"', COLS, ROWS, opacity=0.18, color="#000000")
    m.settings(light="bright", roomsDark=True, fog="dynamic", lighting=True,
               worldShadow=True, sunFrom="NW", shadowLength=15,   # NW wie die gemalten Schatten
               contrast=0.5, softness=2)

    # ---- Erdgeschoss (Basis) ----
    eg = m.level("eg", "Erdgeschoss", 0, image=stilisieren(eg_image(ground), stil))
    eg.wall(OUTER_EG, closed=True)                                  # inkl. rundem Erker
    for poly in EG_WALLS:
        eg.wall(poly)
    for a, b in EG_DOORS:
        eg.door(a, b)
    for a, b in EG_WINDOWS:
        eg.window(a, b, milky=True)                                 # Butzenglas
    # Sichtbare Hindernisse: Spieler sehen das Ding selbst, Schatten nur dahinter.
    for c, r in BUSHES:
        eg.obstacle(circle(c, r * 0.85), kind="cover")              # Busch: halbe Deckung
    eg.obstacle(WAGON)                                               # Fuhrwerk
    for rk in ROCKS:
        eg.obstacle(rk)                                              # Felsen
    eg.fence(circle(WELL_C, WELL_R), closed=True)                    # Brunnenrand
    eg.fence(GAZ_RAIL)                                               # Pavillon-Gelaender, offen
    for p in GAZ_PILLARS:
        eg.obstacle(p)                                               # Saeulen
    eg.terrain("difficult", cells=pond_cells())
    eg.light((14.2, 10.6), bright=10, dim=25, color="#ff9a4d", switchable=False)    # Kamin
    eg.light((19.0, 14.2), preset="lantern", switchable=True, icon="switch")        # Schankraum
    eg.light((10.9, 14.5), preset="candle")                                         # Erkertisch
    eg.light((27.1, 16.7), bright=5, dim=15, color="#ffb066", switchable=False)     # Herd
    eg.light((19.0, 8.0), preset="candle")                                          # Flur
    eg.light((19.0, 18.7), preset="lantern", icon="lantern")                        # Eingang aussen
    eg.light(GAZ_C, preset="lantern", on=False, switchable=True, icon="lantern")    # Pavillon
    eg.light(RING, bright=0, dim=10, color="#9be7ff", switchable=False)             # Feenring

    # ---- Obergeschoss ----
    og = m.level("og", "Obergeschoss", 1, image=stilisieren(og_image(ground), stil))
    og.wall(OUTER_OG, closed=True)
    for poly in OG_WALLS:
        og.wall(poly)
    for a, b in OG_DOORS:
        og.door(a, b)
    for a, b in OG_LOCKED:
        og.door(a, b, locked=True)
    for a, b in OG_WINDOWS:
        og.window(a, b, milky=True)
    og.light((21.0, 11.5), preset="candle")
    for at in ((19.0, 8.2), (25.0, 8.2), (15.0, 15.5), (20.5, 15.5)):
        og.light(at, preset="candle", on=False)
    og.light((25.4, 15.4), preset="candle")

    # ---- Keller ----
    k = m.level("keller", "Keller", -1, image=stilisieren(keller_image(), stil))
    k.wall(KELLER, closed=True)
    k.wall(VAULT)                                                    # Gang + runde Kammer
    for a, b in KELLER_DOORS:
        k.door(a, b)
    for st in STONES:
        k.obstacle(st)                                               # Menhire
    k.light((24.0, 11.0), preset="torch", on=False)
    k.light(VAULT_C, bright=0, dim=10, color="#9be7ff", switchable=False)

    # ---- Uebergaenge ----
    m.transition("stairs", ("eg", (14, 8)), ("og", (14, 8)), name="Treppe")
    m.transition("ladder", ("eg", LADDER), ("keller", LADDER), name="Leiter zum Keller")
    m.transition("portal", ("eg", (int(RING[0]), int(RING[1]))),
                 ("keller", (int(VAULT_C[0]), int(VAULT_C[1]))), name="Feenring")
    return m


if __name__ == "__main__":
    # python beispiel_taverne.py [ausgabe.nsmap] [--stil NAME]
    args, stil = sys.argv[1:], "standard"
    if "--stil" in args:
        i = args.index("--stil")
        stil = args[i + 1]
        del args[i:i + 2]
    if stil not in STILE:
        sys.exit("unbekannter Stil %r - moeglich: %s" % (stil, ", ".join(STILE)))
    out = args[0] if args else "taverne.nsmap"
    m = build(stil)
    m.save(out)
    print(out, os.path.getsize(out) // 1024, "KB")
    print(preview(m.d, os.path.splitext(out)[0] + "_vorschau.png", max_width=2400))
