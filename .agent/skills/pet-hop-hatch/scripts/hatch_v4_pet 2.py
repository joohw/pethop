#!/usr/bin/env python3

import argparse
import json
import re
from pathlib import Path

from PIL import Image

from pet_frame_tools import (
    STATE_ORDER, affine_transform, collider_from_image, contain_ratio,
    extract_subject, normalize_pose, remove_chroma, save_lossless,
)


STATE_CONFIG = {
    "idle": (6, "loop"), "move-right": (8, "loop"), "move-left": (8, "loop"),
    "move-up": (10, "loop"), "move-down": (10, "loop"), "hit": (14, "once-hold"),
    "dizzy": (8, "loop"), "sleep": (4, "loop"), "interact": (10, "once"),
}

# scale_x, scale_y, rotation_degrees, translate_x, translate_y, pivot
MOTION = {
    "idle": [
        (1, 1, 0, 0, 0, "bottom-center"), (.98, 1.025, -2, -1, -3, "bottom-center"),
        (1.025, .97, 2, 1, 3, "bottom-center"), (1, 1, 0, 0, 0, "bottom-center"),
        (.98, 1.025, 2, 1, -3, "bottom-center"), (1.025, .97, -2, -1, 3, "bottom-center"),
    ],
    "move-right": [
        (1.04, .94, -5, -3, 3, "bottom-center"), (.98, 1.04, -2, -1, -7, "bottom-center"),
        (1, 1, 2, 1, -2, "bottom-center"), (1.05, .93, 5, 3, 3, "bottom-center"),
        (1, 1, 1, 1, -1, "bottom-center"), (.98, 1.04, -3, -2, -7, "bottom-center"),
        (1.02, .98, -1, -1, -2, "bottom-center"), (1.05, .93, 4, 3, 3, "bottom-center"),
    ],
    "move-left": [
        (1.04, .94, 5, 3, 3, "bottom-center"), (.98, 1.04, 2, 1, -7, "bottom-center"),
        (1, 1, -2, -1, -2, "bottom-center"), (1.05, .93, -5, -3, 3, "bottom-center"),
        (1, 1, -1, -1, -1, "bottom-center"), (.98, 1.04, 3, 2, -7, "bottom-center"),
        (1.02, .98, 1, 1, -2, "bottom-center"), (1.05, .93, -4, -3, 3, "bottom-center"),
    ],
    "move-up": [
        (1.10, .86, 0, 0, 0, "bottom-center"), (.92, 1.12, -3, -2, -10, "bottom-center"),
        (.94, 1.08, 2, 2, -16, "bottom-center"), (1, 1, 0, 0, -20, "bottom-center"),
        (.96, 1.06, -2, -1, -16, "bottom-center"), (1.02, .98, 2, 1, -9, "bottom-center"),
        (1.12, .84, 0, 0, 8, "bottom-center"), (1, 1, 0, 0, 0, "bottom-center"),
    ],
    "move-down": [
        (1, 1, 0, 0, 0, "bottom-center"), (1.02, .96, 2, 1, -2, "bottom-center"),
        (1.14, .80, 0, 0, 8, "bottom-center"), (1.08, .88, -2, -1, 5, "bottom-center"),
        (.96, 1.06, 1, 1, -4, "bottom-center"), (1, 1, 0, 0, 0, "bottom-center"),
        (1.08, .88, 2, 1, 5, "bottom-center"), (.98, 1.03, 0, 0, -3, "bottom-center"),
    ],
    "hit": [
        (1, 1, 0, 0, 0, "alpha-center"), (1.14, .86, -12, -9, 4, "alpha-center"),
        (.92, 1.10, 9, 6, -5, "alpha-center"), (1.04, .96, -4, -2, 2, "alpha-center"),
        (1, 1, 0, 0, 0, "alpha-center"),
    ],
    "dizzy": [
        (1, 1, 0, 0, 0, "alpha-center"), (1.02, .98, -4, -2, 0, "alpha-center"),
        (1, 1, 0, 0, -2, "alpha-center"), (1.02, .98, 4, 2, 0, "alpha-center"),
        (1, 1, 7, 3, 1, "alpha-center"), (1.02, .98, 4, 2, 0, "alpha-center"),
        (1, 1, 0, 0, -2, "alpha-center"), (1.02, .98, -4, -2, 0, "alpha-center"),
    ],
    "sleep": [
        (1.025, .98, 0, 0, 0, "bottom-center"), (1, 1, 0, 0, 0, "bottom-center"),
        (.985, 1.025, 0, 0, -2, "bottom-center"), (1, 1, 0, 0, 0, "bottom-center"),
    ],
    "interact": [
        (1, 1, 0, 0, 0, "alpha-center"), (.98, 1.03, -2, -1, -4, "alpha-center"),
        (1.02, .98, 3, 2, 1, "alpha-center"), (1, 1, 5, 3, -2, "alpha-center"),
        (1.02, .98, 3, 2, 1, "alpha-center"), (.98, 1.03, -2, -1, -4, "alpha-center"),
        (1, 1, -4, -2, 2, "alpha-center"), (1, 1, 0, 0, 0, "alpha-center"),
    ],
}


def color(value):
    value = value.strip().lstrip("#")
    if not re.fullmatch(r"[0-9a-fA-F]{6}", value):
        raise argparse.ArgumentTypeError("chroma key must be a six-digit RGB hex value")
    return tuple(int(value[index:index + 2], 16) for index in (0, 2, 4))


def split_master(master, key):
    source = remove_chroma(master, key) if key else master.convert("RGBA")
    cell_width, cell_height = source.width // 3, source.height // 3
    poses = {}
    for index, name in enumerate(STATE_ORDER):
        column, row = index % 3, index // 3
        poses[name] = source.crop((
            column * cell_width, row * cell_height,
            source.width if column == 2 else (column + 1) * cell_width,
            source.height if row == 2 else (row + 1) * cell_height,
        ))
    return poses


def source_frames(args):
    if args.master:
        poses = split_master(Image.open(args.master), args.chroma_key)
        if args.drop_detached_effects:
            poses = {state: extract_subject(pose) for state, pose in poses.items()}
        ratio = contain_ratio(list(poses.values()))
        output = {}
        for state, pose in poses.items():
            base = normalize_pose(pose, ratio)
            output[state] = [affine_transform(
                base, scale_x=spec[0], scale_y=spec[1], rotate=spec[2],
                translate_x=spec[3], translate_y=spec[4], pivot=spec[5],
            ) for spec in MOTION[state]]
        return output
    sources = {}
    for state in STATE_ORDER:
        directory = args.frames_dir / state
        paths = sorted(path for path in directory.glob("*") if path.suffix.lower() in {".png", ".webp"})
        if len(paths) < 2:
            raise ValueError(f"frames directory must contain at least two PNG/WebP files for {state}")
        images = [remove_chroma(Image.open(path), args.chroma_key) if args.chroma_key else Image.open(path).convert("RGBA") for path in paths]
        if args.drop_detached_effects:
            images = [extract_subject(image) for image in images]
        sources[state] = images
    if args.preserve_layout:
        wrong_size = [
            f"{state}/{index:03d} ({image.width}x{image.height})"
            for state, images in sources.items()
            for index, image in enumerate(images)
            if image.size != (192, 208)
        ]
        if wrong_size:
            raise ValueError(
                "--preserve-layout requires pre-aligned 192x208 frames; invalid: "
                + ", ".join(wrong_size[:5])
            )
        return sources
    ratio = contain_ratio([image for images in sources.values() for image in images])
    return {
        state: [normalize_pose(image, ratio) for image in images]
        for state, images in sources.items()
    }


def hatch(args):
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", args.id):
        raise ValueError("pet id must use lowercase kebab-case")
    if not args.name.strip() or len(args.name.strip()) > 60:
        raise ValueError("pet name must contain 1-60 characters")
    output_dir = args.output_dir.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    rendered = source_frames(args)
    states = {}
    for state in STATE_ORDER:
        target = output_dir / "states" / state
        target.mkdir(parents=True, exist_ok=True)
        frames = []
        expected_names = {f"{index:03d}.webp" for index in range(len(rendered[state]))}
        for stale in target.glob("*.webp"):
            if re.fullmatch(r"\d{3}\.webp", stale.name) and stale.name not in expected_names:
                stale.unlink()
        for index, image in enumerate(rendered[state]):
            frame_path = target / f"{index:03d}.webp"
            save_lossless(image, frame_path)
            frames.append({
                "image": f"./states/{state}/{index:03d}.webp",
                "collider": collider_from_image(image),
            })
        fps, playback = STATE_CONFIG[state]
        states[state] = {
            "animation": {"frames": frames, "fps": fps, "playback": playback},
            "transitions": "*",
        }
    manifest = {"formatVersion": 4, "id": args.id, "name": args.name.strip(), "states": states}
    manifest_path = output_dir / f"{args.id}.pet.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(manifest_path)


def main():
    parser = argparse.ArgumentParser(description="Hatch a pethop v4 pet from a pose master or drawn frame folders.")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--master", type=Path, help="3x3 pose master in the documented state order")
    source.add_argument("--frames-dir", type=Path, help="directory containing one subdirectory per state")
    parser.add_argument("--id", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--chroma-key", type=color)
    parser.add_argument(
        "--preserve-layout", action="store_true",
        help="keep the existing 192x208 shared reference frame instead of re-anchoring each subject",
    )
    parser.add_argument(
        "--drop-detached-effects", action="store_true",
        help="keep only the largest connected subject before alignment",
    )
    args = parser.parse_args()
    try:
        hatch(args)
    except (OSError, ValueError) as error:
        parser.exit(1, f"ERROR {error}\n")


if __name__ == "__main__":
    main()
