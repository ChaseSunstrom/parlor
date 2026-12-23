"""Made-up pictures for tests/look.py: posters, stills, backdrops, record covers and faces, drawn here and nowhere else.
Each comes from its name (the same name is always the same picture), in one of nine kinds of scene and seven ways of
setting a title, dark ones and bright ones, busy ones and empty ones, so a page is judged with what a real library
puts in it. picture(name, shape, kind) gives a JPEG's bytes and keeps it in the folder it was told (CACHE)."""
import hashlib
import io
import random
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps

CACHE: Path | None = None
SIZES = {"poster": (400, 600), "wide": (960, 540), "still": (480, 270), "square": (400, 400), "face": (300, 300), "hero": (1600, 900), "game": (460, 215)}
# sky high, sky low, light, ground: photographic, not flat
MOODS = [("#0b1026", "#46315f", "#ffb27a", "#0a0a14"), ("#17324a", "#c9713e", "#ffd9a0", "#120f16"), ("#7fa3b5", "#e8dcc6", "#fff6df", "#2b3a40"),
         ("#1d0f14", "#8e1f2c", "#ff8a5c", "#0d0709"), ("#0f2a2a", "#3f8c7a", "#d8ffe0", "#071312"), ("#d9c7a8", "#efe6d6", "#ffffff", "#5a4634"),
         ("#1a1a1f", "#5c6570", "#e8eef5", "#0c0c0f"), ("#2a1545", "#d0457e", "#ffd1e6", "#120822"), ("#0c2340", "#2f7fb8", "#cdeeff", "#050d18"),
         ("#3b2a10", "#d7a021", "#fff0b5", "#1b1206"), ("#24331c", "#93a45a", "#f3f7cf", "#0f160b"), ("#e9e4ea", "#c7bcd3", "#ffffff", "#3c3347")]
FACES = ["/usr/share/fonts/inter/InterVariable.ttf", "/usr/share/fonts/noto/NotoSerif-Bold.ttf", "/usr/share/fonts/noto/NotoSans-Black.ttf", "/usr/share/fonts/noto/NotoSerifDisplay-Bold.ttf",
         "/usr/share/fonts/noto/NotoSans-CondensedBlack.ttf", "/usr/share/fonts/gnu-free/FreeSerifItalic.otf", "/usr/share/fonts/noto/NotoSans-Light.ttf"]
HAVE = [f for f in FACES if Path(f).exists()]


def font(size, n=0):
    return ImageFont.truetype(HAVE[n % len(HAVE)], size) if HAVE else ImageFont.load_default(size)


def rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def mix(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def mesh(r, w, h, cs):
    """a soft uneven wash: a handful of colours, stretched"""
    im = Image.new("RGB", (4, 5))
    for y in range(5):
        for x in range(4):
            c = mix(cs[0], cs[1], y / 4)
            im.putpixel((x, y), mix(c, cs[2], r.random() * 0.22))
    return im.resize((w, h), Image.Resampling.BICUBIC)


def glow(im, x, y, size, colour, much=0.9):
    w, h = im.size
    m = Image.new("L", (w // 4, h // 4))
    ImageDraw.Draw(m).ellipse([(x - size) / 4, (y - size) / 4, (x + size) / 4, (y + size) / 4], fill=int(255 * much))
    m = m.filter(ImageFilter.GaussianBlur(max(2, size / 7))).resize((w, h), Image.Resampling.BICUBIC)
    return Image.composite(Image.new("RGB", (w, h), colour), im, m)


def ridge(r, w, base, rough):
    ys = [base + r.uniform(-rough, rough) for _ in range(3)]
    while len(ys) < w // 5:
        rough *= 0.56
        ys = [v for a, b in zip(ys, ys[1:]) for v in (a, (a + b) / 2 + r.uniform(-rough, rough))] + [ys[-1]]
    return [(i * w / (len(ys) - 1), y) for i, y in enumerate(ys)]


def hills(r, w, h, c):
    im = glow(mesh(r, w, h, c), w * r.uniform(.2, .8), h * r.uniform(.25, .5), min(w, h) * .3, c[2], .8)
    for k in range(5):
        d = ImageDraw.Draw(im)
        d.polygon(ridge(r, w, h * (.48 + .1 * k), h * .12) + [(w, h), (0, h)], fill=mix(mix(c[1], c[2], .1), c[3], .25 + .18 * k))
    return im


def city(r, w, h, c):
    im = glow(mesh(r, w, h, c), w * .5, h * .72, min(w, h) * .5, c[1], .7)
    for k in range(3):
        d, x = ImageDraw.Draw(im), -20.0
        while x < w:
            bw, top = r.uniform(.05, .13) * w, h * (r.uniform(.28, .62) + .1 * k)
            d.rectangle([x, top, x + bw, h], fill=mix(mix(c[1], c[0], .5), c[3], .4 + .28 * k))
            for wy in range(int(top) + 8, h, 11):
                for wx in range(int(x) + 5, int(x + bw) - 5, 9):
                    if r.random() < .16 + .08 * k:
                        d.rectangle([wx, wy, wx + 3, wy + 5], fill=mix(c[2], (255, 214, 140), r.random()))
            x += bw + r.uniform(0, .02) * w
    return im


def sea(r, w, h, c):
    im, hz = mesh(r, w, h, c), int(h * r.uniform(.5, .66))
    mx = w * r.uniform(.3, .7)
    im = glow(im, mx, hz * .55, min(w, h) * .13, c[2], 1)
    im.paste(ImageEnhance.Brightness(ImageOps.flip(im.crop((0, 0, w, hz))).resize((w, h - hz))).enhance(.55), (0, hz))
    d = ImageDraw.Draw(im)
    for _ in range(int(h * .9)):
        y = hz + (h - hz) * r.random() ** 1.6
        s = 4 + 60 * (y - hz) / (h - hz)
        x = r.gauss(mx, w * .16 * (1 + (y - hz) / (h - hz)))
        d.line([x - s / 2, y, x + s / 2, y], fill=mix(c[2], c[0], r.uniform(.2, .8)))
    bx, bs = w * r.uniform(.25, .75), min(w, h) * .09
    d.polygon([(bx - bs, hz + 4), (bx + bs, hz + 4), (bx + bs * .7, hz + bs * .4), (bx - bs * .7, hz + bs * .4)], fill=c[3])
    d.polygon([(bx, hz - bs * 1.6), (bx, hz), (bx + bs * .8, hz)], fill=mix(c[3], c[1], .2))
    return im


def forest(r, w, h, c):
    im = glow(mesh(r, w, h, c), w * r.uniform(.35, .65), h * .5, min(w, h) * .42, c[2], .75)
    for k in range(4):
        d = ImageDraw.Draw(im)
        for _ in range(8):
            x, tw = r.uniform(0, w), w * (.006 + .012 * k) * r.uniform(.7, 1.5)
            d.polygon([(x - tw * .6, 0), (x + tw * .6, 0), (x + tw, h), (x - tw, h)], fill=mix(mix(c[1], c[2], .2), c[3], .3 + .22 * k))
        if k < 3:
            im = Image.blend(im, Image.new("RGB", (w, h), mix(c[1], c[2], .4)), .16)
    d, fx, fs = ImageDraw.Draw(im), w * .5, h * .11
    d.ellipse([fx - fs * .13, h * .8 - fs, fx + fs * .13, h * .8 - fs * .74], fill=c[3])
    d.polygon([(fx - fs * .2, h * .8 - fs * .7), (fx + fs * .2, h * .8 - fs * .7), (fx + fs * .26, h * .8), (fx - fs * .26, h * .8)], fill=c[3])
    return im


def person(r, w, h, c):
    im = glow(mesh(r, w, h, c), w * r.uniform(.2, .8), h * .35, min(w, h) * .5, c[2], .7)
    s, x, y = min(w, h) * r.uniform(.2, .27), w * r.uniform(.4, .62), h * r.uniform(.34, .44)
    m = Image.new("L", (w, h))
    d = ImageDraw.Draw(m)
    d.ellipse([x - s * .72, y - s, x + s * .72, y + s], fill=255)
    d.polygon([(x - s * .4, y + s * .6), (x + s * .4, y + s * .6), (x + s * .5, y + s * 1.5), (x + s * 2, y + s * 2.1), (x + s * 2.4, h), (x - s * 2.4, h), (x - s * 2, y + s * 2.1), (x - s * .5, y + s * 1.5)], fill=255)
    d.ellipse([x - s * .95, y - s * 1.2, x + s * r.uniform(.7, 1), y + s * r.uniform(.1, .9)], fill=255)
    m = m.filter(ImageFilter.GaussianBlur(3))
    rim = ImageChops.subtract(m, ImageChops.offset(m.filter(ImageFilter.GaussianBlur(5)), int(s * .12), int(s * .05)))
    im = Image.composite(Image.new("RGB", (w, h), mix(c[3], c[0], .35)), im, m)
    return Image.composite(Image.new("RGB", (w, h), c[2]), im, ImageEnhance.Brightness(rim).enhance(1.4))


def hall(r, w, h, c):
    im, d0 = Image.new("RGB", (w, h), c[3]), r.uniform(.42, .58)
    for k in range(16):
        t = k / 16
        d = ImageDraw.Draw(im)
        x0, y0 = w * d0 * t, h * .46 * t
        d.rectangle([x0, y0, w - w * (1 - d0) * t, h - h * .4 * t], fill=mix(c[3], c[1] if k % 2 else c[0], t), outline=mix(c[3], c[2], t * .8), width=2)
    return glow(im, w * d0, h * .54, min(w, h) * .18, c[2], .95)


def cloud(r, w, h, c):
    n = None
    for o in range(5):
        s = 3 * 2 ** o
        layer = Image.frombytes("L", (s, s), bytes(r.randrange(256) for _ in range(s * s))).resize((w, h), Image.Resampling.BICUBIC)
        n = layer if n is None else Image.blend(n, layer, .5 ** o * .9)
    return Image.blend(ImageOps.colorize(ImageOps.autocontrast(n), c[3], c[2], mid=c[1]), mesh(r, w, h, c), .3)


def paper(r, w, h, c):
    ground = mix((246, 240, 228), c[2], .3)
    im = Image.new("RGB", (w, h), ground)
    d = ImageDraw.Draw(im)
    for k in range(r.randint(4, 7)):
        x, y, a = r.uniform(0, w), r.uniform(0, h * .8), r.uniform(.12, .4) * min(w, h)
        d.polygon([(x + r.uniform(-a, a) * 1.6, y + r.uniform(-a, a) * 1.6) for _ in range(r.choice([3, 4]))], fill=mix(c[k % 2], c[3], r.random() * .4))
    return im


SCENES = [hills, city, sea, forest, person, hall, cloud, paper, person]


def lines(d, text, f, width):
    out, line = [], ""
    for word in text.split():
        if line and d.textlength(f"{line} {word}", font=f) > width:
            out.append(line)
            line = word
        else:
            line = f"{line} {word}".strip()
    return [*out, line]


def letter(r, im, title, by=""):
    """the title, set the way a designer might: the look varies with the picture, and it always fits"""
    w, h = im.size
    d, way, pad = ImageDraw.Draw(im), r.randrange(7), int(w * .075)
    face = way
    text = title.upper() if way in (0, 2, 4, 6) else title
    size = int(w * (.17 if len(title) < 10 else .13 if len(title) < 22 else .09))
    while size > 14:
        f = font(size, face)
        ls = lines(d, text, f, w - 2 * pad)
        if max(d.textlength(x, font=f) for x in ls) <= w - 2 * pad and len(ls) * size * 1.12 < h * .42:
            break
        size -= 2
    top = way in (1, 4)
    y = h * .07 if top else h * .9 - len(ls) * size * 1.12 - (size * .5 if by else 0)
    ground = im.crop((pad, int(max(0, y)), w - pad, int(min(h, y + len(ls) * size * 1.1)))).resize((1, 1)).getpixel((0, 0))
    ink = (20, 18, 26) if sum(ground) > 430 else (248, 244, 234)
    for ln in ls:
        x = pad if way in (0, 3, 5) else (w - d.textlength(ln, font=f)) / 2
        d.text((x, y), ln, fill=ink, font=f)
        y += size * 1.12
    small = font(max(9, int(w * .034)), 0)
    note = by or " · ".join(r.sample(["ADA BROOK", "TOMAS REYES", "INES OKORO", "PER HOLM", "LENA VOSS", "MIRA KANE"], 3))
    d.text(((w - d.textlength(note, font=small)) / 2 if way not in (0, 3, 5) else pad, h * .935), note, fill=mix(ink, ground, .25), font=small)
    return im


def draw(name, shape, kind="", title=""):
    r = random.Random(int(hashlib.sha1(f"{name}|{kind}".encode()).hexdigest()[:12], 16))
    w, h = SIZES[shape]
    c = [rgb(x) for x in r.choice(MOODS)]
    scene = person if shape == "face" else SCENES[r.randrange(len(SCENES))]
    im = scene(r, w, h, c)
    im = Image.blend(im, Image.merge("RGB", [Image.effect_noise((w, h), 60)] * 3), .055)  # the grain of a photograph
    return letter(r, im, title, kind) if title else im


def picture(name, shape="poster", titled=False, by=""):
    """a JPEG's bytes: `titled` sets the name on it (a poster, a cover); a still, a backdrop or a face has none"""
    key = hashlib.sha1(f"3|{name}|{shape}|{titled}|{by}".encode()).hexdigest()[:20]
    kept = CACHE and CACHE / f"{key}.jpg"
    if kept and kept.exists():
        return kept.read_bytes()
    out = io.BytesIO()
    draw(name, shape, by if titled else "", name if titled else "").save(out, "JPEG", quality=84)
    if kept:
        kept.write_bytes(out.getvalue())
    return out.getvalue()


def keep(job):
    """one picture into a folder (for look_data.warm, which runs several at once)"""
    global CACHE
    CACHE = Path(job[0])
    picture(*job[1:])
