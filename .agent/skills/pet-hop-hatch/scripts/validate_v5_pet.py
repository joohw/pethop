#!/usr/bin/env python3

import argparse
import json
import math
import re
from pathlib import Path

from PIL import Image

from validate_v4_pet import (
    IMAGE_EXTENSIONS, MAX_IMAGE_BYTES, MAX_MANIFEST_BYTES,
    MAX_PACKAGE_BYTES, PLAYBACK, PackageError, finite, relative_path,
)

DIRECTIONS = ("right", "left", "up", "down", "up-right", "up-left", "down-right", "down-left")
DIRECTION_SETS = {
    2: DIRECTIONS[:2],
    4: DIRECTIONS[:4],
    8: DIRECTIONS,
}
MIRRORS = (
    ("left", "right"),
    ("up-left", "up-right"),
    ("down-left", "down-right"),
)
ACTION_NAMES = ("idle", "walk", "run", "jump", "hit", "dizzy", "sleep", "interact")
GRID_SIZE = (192, 208)
GRID_ANCHOR = (96, 198)
MAX_V5_ENTRIES = 256


def validate_grid(grid):
    if not isinstance(grid, dict):
        raise PackageError("grid is required and must be an object")
    if (grid.get("width"), grid.get("height")) != GRID_SIZE:
        raise PackageError("grid must be 192x208")
    anchor = grid.get("anchor")
    if not isinstance(anchor, dict) or not finite(anchor.get("x")) or not finite(anchor.get("y")):
        raise PackageError("grid.anchor must contain normalized x and y")
    x = float(anchor["x"])
    y = float(anchor["y"])
    if not 0 <= x <= 1 or not 0 <= y <= 1:
        raise PackageError("grid.anchor must stay within the grid")
    if abs(x * GRID_SIZE[0] - GRID_ANCHOR[0]) > 0.5 or abs(y * GRID_SIZE[1] - GRID_ANCHOR[1]) > 0.5:
        raise PackageError("grid.anchor must resolve to the shared bottom-center reference at 96,198")
    return {"width": GRID_SIZE[0], "height": GRID_SIZE[1], "anchor": {"x": x, "y": y}}


def finite_in_range(value, minimum, maximum, label):
    if not finite(value) or not minimum <= value <= maximum:
        raise PackageError(f"{label} must be within {minimum}-{maximum}")
    return float(value)


def validate_shape(value, label):
    if not isinstance(value, dict):
        raise PackageError(f"{label} must be a Shape2D object")
    if value.get("type") == "ellipse":
        shape = {
            "type": "ellipse",
            "radiusX": finite_in_range(value.get("radiusX"), 0.01, 0.5, f"{label}.radiusX"),
            "radiusY": finite_in_range(value.get("radiusY"), 0.01, 0.5, f"{label}.radiusY"),
            "offsetX": finite_in_range(value.get("offsetX", 0), -0.5, 0.5, f"{label}.offsetX"),
            "offsetY": finite_in_range(value.get("offsetY", 0), -0.5, 0.5, f"{label}.offsetY"),
        }
        left = shape["offsetX"] - shape["radiusX"]
        right = shape["offsetX"] + shape["radiusX"]
        top = shape["offsetY"] - shape["radiusY"]
        bottom = shape["offsetY"] + shape["radiusY"]
        if min(left, top) < -0.5 or max(right, bottom) > 0.5:
            raise PackageError(f"{label} escapes the shared grid")
        return shape
    points = value.get("points")
    if value.get("type") != "polygon" or not isinstance(points, list) or not 3 <= len(points) <= 16:
        raise PackageError(f"{label} must be an ellipse or a polygon with 3-16 points")
    normalized = []
    for index, point in enumerate(points):
        if not isinstance(point, dict):
            raise PackageError(f"{label}.points[{index}] must contain x/y")
        normalized.append({
            "x": finite_in_range(point.get("x"), -0.5, 0.5, f"{label}.points[{index}].x"),
            "y": finite_in_range(point.get("y"), -0.5, 0.5, f"{label}.points[{index}].y"),
        })
    winding = 0
    for index, first in enumerate(normalized):
        second = normalized[(index + 1) % len(normalized)]
        third = normalized[(index + 2) % len(normalized)]
        cross = ((second["x"] - first["x"]) * (third["y"] - second["y"]) -
                 (second["y"] - first["y"]) * (third["x"] - second["x"]))
        if math.isclose(cross, 0, abs_tol=1e-6):
            raise PackageError(f"{label} must be strictly convex")
        direction = 1 if cross > 0 else -1
        if winding and direction != winding:
            raise PackageError(f"{label} must be convex")
        winding = direction
    return {"type": "polygon", "points": normalized}


def validate_collision_shapes(value):
    if not isinstance(value, dict) or not 1 <= len(value) <= 128:
        raise PackageError("collisionShapes must contain 1-128 named shapes")
    shapes = {}
    for name, shape in value.items():
        if not re.fullmatch(r"[a-z][a-z0-9-]*", name):
            raise PackageError(f"invalid collision shape name: {name}")
        shapes[name] = validate_shape(shape, f"collisionShapes.{name}")
    return shapes


def validate_collision_track(value, label, shapes):
    if not isinstance(value, list) or not 1 <= len(value) <= 64:
        raise PackageError(f"{label}.collisionTrack must contain 1-64 keyframes")
    previous = -1
    normalized = []
    for index, keyframe in enumerate(value):
        key_label = f"{label}.collisionTrack[{index}]"
        if not isinstance(keyframe, dict):
            raise PackageError(f"{key_label} must be an object")
        time = finite_in_range(keyframe.get("time"), 0, 120, f"{key_label}.time")
        if index == 0 and time != 0:
            raise PackageError(f"{label}.collisionTrack must start at time 0")
        if time <= previous:
            raise PackageError(f"{label}.collisionTrack times must strictly increase")
        previous = time
        if keyframe.get("enabled") is False:
            normalized.append({"time": time, "enabled": False})
            continue
        shape = str(keyframe.get("shape") or "").strip()
        if shape not in shapes:
            raise PackageError(f"{key_label}.shape must reference collisionShapes")
        normalized.append({"time": time, "shape": shape})
    return normalized


def animation_entries(manifest):
    actions = manifest["actions"]
    for name, action in actions.items():
        for direction, animation in action["directions"].items():
            yield f"{name}-{direction}", animation


def validate_animation(animation, label, manifest_path, resources, shapes):
    if not isinstance(animation, dict):
        raise PackageError(f"{label} must be an object")
    frames = animation.get("frames")
    if not isinstance(frames, list) or not 1 <= len(frames) <= 64:
        raise PackageError(f"{label}.frames must contain 1-64 frames")
    if not finite(animation.get("fps")) or not 0 < animation["fps"] <= 30:
        raise PackageError(f"{label}.fps must be within 0-30")
    if animation.get("playback") not in PLAYBACK:
        raise PackageError(f"{label}.playback is invalid")
    validate_collision_track(animation.get("collisionTrack"), label, shapes)
    for index, frame in enumerate(frames):
        frame_label = f"{label}.frames[{index}]"
        if not isinstance(frame, dict):
            raise PackageError(f"{frame_label} must be an object")
        if set(frame) != {"image"}:
            raise PackageError(f"{frame_label} may only contain image; use collisionTrack for collision")
        resource = relative_path(frame.get("image"))
        if Path(resource).suffix.lower() not in IMAGE_EXTENSIONS:
            raise PackageError(f"{frame_label}.image must be PNG, JPEG, or WebP")
        resolved = (manifest_path.parent / Path(*resource.split("/"))).resolve()
        try:
            resolved.relative_to(manifest_path.parent.resolve())
        except ValueError as error:
            raise PackageError(f"{frame_label}.image escapes package root") from error
        if not resolved.is_file():
            raise PackageError(f"missing frame: {resource}")
        if resolved.stat().st_size > MAX_IMAGE_BYTES:
            raise PackageError(f"frame exceeds 2 MiB: {resource}")
        with Image.open(resolved) as image:
            if image.size != (192, 208):
                raise PackageError(f"frame must be 192x208: {resource}")
            image.convert("RGBA").load()
        resources[resource] = resolved


def validate_manifest(manifest_path):
    manifest_path = manifest_path.resolve()
    raw = manifest_path.read_bytes()
    if len(raw) > MAX_MANIFEST_BYTES:
        raise PackageError("manifest must not exceed 128 KiB")
    try:
        manifest = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise PackageError(f"manifest must be UTF-8 JSON: {error}") from error
    if not isinstance(manifest, dict) or manifest.get("formatVersion") != 5:
        raise PackageError("formatVersion must be 5")
    pet_id = str(manifest.get("id") or "")
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", pet_id):
        raise PackageError("id must use lowercase kebab-case")
    name = manifest.get("name")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 60:
        raise PackageError("name must contain 1-60 characters")
    grid = validate_grid(manifest.get("grid"))
    shapes = validate_collision_shapes(manifest.get("collisionShapes"))
    actions = manifest.get("actions")
    allowed = set(ACTION_NAMES)
    if not isinstance(actions, dict) or not {"idle", "walk", "jump"} <= set(actions):
        raise PackageError("actions must provide idle, walk, and jump")
    if set(actions) - allowed:
        raise PackageError(f"unsupported actions: {', '.join(sorted(set(actions) - allowed))}")
    for name, action in actions.items():
        definitions = action.get("directions") if isinstance(action, dict) else None
        if not isinstance(definitions, dict) or not definitions:
            raise PackageError(f"{name}.directions must be a non-empty object")
        if set(definitions) - set(DIRECTIONS):
            raise PackageError(f"{name}.directions contains invalid directions")
        if "right" not in definitions:
            raise PackageError(f"{name}.directions must provide right")
    resources = {}
    for label, animation in animation_entries(manifest):
        validate_animation(animation, label, manifest_path, resources, shapes)
    package_bytes = len(raw) + sum(path.stat().st_size for path in resources.values())
    if len(resources) + 1 > MAX_V5_ENTRIES:
        raise PackageError("package must not exceed 256 entries")
    if package_bytes > MAX_PACKAGE_BYTES:
        raise PackageError("package must not exceed 10 MiB extracted")
    return {"id": pet_id, "manifest": manifest, "grid": grid,
            "collisionShapes": shapes, "resources": resources}


def main():
    parser = argparse.ArgumentParser(description="Validate a pethop v5 directional pet.")
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    try:
        result = validate_manifest(args.manifest)
        print(f"OK {result['id']}: {len(result['resources'])} explicit frames")
    except (OSError, PackageError) as error:
        parser.exit(1, f"ERROR {error}\n")


if __name__ == "__main__":
    main()
