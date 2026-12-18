#!/usr/bin/env python3

import argparse
import json
import re
from pathlib import Path

from PIL import Image

from pet_frame_tools import (
    FRAME_SIZE, GRID_ANCHOR, collider_from_image, contain_ratio,
    normalize_pose, save_lossless,
)
from validate_v5_pet import DIRECTION_SETS, MIRRORS, validate_manifest

IMAGE_SUFFIXES = {".png", ".webp", ".jpg", ".jpeg"}
ACTION_CONFIG = {
    "idle": (6, "loop"), "jump": (10, "once-hold"),
    "hit": (14, "once-hold"), "dizzy": (8, "loop"),
    "sleep": (4, "loop"), "interact": (10, "once"),
}


def paths_in(directory):
    return sorted(path for path in directory.glob("*") if path.suffix.lower() in IMAGE_SUFFIXES)


def source_names(direction_count, derive):
    directions = DIRECTION_SETS[direction_count]
    mirrored = {target for target, source in MIRRORS if target in directions} if derive else set()
    return tuple(direction for direction in directions if direction not in mirrored)


def prepare_images(paths, normalize_grid):
    images = {}
    for path in paths:
        with Image.open(path) as source:
            image = source.convert("RGBA")
            image.load()
        images[path] = image
    needs_normalization = normalize_grid == "always" or (
        normalize_grid == "auto" and any(image.size != FRAME_SIZE for image in images.values())
    )
    if normalize_grid == "never" and any(image.size != FRAME_SIZE for image in images.values()):
        raise ValueError("all source frames must use the shared 192x208 grid when normalization is disabled")
    if not needs_normalization:
        return images
    ratio = contain_ratio(list(images.values()))
    return {path: normalize_pose(image, ratio, anchor=GRID_ANCHOR)
            for path, image in images.items()}


def register_shape(shapes, shape_indexes, shape):
    key = json.dumps(shape, sort_keys=True, separators=(",", ":"))
    if key in shape_indexes:
        return shape_indexes[key]
    name = f"shape-{len(shapes) + 1}"
    shapes[name] = shape
    shape_indexes[key] = name
    return name


def emit_animation(frames_dir, source_name, source_images, target_root, output_name,
                   fps, playback, shapes, shape_indexes):
    paths = paths_in(frames_dir / source_name)
    minimum = 4 if source_name.startswith(("walk-", "run-")) else 3
    if len(paths) < minimum:
        raise ValueError(f"{source_name} needs at least {minimum} genuinely drawn frames")
    target = target_root / "actions" / output_name
    target.mkdir(parents=True, exist_ok=True)
    frames = []
    collision_track = []
    for index, source in enumerate(paths):
        image = source_images[source]
        if image.size != FRAME_SIZE:
            raise ValueError(f"{source} was not normalized to the shared 192x208 grid")
        destination = target / f"{index:03d}.webp"
        save_lossless(image, destination)
        frames.append({"image": f"./actions/{output_name}/{index:03d}.webp"})
        shape_name = register_shape(
            shapes, shape_indexes, collider_from_image(image)
        )
        collision_track.append({"time": index / fps, "shape": shape_name})
    return {
        "frames": frames,
        "collisionTrack": collision_track,
        "fps": fps,
        "playback": playback,
    }


def hatch(args):
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", args.id):
        raise ValueError("pet id must use lowercase kebab-case")
    derive = "mirror-x" if args.derive == "mirror-x" else False
    sources = source_names(args.directions, derive)
    source_folders = ["idle", "jump", *(f"walk-{direction}" for direction in sources)]
    source_folders.extend(
        name for name in (f"run-{direction}" for direction in sources)
        if (args.frames_dir / name).is_dir()
    )
    source_folders.extend(
        name for name in ("hit", "dizzy", "sleep", "interact")
        if (args.frames_dir / name).is_dir()
    )
    all_paths = [path for name in source_folders for path in paths_in(args.frames_dir / name)]
    source_images = prepare_images(all_paths, args.normalize_grid)
    output = args.output_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    collision_shapes = {}
    shape_indexes = {}
    actions = {
        "idle": {"directions": {"right": emit_animation(args.frames_dir, "idle", source_images, output, "idle", 6, "loop", collision_shapes, shape_indexes)}},
        "walk": {"directions": {}},
        "jump": {"directions": {"right": emit_animation(args.frames_dir, "jump", source_images, output, "jump", 10, "once-hold", collision_shapes, shape_indexes)}},
    }
    for direction in sources:
        name = f"walk-{direction}"
        actions["walk"]["directions"][direction] = emit_animation(
            args.frames_dir, name, source_images, output, name, args.walk_fps, "loop",
            collision_shapes, shape_indexes
        )
    run_sources = [f"run-{direction}" for direction in sources]
    has_run = any((args.frames_dir / name).is_dir() for name in run_sources)
    if has_run:
        actions["run"] = {"directions": {}}
        for direction, name in zip(sources, run_sources):
            actions["run"]["directions"][direction] = emit_animation(
                args.frames_dir, name, source_images, output, name, args.run_fps, "loop",
                collision_shapes, shape_indexes
            )
    for name in ("hit", "dizzy", "sleep", "interact"):
        if (args.frames_dir / name).is_dir():
            fps, playback = ACTION_CONFIG[name]
            actions[name] = {"directions": {"right": emit_animation(
                args.frames_dir, name, source_images, output, name, fps, playback,
                collision_shapes, shape_indexes
            )}}
    manifest = {
        "formatVersion": 5,
        "id": args.id,
        "name": args.name.strip(),
        "grid": {
            "width": FRAME_SIZE[0],
            "height": FRAME_SIZE[1],
            "anchor": {
                "x": GRID_ANCHOR[0] / FRAME_SIZE[0],
                "y": GRID_ANCHOR[1] / FRAME_SIZE[1],
            },
        },
        "actions": actions,
        "collisionShapes": collision_shapes,
    }
    manifest_path = output / f"{args.id}.pet.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    validate_manifest(manifest_path)
    print(manifest_path)


def main():
    parser = argparse.ArgumentParser(description="Hatch a pethop v5 pet from aligned drawn frames.")
    parser.add_argument("--frames-dir", required=True, type=Path)
    parser.add_argument("--id", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--directions", type=int, choices=(2, 4, 8), default=2)
    parser.add_argument("--derive", choices=("mirror-x", "none"), default="mirror-x")
    parser.add_argument("--walk-fps", type=float, default=8)
    parser.add_argument("--run-fps", type=float, default=12)
    parser.add_argument(
        "--normalize-grid", choices=("auto", "always", "never"), default="auto",
        help="normalize differently sized source frames onto one shared grid",
    )
    args = parser.parse_args()
    try:
        hatch(args)
    except (OSError, ValueError) as error:
        parser.exit(1, f"ERROR {error}\n")


if __name__ == "__main__":
    main()
