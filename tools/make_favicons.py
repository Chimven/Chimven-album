#!/usr/bin/env python3
"""从 src/assets/avatar.jpg 生成站点图标：ICO、PNG、Apple Touch 与 Android 清单尺寸。

头像更换后运行：
  python tools/make_favicons.py
图标是静态源文件，位于 src/assets/icons/；由 tools/build.mjs 正常复制发布。
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
OUT = SRC / "assets" / "icons"
AVATAR = SRC / "assets" / "avatar.jpg"

# 与站点的米白纸面一致，只用于 maskable 图标的留白。
PAPER = (244, 240, 232, 255)

# 与 src/assets/style.css 的 .site-avatar { border-radius: 24% } 保持一致。
CORNER_RATIO = 0.24


def square(image, size):
    "按原头像居中裁成正方形并缩放；避免非正方形头像被拉伸。"
    return ImageOps.fit(
        ImageOps.exif_transpose(image).convert("RGBA"),
        (size, size),
        method=Image.Resampling.LANCZOS,
        centering=(0.5, 0.5),
    )


def rounded(image):
    "按站点头像的 24% 比例裁圆角；4× 蒙版缩小，让 16px 图标的边缘也平滑。"
    scale = 4
    mask = Image.new("L", (image.width * scale, image.height * scale), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, mask.width - 1, mask.height - 1),
        radius=round(min(image.size) * CORNER_RATIO * scale),
        fill=255,
    )
    mask = mask.resize(image.size, Image.Resampling.LANCZOS)
    result = image.copy()
    result.putalpha(mask)
    return result


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with Image.open(AVATAR) as source:
        # 标签页图标与清单 any 图标按封面头像的 24% 圆角裁切（透明角）；
        # Apple Touch Icon 留给 iOS 自己裁形，保持不透明满幅。
        for size, name in (
            (16, "favicon-16x16.png"),
            (32, "favicon-32x32.png"),
            (180, "apple-touch-icon.png"),
            (192, "icon-192.png"),
            (512, "icon-512.png"),
        ):
            icon = square(source, size)
            if name == "apple-touch-icon.png":
                icon = icon.convert("RGB")
            else:
                icon = rounded(icon)
            icon.save(OUT / name, format="PNG", optimize=True)

        # 旧浏览器与 Windows 仍会请求根路径 /favicon.ico。
        rounded(square(source, 64)).save(
            OUT / "favicon.ico",
            format="ICO",
            sizes=[(16, 16), (32, 32), (48, 48), (64, 64)],
        )

        # Android 自适应图标会裁成圆形或圆角方形：头像放在中间 70% 安全区，
        # 外围用米白纸面底色填充，保证各个形状下头像主体都保留。
        maskable = Image.new("RGBA", (512, 512), PAPER)
        avatar = rounded(square(source, 360))
        maskable.alpha_composite(avatar, ((512 - 360) // 2, (512 - 360) // 2))
        maskable.convert("RGB").save(OUT / "maskable-512.png", format="PNG", optimize=True)

    print(f"favicons ok -> {OUT}")


if __name__ == "__main__":
    main()
