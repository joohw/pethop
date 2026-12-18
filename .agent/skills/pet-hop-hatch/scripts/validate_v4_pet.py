#!/usr/bin/env python3

import argparse
import json
import math
import posixpath
import re
from pathlib import Path

from PIL import Image


STATE_ORDER = [
    "idle", "move-right", "move-left", "move-up", "move-down",
    "hit", "dizzy", "sleep", "interact",
]
PLAYBACK = {"loop", "once", "once-hold"}
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
MAX_MANIFEST_BYTES = 128 * 1024
MAX_IMAGE_BYTES = 2 * 1024 * 1024
MAX_PACKAGE_BYTES = 10 * 1024 * 1024
MAX_ENTRIES = 64


class PackageError(ValueError):
    pass


def relative_path(value):
    raw = str(value or "")
    if not raw or "\0" in raw or "\\" in raw or raw.startswith("/") or re.match(r"^[a-z]:", raw, re.I):
        raise PackageError(f"invalid relative POSIX path: {raw}")
    normalized = posixpath.normpath(raw[2:] if raw.startswith("./") else raw)
    if normalized in {"", ".", ".."} or normalized.startswith("../"):
        raise PackageError(f"path escapes package root: {raw}")
    return normalized


def finite(value):
    return isinstance(value, (int, float)) and math.isfinite(value)


def validate_collider(value, label):
    if not isinstance(value, dict):
        raise PackageError(f"{label}.collider is required")
    if value.get("type") == "ellipse":
        if not finite(value.get("radiusX")) or value["radiusX"] <= 0:
            raise PackageError(f"{label}.collider.radiusX must be positive")
        if not finite(value.get("radiusY")) or value["radiusY"] <= 0:
            raise PackageError(f"{label}.collider.radiusY must be positive")
        for axis in ("offsetX", "offsetY"):
            if axis in value and not finite(value[axis]):
                raise PackageError(f"{label}.collider.{axis} must be finite")
        return
    if value.get("type") == "polygon":
        points = value.get("points")
        if not isinstance(points, list) or not 3 <= len(points) <= 16:
            raise PackageError(f"{label}.collider.points must contain 3-16 points")
        if any(not isinstance(point, dict) or not finite(point.get("x")) or not finite(point.get("y")) for point in points):
            raise PackageError(f"{label}.collider points must contain finite x/y")
        return
    raise PackageError(f"{label}.collider.type must be ellipse or polygon")


def validate_manifest(manifest_path):
    manifest_path = manifest_path.resolve()
    if not manifest_path.name.lower().endswith(".pet.json"):
        raise PackageError("manifest filename must end with .pet.json")
    raw = manifest_path.read_bytes()
    if len(raw) > MAX_MANIFEST_BYTES:
        raise PackageError("manifest must not exceed 128 KiB")
    try:
        manifest = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise PackageError(f"manifest must be UTF-8 JSON: {error}") from error
    if not isinstance(manifest, dict) or manifest.get("formatVersion") != 4:
        raise PackageError("formatVersion must be 4")
    pet_id = str(manifest.get("id") or "")
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", pet_id):
        raise PackageError("id must use lowercase kebab-case")
    name = manifest.get("name")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 60:
        raise PackageError("name must contain 1-60 characters")
    states = manifest.get("states")
    if not isinstance(states, dict) or list(states) != STATE_ORDER:
        raise PackageError("states must contain the nine first-class states in fixed order")
    resources = []
    package_bytes = len(raw)
    for state_name, state in states.items():
        if not isinstance(state, dict):
            raise PackageError(f"states.{state_name} must be an object")
        animation = state.get("animation")
        if not isinstance(animation, dict):
            raise PackageError(f"states.{state_name}.animation is required")
        frames = animation.get("frames")
        if not isinstance(frames, list) or not 1 <= len(frames) <= 64:
            raise PackageError(f"states.{state_name}.animation.frames must contain 1-64 frames")
        if not finite(animation.get("fps")) or animation["fps"] <= 0 or animation["fps"] > 60:
            raise PackageError(f"states.{state_name}.animation.fps must be within 0-60")
        if animation.get("playback") not in PLAYBACK:
            raise PackageError(f"states.{state_name}.animation.playback is invalid")
        transitions = state.get("transitions")
        if transitions != "*" and (not isinstance(transitions, list) or any(item not in states for item in transitions)):
            raise PackageError(f"states.{state_name}.transitions must be '*' or declared state names")
        for index, frame in enumerate(frames):
            label = f"states.{state_name}.animation.frames[{index}]"
            if not isinstance(frame, dict):
                raise PackageError(f"{label} must be an object")
            resource = relative_path(frame.get("image"))
            if Path(resource).suffix.lower() not in IMAGE_EXTENSIONS:
                raise PackageError(f"{label}.image must be PNG, JPEG, or WebP")
            validate_collider(frame.get("collider"), label)
            resolved = (manifest_path.parent / Path(*resource.split("/"))).resolve()
            try:
                resolved.relative_to(manifest_path.parent.resolve())
            except ValueError as error:
                raise PackageError(f"{label}.image escapes package root") from error
            if not resolved.is_file():
                raise PackageError(f"missing frame: {resource}")
            size = resolved.stat().st_size
            if size > MAX_IMAGE_BYTES:
                raise PackageError(f"frame exceeds 2 MiB: {resource}")
            with Image.open(resolved) as image:
                if image.size != (192, 208):
                    raise PackageError(f"frame must be 192x208: {resource}")
                if "A" not in image.convert("RGBA").getbands():
                    raise PackageError(f"frame must decode with alpha: {resource}")
            resources.append((resource, resolved))
            package_bytes += size
    unique = dict(resources)
    if len(unique) + 1 > MAX_ENTRIES:
        raise PackageError("package must not exceed 64 entries")
    if package_bytes > MAX_PACKAGE_BYTES:
        raise PackageError("package must not exceed 10 MiB extracted")
    return {"id": pet_id, "manifest": manifest, "resources": unique}


def main():
    parser = argparse.ArgumentParser(description="Validate a pethop v4 directory pet.")
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    try:
        result = validate_manifest(args.manifest)
        print(f"OK {result['id']}: {len(result['resources'])} frames")
    except (OSError, PackageError) as error:
        parser.exit(1, f"ERROR {error}\n")


if __name__ == "__main__":
    main()
