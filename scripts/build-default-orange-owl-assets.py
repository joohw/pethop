#!/usr/bin/env python3

import argparse
from pathlib import Path

from PIL import Image


GRID = (192, 208)
ROOT = (96, 198)


def anchored_scale(image, scale_x=1.0, scale_y=1.0, translate_x=0, translate_y=0):
    width = max(1, round(GRID[0] * scale_x))
    height = max(1, round(GRID[1] * scale_y))
    resized = image.resize((width, height), Image.Resampling.LANCZOS)
    x = round(ROOT[0] - ROOT[0] * scale_x + translate_x)
    y = round(ROOT[1] - ROOT[1] * scale_y + translate_y)
    canvas = Image.new("RGBA", GRID, (0, 0, 0, 0))
    canvas.alpha_composite(resized, (x, y))
    return canvas


def anchored_rotate(image, degrees):
    return image.rotate(
        degrees,
        resample=Image.Resampling.BICUBIC,
        center=ROOT,
        expand=False,
    )


def translate_canvas(image, x=0, y=0):
    canvas = Image.new("RGBA", GRID, (0, 0, 0, 0))
    canvas.alpha_composite(image, (x, y))
    return canvas


def save_frames(output_dir, action, frames):
    action_dir = output_dir / action
    action_dir.mkdir(parents=True, exist_ok=True)
    for index, frame in enumerate(frames):
        frame.save(
            action_dir / f"{index:03d}.webp",
            format="WEBP",
            lossless=True,
            method=6,
        )


def build_walk(walk_frames_dir):
    frames = [
        Image.open(walk_frames_dir / f"{index:03d}.webp").convert("RGBA")
        for index in range(4)
    ]
    if any(frame.size != GRID for frame in frames):
        raise SystemExit("walk frames must use the 192x208 grid")
    # Every walk frame is an independently redrawn complete pose. Do not
    # mirror, splice, rotate, scale, or procedurally rig body parts here.
    # Grid/anchor corrections belong in the frame preparation/QA step and may
    # only translate the complete canvas by a few pixels.
    return frames


def main():
    parser = argparse.ArgumentParser(description="Build the clean Orange Owl built-in animation set.")
    parser.add_argument("--master", required=True, type=Path)
    parser.add_argument("--walk-frames-dir", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    args = parser.parse_args()

    master = Image.open(args.master).convert("RGBA")
    if master.size != GRID:
        raise SystemExit("master must use the 192x208 grid")

    save_frames(args.output_dir, "idle", [
        anchored_scale(master, 1.0, 1.0),
        anchored_scale(master, 1.0, 0.992),
        anchored_scale(master, 1.0, 0.985),
        anchored_scale(master, 1.0, 0.992),
    ])
    save_frames(
        args.output_dir,
        "walk-right",
        build_walk(args.walk_frames_dir),
    )
    save_frames(args.output_dir, "jump", [
        anchored_scale(master, 1.02, 0.97),
        anchored_scale(master, 0.99, 1.03, translate_y=-10),
        anchored_scale(master, 0.98, 1.02, translate_y=-25),
        anchored_scale(master, 1.03, 0.97),
    ])
    save_frames(args.output_dir, "hit", [
        master,
        anchored_rotate(master, -5),
        anchored_rotate(master, 5),
        anchored_rotate(master, -2),
    ])
    save_frames(args.output_dir, "dizzy", [
        anchored_rotate(master, -3),
        anchored_rotate(master, 3),
        anchored_rotate(master, -4),
        anchored_rotate(master, 4),
    ])
    save_frames(args.output_dir, "sleep", [
        anchored_scale(master, 1.02, 0.96),
        anchored_scale(master, 1.03, 0.95),
        anchored_scale(master, 1.04, 0.94),
        anchored_scale(master, 1.03, 0.95),
    ])
    save_frames(args.output_dir, "interact", [
        master,
        anchored_rotate(anchored_scale(master, 1.0, 1.0, translate_y=-3), -4),
        anchored_rotate(anchored_scale(master, 1.0, 1.0, translate_y=-5), 4),
        anchored_scale(master, 1.0, 1.0, translate_y=-2),
    ])


if __name__ == "__main__":
    main()
