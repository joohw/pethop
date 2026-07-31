#!/usr/bin/env python3

import argparse
import copy
import json
import os
import posixpath
import re
import stat
import uuid
import zipfile
from pathlib import Path


MAX_ARCHIVE_BYTES = 10 * 1024 * 1024
MAX_ARCHIVE_ENTRIES = 64
MAX_UNCOMPRESSED_BYTES = 10 * 1024 * 1024
MAX_MANIFEST_BYTES = 128 * 1024
MAX_ATLAS_BYTES = 2 * 1024 * 1024
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
FIXED_TIMESTAMP = (1980, 1, 1, 0, 0, 0)


class PackageError(ValueError):
    pass


def normalize_entry_name(value):
    entry_name = str(value or "")
    if (
        not entry_name
        or "\0" in entry_name
        or "\\" in entry_name
        or entry_name.startswith("/")
        or re.match(r"^[a-z]:", entry_name, re.IGNORECASE)
    ):
        raise PackageError("ZIP contains an invalid file path")
    if entry_name.startswith("./"):
        entry_name = entry_name[2:]
    normalized = posixpath.normpath(entry_name)
    if normalized in {"", ".", ".."} or normalized.startswith("../"):
        raise PackageError("ZIP contains a path outside its root")
    return normalized


def read_source_manifest(manifest_path):
    manifest_path = manifest_path.resolve()
    if not manifest_path.name.lower().endswith(".pet.json"):
        raise PackageError("manifest filename must end with .pet.json")
    manifest_data = manifest_path.read_bytes()
    if len(manifest_data) > MAX_MANIFEST_BYTES:
        raise PackageError("manifest must not exceed 128 KB")
    try:
        manifest = json.loads(manifest_data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise PackageError(f"manifest is not valid UTF-8 JSON: {error}") from error
    if not isinstance(manifest, dict) or manifest.get("formatVersion") != 3:
        raise PackageError("formatVersion must be 3")
    pet_id = str(manifest.get("id") or "")
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", pet_id):
        raise PackageError("pet id must use lowercase kebab-case")

    sprite = manifest.get("sprite")
    image_reference = str(sprite.get("image") if isinstance(sprite, dict) else "").strip()
    if (
        not image_reference
        or "\0" in image_reference
        or "\\" in image_reference
        or image_reference.startswith("/")
        or re.match(r"^[a-z]:", image_reference, re.IGNORECASE)
    ):
        raise PackageError("sprite.image must be a relative POSIX path")
    image_path = (manifest_path.parent / Path(*image_reference.split("/"))).resolve()
    if not image_path.is_file():
        raise PackageError(f"sprite image does not exist: {image_path}")
    image_extension = image_path.suffix.lower()
    if image_extension not in IMAGE_EXTENSIONS:
        raise PackageError("sprite image must be PNG, JPEG, or WebP")
    image_data = image_path.read_bytes()
    if len(image_data) > MAX_ATLAS_BYTES:
        raise PackageError("sprite atlas must not exceed 2 MiB")

    packaged_manifest = copy.deepcopy(manifest)
    packaged_manifest["sprite"]["image"] = f"./spritesheet{image_extension}"
    packaged_manifest_data = (
        json.dumps(packaged_manifest, ensure_ascii=False, indent=2) + "\n"
    ).encode("utf-8")
    if len(packaged_manifest_data) > MAX_MANIFEST_BYTES:
        raise PackageError("packaged manifest must not exceed 128 KB")
    return {
        "id": pet_id,
        "manifest_name": f"{pet_id}.pet.json",
        "manifest_data": packaged_manifest_data,
        "image_name": f"spritesheet{image_extension}",
        "image_data": image_data,
    }


def archive_file_info(name):
    info = zipfile.ZipInfo(name, FIXED_TIMESTAMP)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.create_system = 3
    info.external_attr = (stat.S_IFREG | 0o644) << 16
    return info


def validate_archive(archive_path):
    archive_path = archive_path.resolve()
    if not archive_path.is_file() or archive_path.stat().st_size > MAX_ARCHIVE_BYTES:
        raise PackageError("pet ZIP must not exceed 10 MiB")
    try:
        archive = zipfile.ZipFile(archive_path, "r")
    except (OSError, zipfile.BadZipFile) as error:
        raise PackageError(f"cannot read pet ZIP: {error}") from error

    with archive:
        entries = archive.infolist()
        if not 1 <= len(entries) <= MAX_ARCHIVE_ENTRIES:
            raise PackageError("pet ZIP must contain between 1 and 64 entries")
        files = {}
        uncompressed_bytes = 0
        for entry in entries:
            name = normalize_entry_name(entry.filename)
            if entry.flag_bits & 0x1:
                raise PackageError(f"encrypted ZIP entries are not supported: {name}")
            file_type = (entry.external_attr >> 16) & 0o170000
            if file_type == stat.S_IFLNK:
                raise PackageError(f"symbolic links are not supported: {name}")
            if entry.is_dir():
                continue
            if entry.file_size < 0:
                raise PackageError(f"invalid ZIP entry size: {name}")
            uncompressed_bytes += entry.file_size
            if uncompressed_bytes > MAX_UNCOMPRESSED_BYTES:
                raise PackageError("pet ZIP must not exceed 10 MiB after extraction")
            if name in files:
                raise PackageError(f"duplicate ZIP entry: {name}")
            files[name] = entry

        manifests = [
            (name, entry)
            for name, entry in files.items()
            if name.lower().endswith(".pet.json")
        ]
        if len(manifests) != 1:
            raise PackageError("pet ZIP must contain exactly one .pet.json manifest")
        manifest_name, manifest_entry = manifests[0]
        if manifest_entry.file_size > MAX_MANIFEST_BYTES:
            raise PackageError("manifest must not exceed 128 KB")
        try:
            manifest = json.loads(archive.read(manifest_entry).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise PackageError(f"ZIP manifest is not valid UTF-8 JSON: {error}") from error
        if not isinstance(manifest, dict) or manifest.get("formatVersion") != 3:
            raise PackageError("ZIP manifest formatVersion must be 3")

        sprite = manifest.get("sprite")
        image_reference = str(
            sprite.get("image") if isinstance(sprite, dict) else ""
        ).strip()
        if (
            not image_reference
            or "\0" in image_reference
            or "\\" in image_reference
            or image_reference.startswith("/")
            or re.match(r"^[a-z]:", image_reference, re.IGNORECASE)
        ):
            raise PackageError("ZIP manifest sprite.image must be a relative POSIX path")
        image_name = normalize_entry_name(
            posixpath.join(posixpath.dirname(manifest_name), image_reference)
        )
        image_entry = files.get(image_name)
        if image_entry is None:
            raise PackageError(f"ZIP is missing sprite image: {image_reference}")
        if posixpath.splitext(image_name)[1].lower() not in IMAGE_EXTENSIONS:
            raise PackageError("sprite image must be PNG, JPEG, or WebP")
        if image_entry.file_size > MAX_ATLAS_BYTES:
            raise PackageError("sprite atlas must not exceed 2 MiB")
        image_data = archive.read(image_entry)
        if len(image_data) > MAX_ATLAS_BYTES:
            raise PackageError("sprite atlas must not exceed 2 MiB")
        return {
            "id": str(manifest.get("id") or ""),
            "manifest": manifest_name,
            "sprite": image_name,
            "entries": len(entries),
        }


def pack(manifest_path, output_path):
    package = read_source_manifest(manifest_path)
    output_path = output_path.resolve()
    if output_path.suffix.lower() != ".zip":
        raise PackageError("output filename must end with .zip")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = output_path.with_name(
        f".{output_path.name}.{uuid.uuid4().hex}.tmp"
    )
    try:
        with zipfile.ZipFile(
            temporary_path,
            "w",
            compression=zipfile.ZIP_DEFLATED,
            compresslevel=9,
        ) as archive:
            archive.writestr(
                archive_file_info(package["manifest_name"]),
                package["manifest_data"],
            )
            archive.writestr(
                archive_file_info(package["image_name"]),
                package["image_data"],
            )
        if temporary_path.stat().st_size > MAX_ARCHIVE_BYTES:
            raise PackageError("pet ZIP must not exceed 10 MiB")
        validate_archive(temporary_path)
        os.replace(temporary_path, output_path)
    finally:
        temporary_path.unlink(missing_ok=True)
    return package["id"], output_path


def main():
    parser = argparse.ArgumentParser(
        description="Create and validate deterministic pethop v3 ZIP packages."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    pack_parser = subparsers.add_parser("pack", help="create a ready-to-import ZIP")
    pack_parser.add_argument("manifest", type=Path)
    pack_parser.add_argument("--output", required=True, type=Path)

    validate_parser = subparsers.add_parser(
        "validate", help="validate a ready-to-import ZIP"
    )
    validate_parser.add_argument("archive", type=Path)

    args = parser.parse_args()
    try:
        if args.command == "pack":
            pet_id, output_path = pack(args.manifest, args.output)
            print(f"OK {pet_id}: {output_path}")
        else:
            result = validate_archive(args.archive)
            print(
                f"OK {result['id']}: {result['manifest']} + "
                f"{result['sprite']} ({result['entries']} entries)"
            )
    except (OSError, PackageError) as error:
        parser.exit(1, f"ERROR {error}\n")


if __name__ == "__main__":
    main()
