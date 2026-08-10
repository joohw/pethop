#!/usr/bin/env python3

import math
from collections import deque
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter


FRAME_SIZE = (192, 208)
GRID_ANCHOR = (96, 198)
STATE_ORDER = [
    "idle", "move-right", "move-left", "move-up", "move-down",
    "hit", "dizzy", "sleep", "interact",
]


def remove_chroma(image, key, transparent_distance=48, feather_distance=112):
    rgba = image.convert("RGBA")
    output = []
    for red, green, blue, alpha in rgba.getdata():
        distance = math.sqrt(sum((channel - key_channel) ** 2 for channel, key_channel in zip(
            (red, green, blue), key
        )))
        if distance <= transparent_distance:
            output.append((0, 0, 0, 0))
            continue
        if distance >= feather_distance:
            output.append((red, green, blue, alpha))
            continue
        coverage = (distance - transparent_distance) / (feather_distance - transparent_distance)
        channels = []
        for channel, key_channel in zip((red, green, blue), key):
            foreground = (channel - key_channel * (1 - coverage)) / coverage
            channels.append(max(0, min(255, round(foreground))))
        output.append((*channels, round(alpha * coverage)))
    rgba.putdata(output)
    return rgba


def alpha_box(image, threshold=8):
    alpha = image.convert("RGBA").getchannel("A")
    if threshold > 0:
        alpha = alpha.point(lambda value: 255 if value >= threshold else 0)
    columns = [sum(1 for value in alpha.crop((x, 0, x + 1, alpha.height)).getdata() if value) for x in range(alpha.width)]
    rows = [sum(1 for value in alpha.crop((0, y, alpha.width, y + 1)).getdata() if value) for y in range(alpha.height)]
    minimum_column_pixels = max(2, round(alpha.height * 0.006))
    minimum_row_pixels = max(2, round(alpha.width * 0.006))
    visible_x = [index for index, count in enumerate(columns) if count >= minimum_column_pixels]
    visible_y = [index for index, count in enumerate(rows) if count >= minimum_row_pixels]
    if not visible_x or not visible_y:
        return None
    return min(visible_x), min(visible_y), max(visible_x) + 1, max(visible_y) + 1


def largest_component(image, threshold=32):
    alpha = image.convert("RGBA").getchannel("A")
    width, height = alpha.size
    pixels = bytes(alpha.getdata())
    visited = bytearray(width * height)
    best = []
    for start, value in enumerate(pixels):
        if visited[start] or value < threshold:
            continue
        visited[start] = 1
        queue = deque([start])
        component = []
        while queue:
            index = queue.popleft()
            component.append(index)
            x, y = index % width, index // width
            for neighbor in (
                index - 1 if x > 0 else -1,
                index + 1 if x + 1 < width else -1,
                index - width if y > 0 else -1,
                index + width if y + 1 < height else -1,
            ):
                if neighbor >= 0 and not visited[neighbor] and pixels[neighbor] >= threshold:
                    visited[neighbor] = 1
                    queue.append(neighbor)
        if len(component) > len(best):
            best = component
    if not best:
        raise ValueError("frame has no connected visible subject")
    xs = [index % width for index in best]
    ys = [index // width for index in best]
    return {
        "box": (min(xs), min(ys), max(xs) + 1, max(ys) + 1),
        "pixels": best,
        "size": len(best),
    }


def extract_subject(image):
    rgba = image.convert("RGBA")
    component = largest_component(rgba)
    mask = Image.new("L", rgba.size, 0)
    mask_pixels = mask.load()
    for index in component["pixels"]:
        mask_pixels[index % rgba.width, index // rgba.width] = 255
    expanded = mask.filter(ImageFilter.MaxFilter(5))
    rgba.putalpha(ImageChops.multiply(rgba.getchannel("A"), expanded))
    return rgba


def quantile_bounds(values, low=0.04, high=0.96):
    total = sum(values)
    if total <= 0:
        return 0, max(0, len(values) - 1)
    low_target = total * low
    high_target = total * high
    cumulative = 0
    start = 0
    end = len(values) - 1
    for index, value in enumerate(values):
        cumulative += value
        if cumulative >= low_target:
            start = index
            break
    cumulative = 0
    for index, value in enumerate(values):
        cumulative += value
        if cumulative >= high_target:
            end = index
            break
    return start, max(start + 1, end)


def visual_metrics(image):
    rgba = image.convert("RGBA")
    alpha = rgba.getchannel("A")
    box = alpha_box(rgba)
    if not box:
        raise ValueError("frame has no visible pixels")
    columns = [sum(alpha.crop((x, 0, x + 1, alpha.height)).getdata()) for x in range(alpha.width)]
    rows = [sum(alpha.crop((0, y, alpha.width, y + 1)).getdata()) for y in range(alpha.height)]
    qx0, qx1 = quantile_bounds(columns)
    qy0, qy1 = quantile_bounds(rows)
    body_box = (qx0, qy0, qx1 + 1, qy1 + 1)
    subject = largest_component(rgba)
    subject_box = subject["box"]
    return {
        "box": box,
        "centerX": (box[0] + box[2]) / 2,
        "centerY": (box[1] + box[3]) / 2,
        "bodyBox": body_box,
        "subjectBox": subject_box,
        "subjectPixels": subject["size"],
        "referenceX": (subject_box[0] + subject_box[2]) / 2,
        "referenceY": subject_box[3],
    }


def collider_from_image(image):
    metrics = visual_metrics(image)
    left, top, right, bottom = metrics["subjectBox"]
    center_x = (left + right) / 2
    center_y = (top + bottom) / 2
    width, height = image.size
    return {
        "type": "ellipse",
        "radiusX": round(max(0.08, min(0.47, (right - left) * 0.43 / width)), 4),
        "radiusY": round(max(0.08, min(0.47, (bottom - top) * 0.40 / height)), 4),
        "offsetX": round((center_x - width / 2) / width, 4),
        "offsetY": round((center_y - height / 2) / height, 4),
    }


def contain_ratio(images, max_width=156, max_height=164, safe_width=188, safe_height=202):
    metrics = [visual_metrics(image) for image in images]
    boxes = [item["box"] for item in metrics]
    subject_boxes = [item["subjectBox"] for item in metrics]
    if any(box is None for box in boxes):
        raise ValueError("source frame has no visible pixels")
    max_body_width = max(box[2] - box[0] for box in subject_boxes)
    max_body_height = max(box[3] - box[1] for box in subject_boxes)
    max_full_width = max(box[2] - box[0] for box in boxes)
    max_full_height = max(box[3] - box[1] for box in boxes)
    return min(
        max_width / max_body_width, max_height / max_body_height,
        safe_width / max_full_width, safe_height / max_full_height,
    )


def normalize_pose(image, ratio, *, offset_x=0, offset_y=0, anchor=GRID_ANCHOR):
    rgba = image.convert("RGBA")
    box = alpha_box(rgba)
    if not box:
        raise ValueError("source frame has no visible pixels")
    metrics = visual_metrics(rgba)
    subject_box = metrics["subjectBox"]
    cropped = rgba.crop(box)
    resized = cropped.resize(
        (max(1, round(cropped.width * ratio)), max(1, round(cropped.height * ratio))),
        Image.Resampling.LANCZOS,
    )
    canvas = Image.new("RGBA", FRAME_SIZE, (0, 0, 0, 0))
    subject_center_x = ((subject_box[0] + subject_box[2]) / 2) - box[0]
    subject_bottom = subject_box[3] - box[1]
    x = round(anchor[0] - subject_center_x * ratio) + offset_x
    y = round(anchor[1] - subject_bottom * ratio) + offset_y
    canvas.alpha_composite(resized, (x, y))
    return canvas


def affine_transform(image, *, rotate=0, translate_x=0, translate_y=0,
                     scale_x=1, scale_y=1, pivot="alpha-center"):
    rgba = image.convert("RGBA")
    box = alpha_box(rgba)
    if not box:
        raise ValueError("frame has no visible pixels")
    if pivot == "canvas-center":
        pivot_x, pivot_y = rgba.width / 2, rgba.height / 2
    elif pivot == "bottom-center":
        pivot_x, pivot_y = (box[0] + box[2]) / 2, box[3]
    else:
        pivot_x, pivot_y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    radians = math.radians(rotate)
    cosine, sine = math.cos(radians), math.sin(radians)
    a = scale_x * cosine
    b = -scale_y * sine
    d = scale_x * sine
    e = scale_y * cosine
    c = pivot_x + translate_x - a * pivot_x - b * pivot_y
    f = pivot_y + translate_y - d * pivot_x - e * pivot_y
    determinant = a * e - b * d
    if abs(determinant) < 1e-8:
        raise ValueError("scale produces a singular transform")
    inverse = (
        e / determinant,
        -b / determinant,
        (b * f - e * c) / determinant,
        -d / determinant,
        a / determinant,
        (d * c - a * f) / determinant,
    )
    return rgba.transform(
        rgba.size, Image.Transform.AFFINE, inverse,
        resample=Image.Resampling.BICUBIC, fillcolor=(0, 0, 0, 0),
    )


def save_lossless(image, path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, format="WEBP", lossless=True, quality=100, method=1)
