#!/usr/bin/env python3
# 生成示例占位照片（渐变 + 日期大字），用于开发期预览照片墙/集合页效果。
# 用法：python tools/gen_placeholders.py   （输出到 src/assets/photos/<slug>/）
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src", "assets", "photos")

# (slug, 文件名, 日期, 宽, 高, 亮色, 深色)
SPECS = [
    ("example-1", "01.jpg", "2026-12-19", 1200,  900, (251, 246, 238), (231, 111,  58)),
    ("example-1", "02.jpg", "2026-12-18",  900, 1200, (240, 248, 246), ( 58, 141, 136)),
    ("example-1", "03.jpg", "2026-12-16", 1000, 1000, (250, 240, 243), (196,  99, 111)),
    ("example-1", "04.jpg", "2026-12-15", 1200,  900, (250, 247, 238), (196, 157,  63)),
    ("example-1", "05.jpg", "2026-12-12",  900, 1200, (238, 241, 248), ( 92, 110, 160)),
    ("example-1", "06.jpg", "2026-12-11", 1000, 1000, (245, 247, 238), (124, 140,  80)),
    ("example-1", "07.jpg", "2026-12-08", 1200,  900, (248, 242, 238), (170,  90,  60)),
    ("example-1", "08.jpg", "2026-12-05",  900, 1200, (238, 246, 240), ( 96, 150, 110)),
    ("example-2", "01.jpg", "2026-11-22", 1200,  900, (246, 240, 246), (140,  84, 120)),
    ("example-2", "02.jpg", "2026-11-20", 1000, 1000, (250, 246, 236), (200, 150,  60)),
    ("example-2", "03.jpg", "2026-11-15",  900, 1200, (236, 241, 247), ( 80, 100, 130)),
    ("example-2", "04.jpg", "2026-11-02", 1200,  900, (248, 246, 244), (150, 140, 130)),
]

def load_font(size):
    for p in ("C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/arialbd.ttf"):
        try: return ImageFont.truetype(p, size)
        except OSError: pass
    return ImageFont.load_default()

def make(spec):
    slug, name, date, w, h, light, dark = spec
    g = Image.new("RGB", (8, 8))
    px = g.load()
    for y in range(8):
        for x in range(8):
            t = (x + y) / 14
            px[x, y] = tuple(int(l + (d - l) * t) for l, d in zip(light, dark))
    im = g.resize((w, h), Image.BICUBIC)
    dr = ImageDraw.Draw(im, "RGBA")
    mm, dd = date[5:7], date[8:10]
    f_big = load_font(int(min(w, h) * 0.24))
    f_small = load_font(int(min(w, h) * 0.05))
    dr.ellipse([w*0.62, h*0.10, w*0.92, h*0.40], fill=(255, 255, 255, 46))
    big = mm + "." + dd
    tw = dr.textlength(big, font=f_big)
    dr.text(((w - tw) / 2, h / 2 - f_big.size / 2), big, font=f_big, fill=(255, 255, 255, 235))
    label = "示例 · " + name[:2]
    dr.text((w * 0.06, h * 0.9), label, font=f_small, fill=(255, 255, 255, 200))
    out = os.path.join(ROOT, slug)
    os.makedirs(out, exist_ok=True)
    im.save(os.path.join(out, name), "JPEG", quality=82)

for s in SPECS:
    make(s)
print("ok:", len(SPECS), "photos ->", ROOT)
