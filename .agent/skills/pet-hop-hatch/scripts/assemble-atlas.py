#!/usr/bin/env python3

import argparse
import json
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter


ROWS = {
    "idle": 0,
    "move-right": 1,
    "move-left": 2,
    "move-up": 3,
    "move-down": 4,
    "hit": 5,
    "dizzy": 6,
    "sleep": 7,
    "interact": 8,
}
CELL_WIDTH = 192
CELL_HEIGHT = 208
CELL_PADDING_X = 16
CELL_PADDING_Y = 12


def parse_strip(value):
    name, separator, source = value.partition("=")
    if not separator or name not in ROWS or not source:
        raise argparse.ArgumentTypeError("strip must be animation=/absolute/path/to/strip.png")
    return name, Path(source).resolve()


def alpha_bbox(image):
    return image.getchannel("A").getbbox()


def large_components(mask, min_area=24):
    selected = np.zeros(mask.shape, dtype=bool)
    visited = np.zeros(mask.shape, dtype=bool)
    height, width = mask.shape
    for start_y, start_x in zip(*np.where(mask)):
        if visited[start_y, start_x]:
            continue
        queue = deque([(int(start_y), int(start_x))])
        visited[start_y, start_x] = True
        points = []
        while queue:
            y, x = queue.popleft()
            points.append((y, x))
            for next_y, next_x in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= next_y < height and 0 <= next_x < width and mask[next_y, next_x] and not visited[next_y, next_x]:
                    visited[next_y, next_x] = True
                    queue.append((next_y, next_x))
        if len(points) < min_area:
            continue
        y = np.fromiter((point[0] for point in points), dtype=int)
        x = np.fromiter((point[1] for point in points), dtype=int)
        if int(x.max() - x.min() + 1) < 3 or int(y.max() - y.min() + 1) < 3:
            continue
        selected[y, x] = True
    return selected


def largest_component_bbox(mask):
    visited = np.zeros(mask.shape, dtype=bool)
    height, width = mask.shape
    best = []
    for start_y, start_x in zip(*np.where(mask)):
        if visited[start_y, start_x]:
            continue
        queue = deque([(int(start_y), int(start_x))])
        visited[start_y, start_x] = True
        points = []
        while queue:
            y, x = queue.popleft()
            points.append((y, x))
            for next_y, next_x in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= next_y < height and 0 <= next_x < width and mask[next_y, next_x] and not visited[next_y, next_x]:
                    visited[next_y, next_x] = True
                    queue.append((next_y, next_x))
        if len(points) > len(best):
            best = points
    if not best:
        return None
    y = np.fromiter((point[0] for point in best), dtype=int)
    x = np.fromiter((point[1] for point in best), dtype=int)
    return int(x.min()), int(y.min()), int(x.max() + 1), int(y.max() + 1)


def clean_slot(slot):
    pixels = np.asarray(slot).copy()
    colors = pixels[:, :, :3]
    red = colors[:, :, 0].astype(np.float32)
    green = colors[:, :, 1].astype(np.float32)
    blue = colors[:, :, 2].astype(np.float32)
    chroma = (
        (red > 40) &
        (blue > 40) &
        (red > green * 1.45) &
        (blue > green * 1.45)
    )
    pixels[chroma] = 0
    colors = pixels[:, :, :3]
    orange = (
        (colors[:, :, 0] > 175) &
        (colors[:, :, 1] > 45) &
        (colors[:, :, 1] < 205) &
        (colors[:, :, 2] < 105)
    )
    white = (
        (colors[:, :, 0] > 175) &
        (colors[:, :, 1] > 175) &
        (colors[:, :, 2] > 175)
    )
    yellow = (
        (colors[:, :, 0] > 175) &
        (colors[:, :, 1] > 100) &
        (colors[:, :, 2] < 80)
    )
    palette = orange | white | yellow
    opened_palette = np.asarray(
        Image.fromarray((orange * 255).astype(np.uint8), "L")
        .filter(ImageFilter.MinFilter(5))
        .filter(ImageFilter.MaxFilter(5))
    ) > 0
    primary = largest_component_bbox(opened_palette)
    if primary:
        left, top, right, bottom = primary
        primary_region = np.zeros(palette.shape, dtype=bool)
        primary_region[
            max(0, top - 80):min(palette.shape[0], bottom + 140),
            max(0, left - 60):min(palette.shape[1], right + 60)
        ] = True
        pixels[~primary_region] = 0
        palette &= primary_region
    palette = large_components(palette, min_area=24)
    near_palette = np.asarray(
        Image.fromarray((palette * 255).astype(np.uint8), "L").filter(ImageFilter.MaxFilter(15))
    ) > 0
    pixels[~near_palette] = 0
    mask = pixels[:, :, 3] > 24
    keep = np.zeros(mask.shape, dtype=bool)
    visited = np.zeros(mask.shape, dtype=bool)
    height, width = mask.shape
    for start_y, start_x in zip(*np.where(mask & ~visited)):
        if visited[start_y, start_x]:
            continue
        queue = deque([(int(start_y), int(start_x))])
        visited[start_y, start_x] = True
        points = []
        while queue:
            y, x = queue.popleft()
            points.append((y, x))
            for next_y, next_x in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= next_y < height and 0 <= next_x < width and mask[next_y, next_x] and not visited[next_y, next_x]:
                    visited[next_y, next_x] = True
                    queue.append((next_y, next_x))
        area = len(points)
        if area < 80:
            continue
        y = np.fromiter((point[0] for point in points), dtype=int)
        x = np.fromiter((point[1] for point in points), dtype=int)
        component_width = int(x.max() - x.min() + 1)
        component_height = int(y.max() - y.min() + 1)
        if component_width < 3 or component_height < 3:
            continue
        colors = pixels[y, x, :3]
        orange = (colors[:, 0] > 175) & (colors[:, 1] > 45) & (colors[:, 1] < 205) & (colors[:, 2] < 105)
        white = (colors[:, 0] > 175) & (colors[:, 1] > 175) & (colors[:, 2] > 175)
        yellow = (colors[:, 0] > 175) & (colors[:, 1] > 100) & (colors[:, 2] < 80)
        if int((orange | white | yellow).sum()) < 10:
            continue
        keep[y, x] = True
    pixels[~keep] = 0
    return Image.fromarray(pixels, "RGBA")


def extract_slots(strip, count):
    slots = []
    for index in range(count):
        left = round(index * strip.width / count)
        right = round((index + 1) * strip.width / count)
        slots.append(clean_slot(strip.crop((left, 0, right, strip.height))))
    return slots


def normalize_slots(slots):
    boxes = [alpha_bbox(slot) for slot in slots]
    if any(box is None for box in boxes):
        raise ValueError("strip contains an empty frame")

    max_width = max(box[2] - box[0] for box in boxes)
    max_height = max(box[3] - box[1] for box in boxes)
    scale = min(
        (CELL_WIDTH - CELL_PADDING_X * 2) / max_width,
        (CELL_HEIGHT - CELL_PADDING_Y * 2) / max_height,
    )

    normalized = []
    for slot, box in zip(slots, boxes):
        region = slot.crop(box)
        target_width = max(1, round(region.width * scale))
        target_height = max(1, round(region.height * scale))
        region = region.resize((target_width, target_height), Image.Resampling.NEAREST)
        cell = Image.new("RGBA", (CELL_WIDTH, CELL_HEIGHT), (0, 0, 0, 0))
        offset_x = (CELL_WIDTH - target_width) // 2
        offset_y = CELL_HEIGHT - CELL_PADDING_Y - target_height
        cell.alpha_composite(region, (offset_x, offset_y))
        normalized.append(cell)
    return normalized


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--strip", action="append", default=[], type=parse_strip)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    animations = manifest.get("animations", {})
    atlas = Image.new("RGBA", (CELL_WIDTH * 8, CELL_HEIGHT * 9), (0, 0, 0, 0))

    supplied = dict(args.strip)
    for name, source in supplied.items():
        animation = animations.get(name)
        if not animation or "source" in animation:
            raise ValueError(f"{name} must be a concrete animation in the manifest")
        frame_columns = animation.get("frames", [])
        source_frame_count = max(frame_columns) + 1
        strip = Image.open(source).convert("RGBA")
        cells = normalize_slots(extract_slots(strip, source_frame_count))
        for column, cell in enumerate(cells):
            atlas.alpha_composite(cell, (column * CELL_WIDTH, ROWS[name] * CELL_HEIGHT))

    args.output.parent.mkdir(parents=True, exist_ok=True)
    atlas.save(args.output, "WEBP", lossless=True, method=6)
    print(args.output.resolve())


if __name__ == "__main__":
    main()
