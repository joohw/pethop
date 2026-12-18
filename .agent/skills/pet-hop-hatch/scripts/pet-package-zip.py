#!/usr/bin/env python3

import argparse
import io
import json
import os
import posixpath
import re
import stat
import sys
import uuid
import zipfile
from pathlib import Path

from PIL import Image

from validate_v4_pet import (
    IMAGE_EXTENSIONS,
    MAX_MANIFEST_BYTES,
    MAX_PACKAGE_BYTES,
    PackageError,
    relative_path,
    validate_manifest as validate_v4_manifest,
)
from validate_v5_pet import (
    MAX_V5_ENTRIES, animation_entries, validate_manifest as validate_v5_manifest,
)


FIXED_TIMESTAMP = (1980, 1, 1, 0, 0, 0)


def archive_info(name):
    info = zipfile.ZipInfo(name, FIXED_TIMESTAMP)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.create_system = 3
    info.external_attr = (stat.S_IFREG | 0o644) << 16
    return info


def pack(manifest_path, output_path):
    value = json.loads(manifest_path.read_text(encoding="utf-8"))
    validator = validate_v5_manifest if value.get("formatVersion") == 5 else validate_v4_manifest
    result = validator(manifest_path)
    manifest = result["manifest"]
    manifest_data = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    output_path = output_path.resolve()
    if output_path.suffix.lower() != ".pethop":
        raise PackageError("output filename must end with .pethop")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = output_path.with_name(f".{output_path.name}.{uuid.uuid4().hex}.tmp")
    try:
        with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            archive.writestr(archive_info(f"{result['id']}.pet.json"), manifest_data)
            for resource, source in sorted(result["resources"].items()):
                archive.writestr(archive_info(resource), source.read_bytes())
        if temporary.stat().st_size > MAX_PACKAGE_BYTES:
            raise PackageError(".pethop package must not exceed 10 MiB")
        validate_archive(temporary, require_extension=False)
        os.replace(temporary, output_path)
    finally:
        temporary.unlink(missing_ok=True)
    return result["id"], output_path


def validate_archive(archive_path, require_extension=True):
    archive_path = archive_path.resolve()
    if require_extension and archive_path.suffix.lower() != ".pethop":
        raise PackageError("package filename must end with .pethop")
    if not archive_path.is_file() or archive_path.stat().st_size > MAX_PACKAGE_BYTES:
        raise PackageError(".pethop package must exist and not exceed 10 MiB")
    try:
        archive = zipfile.ZipFile(archive_path, "r")
    except (OSError, zipfile.BadZipFile) as error:
        raise PackageError(f"cannot read .pethop ZIP container: {error}") from error
    with archive:
        entries = archive.infolist()
        if not 1 <= len(entries) <= MAX_V5_ENTRIES:
            raise PackageError(".pethop package must contain 1-256 entries")
        files = {}
        total = 0
        for entry in entries:
            name = relative_path(entry.filename)
            if entry.flag_bits & 0x1:
                raise PackageError(f"encrypted entry is unsupported: {name}")
            if ((entry.external_attr >> 16) & 0o170000) == stat.S_IFLNK:
                raise PackageError(f"symbolic link is unsupported: {name}")
            if entry.is_dir():
                continue
            if name in files:
                raise PackageError(f"duplicate entry: {name}")
            total += entry.file_size
            if total > MAX_PACKAGE_BYTES:
                raise PackageError(".pethop package exceeds 10 MiB extracted")
            files[name] = entry
        manifests = [(name, entry) for name, entry in files.items() if name.lower().endswith(".pet.json")]
        if len(manifests) != 1:
            raise PackageError(".pethop package must contain exactly one .pet.json")
        manifest_name, manifest_entry = manifests[0]
        if manifest_entry.file_size > MAX_MANIFEST_BYTES:
            raise PackageError("manifest exceeds 128 KiB")
        try:
            manifest = json.loads(archive.read(manifest_entry).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise PackageError(f".pethop manifest must be UTF-8 JSON: {error}") from error
        if manifest.get("formatVersion") not in (4, 5):
            raise PackageError(".pethop manifest formatVersion must be 4 or 5")
        pet_id = str(manifest.get("id") or "")
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", pet_id):
            raise PackageError(".pethop manifest id must use lowercase kebab-case")
        references = []
        if manifest.get("formatVersion") == 5:
            definitions = [animation for _, animation in animation_entries(manifest)]
        else:
            states = manifest.get("states")
            if not isinstance(states, dict):
                raise PackageError(".pethop manifest states are required")
            definitions = [state.get("animation", {}) for state in states.values() if isinstance(state, dict)]
        for animation in definitions:
            frames = animation.get("frames", [])
            for frame in frames:
                reference = relative_path(frame.get("image") if isinstance(frame, dict) else "")
                if Path(reference).suffix.lower() not in IMAGE_EXTENSIONS:
                    raise PackageError(f"unsupported frame extension: {reference}")
                entry = files.get(reference)
                if entry is None:
                    raise PackageError(f".pethop package is missing frame: {reference}")
                with Image.open(io.BytesIO(archive.read(entry))) as image:
                    if image.size != (192, 208):
                        raise PackageError(f".pethop frame must be 192x208: {reference}")
                references.append(reference)
        extras = set(files) - {manifest_name} - set(references)
        if extras:
            raise PackageError(f".pethop package contains unreferenced files: {', '.join(sorted(extras))}")
        return {"id": pet_id, "manifest": manifest_name, "frames": len(set(references)), "entries": len(entries)}


def main():
    parser = argparse.ArgumentParser(description="Pack and validate deterministic .pethop v4/v5 packages.")
    commands = parser.add_subparsers(dest="command", required=True)
    pack_parser = commands.add_parser("pack")
    pack_parser.add_argument("manifest", type=Path)
    pack_parser.add_argument("--output", required=True, type=Path)
    validate_parser = commands.add_parser("validate")
    validate_parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "pack":
            pet_id, output = pack(args.manifest, args.output)
            print(f"OK {pet_id}: {output}")
        else:
            result = validate_archive(args.archive)
            print(f"OK {result['id']}: {result['frames']} frames ({result['entries']} entries)")
    except (OSError, PackageError) as error:
        parser.exit(1, f"ERROR {error}\n")


if __name__ == "__main__":
    main()
