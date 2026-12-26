#!/usr/bin/env python3
"""nsmap.py - NerdShelf-Kartendateien (.nsmap) bauen, pruefen, ansehen und konvertieren.

Format-Beschreibung: README.md in diesem Ordner.
Nur Standardbibliothek; Pillow (pip install pillow) wird fuer `preview`
und fuer Bilder als PIL.Image gebraucht.

Kommandozeile:
  python nsmap.py check   karte.nsmap       (auch Homebrew-Dateien: python nsmap.py check abenteuer.nsbrew)
  python nsmap.py preview karte.nsmap [-o vorschau.png]
  python nsmap.py from-uvtt eg.dd2vtt [og.dd2vtt ...] [--names "Erdgeschoss,Obergeschoss"]
                           [--floors "0,1"] [--name "Karte"] -o karte.nsmap
  python nsmap.py from-foundry szene.json --image hintergrund.webp [--name "Karte"] -o karte.nsmap

Als Bibliothek:
  from nsmap import NsMap
  m = NsMap("Taverne", cols=30, rows=20)
  eg = m.level("eg", "Erdgeschoss", 0, image="eg.png")
  eg.room(5, 4, 12, 8)                      # geschlossener Raum
  eg.door((10, 4), (11, 4))                 # Tuer AUF der Wand
  eg.window((17, 6), (17, 7))
  eg.light((8.5, 7.5), preset="torch")
  og = m.level("og", "Obergeschoss", 1, image="og.png")
  m.transition("stairs", ("eg", (15, 10)), ("og", (15, 10)), name="Treppe")
  m.save("taverne.nsmap")                   # prueft vorher

DM-Marker (nur der DM sieht sie) und mitgelieferte NPCs/Items:
  m.homebrew(monster=[{"name": "Waerter Grimm", "cr": "1", "hp": {"average": 27}}],
             item=[{"name": "Rostiger Schluessel", "type": "G"}])
  eg.marker((12.5, 8.5), "Kammer", icon="npc", entries=[
      "Geruch nach Rauch erwaehnen",                               # Stichpunkt
      roll(skill="Perception", dc=14, label="Falltuer"),
      creature("Waerter Grimm", note="redet nur gegen Gold"),
      item("Rostiger Schluessel"),
      handout("Brief", "**Morgen um Mitternacht.**", language="elvish"),
      handout(ref="Brief des Waerters"),                         # vorbereitetes Handout
  ])

Rundungen und frei platzierte Formen (Kommazahlen ueberall erlaubt):
  from nsmap import circle, arc, ellipse, box, segment, on_segment
  turm = circle((10, 10), 4)                # Punktliste, ca. 1 Punkt pro Feld Umfang
  eg.wall(turm, closed=True)
  eg.door(*segment(turm, 6))                # Tuer auf EINEM geraden Teilstueck
  eg.wall(box((6.3, 12.1), 0.4, 0.4, 30), closed=True, noRoof=True)   # gedrehte Saeule
"""
import argparse
import base64
import json
import math
import os
import re
import struct
import sys

FORMAT = "nerdshelf-map"
VERSION = 1

WALL_TYPES = ("wall", "door", "window", "fence", "cover", "shadow")
LIGHT_PRESETS = {  # wie im Spieltisch: hell / daemmrig in ft
    "torch": (20, 40, "#ffb866"),
    "lantern": (30, 60, "#ffd9a0"),
    "candle": (5, 10, "#ffe0b0"),
}
LIGHT_ICONS = ("switch", "torch", "lantern", "candle")
TRANSITION_KINDS = ("stairs", "ladder", "portal")
MARKER_ICONS = ("event", "note", "letter", "treasure", "trap", "npc", "combat", "secret", "puzzle")
ENTRY_TYPES = ("note", "text", "roll", "handout", "item", "creature")
ABILITIES = ("str", "dex", "con", "int", "wis", "cha")
SKILLS = ("Acrobatics", "Animal Handling", "Arcana", "Athletics", "Deception", "History", "Insight",
          "Intimidation", "Investigation", "Medicine", "Nature", "Perception", "Performance", "Persuasion",
          "Religion", "Sleight of Hand", "Stealth", "Survival")
LANGUAGES = ("common", "dwarvish", "elvish", "giant", "gnomish", "goblin", "halfling", "orc", "abyssal",
             "celestial", "draconic", "deepspeech", "infernal", "primordial", "sylvan", "undercommon",
             "druidic", "thievescant")
HOMEBREW_KEYS = ("monster", "item", "spell", "spellList", "background", "race", "class", "subclass",
                 "classFeature", "subclassFeature", "feat", "optionalfeature", "handout")
COMPASS = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")
# Verweis auf ein Bild, das schon in der App liegt (Dateien aus "An Claude")
IMAGE_REF = re.compile(r"^nerdshelf:karte/[^/\s]+/[^/\s]+$")


# --------------------------------------------------------------- Bilder ----
def _mime(data):
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def image_size(data):
    """(breite, hoehe) fuer PNG/JPEG/WebP ohne Pillow; None wenn unbekannt."""
    mime = _mime(data)
    try:
        if mime == "image/png":
            return struct.unpack(">II", data[16:24])
        if mime == "image/webp":
            chunk = data[12:16]
            if chunk == b"VP8X":
                w = 1 + int.from_bytes(data[24:27], "little")
                h = 1 + int.from_bytes(data[27:30], "little")
                return w, h
            if chunk == b"VP8L":
                b = int.from_bytes(data[21:25], "little")
                return (b & 0x3FFF) + 1, ((b >> 14) & 0x3FFF) + 1
            if chunk == b"VP8 ":
                w, h = struct.unpack("<HH", data[26:30])
                return w & 0x3FFF, h & 0x3FFF
        if mime == "image/jpeg":
            i = 2
            while i < len(data):
                if data[i] != 0xFF:
                    i += 1
                    continue
                marker = data[i + 1]
                seglen = struct.unpack(">H", data[i + 2:i + 4])[0]
                if marker in (0xC0, 0xC1, 0xC2):
                    h, w = struct.unpack(">HH", data[i + 5:i + 9])
                    return w, h
                i += 2 + seglen
    except Exception:
        return None
    return None


def to_data_url(image, quality=90):
    """Pfad, Bytes oder PIL.Image -> data:-URL.
    PIL-Bilder ohne Transparenz werden als JPEG gespeichert (kleinere Datei),
    mit Transparenz als PNG."""
    if image is None:
        return None
    if isinstance(image, str) and image.startswith("data:"):
        return image
    if hasattr(image, "save"):  # PIL.Image
        import io
        buf = io.BytesIO()
        if image.mode in ("RGBA", "LA", "P"):
            image.save(buf, format="PNG", optimize=True)
        else:
            image.convert("RGB").save(buf, format="JPEG", quality=quality, optimize=True)
        data = buf.getvalue()
    elif isinstance(image, (bytes, bytearray)):
        data = bytes(image)
    else:
        with open(image, "rb") as f:
            data = f.read()
    mime = _mime(data)
    if not mime:
        raise ValueError("Bild muss PNG, JPEG oder WebP sein")
    return "data:%s;base64,%s" % (mime, base64.b64encode(data).decode("ascii"))


def data_url_bytes(url):
    if not url:
        return None
    b64 = url.split(",", 1)[1] if url.startswith("data:") else url
    return base64.b64decode(b64)


# --------------------------------------------------------------- Geometrie -
# Winkel in Grad wie auf dem Bild: 0 = rechts (Osten), 90 = unten (Sueden),
# im Uhrzeigersinn. Alle Ergebnisse sind Punktlisten in Feldern.
def _segs_for(length, n):
    return n if n else max(3, int(round(length)))


def circle(center, r, n=None, start=0.0):
    """Kreis als Punktliste (mit closed=True verwenden). Ohne n so viele Ecken,
    dass jedes gerade Teilstueck etwa 1 Feld lang ist (mindestens 12)."""
    n = max(12, _segs_for(2 * math.pi * r, n))
    return [(round(center[0] + r * math.cos(math.radians(start + i * 360 / n)), 4),
             round(center[1] + r * math.sin(math.radians(start + i * 360 / n)), 4)) for i in range(n)]


def ellipse(center, rx, ry, n=None, start=0.0):
    """Ellipse als Punktliste (mit closed=True verwenden)."""
    n = max(12, _segs_for(math.pi * (rx + ry), n))
    return [(round(center[0] + rx * math.cos(math.radians(start + i * 360 / n)), 4),
             round(center[1] + ry * math.sin(math.radians(start + i * 360 / n)), 4)) for i in range(n)]


def arc(center, r, a0, a1, n=None):
    """Kreisbogen von Winkel a0 nach a1 (im Uhrzeigersinn), beide Endpunkte
    enthalten. Fuer Rundungen, Erker, Tuerme, Hoehlenwaende."""
    span = (a1 - a0) % 360 or 360
    n = _segs_for(2 * math.pi * r * span / 360, n)
    return [(round(center[0] + r * math.cos(math.radians(a0 + span * i / n)), 4),
             round(center[1] + r * math.sin(math.radians(a0 + span * i / n)), 4)) for i in range(n + 1)]


def box(center, w, h, angle=0.0):
    """Rechteck mit Mittelpunkt, Breite, Hoehe und Drehung in Grad, zum Beispiel
    fuer schraege Waende, Saeulen oder frei gedrehte Moebel."""
    a = math.radians(angle)
    ca, sa = math.cos(a), math.sin(a)
    pts = []
    for dx, dy in ((-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)):
        pts.append((round(center[0] + dx * ca - dy * sa, 4), round(center[1] + dx * sa + dy * ca, 4)))
    return pts


def segment(points, i, closed=True):
    """Das i-te gerade Teilstueck eines Linienzugs als (a, b). Tueren und Fenster
    in runden Waenden setzt man genau auf ein solches Teilstueck:
        turm = circle((10, 10), 4); lv.wall(turm, closed=True); lv.door(*segment(turm, 3))"""
    n = len(points)
    j = (i + 1) % n if closed else i + 1
    return tuple(points[i % n]), tuple(points[j])


def on_segment(a, b, p, q):
    """Stueck des Wandstuecks a-b von Anteil p bis q (0..1), etwa fuer eine
    schmale Tuer mitten in einer langen schraegen Wand: door(*on_segment(a, b, 0.4, 0.6))."""
    return ((a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p),
            (a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q))


# --------------------------------------------------------------- Bauen -----
def _p(p):
    return [round(float(p[0]), 4), round(float(p[1]), 4)]


class Level:
    def __init__(self, data):
        self.d = data

    def _wall(self, kind, points, closed=False, **props):
        w = {"type": kind, "points": [_p(p) for p in points]}
        if closed:
            w["closed"] = True
        w.update({k: v for k, v in props.items() if v is not None})
        self.d.setdefault("walls", []).append(w)
        return w

    def wall(self, points, closed=False, **props):
        return self._wall("wall", points, closed, **props)

    def room(self, x, y, w, h, **props):
        """Geschlossener rechteckiger Raum (Wand entlang der Feldkanten)."""
        return self.wall([(x, y), (x + w, y), (x + w, y + h), (x, y + h)], closed=True, **props)

    # Geschlossene Zaun-/Busch-/Schatten-Zuege stehen meist im Freien: ohne
    # noRoof wuerde "Raeume dunkel" ihr Inneres wie einen Raum abdunkeln.
    def fence(self, points, closed=False, **props):
        if closed:
            props.setdefault("noRoof", True)
        return self._wall("fence", points, closed, **props)

    def cover(self, points, closed=False, **props):
        if closed:
            props.setdefault("noRoof", True)
        return self._wall("cover", points, closed, **props)

    def shadow(self, points, closed=False, **props):
        if closed:
            props.setdefault("noRoof", True)
        return self._wall("shadow", points, closed, **props)

    def obstacle(self, points, kind="wall", **props):
        """Sichtbares Hindernis: Baum, Felsen, Wagen, Saeule, Statue, Kistenstapel.
        Geschlossene Form mit seeThrough + noRoof: Man sieht das Ding selbst,
        Schatten und Sichtschutz fallen nur dahinter. kind="wall" blockiert auch
        Bewegung, kind="cover" (Busch) nicht, kind="shadow" nur Licht.
        Form moeglichst konvex: box(), circle() oder ein einfaches Vieleck."""
        props.setdefault("seeThrough", True)
        props.setdefault("noRoof", True)
        return self._wall(kind, points, True, **props)

    def door(self, a, b, open=False, locked=False, **props):
        return self._wall("door", [a, b], open=open or None, locked=locked or None, **props)

    def window(self, a, b, open=False, milky=False, color=None, **props):
        return self._wall("window", [a, b], open=open or None, milky=milky or None, color=color, **props)

    def light(self, at, preset=None, bright=None, dim=None, color=None, on=None,
              switchable=None, icon=None, height_ft=None):
        l = {"at": _p(at)}
        for k, v in (("preset", preset), ("bright", bright), ("dim", dim), ("color", color), ("on", on),
                     ("switchable", switchable), ("icon", icon), ("heightFt", height_ft)):
            if v is not None:
                l[k] = v
        self.d.setdefault("lights", []).append(l)
        return l

    def terrain(self, kind, cells=None, rects=None, height_ft=None, visible=True, open_edges=None):
        """open_edges (nur climb): [(spalte, zeile, "N"|"E"|"S"|"W"), ...] - Kanten,
        ueber die man ohne Klettern hinauf/hinunter kommt (Rampe, Treppe, Leiter)."""
        t = {"kind": kind}
        if cells:
            t["cells"] = [[int(c), int(r)] for c, r in cells]
        if rects:
            t["rects"] = [[int(v) for v in r] for r in rects]
        if height_ft is not None:
            t["heightFt"] = height_ft
        if open_edges:
            t["openEdges"] = [[int(c), int(r), str(s).upper()] for c, r, s in open_edges]
        if not visible:
            t["visible"] = False
        self.d.setdefault("terrain", []).append(t)
        return t

    def darkness(self, at, radius):
        self.d.setdefault("darkness", []).append({"at": _p(at), "radius": radius})

    def marker(self, at, title, icon="event", entries=None, remind_ft=None, pin=None, color=None):
        """DM-Marker: nur der DM sieht ihn. entries: Texte (= Stichpunkte) und
        roll()/text()/handout()/item()/creature(). pin=(titel, text): Spieler
        sehen an der Stelle eine Stecknadel mit genau diesem Text."""
        mk = {"at": _p(at), "title": title, "icon": icon, "entries": list(entries or [])}
        if remind_ft is not None:
            mk["remindFt"] = remind_ft
        if pin:
            mk["pin"] = {"title": pin[0], "text": pin[1] if len(pin) > 1 else ""}
        if color:
            mk["color"] = color
        self.d.setdefault("markers", []).append(mk)
        return mk

    def token(self, at, ref, name=None, hidden=False, disposition=None, statblock=None):
        """Fertig aufgestellte Figur (NPC/Monster), at = Mitte in Feldern, z. B. (12.5, 8.5).
        ref = Name aus homebrew(monster=[...]) oder dem Kompendium ("Goblin"). name: Anzeigename
        ("Goblin 2"). hidden=True: nur der DM sieht sie, bis er sie aufdeckt. disposition:
        hostile, neutral oder friendly (Farbe)."""
        t = {"at": _p(at)}
        if ref:
            t["ref"] = ref
        if statblock:
            t["statblock"] = statblock
        if name:
            t["name"] = name
        if hidden:
            t["hidden"] = True
        if disposition:
            t["disposition"] = disposition
        self.d.setdefault("tokens", []).append(t)
        return t


# Eintraege fuer Level.marker(...)
def text(body, title=""):
    return {"type": "text", "title": title, "text": body}


def roll(skill=None, dc=None, label="", ability=None, save=False, formula=None):
    """roll(skill="Perception", dc=14) | roll(ability="dex", save=True, dc=12) | roll(formula="2d6")"""
    r = {"type": "roll", "label": label}
    if formula:
        r["formula"] = formula
    elif save:
        r.update(mode="save", ability=ability or "dex")
    elif skill:
        r["skill"] = skill
    else:
        r.update(mode="check", ability=ability or "wis")
    if dc is not None and not formula:
        r["dc"] = dc
    return r


def handout(title="", body="", language=None, image=None, ref=None):
    """Brief/Bild, geheim bis der DM ihn zeigt. body: Markdown. image: Pfad, Bytes oder PIL.Image.
    ref: Name eines vorbereiteten Handouts (homebrew der Datei oder Homebrew des DM) statt Text/Bild."""
    if ref:
        h = {"type": "handout", "ref": ref}
        if title:
            h["title"] = title
        return h
    h = {"type": "handout", "title": title, "body": body}
    if language:
        h["language"] = language
    if image is not None:
        h["image"] = image if isinstance(image, str) and image.startswith(("data:", "http")) else to_data_url(image)
    return h


def item(ref, note=""):
    return {"type": "item", "ref": ref, "note": note}


def creature(ref, count=1, note=""):
    return {"type": "creature", "ref": ref, "count": count, "note": note}


class NsMap:
    def __init__(self, name, cols, rows, **grid_style):
        self.d = {"format": FORMAT, "version": VERSION, "name": name,
                  "grid": dict({"cols": int(cols), "rows": int(rows)}, **grid_style),
                  "settings": {}, "levels": [], "transitions": []}

    @classmethod
    def load(cls, path):
        m = cls.__new__(cls)
        with open(path, encoding="utf-8") as f:
            m.d = json.load(f)
        return m

    def settings(self, **kw):
        """light, roomsDark, fog, lighting, worldShadow, sunFrom, shadowLength (ft, 0 = bis zum Rand), contrast, softness"""
        self.d["settings"].update(kw)

    def level(self, id, name, floor, image=None):
        lv = {"id": id, "name": name, "floor": int(floor)}
        if image is not None:
            lv["image"] = to_data_url(image)
        self.d["levels"].append(lv)
        return Level(lv)

    def get_level(self, id):
        for lv in self.d["levels"]:
            if lv.get("id") == id:
                return Level(lv)
        raise KeyError(id)

    def target(self, kampagne, name=None, karte=None, karte_name=None):
        """Ziel in NerdShelf: Kampagne (Id aus nerdshelf_kampagnen), optional die Karte, die ersetzt wird.
        Steht als erstes Feld in der Datei. NerdShelf uebernimmt die Karte dann selbst, auch als Download
        (wenn das Abholen aus dem Download-Ordner eingeschaltet ist)."""
        z = {"kampagne": str(kampagne)}
        if name:
            z["kampagneName"] = str(name)
        if karte:
            z["karte"] = str(karte)
        if karte_name:
            z["karteName"] = str(karte_name)
        rest = {k: v for k, v in self.d.items() if k != "ziel"}
        self.d = dict({"ziel": z}, **rest)
        return z

    def homebrew(self, **lists):
        """Mitgeliefertes Homebrew: homebrew(monster=[...], item=[...], handout=[...]) im Aufbau einer .nsbrew.
        Bilder: monster["token"] / item["image"] / handout["image"] = "bild:<name>.svg" (gezeichnet und
        abgelegt mit nerdshelf_svg_speichern) oder to_data_url("grimm.png")."""
        hb = self.d.setdefault("homebrew", {})
        for k, v in lists.items():
            if k not in HOMEBREW_KEYS:
                raise ValueError("homebrew: %s unbekannt (%s)" % (k, ", ".join(HOMEBREW_KEYS)))
            hb.setdefault(k, []).extend(v)
        return hb

    def transition(self, kind, a, b, name="", one_way=False):
        """a/b = (ebenen_id, (spalte, zeile))"""
        t = {"kind": kind, "from": {"level": a[0], "cell": [int(a[1][0]), int(a[1][1])]},
             "to": {"level": b[0], "cell": [int(b[1][0]), int(b[1][1])]}}
        if name:
            t["name"] = name
        if one_way:
            t["oneWay"] = True
        self.d["transitions"].append(t)
        return t

    def validate(self):
        return validate(self.d)

    def save(self, path, strict=True):
        errors, warnings = self.validate()
        for w in warnings:
            print("Hinweis:", w)
        if errors and strict:
            raise ValueError("Kartendatei ungueltig:\n  " + "\n  ".join(errors))
        with open(path, "w", encoding="utf-8") as f:
            json.dump(self.d, f, ensure_ascii=False, separators=(",", ":"))
        return path


# --------------------------------------------------------------- Pruefen ---
def _pt(p):
    if isinstance(p, (list, tuple)) and len(p) >= 2:
        try:
            return float(p[0]), float(p[1])
        except (TypeError, ValueError):
            return None
    if isinstance(p, dict) and "x" in p and "y" in p:
        return float(p["x"]), float(p["y"])
    return None


def _wall_segments(walls):
    """Alle geraden Teilstuecke der festen Waende (ohne Tueren/Fenster)."""
    out = []
    for w in walls:
        if w.get("type") in ("door", "window"):
            continue
        pts = [_pt(p) for p in (w.get("points") or [w.get("from"), w.get("to")])]
        if any(p is None for p in pts) or len(pts) < 2:
            continue
        if w.get("closed") and len(pts) > 2:
            pts = pts + [pts[0]]
        out += list(zip(pts, pts[1:]))
    return out


def _lies_on(p, q, a, b, tol=0.03):
    """Liegen p und q (beide) auf dem Stueck a-b? tol in Feldern."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    l2 = dx * dx + dy * dy
    if l2 < 1e-9:
        return False
    ln = math.sqrt(l2)
    for x, y in (p, q):
        if abs((x - a[0]) * dy - (y - a[1]) * dx) / ln > tol:
            return False
        t = ((x - a[0]) * dx + (y - a[1]) * dy) / l2
        if t < -tol / ln or t > 1 + tol / ln:
            return False
    return True


def _closed_pts(w):
    """Punkte einer geschlossenen Form (closed oder erster == letzter Punkt), sonst None."""
    pts = [_pt(p) for p in (w.get("points") or [])]
    if len(pts) < 3 or any(p is None for p in pts):
        return None
    if w.get("closed"):
        return pts
    if abs(pts[0][0] - pts[-1][0]) < 1e-6 and abs(pts[0][1] - pts[-1][1]) < 1e-6:
        return pts[:-1]
    return None


def _area(pts):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1]))) / 2


def _terrain_cells(t):
    cells = {(int(c[0]), int(c[1])) for c in t.get("cells") or [] if _pt(c)}
    for r in t.get("rects") or []:
        if isinstance(r, (list, tuple)) and len(r) >= 4:
            c0, r0, w, h = (int(round(float(v))) for v in r[:4])
            cells |= {(c0 + i, r0 + j) for i in range(w) for j in range(h)}
    return cells


BLOCKING = ("wall", "both")
GAP_MAX = 0.75      # Felder: kleinere Abstaende zwischen Wandende und Wand sind wohl Versehen
TOUCH = 0.04        # so nah gilt als angeschlossen
LIGHT_IN_WALL = 0.12


def _dist_seg(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    l2 = dx * dx + dy * dy
    t = 0.0 if l2 < 1e-12 else max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)


def _cross(a, b, c, d):
    """Schneiden sich a-b und c-d (auch beruehrend)?"""
    def o(p, q, r):
        v = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
        return 0 if abs(v) < 1e-9 else (1 if v > 0 else -1)
    o1, o2, o3, o4 = o(a, b, c), o(a, b, d), o(c, d, a), o(c, d, b)
    if o1 != o2 and o3 != o4:
        return True
    return False


def _inside(p, poly):
    x, y = p
    inside = False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            inside = not inside
    return inside


def _wall_pts(w):
    pts = [_pt(p) for p in (w.get("points") or [w.get("from"), w.get("to")])]
    return pts if len(pts) >= 2 and all(pts) else None


def wall_checks(lv, cols, rows, transitions, tag):
    """Typische Versehen: Wandenden knapp neben einer Wand (Licht faellt durch),
    Lichter in einer Wand, geschlossene Raeume mit Inhalt, aber ohne Zugang."""
    W = []
    walls = lv.get("walls") or []
    segs = []      # (a, b, index) aller Linien ausser Deckung/Schatten
    for i, w in enumerate(walls):
        if w.get("type", "wall") in ("cover", "shadow"):
            continue
        pts = _wall_pts(w)
        if not pts:
            continue
        if w.get("closed") and len(pts) > 2:
            pts = pts + [pts[0]]
        segs += [(a, b, i) for a, b in zip(pts, pts[1:])]
    edge = lambda p: p[0] <= 0.05 or p[1] <= 0.05 or p[0] >= cols - 0.05 or p[1] >= rows - 0.05
    gaps = []      # gemeldete Enden: dieselbe Luecke nur einmal
    for i, w in enumerate(walls):
        if w.get("type", "wall") not in BLOCKING or w.get("closed") or w.get("seeThrough"):
            continue
        pts = _wall_pts(w)
        if not pts:
            continue
        for end, nxt in ((pts[0], pts[1]), (pts[-1], pts[-2])):
            if edge(end):
                continue
            others = [(a, b) for a, b, j in segs if j != i]
            if not others:
                continue
            dist = min(_dist_seg(end, a, b) for a, b in others)
            if dist <= TOUCH or dist >= GAP_MAX:
                continue
            if any(_cross(nxt, end, a, b) for a, b in others):
                continue   # laeuft ueber die andere Wand hinaus: angeschlossen
            if any(math.hypot(end[0] - g[0], end[1] - g[1]) <= dist + 0.01 for g in gaps):
                continue
            gaps.append(end)
            W.append("%s, Wand %d: Luecke von %.2f Feldern bei (%.2f, %.2f) - Licht und Sicht fallen durch. "
                     "Das Ende genau auf die andere Wand legen oder etwas darueber hinaus ziehen"
                     % (tag, i + 1, dist, end[0], end[1]))
    solid = [(a, b) for a, b, j in segs if walls[j].get("type", "wall") in BLOCKING + ("door", "window")
             and not walls[j].get("seeThrough")]
    for j, l in enumerate(lv.get("lights") or []):
        p = _pt(l.get("at"))
        if p and solid and min(_dist_seg(p, a, b) for a, b in solid) < LIGHT_IN_WALL:
            W.append("%s, Licht %d: sitzt in einer Wand (%.2f, %.2f) - es leuchtet dann nur zu einer Seite. "
                     "Etwas in den Raum ruecken" % (tag, j + 1, p[0], p[1]))
    openings = [_wall_pts(w) for w in walls if w.get("type") in ("door", "window")]
    openings = [o for o in openings if o]
    contents = [_pt(x.get("at")) for x in (lv.get("markers") or []) + (lv.get("tokens") or []) + (lv.get("lights") or [])]
    contents = [c for c in contents if c]
    for i, w in enumerate(walls):
        if w.get("type", "wall") not in BLOCKING or w.get("seeThrough"):
            continue
        cp = _closed_pts(w)
        if not cp or _area(cp) < 4:
            continue
        edges = list(zip(cp, cp[1:] + cp[:1]))
        if any(any(_lies_on(o[0], o[1], a, b) for a, b in edges) for o in openings):
            continue
        if any(_inside((c + 0.5, r + 0.5), cp) for c, r in transitions):
            continue
        if not any(_inside(c, cp) for c in contents):
            continue
        cx = sum(p[0] for p in cp) / len(cp)
        cy = sum(p[1] for p in cp) / len(cp)
        W.append("%s, Wand %d: geschlossener Raum um (%.1f, %.1f) ohne Tuer, Fenster oder Treppe, aber mit Inhalt - "
                 "niemand kommt hinein. Tuer auf die Wand setzen oder einen Uebergang hinein" % (tag, i + 1, cx, cy))
    return W


def validate(d):
    """Gleiche Regeln wie der Import im Spieltisch. -> (fehler, hinweise)"""
    E, W = [], []
    if d.get("format") != FORMAT:
        return ['format muss "%s" sein' % FORMAT], W
    g = d.get("grid") or {}
    cols, rows = g.get("cols"), g.get("rows")
    if not (isinstance(cols, int) and cols >= 1 and isinstance(rows, int) and rows >= 1):
        E.append("grid.cols/grid.rows fehlen (ganze Zahlen >= 1)")
        cols = rows = 10 ** 9
    s = d.get("settings") or {}
    if "light" in s and s["light"] not in ("bright", "dim", "dark"):
        W.append("settings.light: bright, dim oder dark")
    if "fog" in s and s["fog"] not in ("dynamic", "none"):
        W.append("settings.fog: dynamic oder none")
    if "sunFrom" in s and not isinstance(s["sunFrom"], (int, float)) and str(s["sunFrom"]).upper() not in COMPASS:
        W.append("settings.sunFrom: N, NE, E, SE, S, SW, W, NW oder Grad")
    sl = s.get("shadowLength")
    if sl is not None and (not isinstance(sl, (int, float)) or sl < 0):
        W.append("settings.shadowLength: Zahl in ft (0 = bis zum Kartenrand)")

    def inb(p):
        return -0.5 <= p[0] <= cols + 0.5 and -0.5 <= p[1] <= rows + 0.5

    levels = d.get("levels") or []
    if not levels:
        E.append("levels fehlt")
    ids = set()
    base = None
    for i, lv in enumerate(levels):
        lid = str(lv.get("id", "level%d" % i))
        tag = 'Ebene "%s"' % (lv.get("name") or lid)
        if lid in ids:
            E.append("%s: id doppelt" % tag)
        ids.add(lid)
        if lv.get("floor", 0 if i == 0 else i) == 0 and base is None:
            base = lv
        img = lv.get("image")
        if img and IMAGE_REF.match(str(img).strip()):
            pass  # liegt schon in der App, Groesse prueft der Import
        elif img:
            data = data_url_bytes(img)
            size = image_size(data) if data else None
            if not size:
                E.append("%s: image ist kein lesbares PNG/JPEG/WebP" % tag)
            elif isinstance(cols, int) and cols < 10 ** 9:
                want, have = cols / rows, size[0] / size[1]
                if abs(have - want) / want > 0.03:
                    W.append("%s: Bild %dx%d passt nicht zu %dx%d Feldern" % (tag, size[0], size[1], cols, rows))
        for j, w in enumerate(lv.get("walls") or []):
            wt = "%s, Wand %d" % (tag, j + 1)
            if w.get("type", "wall") not in WALL_TYPES + ("both", "movement", "railing"):
                E.append("%s: type %r unbekannt" % (wt, w.get("type")))
            pts = w.get("points") or [w.get("from"), w.get("to")]
            pts = [_pt(p) for p in pts]
            if len(pts) < 2 or any(p is None for p in pts):
                E.append("%s: points/from+to fehlen" % wt)
            elif any(not inb(p) for p in pts):
                W.append("%s: ausserhalb der Karte" % wt)
            if w.get("type") in ("door", "window") and len(pts) == 2 and all(pts):
                ln = math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1])
                if ln > 3:
                    W.append("%s: Tuer/Fenster ist %.1f Felder lang" % (wt, ln))
        segs = _wall_segments(lv.get("walls") or [])
        for j, w in enumerate(lv.get("walls") or []):
            if w.get("type") not in ("door", "window"):
                continue
            pts = [_pt(p) for p in (w.get("points") or [w.get("from"), w.get("to")])]
            if len(pts) == 2 and all(pts) and not any(_lies_on(pts[0], pts[1], a, b) for a, b in segs):
                W.append("%s, Wand %d: %s liegt auf keinem geraden Wandstueck (beide Enden muessen "
                         "auf EINEM Teilstueck einer durchgehenden Wand liegen)" % (
                             tag, j + 1, "Tuer" if w.get("type") == "door" else "Fenster"))
        # Kleine geschlossene Formen, die Sicht blocken: ohne seeThrough sieht man
        # sie nie von innen -> fuer Spieler ein schwarzer Fleck im Nebel.
        openings = [[_pt(p) for p in (w.get("points") or [w.get("from"), w.get("to")])]
                    for w in lv.get("walls") or [] if w.get("type") in ("door", "window")]
        # Raeume dunkel bei Tag: Licht faellt nur durch offene/milchige/farbige
        # Fenster und offene Tueren. Nur klare geschlossene Fenster = Fensterlaeden.
        wins = [w for w in lv.get("walls") or [] if w.get("type") == "window"]
        if (s.get("roomsDark") and s.get("light", "bright") != "dark" and wins
                and not any(w.get("milky") or w.get("open") or w.get("color") for w in wins)
                and not any(w.get("type") == "door" and w.get("open") for w in lv.get("walls") or [])):
            W.append("%s: roomsDark ist an, aber kein Fenster laesst Tageslicht herein (geschlossene klare "
                     "Fenster wirken wie Fensterlaeden). Fuer Licht durch Fenster: milky: true" % tag)
        for j, w in enumerate(lv.get("walls") or []):
            if w.get("type", "wall") not in ("wall", "both", "cover"):
                continue
            cp = _closed_pts(w)
            if not cp:
                continue
            if w.get("seeThrough"):
                if not w.get("noRoof") and _area(cp) < 9:
                    W.append("%s, Wand %d: seeThrough ohne noRoof - mit roomsDark wird das Hindernis "
                             "trotzdem als dunkler Raum gezeichnet" % (tag, j + 1))
                continue
            if _area(cp) >= 9:
                continue
            edges = list(zip(cp, cp[1:] + cp[:1]))
            if any(len(o) == 2 and all(o) and any(_lies_on(o[0], o[1], a, b) for a, b in edges) for o in openings):
                continue
            W.append("%s, Wand %d: kleine geschlossene Form ohne seeThrough - fuer Spieler ein schwarzer "
                     "Fleck. Baum, Felsen, Wagen, Saeule: seeThrough + noRoof (Level.obstacle)" % (tag, j + 1))
        trans = []
        for t in d.get("transitions") or []:
            for which in ("from", "to"):
                e = t.get(which) or {}
                c = _pt(e.get("cell"))
                if c and str(e.get("level")) == lid:
                    trans.append((int(c[0]), int(c[1])))
        if isinstance(cols, int) and cols < 10 ** 9:
            W.extend(wall_checks(lv, cols, rows, trans, tag))
        own_monsters = [str(x.get("name") or "").lower() for x in (d.get("homebrew") or {}).get("monster") or []
                        if isinstance(x, dict)]
        for j, t in enumerate(lv.get("tokens") or []):
            tt = '%s, Token %d "%s"' % (tag, j + 1, t.get("name") or t.get("ref") or "")
            p = _pt(t.get("at"))
            if not p:
                W.append("%s: at fehlt - wird uebersprungen" % tt)
            elif not inb(p):
                W.append("%s: ausserhalb der Karte" % tt)
            if not t.get("ref") and not isinstance(t.get("statblock"), dict):
                W.append('%s: braucht "ref" (Name eines NPCs/Monsters) oder "statblock"' % tt)
            if t.get("disposition") is not None and t["disposition"] not in ("hostile", "neutral", "friendly"):
                W.append("%s: disposition hostile, neutral oder friendly" % tt)
            if t.get("ref") and str(t["ref"]).split("|")[0].strip().lower() not in own_monsters:
                W.append('%s: "%s" steht nicht im homebrew der Datei - muss beim DM im Homebrew '
                         'oder Kompendium stehen' % (tt, t["ref"]))
        for j, l in enumerate(lv.get("lights") or []):
            p = _pt(l.get("at"))
            if not p:
                E.append("%s, Licht %d: at fehlt" % (tag, j + 1))
            elif not inb(p):
                W.append("%s, Licht %d: ausserhalb der Karte" % (tag, j + 1))
            if l.get("preset") and l["preset"] not in LIGHT_PRESETS:
                W.append("%s, Licht %d: preset unbekannt" % (tag, j + 1))
            if l.get("icon") and l["icon"] not in LIGHT_ICONS:
                W.append("%s, Licht %d: icon unbekannt" % (tag, j + 1))
        for j, t in enumerate(lv.get("terrain") or []):
            if t.get("kind") not in ("difficult", "climb"):
                E.append("%s, Gelaende %d: kind difficult oder climb" % (tag, j + 1))
            if not t.get("cells") and not t.get("rects"):
                W.append("%s, Gelaende %d: keine Felder" % (tag, j + 1))
            if t.get("openEdges"):
                tc = _terrain_cells(t)
                for e in t["openEdges"]:
                    ok = (isinstance(e, (list, tuple)) and len(e) >= 3 and _pt(e)
                          and str(e[2]).upper() in ("N", "E", "S", "W", "T", "R", "B", "L"))
                    if not ok:
                        W.append("%s, Gelaende %d: openEdges-Eintrag %r ungueltig ([spalte, zeile, \"N|E|S|W\"])"
                                 % (tag, j + 1, e))
                    elif (int(e[0]), int(e[1])) not in tc:
                        W.append("%s, Gelaende %d: offene Kante an Feld %s,%s liegt nicht auf diesem Gelaende"
                                 % (tag, j + 1, int(e[0]), int(e[1])))
        for j, dk in enumerate(lv.get("darkness") or []):
            if not _pt(dk.get("at")) or not dk.get("radius"):
                E.append("%s, Dunkelflaeche %d: at + radius noetig" % (tag, j + 1))
        for j, mk in enumerate(lv.get("markers") or []):
            mt = '%s, Marker %d "%s"' % (tag, j + 1, mk.get("title", ""))
            p = _pt(mk.get("at"))
            if not p:
                W.append("%s: at fehlt - wird uebersprungen" % mt)
            elif not inb(p):
                W.append("%s: ausserhalb der Karte" % mt)
            if mk.get("icon") is not None and str(mk.get("icon")).lower() not in MARKER_ICONS:
                W.append("%s: icon unbekannt (%s)" % (mt, ", ".join(MARKER_ICONS)))
            for k, e in enumerate(mk.get("entries") or []):
                et = "%s, Eintrag %d" % (mt, k + 1)
                if isinstance(e, str):
                    continue
                t = e.get("type") if isinstance(e, dict) else None
                if t not in ENTRY_TYPES:
                    W.append("%s: type %r unbekannt (%s)" % (et, t, ", ".join(ENTRY_TYPES)))
                    continue
                if t == "roll" and e.get("skill") and e.get("mode") != "save" and str(e["skill"]).replace(" ", "").lower() not in [x.replace(" ", "").lower() for x in SKILLS]:
                    W.append("%s: Fertigkeit %r unbekannt" % (et, e["skill"]))
                if t == "roll" and e.get("ability") and e["ability"] not in ABILITIES:
                    W.append("%s: ability %r unbekannt (%s)" % (et, e["ability"], ", ".join(ABILITIES)))
                if t == "handout" and e.get("language") and e["language"] not in LANGUAGES:
                    W.append("%s: language %r unbekannt" % (et, e["language"]))
                if t == "item" and not e.get("ref") and not isinstance(e.get("item"), dict):
                    W.append('%s: Item braucht "ref" oder "item"' % et)
                if t == "creature" and not e.get("ref") and not isinstance(e.get("statblock"), dict):
                    W.append('%s: NPC braucht "ref" oder "statblock"' % et)
                if t in ("item", "creature", "handout") and e.get("ref"):
                    key = {"item": "item", "creature": "monster", "handout": "handout"}[t]
                    name = str(e["ref"]).split("|")[0].strip().lower()
                    own = [str(x.get("name") or x.get("title") or "").lower() for x in (d.get("homebrew") or {}).get(key) or []]
                    if name not in own:
                        W.append('%s: "%s" steht nicht im homebrew der Datei - muss beim DM im Homebrew '
                                 'oder Kompendium stehen' % (et, e["ref"]))
    hb = d.get("homebrew")
    if hb is not None:
        if not isinstance(hb, dict):
            W.append("homebrew: muss ein Objekt mit Listen wie monster und item sein")
        else:
            W.extend(validate_homebrew(hb, "homebrew.")[1])
    if base is None and levels:
        base = levels[0]
        W.append("keine Ebene mit floor 0 - die erste wird Basis")
    if base is not None and not base.get("image"):
        E.append('Basis-Ebene "%s": image fehlt' % base.get("name", base.get("id")))

    used = {}
    for j, t in enumerate(d.get("transitions") or []):
        tt = "Uebergang %d" % (j + 1)
        k = t.get("kind")
        if k not in TRANSITION_KINDS:
            E.append("%s: kind stairs, ladder oder portal" % tt)
            continue
        ends = []
        for which in ("from", "to"):
            e = t.get(which) or {}
            if str(e.get("level")) not in ids:
                E.append("%s: %s.level %r ist keine Ebene" % (tt, which, e.get("level")))
            c = _pt(e.get("cell"))
            if not c:
                E.append("%s: %s.cell fehlt" % (tt, which))
                continue
            key = (str(e.get("level")), int(c[0]), int(c[1]))
            if used.get(key, k) != k:
                E.append("%s: Feld %s ist schon ein anderer Uebergangstyp" % (tt, key))
            used[key] = k
            if not (0 <= c[0] < cols and 0 <= c[1] < rows):
                W.append("%s: %s ausserhalb der Karte" % (tt, which))
            ends.append(key)
        if len(ends) == 2 and ends[0] == ends[1]:
            E.append("%s: from und to sind dasselbe Feld" % tt)
        if k != "portal" and len(ends) == 2 and ends[0][0] == ends[1][0]:
            W.append("%s: %s auf derselben Ebene - Portal gemeint?" % (tt, k))
    return E, W


HOMEBREW_FORMAT = "nerdshelf-homebrew"


def is_homebrew(d):
    return isinstance(d, dict) and (d.get("format") == HOMEBREW_FORMAT
                                    or (not d.get("format") and any(isinstance(d.get(k), list) for k in HOMEBREW_KEYS)))


def validate_homebrew(hb, prefix=""):
    """Homebrew-Datei bzw. homebrew-Block einer .nsmap -> (fehler, hinweise). Regeln wie beim Import."""
    E, W = [], []
    names = set()
    total = 0
    for k, lst in hb.items():
        if k in ("format", "version", "name", "_meta"):
            continue
        if k not in HOMEBREW_KEYS:
            W.append("%s%s wird nicht importiert (%s)" % (prefix, k, ", ".join(HOMEBREW_KEYS)))
            continue
        if not isinstance(lst, list):
            W.append("%s%s ist keine Liste" % (prefix, k))
            continue
        for j, e in enumerate(lst):
            nm = ((e.get("name") or (e.get("title") if k == "handout" else "")) or "") if isinstance(e, dict) else ""
            tag = '%s%s[%d] "%s"' % (prefix, k, j, nm)
            if not isinstance(e, dict) or not str(nm).strip():
                W.append("%s: ohne Namen - wird uebersprungen" % tag)
                continue
            if k == "subclassFeature":
                continue
            total += 1
            key = (k, str(nm).strip().lower(), str(e.get("source", "")).lower(),
                   str(e.get("className", "")).lower() if k in ("subclass", "classFeature") else "",
                   str(e.get("level", "")) if k == "classFeature" else "")
            if key in names:
                W.append("%s: doppelt (gleicher Name und Quelle)" % tag)
            names.add(key)
            if e.get("_copy"):
                W.append("%s: _copy wird nicht unterstuetzt - Eintrag ausschreiben" % tag)
            if k == "monster":
                if e.get("disposition") and str(e["disposition"]).lower() not in ("hostile", "neutral", "friendly"):
                    W.append("%s: disposition hostile, neutral oder friendly" % tag)
                if e.get("token") and not str(e["token"]).startswith(("data:image/", "http://", "https://")):
                    W.append("%s: token muss data:image-URL oder https-Adresse sein" % tag)
                for f in ("hp", "cr", "ac"):
                    if e.get(f) is None:
                        W.append("%s: %s fehlt" % (tag, f))
                for sect in ("action", "bonus", "reaction", "legendary"):
                    for a in e.get(sect) or []:
                        txt = " ".join(x for x in (a.get("entries") or []) if isinstance(x, str))
                        if "{@atk" in txt and "{@hit" not in txt:
                            W.append('%s: Angriff "%s" ohne {@hit N} - nicht wuerfelbar' % (tag, a.get("name")))
                        if re.search(r"\(\d+d\d+", txt) and "{@damage" not in txt and "{@atk" in txt:
                            W.append('%s: Angriff "%s": Schaden als {@damage XdY + Z} schreiben' % (tag, a.get("name")))
            if k == "item" and not e.get("type"):
                W.append("%s: type fehlt (G, M, R, LA, MA, HA, S, P, SC, RG, WD, RD, ST, W, $)" % tag)
            if k == "spell":
                if not isinstance(e.get("level"), int) or not 0 <= e["level"] <= 9:
                    E.append("%s: level 0 bis 9" % tag)
                if e.get("classes") is not None and not isinstance(e.get("classes"), (list, dict)):
                    W.append('%s: classes als Liste ["Wizard", ...]' % tag)
            if k == "spellList" and not e.get("spells"):
                W.append("%s: spells fehlt - die Liste erweitert nichts" % tag)
            if k == "subclass" and not str(e.get("className", "")).strip():
                W.append("%s: className fehlt (Klasse der Subklasse) - wird uebersprungen" % tag)
            if k == "subclass" and not e.get("features") and not e.get("subclassFeatures"):
                W.append("%s: keine features" % tag)
            if k == "class" and not e.get("classFeatures"):
                W.append("%s: keine classFeatures" % tag)
            if k in ("class", "subclass"):
                feats = (e.get("classFeatures") if k == "class" else e.get("features")) or []
                if any(isinstance(f, dict) and "classFeature" not in f and not str(f.get("name", "")).strip() for f in feats):
                    E.append("%s: ein Feature ohne name" % tag)
                prog = e.get("casterProgression")
                if prog is not None and prog not in ("full", "half", "1/3", "pact", "artificer"):
                    W.append("%s: casterProgression full, half, 1/3, pact oder artificer" % tag)
                if prog and not e.get("spellcastingAbility"):
                    W.append("%s: spellcastingAbility fehlt (Standard: int)" % tag)
                if e.get("spellcastingType") not in (None, "prepared", "known"):
                    W.append("%s: spellcastingType prepared oder known" % tag)
                for f in ("cantripProgression", "spellsKnownProgression", "preparedSpellsProgression"):
                    v = e.get(f)
                    if v is not None and not (isinstance(v, list) and len(v) == 20 and all(isinstance(x, int) for x in v)):
                        W.append("%s: %s als Liste mit 20 Zahlen (Stufe 1-20)" % (tag, f))
            if k == "classFeature":
                if not e.get("entries"):
                    E.append("%s: entries fehlt - ohne Regeltext passiert nichts" % tag)
                if not str(e.get("className", "")).strip():
                    W.append("%s: ohne className gilt das Feature fuer JEDEN Charakter" % tag)
            if k == "optionalfeature" and not e.get("featureType"):
                W.append('%s: featureType fehlt (z. B. "EI", "MV:B", "FS:F") - erscheint in keiner Auswahl' % tag)
            if k == "handout":
                if e.get("image") and not str(e["image"]).startswith(("data:image/", "http://", "https://")):
                    W.append("%s: image muss data:image-URL oder https-Adresse sein" % tag)
                lang = re.sub(r"[\s'\u2019-]", "", str(e.get("language") or "")).lower()
                if lang and lang != "common" and lang not in LANGUAGES:
                    W.append("%s: language %r unbekannt" % (tag, e["language"]))
                if not (e.get("body") or e.get("text") or e.get("image")):
                    W.append("%s: weder body noch image" % tag)
    if not total and not prefix:
        E.append("keine importierbaren Eintraege (%s)" % ", ".join(HOMEBREW_KEYS))
    return E, W


def summary_homebrew(d):
    parts = ["%d %s" % (len(v), k) for k, v in d.items() if k in HOMEBREW_KEYS and isinstance(v, list) and v]
    return '"%s": %s' % (d.get("name") or "Homebrew", ", ".join(parts) or "leer")


def summary(d):
    out = ['"%s": %dx%d Felder, %d Ebene(n)' % (d.get("name"), d["grid"]["cols"], d["grid"]["rows"], len(d.get("levels", [])))]
    for lv in d.get("levels", []):
        walls = lv.get("walls") or []
        kinds = {}
        for w in walls:
            kinds[w.get("type", "wall")] = kinds.get(w.get("type", "wall"), 0) + 1
        img = lv.get("image")
        size = image_size(data_url_bytes(img)) if img and not IMAGE_REF.match(str(img).strip()) else None
        out.append('  %s (floor %s, Bild %s): %s, %d Lichter, %d Gelaende, %d Marker, %d Figuren' % (
            lv.get("name"), lv.get("floor"), "%dx%d" % size if size else ("Verweis" if img else "-"),
            ", ".join("%d %s" % (n, k) for k, n in sorted(kinds.items())) or "keine Waende",
            len(lv.get("lights") or []), len(lv.get("terrain") or []), len(lv.get("markers") or []),
            len(lv.get("tokens") or [])))
    out.append("  %d Uebergaenge" % len(d.get("transitions") or []))
    hb = d.get("homebrew") or {}
    if isinstance(hb, dict) and any(isinstance(v, list) and v for v in hb.values()):
        out.append("  Homebrew: " + ", ".join("%d %s" % (len(v), k) for k, v in hb.items() if isinstance(v, list) and v))
    return "\n".join(out)


# --------------------------------------------------------------- Vorschau --
def preview(d, path, max_width=1600):
    """Alle Ebenen nebeneinander mit Waenden, Tueren, Fenstern, Lichtern, Uebergaengen und DM-Markern."""
    import io
    from PIL import Image, ImageDraw
    cols, rows = d["grid"]["cols"], d["grid"]["rows"]
    levels = d.get("levels") or []
    base_img = next((lv.get("image") for lv in levels if lv.get("image")), None)
    tiles = []
    for lv in levels:
        src = lv.get("image") or base_img
        if src and not IMAGE_REF.match(str(src).strip()):
            im = Image.open(io.BytesIO(data_url_bytes(src))).convert("RGB")
        else:  # Bild liegt nur in der App: graue Flaeche mit Raster
            im = Image.new("RGB", (cols * 40, rows * 40), (70, 70, 70))
        scale = min(1.0, (max_width / max(1, len(levels))) / im.width)
        im = im.resize((max(1, int(im.width * scale)), max(1, int(im.height * scale))))
        sx, sy = im.width / cols, im.height / rows
        dr = ImageDraw.Draw(im, "RGBA")
        for c in range(cols + 1):
            dr.line([(c * sx, 0), (c * sx, im.height)], fill=(0, 0, 0, 40))
        for r in range(rows + 1):
            dr.line([(0, r * sy), (im.width, r * sy)], fill=(0, 0, 0, 40))
        P = lambda p: (p[0] * sx, p[1] * sy)  # noqa: E731
        for t in lv.get("terrain") or []:
            fill = (90, 170, 255, 70) if t.get("kind") == "difficult" else (255, 150, 60, 70)
            cells = [tuple(c) for c in t.get("cells") or []]
            for c0, r0, w, h in t.get("rects") or []:
                cells += [(c0 + i, r0 + j) for i in range(w) for j in range(h)]
            for c, r in cells:
                dr.rectangle([c * sx, r * sy, (c + 1) * sx, (r + 1) * sy], fill=fill)
        for dk in lv.get("darkness") or []:
            x, y = P(_pt(dk["at"]))
            rr = dk["radius"] * sx
            dr.ellipse([x - rr, y - rr, x + rr, y + rr], fill=(0, 0, 0, 120))
        colors = {"wall": (255, 60, 60, 255), "both": (255, 60, 60, 255), "door": (255, 210, 60, 255),
                  "window": (90, 210, 230, 255), "fence": (90, 170, 255, 255), "movement": (90, 170, 255, 255),
                  "cover": (60, 180, 100, 255), "shadow": (140, 90, 240, 255)}
        for w in lv.get("walls") or []:
            pts = [_pt(p) for p in (w.get("points") or [w.get("from"), w.get("to")])]
            if w.get("closed"):
                pts.append(pts[0])
            width = 4 if w.get("type") in ("door", "window") else 2
            col = colors.get(w.get("type", "wall"), (255, 0, 255, 255))
            if w.get("seeThrough") and w.get("type", "wall") in ("wall", "both"):
                col = (255, 140, 40, 255)          # sichtbares Hindernis: orange
            dr.line([P(p) for p in pts], fill=col, width=width)
        for l in lv.get("lights") or []:
            x, y = P(_pt(l["at"]))
            dim = l.get("dim", LIGHT_PRESETS.get(l.get("preset"), (20, 40))[1]) / 5 * sx
            dr.ellipse([x - dim, y - dim, x + dim, y + dim], outline=(255, 200, 80, 160))
            dr.ellipse([x - 4, y - 4, x + 4, y + 4], fill=(255, 200, 80, 255))
        for t in d.get("transitions") or []:
            for e in (t["from"], t["to"]):
                if str(e["level"]) == str(lv.get("id")):
                    c = _pt(e["cell"])
                    dr.rectangle([c[0] * sx + 2, c[1] * sy + 2, (c[0] + 1) * sx - 2, (c[1] + 1) * sy - 2],
                                 outline=(200, 80, 255, 255), width=3)
                    dr.text((c[0] * sx + 4, c[1] * sy + 2), t["kind"][0].upper(), fill=(255, 255, 255, 255))
        for mk in lv.get("markers") or []:
            p = _pt(mk.get("at"))
            if not p:
                continue
            x, y = P(p)
            rr = max(5, sx * 0.3)
            dr.ellipse([x - rr, y - rr, x + rr, y + rr], fill=(224, 175, 104, 220), outline=(0, 0, 0, 255), width=2)
            if mk.get("pin"):
                dr.ellipse([x - rr + 3, y - rr + 3, x + rr - 3, y + rr - 3], outline=(255, 255, 255, 255), width=2)
            dr.text((x + rr + 2, y - 6), str(mk.get("title") or "")[:24], fill=(255, 255, 255, 255))
        for t in lv.get("tokens") or []:
            p = _pt(t.get("at"))
            if not p:
                continue
            x, y = P(p)
            rr = max(5, sx * 0.42)
            dr.ellipse([x - rr, y - rr, x + rr, y + rr], outline=(255, 255, 255, 255), width=3)
            dr.text((x + rr + 2, y - 6), str(t.get("name") or t.get("ref") or "")[:20], fill=(255, 255, 255, 255))
        dr.text((6, 4), "%s (floor %s)" % (lv.get("name"), lv.get("floor")), fill=(255, 255, 255, 255))
        tiles.append(im)
    W = sum(t.width for t in tiles) + 10 * (len(tiles) - 1)
    H = max(t.height for t in tiles)
    out = Image.new("RGB", (W, H), (40, 40, 40))
    x = 0
    for t in tiles:
        out.paste(t, (x, 0))
        x += t.width + 10
    out.save(path)
    return path


# --------------------------------------------------------------- Konverter -
def _argb(c):
    h = str(c or "").lstrip("#")
    return "#" + h[2:] if len(h) == 8 else ("#" + h if len(h) == 6 else "#ffd9a0")


def from_uvtt(files, names=None, floors=None, name=None):
    """Universal VTT (.uvtt/.dd2vtt/.df2vtt) -> NsMap. Mehrere Dateien = mehrere Ebenen."""
    m = None
    for i, path in enumerate(files):
        with open(path, encoding="utf-8") as f:
            u = json.load(f)
        res = u.get("resolution") or {}
        size = res.get("map_size") or {}
        ox, oy = (res.get("map_origin") or {}).get("x", 0), (res.get("map_origin") or {}).get("y", 0)
        cols, rows = int(round(size.get("x", 0))), int(round(size.get("y", 0)))
        if m is None:
            m = NsMap(name or os.path.splitext(os.path.basename(path))[0], cols, rows)
            env = u.get("environment") or {}
            amb = str(env.get("ambient_light") or "ffffffff").lstrip("#")
            if len(amb) >= 6:
                rgb = amb[-6:]
                lum = (0.299 * int(rgb[0:2], 16) + 0.587 * int(rgb[2:4], 16) + 0.114 * int(rgb[4:6], 16)) / 255
                m.settings(light="bright" if lum > 0.66 else ("dim" if lum > 0.25 else "dark"), fog="dynamic", lighting=True)
        elif (cols, rows) != (m.d["grid"]["cols"], m.d["grid"]["rows"]):
            raise ValueError("%s: %dx%d Felder, erwartet %dx%d - alle Ebenen brauchen dieselbe Feldzahl"
                             % (path, cols, rows, m.d["grid"]["cols"], m.d["grid"]["rows"]))
        lname = (names[i] if names and i < len(names) else None) or ("Ebene %d" % i)
        floor = int(floors[i]) if floors and i < len(floors) else i
        lv = m.level("l%d" % i, lname, floor, image=base64.b64decode(str(u.get("image", "")).split(",")[-1]))
        sh = lambda p: (p["x"] - ox, p["y"] - oy)  # noqa: E731
        for poly in (u.get("line_of_sight") or []) + (u.get("objects_line_of_sight") or []):
            if len(poly) >= 2:
                lv.wall([sh(p) for p in poly])
        for po in u.get("portals") or []:
            b = po.get("bounds") or []
            if len(b) >= 2:
                lv.door(sh(b[0]), sh(b[-1]), open=po.get("closed") is False)
        for l in u.get("lights") or []:
            rng = float(l.get("range") or 0) * 5
            if rng > 0:
                lv.light(sh(l["position"]), bright=round(rng / 2), dim=round(rng), color=_argb(l.get("color")))
    return m


def from_foundry(scene_path, image_path, name=None):
    """Foundry-VTT-Szene (Export-JSON) + Hintergrundbild -> NsMap (eine Ebene)."""
    with open(image_path, "rb") as f:
        img = f.read()
    with open(scene_path, encoding="utf-8") as f:
        s = json.load(f)
    g = s.get("grid")
    size = float(g.get("size") if isinstance(g, dict) else (g or 100))
    dist = float((g.get("distance") if isinstance(g, dict) else s.get("gridDistance")) or 5)
    isz = image_size(img)
    width = float(s.get("width") or (isz[0] if isz else 0))
    height = float(s.get("height") or (isz[1] if isz else 0))
    pad = float(s.get("padding", 0.25) or 0)
    padx = math.ceil(width * pad / size) * size
    pady = math.ceil(height * pad / size) * size
    bg = s.get("background") if isinstance(s.get("background"), dict) else {}
    offx = float(bg.get("offsetX", s.get("shiftX", 0)) or 0)
    offy = float(bg.get("offsetY", s.get("shiftY", 0)) or 0)
    cols, rows = int(round(width / size)), int(round(height / size))
    m = NsMap(name or s.get("name") or "Foundry-Szene", cols, rows)
    m.settings(fog="dynamic", lighting=True, light="dark" if (s.get("darkness") or (s.get("environment") or {}).get("darknessLevel") or 0) > 0.6 else "bright")
    lv = m.level("eg", "Erdgeschoss", 0, image=img)
    C = lambda x, y: ((x - padx - offx) / size, (y - pady - offy) / size)  # noqa: E731
    for w in s.get("walls") or []:
        c = w.get("c") or []
        if len(c) < 4:
            continue
        a, b = C(c[0], c[1]), C(c[2], c[3])
        move = (w.get("move", 20) or 0) > 0
        sight = (w.get("sight", w.get("sense", 20)) or 0)
        light = (w.get("light", w.get("sense", 20)) or 0)
        door, ds = w.get("door", 0) or 0, w.get("ds", 0) or 0
        if door:
            lv.door(a, b, open=ds == 1, locked=ds == 2 or door == 2)
        elif move and sight in (30, 40):
            lv.window(a, b)
        elif move and not sight and not light:
            lv.fence([a, b])
        elif not move and sight:
            lv.cover([a, b])
        elif not move and light:
            lv.shadow([a, b])
        elif not move and not sight and not light:
            continue
        else:
            blocks = {"move": move, "light": light > 0, "sight": sight > 0}
            lv.wall([a, b], blocks=None if all(blocks.values()) else blocks)
    for l in s.get("lights") or []:
        cfg = l.get("config") or l
        dim = float(cfg.get("dim") or 0) / dist * 5
        bright = float(cfg.get("bright") or 0) / dist * 5
        if dim <= 0 and bright <= 0:
            continue
        lv.light(C(l.get("x", 0), l.get("y", 0)), bright=round(bright), dim=round(max(dim, bright)),
                 color=cfg.get("color") or cfg.get("tintColor") or "#ffd9a0", on=not l.get("hidden", False))
    return m


# --------------------------------------------------------------- CLI -------
def main(argv=None):
    ap = argparse.ArgumentParser(description="NerdShelf-Kartendateien (.nsmap)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check", help="Datei pruefen")
    c.add_argument("file")
    p = sub.add_parser("preview", help="Vorschaubild aller Ebenen")
    p.add_argument("file")
    p.add_argument("-o", "--out")
    u = sub.add_parser("from-uvtt", help="Universal VTT -> .nsmap")
    u.add_argument("files", nargs="+")
    u.add_argument("--names")
    u.add_argument("--floors")
    u.add_argument("--name")
    u.add_argument("-o", "--out", required=True)
    f = sub.add_parser("from-foundry", help="Foundry-Szene -> .nsmap")
    f.add_argument("scene")
    f.add_argument("--image", required=True)
    f.add_argument("--name")
    f.add_argument("-o", "--out", required=True)
    a = ap.parse_args(argv)

    if a.cmd in ("check", "preview"):
        with open(a.file, encoding="utf-8") as fh:
            d = json.load(fh)
        if a.cmd == "check" and is_homebrew(d):
            errors, warnings = validate_homebrew(d)
            if not errors:
                print(summary_homebrew(d))
            for w in warnings:
                print("Hinweis:", w)
            for e in errors:
                print("FEHLER:", e)
            print("OK" if not errors else "%d Fehler" % len(errors))
            return 1 if errors else 0
        errors, warnings = validate(d)
        if a.cmd == "check":
            if not errors:
                print(summary(d))
            for w in warnings:
                print("Hinweis:", w)
            for e in errors:
                print("FEHLER:", e)
            print("OK" if not errors else "%d Fehler" % len(errors))
            return 1 if errors else 0
        out = a.out or os.path.splitext(a.file)[0] + "_vorschau.png"
        print(preview(d, out))
        return 0
    if a.cmd == "from-uvtt":
        m = from_uvtt(a.files, a.names.split(",") if a.names else None,
                      a.floors.split(",") if a.floors else None, a.name)
    else:
        m = from_foundry(a.scene, a.image, a.name)
    m.save(a.out)
    print(summary(m.d))
    return 0


if __name__ == "__main__":
    sys.exit(main())
