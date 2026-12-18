#!/usr/bin/env python3

import argparse
import math
import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance

from pet_frame_tools import FRAME_SIZE, alpha_box, extract_subject, remove_chroma, save_lossless


GAIT = [
    # body bob, near ankle x/baseline, far ankle x/baseline
    (0, 116, 198, 78, 198),
    (1, 108, 198, 86, 198),
    (-1, 101, 190, 92, 198),
    (-2, 94, 187, 98, 198),
    (0, 78, 198, 116, 198),
    (1, 86, 198, 108, 198),
    (-1, 92, 198, 101, 190),
    (-2, 98, 198, 94, 187),
]


def color(value):
    value = value.strip().lstrip("#")
    if not re.fullmatch(r"[0-9a-fA-F]{6}", value):
        raise argparse.ArgumentTypeError("chroma key must be a six-digit RGB hex value")
    return tuple(int(value[index:index + 2], 16) for index in (0, 2, 4))


def crop_visible(image):
    box = alpha_box(image)
    if not box:
        raise ValueError("rig component has no visible pixels")
    return image.crop(box)


def fitted(image, width=None, height=None):
    if width is None:
        ratio = height / image.height
    elif height is None:
        ratio = width / image.width
    else:
        ratio = min(width / image.width, height / image.height)
    return image.resize(
        (max(1, round(image.width * ratio)), max(1, round(image.height * ratio))),
        Image.Resampling.LANCZOS,
    )


def draw_limb(canvas, hip, ankle, color_value, scale):
    draw = ImageDraw.Draw(canvas)
    hip = (round(hip[0] * scale), round(hip[1] * scale))
    ankle = (round(ankle[0] * scale), round(ankle[1] * scale))
    draw.line((hip, ankle), fill=(20, 17, 17, 255), width=9 * scale)
    draw.line((hip, ankle), fill=(*color_value, 255), width=5 * scale)


def paste_foot(canvas, foot, ankle_x, baseline, scale):
    target_width = 34 * scale
    shown = fitted(foot, width=target_width)
    x = round((ankle_x - 7) * scale)
    y = round(baseline * scale) - shown.height
    canvas.alpha_composite(shown, (x, y))
    return y / scale + 4


def make_frames(sheet, key):
    source = remove_chroma(
        Image.open(sheet), key, transparent_distance=100, feather_distance=210,
    )
    cell_width, cell_height = source.width // 3, source.height // 2
    cells = []
    for row in range(2):
        for column in range(3):
            cells.append(crop_visible(extract_subject(source.crop((
                column * cell_width, row * cell_height,
                source.width if column == 2 else (column + 1) * cell_width,
                source.height if row == 1 else (row + 1) * cell_height,
            )))))
    body = fitted(cells[0], width=118 * 4, height=125 * 4)
    foot = cells[3]
    far_foot = ImageEnhance.Brightness(foot).enhance(.72)
    frames = []
    for body_bob, near_x, near_base, far_x, far_base in GAIT:
        scale = 4
        canvas = Image.new("RGBA", (FRAME_SIZE[0] * scale, FRAME_SIZE[1] * scale), (0, 0, 0, 0))
        body_bottom = 169 + body_bob
        body_x = (FRAME_SIZE[0] * scale - body.width) // 2
        body_y = round(body_bottom * scale) - body.height
        near_hip = (103, 156 + body_bob)
        far_hip = (89, 157 + body_bob)
        far_ankle_y = paste_foot(canvas, far_foot, far_x, far_base, scale)
        draw_limb(canvas, far_hip, (far_x, far_ankle_y), (216, 123, 28), scale)
        near_ankle_y = paste_foot(canvas, foot, near_x, near_base, scale)
        draw_limb(canvas, near_hip, (near_x, near_ankle_y), (255, 171, 43), scale)
        canvas.alpha_composite(body, (body_x, body_y))
        frames.append(canvas.resize(FRAME_SIZE, Image.Resampling.LANCZOS))
    return frames


def main():
    parser = argparse.ArgumentParser(description="Compose a stable eight-frame chicken walk from a 3x2 cutout-rig sheet.")
    parser.add_argument("sheet", type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--chroma-key", type=color, default=(255, 0, 255))
    parser.add_argument("--flip-x", action="store_true")
    args = parser.parse_args()
    try:
        frames = make_frames(args.sheet, args.chroma_key)
        args.output_dir.mkdir(parents=True, exist_ok=True)
        for index, frame in enumerate(frames):
            if args.flip_x:
                frame = frame.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            save_lossless(frame, args.output_dir / f"{index:03d}.webp")
        print(f"wrote {len(frames)} rigged walk frames to {args.output_dir.resolve()}")
    except (OSError, ValueError) as error:
        parser.exit(1, f"ERROR {error}\n")


if __name__ == "__main__":
    main()
