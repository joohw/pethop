#!/usr/bin/env python3

import argparse
from collections import deque
import re
from pathlib import Path

from PIL import Image, ImageFilter

from pet_frame_tools import contain_ratio, extract_subject, normalize_pose, remove_chroma, save_lossless


def normalize_shared_layout(frames, target_width, target_height):
    """Fit one shared sequence canvas while preserving motion inside each cell."""
    boxes = [frame.getchannel("A").getbbox() for frame in frames]
    visible = [box for box in boxes if box]
    if not visible:
        raise ValueError("sprite sheet contains no visible subject pixels")
    left = min(box[0] for box in visible)
    top = min(box[1] for box in visible)
    right = max(box[2] for box in visible)
    bottom = max(box[3] for box in visible)
    shared_width = right - left
    shared_height = bottom - top
    ratio = min(target_width / shared_width, target_height / shared_height)
    resized_width = max(1, round(shared_width * ratio))
    resized_height = max(1, round(shared_height * ratio))
    paste_x = (192 - resized_width) // 2
    paste_y = 198 - resized_height
    normalized = []
    for frame in frames:
        shared = frame.crop((left, top, right, bottom))
        shared = shared.resize((resized_width, resized_height), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (192, 208), (0, 0, 0, 0))
        canvas.alpha_composite(shared, (paste_x, paste_y))
        normalized.append(canvas)
    return normalized


def color(value):
    value = value.strip().lstrip("#")
    if not re.fullmatch(r"[0-9a-fA-F]{6}", value):
        raise argparse.ArgumentTypeError("chroma key must be a six-digit RGB hex value")
    return tuple(int(value[index:index + 2], 16) for index in (0, 2, 4))


def clear_low_alpha(image, cutoff):
    """Remove chroma-key haze without flattening the surviving antialiased edge."""
    if cutoff <= 0:
        return image
    rgba = image.convert("RGBA")
    alpha = rgba.getchannel("A").point(lambda value: 0 if value < cutoff else value)
    rgba.putalpha(alpha)
    return rgba


def prune_thin_artifacts(image, preserve_radius=3):
    """Remove one-pixel branches while retaining antialiased detail near solid art."""
    rgba = image.convert("RGBA")
    alpha = rgba.getchannel("A")
    binary = alpha.point(lambda value: 255 if value else 0)
    core = binary.filter(ImageFilter.MinFilter(9)).filter(ImageFilter.MaxFilter(9))
    supported = core.filter(ImageFilter.MaxFilter(preserve_radius * 2 + 1))
    cleaned_alpha = Image.new("L", rgba.size, 0)
    cleaned_alpha.paste(alpha, mask=supported)
    rgba.putalpha(cleaned_alpha)
    return rgba


def clear_connected_neutral_background(image):
    """Flood-clear a light neutral preview grid while preserving enclosed whites."""
    rgba = image.convert("RGBA")
    pixels = rgba.load()
    width, height = rgba.size
    pending = deque()
    visited = bytearray(width * height)
    for x in range(width):
        pending.extend(((x, 0), (x, height - 1)))
    for y in range(height):
        pending.extend(((0, y), (width - 1, y)))
    while pending:
        x, y = pending.popleft()
        index = y * width + x
        if visited[index]:
            continue
        visited[index] = 1
        red, green, blue, alpha = pixels[x, y]
        is_neutral = min(red, green, blue) >= 180 and max(red, green, blue) - min(red, green, blue) <= 24
        if alpha == 0 or is_neutral:
            pixels[x, y] = (red, green, blue, 0)
            if x > 0:
                pending.append((x - 1, y))
            if x + 1 < width:
                pending.append((x + 1, y))
            if y > 0:
                pending.append((x, y - 1))
            if y + 1 < height:
                pending.append((x, y + 1))
    return rgba


def clip_to_rect(image, rect):
    """Clear pixels outside a canvas-space rectangle without moving the pose."""
    if rect is None:
        return image
    left, top, right, bottom = rect
    clipped = Image.new("RGBA", image.size, (0, 0, 0, 0))
    clipped.alpha_composite(image.crop(rect), (left, top))
    return clipped


def detected_subject_frames(source, expected_count, alpha_threshold=32):
    """Extract large disconnected subjects without trusting a generated sheet grid."""
    rgba = source.convert("RGBA")
    alpha = rgba.getchannel("A").tobytes()
    width, height = rgba.size
    visited = bytearray(width * height)
    components = []
    minimum_pixels = max(64, round(width * height * 0.0005))
    for start, value in enumerate(alpha):
        if visited[start] or value < alpha_threshold:
            continue
        visited[start] = 1
        pending = deque([start])
        pixels = []
        while pending:
            index = pending.popleft()
            pixels.append(index)
            x, y = index % width, index // width
            for neighbor in (
                index - 1 if x > 0 else -1,
                index + 1 if x + 1 < width else -1,
                index - width if y > 0 else -1,
                index + width if y + 1 < height else -1,
            ):
                if neighbor >= 0 and not visited[neighbor] and alpha[neighbor] >= alpha_threshold:
                    visited[neighbor] = 1
                    pending.append(neighbor)
        if len(pixels) < minimum_pixels:
            continue
        xs = [index % width for index in pixels]
        ys = [index // width for index in pixels]
        components.append({
            "pixels": pixels,
            "box": (min(xs), min(ys), max(xs) + 1, max(ys) + 1),
            "centerX": (min(xs) + max(xs) + 1) / 2,
            "centerY": (min(ys) + max(ys) + 1) / 2,
        })
    if len(components) != expected_count:
        raise ValueError(
            f"detected {len(components)} large subjects; expected {expected_count}. "
            "Remove the background first and ensure each pose is one connected subject."
        )
    return components, rgba


def subjects_row_major(source, columns, rows):
    components, rgba = detected_subject_frames(source, columns * rows)
    source_alpha = rgba.getchannel("A")
    by_y = sorted(components, key=lambda item: (item["centerY"], item["centerX"]))
    ordered = []
    for start in range(0, len(by_y), columns):
        ordered.extend(sorted(by_y[start:start + columns], key=lambda item: item["centerX"]))
    frames = []
    for component in ordered:
        mask = Image.new("L", rgba.size, 0)
        mask_pixels = mask.load()
        for index in component["pixels"]:
            mask_pixels[index % rgba.width, index // rgba.width] = source_alpha.getpixel(
                (index % rgba.width, index // rgba.width)
            )
        subject = rgba.copy()
        subject.putalpha(mask)
        frames.append(subject.crop(component["box"]))
    return frames


def split_sheet(args):
    source = Image.open(args.sheet).convert("RGBA")
    if args.detect_subjects:
        if args.chroma_key or args.flood_neutral_background:
            raise ValueError("--detect-subjects expects a sheet whose background is already transparent")
        frames = subjects_row_major(source, args.columns, args.rows)
    else:
        frames = []
    cell_width = source.width // args.columns
    cell_height = source.height // args.rows
    if not args.detect_subjects:
        for row in range(args.rows):
            for column in range(args.columns):
                right = source.width if column == args.columns - 1 else (column + 1) * cell_width
                bottom = source.height if row == args.rows - 1 else (row + 1) * cell_height
                frame = source.crop((column * cell_width, row * cell_height, right, bottom))
                if args.chroma_key:
                    frame = remove_chroma(
                        frame, args.chroma_key,
                        transparent_distance=args.chroma_distance,
                        feather_distance=args.chroma_feather,
                    )
                if args.flood_neutral_background:
                    frame = clear_connected_neutral_background(frame)
                frame = clear_low_alpha(frame, args.alpha_cutoff)
                if args.prune_thin_artifacts:
                    frame = prune_thin_artifacts(frame)
                if args.drop_detached_effects:
                    frame = extract_subject(frame)
                if args.flip_x:
                    frame = frame.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                frames.append(frame)
    else:
        frames = [clear_low_alpha(frame, args.alpha_cutoff) for frame in frames]
        if args.prune_thin_artifacts:
            frames = [prune_thin_artifacts(frame) for frame in frames]
        if args.drop_detached_effects:
            frames = [extract_subject(frame) for frame in frames]
        if args.flip_x:
            frames = [frame.transpose(Image.Transpose.FLIP_LEFT_RIGHT) for frame in frames]
    if args.normalize_shared:
        frames = normalize_shared_layout(frames, args.target_width, args.target_height)
    elif args.normalize:
        ratio = contain_ratio(
            frames,
            max_width=args.target_width,
            max_height=args.target_height,
            safe_width=args.target_width,
            safe_height=args.target_height,
        )
        frames = [normalize_pose(frame, ratio) for frame in frames]
    if args.prune_thin_artifacts:
        # Some generated seams are several pixels wide at source resolution
        # and collapse into unsupported one-pixel branches only after fitting.
        frames = [prune_thin_artifacts(frame) for frame in frames]
    frames = [clip_to_rect(frame, args.clip_rect) for frame in frames]
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for index, frame in enumerate(frames):
        save_lossless(frame, args.output_dir / f"{index:03d}.webp")
    print(f"wrote {len(frames)} frames to {args.output_dir.resolve()}")


def main():
    parser = argparse.ArgumentParser(description="Split a row-major sprite sheet into editable pethop frames.")
    parser.add_argument("sheet", type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--columns", type=int, default=2)
    parser.add_argument("--rows", type=int, default=2)
    parser.add_argument(
        "--detect-subjects", action="store_true",
        help="extract row-major connected subjects from an already transparent sheet instead of equal grid cells",
    )
    parser.add_argument("--chroma-key", type=color)
    parser.add_argument("--chroma-distance", type=int, default=48,
                        help="RGB distance made fully transparent by chroma removal")
    parser.add_argument("--chroma-feather", type=int, default=112,
                        help="outer RGB distance used to feather chroma removal")
    parser.add_argument(
        "--flood-neutral-background", action="store_true",
        help="clear a light gray/white background connected to the cell edges",
    )
    parser.add_argument(
        "--alpha-cutoff", type=int, default=0,
        help="clear alpha values below 0-255 cutoff after chroma removal",
    )
    parser.add_argument(
        "--drop-detached-effects", action="store_true",
        help="keep only the largest connected subject after background removal",
    )
    parser.add_argument(
        "--prune-thin-artifacts", action="store_true",
        help="remove unsupported one-pixel branches while preserving nearby edge detail",
    )
    parser.add_argument("--flip-x", action="store_true")
    normalization = parser.add_mutually_exclusive_group()
    normalization.add_argument("--normalize", action="store_true", help="align every frame subject independently")
    normalization.add_argument(
        "--normalize-shared", action="store_true",
        help="fit one shared sequence boundary and preserve intentional frame motion",
    )
    parser.add_argument("--target-width", type=int, default=168)
    parser.add_argument("--target-height", type=int, default=188)
    parser.add_argument(
        "--clip-rect", nargs=4, type=int, metavar=("LEFT", "TOP", "RIGHT", "BOTTOM"),
        help="clear pixels outside a final 192x208 canvas rectangle",
    )
    args = parser.parse_args()
    try:
        if args.columns < 1 or args.rows < 1:
            raise ValueError("rows and columns must be positive")
        if not 0 <= args.alpha_cutoff <= 255:
            raise ValueError("alpha cutoff must be between 0 and 255")
        if not 0 <= args.chroma_distance < args.chroma_feather:
            raise ValueError("chroma distances must satisfy 0 <= distance < feather")
        if not 1 <= args.target_width <= 192 or not 1 <= args.target_height <= 198:
            raise ValueError("normalized targets must fit inside 192x208 with the 198 baseline")
        if args.clip_rect:
            left, top, right, bottom = args.clip_rect
            if not (0 <= left < right <= 192 and 0 <= top < bottom <= 208):
                raise ValueError("clip rectangle must fit inside the 192x208 canvas")
        split_sheet(args)
    except (OSError, ValueError) as error:
        parser.exit(1, f"ERROR {error}\n")


if __name__ == "__main__":
    main()
