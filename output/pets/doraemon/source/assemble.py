from pathlib import Path

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "source"
QA = ROOT / "qa"
CELL_WIDTH = 192
CELL_HEIGHT = 208
ROWS = {
    "idle": (0, 6),
    "move-right": (1, 8),
    "move-up": (3, 8),
    "move-down": (4, 8),
    "hit": (5, 4),
    "dizzy": (6, 6),
    "sleep": (7, 6),
    "interact": (8, 6),
}


def extract_frames(strip: Image.Image, count: int) -> list[Image.Image]:
    alpha = strip.getchannel("A")
    occupied = []
    for x in range(strip.width):
        occupied.append(alpha.crop((x, 0, x + 1, strip.height)).getbbox() is not None)

    bands = []
    start = None
    for x, present in enumerate(occupied + [False]):
        if present and start is None:
            start = x
        elif not present and start is not None:
            if x - start > 20:
                bands.append((start, x))
            start = None

    if len(bands) == count:
        frames = []
        for left, right in bands:
            slot = strip.crop((left, 0, right, strip.height))
            bbox = slot.getchannel("A").getbbox()
            if bbox is None:
                raise ValueError("empty detected frame")
            frames.append(slot.crop(bbox))
        return frames

    frames = []
    for index in range(count):
        left = round(index * strip.width / count)
        right = round((index + 1) * strip.width / count)
        slot = strip.crop((left, 0, right, strip.height))
        bbox = slot.getchannel("A").getbbox()
        if bbox is None:
            raise ValueError(f"empty frame {index}")
        frames.append(slot.crop(bbox))
    return frames


def normalize_row(frames: list[Image.Image]) -> list[Image.Image]:
    max_width = max(frame.width for frame in frames)
    max_height = max(frame.height for frame in frames)
    scale = min(160 / max_width, 184 / max_height)
    cells = []
    for frame in frames:
        width = max(1, round(frame.width * scale))
        height = max(1, round(frame.height * scale))
        sprite = frame.resize((width, height), Image.Resampling.LANCZOS)
        cell = Image.new("RGBA", (CELL_WIDTH, CELL_HEIGHT), (0, 0, 0, 0))
        x = (CELL_WIDTH - width) // 2
        y = CELL_HEIGHT - 12 - height
        cell.alpha_composite(sprite, (x, y))
        cells.append(cell)
    return cells


def checkerboard(size: tuple[int, int], square: int = 16) -> Image.Image:
    image = Image.new("RGB", size, "#d9d9d9")
    draw = ImageDraw.Draw(image)
    for y in range(0, size[1], square):
        for x in range(0, size[0], square):
            if (x // square + y // square) % 2:
                draw.rectangle((x, y, x + square - 1, y + square - 1), fill="#eeeeee")
    return image


def main() -> None:
    QA.mkdir(parents=True, exist_ok=True)
    atlas = Image.new("RGBA", (CELL_WIDTH * 8, CELL_HEIGHT * 9), (0, 0, 0, 0))
    normalized = {}

    for name, (row, count) in ROWS.items():
        strip = Image.open(SOURCE / f"{name}.png").convert("RGBA")
        cells = normalize_row(extract_frames(strip, count))
        normalized[name] = cells
        for column, cell in enumerate(cells):
            atlas.alpha_composite(cell, (column * CELL_WIDTH, row * CELL_HEIGHT))

    atlas.save(ROOT / "spritesheet.webp", "WEBP", lossless=True, method=6)

    preview = checkerboard(atlas.size)
    preview.paste(atlas, mask=atlas.getchannel("A"))
    draw = ImageDraw.Draw(preview)
    for column in range(9):
        x = column * CELL_WIDTH
        draw.line((x, 0, x, preview.height), fill="#888888", width=1)
    for row in range(10):
        y = row * CELL_HEIGHT
        draw.line((0, y, preview.width, y), fill="#888888", width=1)
    preview.save(QA / "contact-sheet.png")
    preview.resize((768, 936), Image.Resampling.LANCZOS).save(QA / "contact-sheet-small.png")

    for name, cells in normalized.items():
        frames = []
        for cell in cells:
            background = checkerboard(cell.size, 8)
            background.paste(cell, mask=cell.getchannel("A"))
            frames.append(background.resize((CELL_WIDTH * 2, CELL_HEIGHT * 2), Image.Resampling.NEAREST))
        frames[0].save(
            QA / f"{name}.gif",
            save_all=True,
            append_images=frames[1:],
            duration=120 if name not in {"idle", "sleep"} else 220,
            loop=0,
            disposal=2,
        )


if __name__ == "__main__":
    main()
