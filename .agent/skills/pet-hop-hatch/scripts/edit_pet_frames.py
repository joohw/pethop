#!/usr/bin/env python3

import argparse
import json
import re
from pathlib import Path

from PIL import Image

from pet_frame_tools import affine_transform, collider_from_image, save_lossless
from validate_v4_pet import PackageError, validate_manifest as validate_v4
from validate_v5_pet import animation_entries, validate_manifest as validate_v5


def frame_indexes(expression, frame_count):
    if expression == "all":
        return list(range(frame_count))
    indexes = set()
    for token in expression.split(","):
        token = token.strip()
        if re.fullmatch(r"\d+", token):
            indexes.add(int(token))
        elif re.fullmatch(r"\d+-\d+", token):
            start, end = map(int, token.split("-"))
            indexes.update(range(start, end + 1))
        else:
            raise ValueError(f"invalid frame selection: {token}")
    if not indexes or min(indexes) < 0 or max(indexes) >= frame_count:
        raise ValueError(f"frame selection must stay within 0-{frame_count - 1}")
    return sorted(indexes)


def register_v5_shape(manifest, shape):
    shapes = manifest.setdefault("collisionShapes", {})
    encoded = json.dumps(shape, sort_keys=True, separators=(",", ":"))
    for name, candidate in shapes.items():
        if json.dumps(candidate, sort_keys=True, separators=(",", ":")) == encoded:
            return name
    if len(shapes) >= 128:
        raise ValueError("collisionShapes cannot exceed 128 entries")
    suffix = 1
    while f"edited-shape-{suffix}" in shapes:
        suffix += 1
    name = f"edited-shape-{suffix}"
    shapes[name] = shape
    return name


def set_v5_frame_shape(manifest, animation, index, shape):
    shape_name = register_v5_shape(manifest, shape)
    time = index / float(animation["fps"])
    keyframe = {"time": time, "shape": shape_name}
    track = animation["collisionTrack"]
    for position, current in enumerate(track):
        if abs(float(current["time"]) - time) < 1e-9:
            track[position] = keyframe
            break
    else:
        track.append(keyframe)
        track.sort(key=lambda item: float(item["time"]))


def edit(args):
    raw = json.loads(args.manifest.read_text(encoding="utf-8"))
    validator = validate_v5 if raw.get("formatVersion") == 5 else validate_v4
    result = validator(args.manifest)
    manifest = result["manifest"]
    if manifest["formatVersion"] == 5:
        animations = dict(animation_entries(manifest))
    else:
        animations = {name: state["animation"] for name, state in manifest["states"].items()}
    if args.animation not in animations:
        raise ValueError(f"unknown animation: {args.animation}")
    frames = animations[args.animation]["frames"]
    indexes = frame_indexes(args.frames, len(frames))
    if not args.in_place:
        print(f"DRY RUN {args.animation}: would edit frames {', '.join(map(str, indexes))}")
        return
    for index in indexes:
        frame = frames[index]
        relative = frame["image"][2:] if frame["image"].startswith("./") else frame["image"]
        path = args.manifest.parent / Path(*relative.split("/"))
        with Image.open(path) as source:
            image = source.convert("RGBA")
            image.load()
        edited = affine_transform(
            image, rotate=args.rotate,
            translate_x=args.translate_x, translate_y=args.translate_y,
            scale_x=args.scale_x, scale_y=args.scale_y, pivot=args.pivot,
        )
        save_lossless(edited, path)
        collider = collider_from_image(edited)
        if manifest["formatVersion"] == 5:
            set_v5_frame_shape(manifest, animations[args.animation], index, collider)
        else:
            frame["collider"] = collider
    args.manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    validator(args.manifest)
    print(f"OK {args.animation}: edited {len(indexes)} frame(s)")


def main():
    parser = argparse.ArgumentParser(description="Rotate, scale, or translate selected pethop v4/v5 frames.")
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--animation", required=True)
    parser.add_argument("--frames", default="all")
    parser.add_argument("--rotate", type=float, default=0)
    parser.add_argument("--translate-x", type=float, default=0)
    parser.add_argument("--translate-y", type=float, default=0)
    parser.add_argument("--scale-x", type=float, default=1)
    parser.add_argument("--scale-y", type=float, default=1)
    parser.add_argument("--pivot", choices=("alpha-center", "bottom-center", "canvas-center"), default="alpha-center")
    parser.add_argument("--in-place", action="store_true")
    args = parser.parse_args()
    try:
        edit(args)
    except (OSError, ValueError, PackageError) as error:
        parser.exit(1, f"ERROR {error}\n")


if __name__ == "__main__":
    main()
