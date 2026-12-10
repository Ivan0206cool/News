"""產生網站與 App 圖示（docs/icons/ 和 docs/favicon.svg）。

需要 Pillow：pip install pillow
    python scripts/make_icons.py

圖案：橘色底上的一張白色報紙，以 1024×1024 的座標設計，
所有內容都在 maskable 圖示的安全區（中心 80% 圓形）內。
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "icons"

ORANGE = "#c2410c"
LIGHT = "#fed7aa"
WHITE = "#ffffff"
GREY = "#d6d3d1"
SIZE = 1024
SCALE = 2  # 先用 2 倍尺寸繪製再縮小，邊緣比較平滑

# (x1, y1, x2, y2, 圓角, 顏色)
PAPER = (232, 232, 792, 792, 56, WHITE)
SHAPES = [
    (296, 300, 728, 364, 16, ORANGE),   # 標題
    (296, 412, 492, 580, 16, LIGHT),    # 圖片
    (524, 412, 728, 444, 16, GREY),     # 文字行
    (524, 480, 728, 512, 16, GREY),
    (524, 548, 680, 580, 16, GREY),
    (296, 628, 728, 660, 16, GREY),
    (296, 696, 640, 728, 16, GREY),
]


def draw(corner_radius: int) -> Image.Image:
    s = SIZE * SCALE
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, s - 1, s - 1), radius=corner_radius * SCALE, fill=ORANGE)
    for x1, y1, x2, y2, r, color in [PAPER] + SHAPES:
        d.rounded_rectangle((x1 * SCALE, y1 * SCALE, x2 * SCALE, y2 * SCALE), radius=r * SCALE, fill=color)
    return img


def save(img: Image.Image, size: int, name: str) -> None:
    img.resize((size, size), Image.LANCZOS).save(OUT / name, optimize=True)
    print("  ", OUT.relative_to(ROOT) / name)


def svg() -> str:
    rects = []
    for x1, y1, x2, y2, r, color in [PAPER] + SHAPES:
        rects.append(f'<rect x="{x1}" y="{y1}" width="{x2 - x1}" height="{y2 - y1}" rx="{r}" fill="{color}"/>')
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {SIZE} {SIZE}">'
        f'<rect width="{SIZE}" height="{SIZE}" rx="224" fill="{ORANGE}"/>'
        + "".join(rects)
        + "</svg>\n"
    )


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    rounded = draw(corner_radius=224)   # 一般用途：圓角方形
    square = draw(corner_radius=0)      # maskable 與 iOS：滿版，系統會自己裁切圓角

    save(rounded, 192, "icon-192.png")
    save(rounded, 512, "icon-512.png")
    save(square, 512, "icon-maskable-512.png")
    save(square, 180, "apple-touch-icon.png")
    save(rounded, 32, "favicon-32.png")

    (ROOT / "docs" / "favicon.svg").write_text(svg(), encoding="utf-8")
    print("   docs/favicon.svg")


if __name__ == "__main__":
    main()
