#!/usr/bin/env python3

from collections import deque
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps


SOURCE_DIR = Path(__file__).resolve().parent
PET_DIR = SOURCE_DIR.parent
SOURCE = SOURCE_DIR / "key-poses.png"
WALK_SOURCE = SOURCE_DIR / "walk-cycle.png"
STATES_DIR = PET_DIR / "states"
PREVIEW = SOURCE_DIR / "qa-preview.png"
WALK_PREVIEW = SOURCE_DIR / "walk-cycle-preview.gif"

CELL_WIDTH = 192
CELL_HEIGHT = 208
COLUMNS = 8
ROWS = 9
PADDING_X = 12
PADDING_Y = 12

ANIMATIONS = (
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

TRANSFORMS = {
    "idle": [
        (1.00, 1.00, 0, 0, 0), (1.01, 0.99, 0, 0, 0),
        (1.02, 0.98, 0, 0, -1), (1.01, 0.99, 0, 0, -1),
        (1.00, 1.00, 0, 0, 0), (0.99, 1.01, 0, 0, 0),
        (0.98, 1.02, 0, 0, 1), (0.99, 1.01, 0, 0, 1),
    ],
    "move-right": [
        (1.02, 0.98, -2, -2, 0), (1.00, 1.00, -1, -1, -4),
        (0.98, 1.02, 1, 0, -7), (1.00, 1.00, 2, 1, -3),
        (1.02, 0.98, 2, 2, 0), (1.00, 1.00, 1, 1, -4),
        (0.98, 1.02, -1, 0, -7), (1.00, 1.00, -2, -1, -3),
    ],
    "move-left": [
        (1.02, 0.98, 2, 2, 0), (1.00, 1.00, 1, 1, -4),
        (0.98, 1.02, -1, 0, -7), (1.00, 1.00, -2, -1, -3),
        (1.02, 0.98, -2, -2, 0), (1.00, 1.00, -1, -1, -4),
        (0.98, 1.02, 1, 0, -7), (1.00, 1.00, 2, 1, -3),
    ],
    "move-up": [
        (1.04, 0.96, 0, 0, 2), (1.02, 0.98, -1, 0, -3),
        (1.00, 1.00, -2, 0, -8), (0.98, 1.02, -1, 0, -12),
        (0.97, 1.03, 0, 0, -15), (0.98, 1.02, 1, 0, -12),
        (1.00, 1.00, 2, 0, -8), (1.02, 0.98, 1, 0, -3),
    ],
    "move-down": [
        (0.98, 1.02, 0, 0, -10), (0.99, 1.01, 0, 0, -7),
        (1.00, 1.00, 1, 0, -4), (1.03, 0.97, 0, 0, 1),
        (1.06, 0.94, 0, 0, 3), (1.03, 0.97, 0, 0, 1),
        (1.00, 1.00, -1, 0, -4), (0.99, 1.01, 0, 0, -7),
    ],
    "hit": [
        (1.00, 1.00, 0, 0, 0), (1.04, 0.96, -5, 3, -3),
        (1.07, 0.93, -10, 7, -7), (1.05, 0.95, -8, 10, -5),
        (1.03, 0.97, -5, 11, -2), (1.02, 0.98, -3, 12, 0),
        (1.02, 0.98, -3, 12, 0), (1.02, 0.98, -3, 12, 0),
    ],
    "dizzy": [
        (1.00, 1.00, -5, -4, 0), (1.01, 0.99, -2, -2, -3),
        (1.00, 1.00, 2, 2, -2), (0.99, 1.01, 5, 4, 0),
        (1.00, 1.00, 4, 3, 1), (1.01, 0.99, 1, 1, -2),
        (1.00, 1.00, -3, -3, -3), (0.99, 1.01, -5, -4, 0),
    ],
    "sleep": [
        (1.00, 1.00, 0, 0, 0), (1.01, 0.99, 0, 0, 0),
        (1.02, 0.98, 0, 0, 0), (1.01, 0.99, 0, 0, 0),
        (1.00, 1.00, 0, 0, 0), (0.99, 1.01, 0, 0, 1),
        (1.00, 1.00, 0, 0, 0), (1.01, 0.99, 0, 0, 0),
    ],
    "interact": [
        (1.00, 1.00, 0, 0, 0), (1.01, 0.99, -2, 0, -3),
        (1.02, 0.98, -4, 0, -5), (1.01, 0.99, -2, 0, -2),
        (1.00, 1.00, 1, 0, 0), (1.01, 0.99, -2, 0, -3),
        (1.00, 1.00, -1, 0, -1), (1.00, 1.00, 0, 0, 0),
    ],
}


def largest_component(image):
    alpha = image.getchannel("A").tobytes()
    width, height = image.size
    visited = bytearray(width * height)
    largest = []
    for start, value in enumerate(alpha):
        if visited[start] or value <= 8:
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
            if x:
                neighbors.append(index - 1)
            if x < width - 1:
                neighbors.append(index + 1)
            for neighbor in neighbors:
                if not visited[neighbor] and alpha[neighbor] > 8:
                    visited[neighbor] = 1
                    queue.append(neighbor)
        if len(component) > len(largest):
            largest = component
    mask_data = bytearray(width * height)
    for index in largest:
        mask_data[index] = 255
    mask = Image.frombytes("L", image.size, bytes(mask_data))
    result = Image.new("RGBA", image.size)
    result.paste(image, mask=mask)
    return result


def extract_grid(sheet, columns, rows):
    poses = []
    for row in range(rows):
        for column in range(columns):
            box = (
                round(column * sheet.width / columns),
                round(row * sheet.height / rows),
                round((column + 1) * sheet.width / columns),
                round((row + 1) * sheet.height / rows),
            )
            pose = largest_component(sheet.crop(box))
            bounds = pose.getchannel("A").getbbox()
            if not bounds:
                raise ValueError(f"key pose {len(poses)} is empty")
            poses.append(pose.crop(bounds))
    return poses


def render_frame(pose, scale, transform):
    scale_x, scale_y, angle, dx, dy = transform
    size = (
        max(1, round(pose.width * scale * scale_x)),
        max(1, round(pose.height * scale * scale_y)),
    )
    frame = pose.resize(size, Image.Resampling.LANCZOS)
    if angle:
        frame = frame.rotate(angle, Image.Resampling.BICUBIC, expand=True)
    cell = Image.new("RGBA", (CELL_WIDTH, CELL_HEIGHT))
    position = (
        (CELL_WIDTH - frame.width) // 2 + dx,
        CELL_HEIGHT - PADDING_Y - frame.height + dy,
    )
    cell.alpha_composite(frame, position)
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
    poses = extract_grid(Image.open(SOURCE).convert("RGBA"), 3, 3)
    walk_poses = extract_grid(Image.open(WALK_SOURCE).convert("RGBA"), 4, 2)
    scale = min(
        (CELL_WIDTH - PADDING_X * 2) / max(pose.width for pose in poses),
        (CELL_HEIGHT - PADDING_Y * 2) / max(pose.height for pose in poses),
    )
    walk_scales = [
        min(
            (CELL_WIDTH - PADDING_X * 2) / pose.width,
            (CELL_HEIGHT - PADDING_Y * 2) / pose.height,
        )
        for pose in walk_poses
    ]
    atlas = Image.new("RGBA", (CELL_WIDTH * COLUMNS, CELL_HEIGHT * ROWS))
    for row, (name, pose) in enumerate(zip(ANIMATIONS, poses)):
        for column, transform in enumerate(TRANSFORMS[name]):
            if name == "move-right":
                frame = render_frame(
                    walk_poses[column],
                    walk_scales[column],
                    (1.0, 1.0, 0, 0, 0),
                )
            elif name == "move-left":
                frame = render_frame(
                    ImageOps.mirror(walk_poses[column]),
                    walk_scales[column],
                    (1.0, 1.0, 0, 0, 0),
                )
            else:
                frame = render_frame(pose, scale, transform)
            atlas.alpha_composite(
                frame,
                (column * CELL_WIDTH, row * CELL_HEIGHT),
            )
    for row, name in enumerate(ANIMATIONS):
        state_dir = STATES_DIR / name
        state_dir.mkdir(parents=True, exist_ok=True)
        for column in range(COLUMNS):
            frame = atlas.crop(
                (
                    column * CELL_WIDTH,
                    row * CELL_HEIGHT,
                    (column + 1) * CELL_WIDTH,
                    (row + 1) * CELL_HEIGHT,
                )
            )
            frame.save(state_dir / f"{column:03}.webp", "WEBP", lossless=True, method=6)
    preview_size = (atlas.width // 2, atlas.height // 2)
    preview = checkerboard(preview_size)
    preview.alpha_composite(atlas.resize(preview_size, Image.Resampling.LANCZOS))
    preview.convert("RGB").save(PREVIEW, "PNG", optimize=True)
    walk_preview_frames = []
    for column in range(COLUMNS):
        frame = atlas.crop(
            (
                column * CELL_WIDTH,
                CELL_HEIGHT,
                (column + 1) * CELL_WIDTH,
                CELL_HEIGHT * 2,
            )
        )
        backdrop = checkerboard(frame.size)
        backdrop.alpha_composite(frame)
        walk_preview_frames.append(backdrop.convert("RGB"))
    walk_preview_frames[0].save(
        WALK_PREVIEW,
        save_all=True,
        append_images=walk_preview_frames[1:],
        duration=100,
        loop=0,
        optimize=True,
    )
    print(STATES_DIR)
    print(PREVIEW)
    print(WALK_PREVIEW)


if __name__ == "__main__":
    main()
