#!/usr/bin/env python3

from collections import deque
from pathlib import Path

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parent.parent
SOURCE = Path(__file__).resolve().parent / "key-poses.png"
ATLAS = ROOT / "spritesheet.webp"
PREVIEW = ROOT / "qa-preview.png"

CELL_WIDTH = 192
CELL_HEIGHT = 208
COLUMNS = 8
ROWS = 9
CELL_PADDING_X = 12
CELL_PADDING_Y = 12

ANIMATION_NAMES = (
    "idle",
    "move-right",
    "move-left",
    "move-up",
    "move-down",
    "hit",
    "dizzy",
    "sleep",
    "interact",
)

FRAME_TRANSFORMS = {
    "idle": [
        (1.00, 1.00, 0, 0, 0),
        (1.01, 0.99, -1, 0, 0),
        (1.02, 0.98, -1, 0, -1),
        (1.01, 0.99, 0, 0, -1),
        (1.00, 1.00, 0, 0, 0),
        (0.99, 1.01, 1, 0, 0),
        (0.98, 1.02, 1, 0, 1),
        (0.99, 1.01, 0, 0, 1),
    ],
    "move-right": [
        (1.02, 0.98, -3, -2, 0),
        (1.00, 1.00, -1, -1, -4),
        (0.98, 1.02, 1, 0, -7),
        (1.00, 1.00, 3, 1, -3),
        (1.02, 0.98, 3, 2, 0),
        (1.00, 1.00, 1, 1, -4),
        (0.98, 1.02, -1, 0, -7),
        (1.00, 1.00, -3, -1, -3),
    ],
    "move-left": [
        (1.02, 0.98, 3, 2, 0),
        (1.00, 1.00, 1, 1, -4),
        (0.98, 1.02, -1, 0, -7),
        (1.00, 1.00, -3, -1, -3),
        (1.02, 0.98, -3, -2, 0),
        (1.00, 1.00, -1, -1, -4),
        (0.98, 1.02, 1, 0, -7),
        (1.00, 1.00, 3, 1, -3),
    ],
    "move-up": [
        (1.04, 0.96, 0, 0, 2),
        (1.02, 0.98, -2, 0, -3),
        (1.00, 1.00, -3, 0, -8),
        (0.98, 1.02, -2, 0, -12),
        (0.97, 1.03, 0, 0, -15),
        (0.98, 1.02, 2, 0, -12),
        (1.00, 1.00, 3, 0, -8),
        (1.02, 0.98, 2, 0, -3),
    ],
    "move-down": [
        (0.98, 1.02, 0, 0, -10),
        (0.99, 1.01, 1, 0, -7),
        (1.00, 1.00, 2, 0, -4),
        (1.03, 0.97, 1, 0, 1),
        (1.06, 0.94, 0, 0, 3),
        (1.03, 0.97, -1, 0, 1),
        (1.00, 1.00, -2, 0, -4),
        (0.99, 1.01, -1, 0, -7),
    ],
    "hit": [
        (1.00, 1.00, 0, 0, 0),
        (1.04, 0.96, -6, 3, -3),
        (1.07, 0.93, -12, 7, -7),
        (1.05, 0.95, -9, 10, -5),
        (1.03, 0.97, -6, 11, -2),
        (1.02, 0.98, -4, 12, 0),
        (1.02, 0.98, -4, 12, 0),
        (1.02, 0.98, -4, 12, 0),
    ],
    "dizzy": [
        (1.00, 1.00, -7, -4, 0),
        (1.01, 0.99, -3, -2, -3),
        (1.00, 1.00, 3, 2, -2),
        (0.99, 1.01, 7, 4, 0),
        (1.00, 1.00, 5, 3, 1),
        (1.01, 0.99, 1, 1, -2),
        (1.00, 1.00, -4, -3, -3),
        (0.99, 1.01, -7, -4, 0),
    ],
    "sleep": [
        (1.00, 1.00, 0, 0, 0),
        (1.01, 0.99, 0, 0, 0),
        (1.02, 0.98, 0, 0, 0),
        (1.01, 0.99, 0, 0, 0),
        (1.00, 1.00, 0, 0, 0),
        (0.99, 1.01, 0, 0, 1),
        (1.00, 1.00, 0, 0, 0),
        (1.01, 0.99, 0, 0, 0),
    ],
    "interact": [
        (1.00, 1.00, -2, 0, 0),
        (1.01, 0.99, -4, 0, -3),
        (1.02, 0.98, -6, 0, -5),
        (1.01, 0.99, -3, 0, -2),
        (1.00, 1.00, 1, 0, 0),
        (1.01, 0.99, -3, 0, -3),
        (1.00, 1.00, -1, 0, -1),
        (1.00, 1.00, 0, 0, 0),
    ],
}


def keep_largest_component(image):
    alpha = image.getchannel("A").tobytes()
    width, height = image.size
    visited = bytearray(width * height)
    largest = []
    for start in range(width * height):
        if visited[start] or alpha[start] <= 8:
            continue
        queue = deque([start])
        visited[start] = 1
        component = []
        while queue:
            index = queue.popleft()
            component.append(index)
            x = index % width
            neighbors = []
            if index >= width:
                neighbors.append(index - width)
            if index < width * (height - 1):
                neighbors.append(index + width)
            if x > 0:
                neighbors.append(index - 1)
            if x < width - 1:
                neighbors.append(index + 1)
            for neighbor in neighbors:
                if not visited[neighbor] and alpha[neighbor] > 8:
                    visited[neighbor] = 1
                    queue.append(neighbor)
        if len(component) > len(largest):
            largest = component
    keep = bytearray(width * height)
    for index in largest:
        keep[index] = 255
    mask = Image.frombytes("L", image.size, bytes(keep))
    cleaned = Image.new("RGBA", image.size, (0, 0, 0, 0))
    cleaned.paste(image, (0, 0), mask)
    return cleaned


def crop_key_poses(sheet):
    poses = []
    for row in range(3):
        top = round(row * sheet.height / 3)
        bottom = round((row + 1) * sheet.height / 3)
        for column in range(3):
            left = round(column * sheet.width / 3)
            right = round((column + 1) * sheet.width / 3)
            pose = keep_largest_component(
                sheet.crop((left, top, right, bottom))
            )
            bbox = pose.getchannel("A").getbbox()
            if bbox is None:
                raise ValueError(f"key pose {len(poses)} is empty")
            poses.append(pose.crop(bbox))
    return poses


def render_frame(pose, scale, transform):
    scale_x, scale_y, angle, dx, dy = transform
    width = max(1, round(pose.width * scale * scale_x))
    height = max(1, round(pose.height * scale * scale_y))
    frame = pose.resize((width, height), Image.Resampling.LANCZOS)
    if angle:
        frame = frame.rotate(angle, Image.Resampling.BICUBIC, expand=True)
    cell = Image.new("RGBA", (CELL_WIDTH, CELL_HEIGHT), (0, 0, 0, 0))
    x = (CELL_WIDTH - frame.width) // 2 + dx
    y = CELL_HEIGHT - CELL_PADDING_Y - frame.height + dy
    cell.alpha_composite(frame, (x, y))
    return cell


def checkerboard(size, block=12):
    image = Image.new("RGBA", size, "#d9dee7")
    draw = ImageDraw.Draw(image)
    for y in range(0, size[1], block):
        for x in range(0, size[0], block):
            if (x // block + y // block) % 2:
                draw.rectangle((x, y, x + block - 1, y + block - 1), fill="#f4f6f9")
    return image


def main():
    sheet = Image.open(SOURCE).convert("RGBA")
    poses = crop_key_poses(sheet)
    max_width = max(pose.width for pose in poses)
    max_height = max(pose.height for pose in poses)
    scale = min(
        (CELL_WIDTH - CELL_PADDING_X * 2) / max_width,
        (CELL_HEIGHT - CELL_PADDING_Y * 2) / max_height,
    )

    atlas = Image.new(
        "RGBA",
        (CELL_WIDTH * COLUMNS, CELL_HEIGHT * ROWS),
        (0, 0, 0, 0),
    )
    for row, (name, pose) in enumerate(zip(ANIMATION_NAMES, poses)):
        for column, transform in enumerate(FRAME_TRANSFORMS[name]):
            frame = render_frame(pose, scale, transform)
            atlas.alpha_composite(frame, (column * CELL_WIDTH, row * CELL_HEIGHT))

    atlas.save(ATLAS, "WEBP", lossless=True, method=6)

    preview_scale = 0.5
    preview_size = (
        round(atlas.width * preview_scale),
        round(atlas.height * preview_scale),
    )
    preview = checkerboard(preview_size)
    preview.alpha_composite(
        atlas.resize(preview_size, Image.Resampling.LANCZOS)
    )
    preview.convert("RGB").save(PREVIEW, "PNG", optimize=True)
    print(ATLAS)
    print(PREVIEW)


if __name__ == "__main__":
    main()
