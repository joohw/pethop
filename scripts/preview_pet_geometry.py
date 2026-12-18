#!/usr/bin/env python3

"""Render a contact sheet for reviewing pet scale, anchors, and colliders."""

import argparse
import json
from collections import deque
from pathlib import Path

from PIL import Image, ImageDraw


FRAME_SIZE = (192, 208)
DEFAULT_ANCHOR = (96.0, 198.0)
COLORS = {
    "background": (26, 29, 36, 255),
    "cell": (34, 38, 47, 255),
    "grid": (104, 114, 134, 255),
    "center": (72, 132, 255, 150),
    "alpha": (62, 218, 255, 255),
    "subject": (74, 222, 128, 255),
    "collider": (255, 78, 78, 255),
    "anchor": (255, 211, 58, 255),
    "text": (242, 245, 250, 255),
    "muted": (164, 174, 194, 255),
    "index_background": (255, 173, 83, 255),
    "index_text": (26, 20, 15, 255),
}


def read_manifest(path):
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if manifest.get("formatVersion") not in (4, 5):
        raise ValueError("preview supports pethop formatVersion 4 or 5")
    return manifest


def frame_path(manifest_path, reference):
    relative = reference[2:] if reference.startswith("./") else reference
    resolved = (manifest_path.parent / Path(*relative.split("/"))).resolve()
    resolved.relative_to(manifest_path.parent.resolve())
    return resolved


def animation_rows(manifest, preferred_direction):
    if manifest["formatVersion"] == 4:
        return [
            (name, None, definition["animation"])
            for name, definition in manifest["states"].items()
        ]
    rows = []
    for action_name, action in manifest["actions"].items():
        directions = action.get("directions", {})
        if not directions:
            continue
        direction = preferred_direction if preferred_direction in directions else next(iter(directions))
        rows.append((action_name, direction, directions[direction]))
    return rows


def alpha_bounds(image, threshold=1):
    alpha = image.getchannel("A")
    if threshold > 1:
        alpha = alpha.point(lambda value: 255 if value >= threshold else 0)
    return alpha.getbbox()


def largest_component_bounds(image, threshold=24):
    alpha = image.getchannel("A")
    width, height = image.size
    flat_alpha = (alpha.get_flattened_data()
                  if hasattr(alpha, "get_flattened_data") else alpha.getdata())
    pixels = bytes(flat_alpha)
    visited = bytearray(width * height)
    best_bounds = None
    best_size = 0
    for start, value in enumerate(pixels):
        if visited[start] or value < threshold:
            continue
        visited[start] = 1
        queue = deque([start])
        size = 0
        min_x = max_x = start % width
        min_y = max_y = start // width
        while queue:
            index = queue.popleft()
            x, y = index % width, index // width
            size += 1
            min_x, max_x = min(min_x, x), max(max_x, x)
            min_y, max_y = min(min_y, y), max(max_y, y)
            neighbors = (
                index - 1 if x > 0 else -1,
                index + 1 if x + 1 < width else -1,
                index - width if y > 0 else -1,
                index + width if y + 1 < height else -1,
            )
            for neighbor in neighbors:
                if neighbor >= 0 and not visited[neighbor] and pixels[neighbor] >= threshold:
                    visited[neighbor] = 1
                    queue.append(neighbor)
        if size > best_size:
            best_size = size
            best_bounds = (min_x, min_y, max_x + 1, max_y + 1)
    return best_bounds


def collider_geometry(collider):
    if collider.get("type") == "ellipse":
        center_x = FRAME_SIZE[0] / 2 + float(collider.get("offsetX", 0)) * FRAME_SIZE[0]
        center_y = FRAME_SIZE[1] / 2 + float(collider.get("offsetY", 0)) * FRAME_SIZE[1]
        radius_x = float(collider["radiusX"]) * FRAME_SIZE[0]
        radius_y = float(collider["radiusY"]) * FRAME_SIZE[1]
        return "ellipse", (center_x - radius_x, center_y - radius_y,
                           center_x + radius_x, center_y + radius_y)
    points = [
        (FRAME_SIZE[0] / 2 + float(point["x"]) * FRAME_SIZE[0],
         FRAME_SIZE[1] / 2 + float(point["y"]) * FRAME_SIZE[1])
        for point in collider.get("points", [])
    ]
    return "polygon", points


def anchor_pixels(manifest):
    grid = manifest.get("grid") or {}
    anchor = grid.get("anchor") or {}
    return (
        float(anchor.get("x", DEFAULT_ANCHOR[0] / FRAME_SIZE[0])) * FRAME_SIZE[0],
        float(anchor.get("y", DEFAULT_ANCHOR[1] / FRAME_SIZE[1])) * FRAME_SIZE[1],
    )


def offset_box(box, offset_x, offset_y):
    return tuple(value + (offset_x if index % 2 == 0 else offset_y)
                 for index, value in enumerate(box))


def draw_anchor(draw, x, y):
    draw.line((x - 7, y, x + 7, y), fill=COLORS["anchor"], width=2)
    draw.line((x, y - 7, x, y + 7), fill=COLORS["anchor"], width=2)
    draw.ellipse((x - 2, y - 2, x + 2, y + 2), fill=COLORS["anchor"])


def draw_frame(sheet, position, image, frame, label, frame_index, anchor, options):
    draw = ImageDraw.Draw(sheet)
    cell_x, cell_y = position
    image_x, image_y = cell_x + 14, cell_y + 24
    draw.rectangle((cell_x, cell_y, cell_x + 219, cell_y + 239), fill=COLORS["cell"])
    draw.text((cell_x + 8, cell_y + 6), label, fill=COLORS["text"])
    index_label = f"#{frame_index:02d}"
    index_bounds = draw.textbbox((0, 0), index_label)
    index_width = index_bounds[2] - index_bounds[0] + 10
    index_left = cell_x + 211 - index_width
    draw.rounded_rectangle(
        (index_left, cell_y + 4, cell_x + 211, cell_y + 20),
        radius=4,
        fill=COLORS["index_background"],
    )
    draw.text(
        (index_left + 5, cell_y + 6),
        index_label,
        fill=COLORS["index_text"],
    )
    sheet.alpha_composite(image, (image_x, image_y))
    draw.rectangle((image_x, image_y, image_x + 191, image_y + 207),
                   outline=COLORS["grid"], width=1)
    center_x = image_x + FRAME_SIZE[0] / 2
    draw.line((center_x, image_y, center_x, image_y + FRAME_SIZE[1]),
              fill=COLORS["center"], width=1)

    full_bounds = alpha_bounds(image)
    subject_bounds = largest_component_bounds(image)
    if options.alpha_bounds and full_bounds:
        draw.rectangle(offset_box(full_bounds, image_x, image_y),
                       outline=COLORS["alpha"], width=1)
    if options.subject_bounds and subject_bounds:
        draw.rectangle(offset_box(subject_bounds, image_x, image_y),
                       outline=COLORS["subject"], width=1)
    if options.collider:
        shape, geometry = collider_geometry(frame["collider"])
        if shape == "ellipse":
            draw.ellipse(offset_box(geometry, image_x, image_y),
                         outline=COLORS["collider"], width=2)
        elif geometry:
            points = [(image_x + x, image_y + y) for x, y in geometry]
            draw.line(points + [points[0]], fill=COLORS["collider"], width=2)
    draw_anchor(draw, image_x + anchor[0], image_y + anchor[1])
    return {
        "alphaBounds": list(full_bounds) if full_bounds else None,
        "subjectBounds": list(subject_bounds) if subject_bounds else None,
        "anchor": [round(anchor[0], 3), round(anchor[1], 3)],
        "collider": frame["collider"],
    }


def render(manifest_path, output_path, options):
    manifest = read_manifest(manifest_path)
    animations = animation_rows(manifest, options.direction)
    chunks = []
    for action, direction, animation in animations:
        frames = animation.get("frames", [])
        if options.representative:
            frames = frames[:1]
        for start in range(0, len(frames), options.max_columns):
            chunks.append((action, direction, start, frames[start:start + options.max_columns]))
    if not chunks:
        raise ValueError("manifest does not contain previewable animation frames")

    columns = max(len(chunk[3]) for chunk in chunks)
    sheet_width = 28 + columns * 228
    sheet_height = 76 + len(chunks) * 248
    sheet = Image.new("RGBA", (sheet_width, sheet_height), COLORS["background"])
    draw = ImageDraw.Draw(sheet)
    title = f'{manifest.get("id", manifest_path.parent.name)} geometry preview'
    draw.text((18, 14), title, fill=COLORS["text"])
    legend = "cyan: full alpha  green: main subject  red: collider  yellow: anchor"
    draw.text((18, 36), legend, fill=COLORS["muted"])

    anchor = anchor_pixels(manifest)
    report = {
        "id": manifest.get("id"),
        "manifest": str(manifest_path.resolve()),
        "grid": {"width": FRAME_SIZE[0], "height": FRAME_SIZE[1], "anchor": list(anchor)},
        "animations": {},
    }
    for row_index, (action, direction, start, frames) in enumerate(chunks):
        row_y = 68 + row_index * 248
        animation_label = action if direction is None else f"{action}-{direction}"
        report["animations"].setdefault(animation_label, [])
        for column, frame in enumerate(frames):
            image = Image.open(frame_path(manifest_path, frame["image"])).convert("RGBA")
            if image.size != FRAME_SIZE:
                raise ValueError(f'{frame["image"]} must be 192x208, got {image.size}')
            frame_index = start + column
            metrics = draw_frame(
                sheet,
                (14 + column * 228, row_y),
                image,
                frame,
                animation_label,
                frame_index,
                anchor,
                options,
            )
            metrics["image"] = frame["image"]
            report["animations"][animation_label].append(metrics)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(output_path, quality=95)
    if options.report:
        options.report.parent.mkdir(parents=True, exist_ok=True)
        options.report.write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    return report


def main():
    parser = argparse.ArgumentParser(
        description="Render every pet action on one shared grid with anchor and collider overlays."
    )
    parser.add_argument("manifest", type=Path, help="Path to a pethop v4/v5 .pet.json manifest")
    parser.add_argument("--output", type=Path, help="Output PNG path")
    parser.add_argument("--report", type=Path, help="Optional JSON geometry report")
    parser.add_argument("--direction", default="right", help="Preferred v5 direction")
    parser.add_argument("--max-columns", type=int, default=8, choices=range(1, 17))
    parser.add_argument("--representative", action="store_true",
                        help="Render only the first frame from each action")
    parser.add_argument("--no-collider", dest="collider", action="store_false")
    parser.add_argument("--no-alpha-bounds", dest="alpha_bounds", action="store_false")
    parser.add_argument("--no-subject-bounds", dest="subject_bounds", action="store_false")
    parser.set_defaults(collider=True, alpha_bounds=True, subject_bounds=True)
    args = parser.parse_args()
    manifest_path = args.manifest.resolve()
    output_path = args.output or manifest_path.with_name(f"{manifest_path.stem}-geometry.png")
    render(manifest_path, output_path.resolve(), args)
    print(output_path.resolve())


if __name__ == "__main__":
    main()
