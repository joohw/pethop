#!/usr/bin/env python3

import argparse
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageStat

from pet_frame_tools import FRAME_SIZE, visual_metrics
from validate_v5_pet import animation_entries, validate_manifest


def frame_path(manifest_path, reference):
    relative = reference[2:] if reference.startswith("./") else reference
    return manifest_path.parent / Path(*relative.split("/"))


def composite(image):
    background = Image.new("RGBA", image.size, (244, 238, 229, 255))
    return Image.alpha_composite(background, image).convert("RGB")


def motion(first, second, box=None):
    if box:
        first, second = first.crop(box), second.crop(box)
    difference = ImageChops.difference(composite(first), composite(second))
    return sum(ImageStat.Stat(difference).mean) / (3 * 255)


def collider_geometry(collider):
    if collider["type"] == "ellipse":
        center = (
            FRAME_SIZE[0] / 2 + collider.get("offsetX", 0) * FRAME_SIZE[0],
            FRAME_SIZE[1] / 2 + collider.get("offsetY", 0) * FRAME_SIZE[1],
        )
        radii = (collider["radiusX"] * FRAME_SIZE[0], collider["radiusY"] * FRAME_SIZE[1])
        return center, (
            center[0] - radii[0], center[1] - radii[1],
            center[0] + radii[0], center[1] + radii[1],
        )
    points = [(FRAME_SIZE[0] / 2 + point["x"] * FRAME_SIZE[0],
               FRAME_SIZE[1] / 2 + point["y"] * FRAME_SIZE[1]) for point in collider["points"]]
    bounds = (min(x for x, _ in points), min(y for _, y in points),
              max(x for x, _ in points), max(y for _, y in points))
    return ((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2), bounds


def rounded_point(point):
    return [round(point[0], 2), round(point[1], 2)]


def analyze(manifest_path):
    validated = validate_manifest(manifest_path)
    grid = validated["grid"]
    anchor = (grid["anchor"]["x"] * grid["width"], grid["anchor"]["y"] * grid["height"])
    report = {
        "id": validated["id"],
        "grid": {**grid, "anchorPixels": rounded_point(anchor)},
        "errors": [], "warnings": [], "referencePoint": {}, "animations": {},
    }
    starts = []
    grounded_starts = []
    loaded = []
    for name, animation in animation_entries(validated["manifest"]):
        action_name = name.split("-", 1)[0]
        images = [Image.open(frame_path(manifest_path, frame["image"])).convert("RGBA")
                  for frame in animation["frames"]]
        metrics = [visual_metrics(image) for image in images]
        loaded.extend(
            (name, image, frame["collider"])
            for image, frame in zip(images, animation["frames"])
        )
        references_x = [item["referenceX"] for item in metrics]
        references_y = [item["referenceY"] for item in metrics]
        centers_x = [item["centerX"] for item in metrics]
        occupancies = [max((box[2] - box[0]) / FRAME_SIZE[0], (box[3] - box[1]) / FRAME_SIZE[1])
                       for box in (item["subjectBox"] for item in metrics)]
        apparent_scales = [(item["subjectPixels"] / (FRAME_SIZE[0] * FRAME_SIZE[1])) ** 0.5
                           for item in metrics]
        scores = [motion(first, second) for first, second in zip(images, images[1:] + images[:1])]
        collider_errors = []
        anchor_errors = []
        frame_geometry = []
        for frame, metric, apparent_scale in zip(animation["frames"], metrics, apparent_scales):
            (cx, cy), collider_box = collider_geometry(frame["collider"])
            box = metric["subjectBox"]
            alpha_bounds = metric["box"]
            sx, sy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
            collider_errors.append(((cx - sx) ** 2 + (cy - sy) ** 2) ** 0.5)
            anchor_error = (metric["referenceX"] - anchor[0], metric["referenceY"] - anchor[1])
            anchor_errors.append(anchor_error)
            subject_width = box[2] - box[0]
            subject_height = box[3] - box[1]
            collider_width = collider_box[2] - collider_box[0]
            collider_height = collider_box[3] - collider_box[1]
            coverage = (collider_width / subject_width, collider_height / subject_height)
            if min(collider_box) < 0 or collider_box[2] > FRAME_SIZE[0] or collider_box[3] > FRAME_SIZE[1]:
                report["errors"].append(f"{name}: collider escapes the shared grid")
            if (alpha_bounds[0] < 2 or alpha_bounds[1] < 2 or
                    alpha_bounds[2] > FRAME_SIZE[0] - 2 or
                    alpha_bounds[3] > FRAME_SIZE[1] - 2):
                report["errors"].append(f"{name}: visible pixels touch the grid safe margin")
            if not (0.55 <= coverage[0] <= 1.15 and 0.55 <= coverage[1] <= 1.15):
                report["errors"].append(f"{name}: collider coverage does not match the visible subject")
            frame_geometry.append({
                "subjectBounds": list(box),
                "alphaBounds": list(alpha_bounds),
                "subjectReference": rounded_point((metric["referenceX"], metric["referenceY"])),
                "anchorOffset": rounded_point(anchor_error),
                "colliderCenter": rounded_point((cx, cy)),
                "colliderBounds": [round(value, 2) for value in collider_box],
                "colliderToSubject": [round(coverage[0], 3), round(coverage[1], 3)],
                "apparentScale": round(apparent_scale, 4),
                "apparentScaleVsIdleStart": None,
            })
        unique = len({hashlib.sha256(image.tobytes()).hexdigest() for image in images})
        starts.append((name, references_x[0], references_y[0], apparent_scales[0]))
        if action_name in ("idle", "walk", "run"):
            grounded_starts.append((name, references_x[0], references_y[0], apparent_scales[0]))
        details = {
            "frames": len(images), "uniqueFrames": unique,
            "meanMotion": round(sum(scores) / len(scores), 4),
            "centerXJitter": round(max(centers_x) - min(centers_x), 2),
            "referenceXRange": round(max(references_x) - min(references_x), 2),
            "referenceYRange": round(max(references_y) - min(references_y), 2),
            "occupancyRange": [round(min(occupancies), 3), round(max(occupancies), 3)],
            "apparentScaleRange": [round(min(apparent_scales), 4), round(max(apparent_scales), 4)],
            "apparentScaleRatio": round(max(apparent_scales) / min(apparent_scales), 4),
            "maxColliderCenterError": round(max(collider_errors), 2),
            "maxAnchorOffset": round(max(max(abs(x), abs(y)) for x, y in anchor_errors), 2),
            "geometry": frame_geometry,
        }
        if name.startswith(("walk-", "run-")):
            upper = sum(motion(a, b, (0, 0, 192, 126)) for a, b in zip(images, images[1:] + images[:1])) / len(images)
            lower = sum(motion(a, b, (0, 126, 192, 208)) for a, b in zip(images, images[1:] + images[:1])) / len(images)
            left_foot = sum(motion(a, b, (0, 150, 96, 208)) for a, b in zip(images, images[1:] + images[:1])) / len(images)
            right_foot = sum(motion(a, b, (96, 150, 192, 208)) for a, b in zip(images, images[1:] + images[:1])) / len(images)
            foot_balance = min(left_foot, right_foot) / max(left_foot, right_foot, 1e-9)
            opposite = max((motion(images[index], images[(index + 2) % len(images)], (0, 126, 192, 208))
                            for index in range(len(images))), default=0)
            details.update({"upperBodyMotion": round(upper, 4), "lowerBodyMotion": round(lower, 4),
                            "leftFootMotion": round(left_foot, 4),
                            "rightFootMotion": round(right_foot, 4),
                            "footMotionBalance": round(foot_balance, 4),
                            "oppositeContactMotion": round(opposite, 4)})
            if len(images) < 4:
                report["errors"].append(f"{name}: walk/run needs at least four frames")
            if lower < upper * 1.08:
                report["warnings"].append(f"{name}: review whether body sway dominates foot movement")
            if opposite < 0.025:
                report["errors"].append(f"{name}: opposite foot contacts are not distinct")
            if foot_balance < 0.60:
                report["errors"].append(f"{name}: both foot zones must animate; one foot appears planted throughout")
            elif foot_balance < 0.70:
                report["warnings"].append(f"{name}: review left/right foot-motion balance")
        if unique < 2:
            report["errors"].append(f"{name}: frames are not visually distinct")
        if max(abs(value - FRAME_SIZE[0] / 2) for value in centers_x) > 18:
            report["errors"].append(f"{name}: character is off horizontal center")
        if max(collider_errors) > 6:
            report["errors"].append(f"{name}: collider center misses the visible subject")
        if max(occupancies) < 0.65:
            report["warnings"].append(f"{name}: subject occupies less than 65% of the frame")
        occupancy_error_limit = 0.88 if action_name == "jump" else 0.84
        occupancy_warning_limit = occupancy_error_limit - 0.02
        if max(occupancies) > occupancy_error_limit:
            report["errors"].append(f"{name}: subject is too large for the shared grid")
        elif max(occupancies) > occupancy_warning_limit:
            report["warnings"].append(f"{name}: review subject size within the shared grid")
        scale_ratio = max(apparent_scales) / min(apparent_scales)
        if scale_ratio > 1.15:
            report["errors"].append(f"{name}: apparent character scale changes between frames")
        elif scale_ratio > 1.10:
            report["warnings"].append(f"{name}: review apparent character scale consistency")
        if action_name != "jump":
            reference_drift = max(max(references_x) - min(references_x), max(references_y) - min(references_y))
            if reference_drift > 16:
                report["errors"].append(f"{name}: reference point drifts between frames")
            elif reference_drift > 12:
                report["warnings"].append(f"{name}: review reference-point drift between frames")
        anchor_limit = 4 if action_name in ("idle", "walk", "run") else 8
        if action_name != "jump" and max(max(abs(x), abs(y)) for x, y in anchor_errors) > anchor_limit:
            report["errors"].append(f"{name}: subject reference misses the declared grid anchor")
        if action_name == "jump":
            for endpoint, label in ((anchor_errors[0], "takeoff"), (anchor_errors[-1], "landing")):
                if max(abs(endpoint[0]), abs(endpoint[1])) > 8:
                    report["errors"].append(f"jump: {label} frame misses the declared grid anchor")
        report["animations"][name] = details
    gx = [item[1] for item in grounded_starts]
    gy = [item[2] for item in grounded_starts]
    idle_scale = next(item[3] for item in starts if item[0] == "idle-right")
    state_scale_ratios = {
        name: scale / idle_scale for name, _x, _y, scale in starts
    }
    for details in report["animations"].values():
        for geometry in details["geometry"]:
            geometry["apparentScaleVsIdleStart"] = round(
                geometry["apparentScale"] / idle_scale, 4
            )
    report["referencePoint"] = {
        "target": rounded_point(anchor),
        "groundedStartXRange": round(max(gx) - min(gx), 2),
        "groundedStartYRange": round(max(gy) - min(gy), 2),
        "animations": {name: [round(x, 2), round(y, 2)] for name, x, y, _scale in starts},
        "stateStartScaleVsIdle": {
            name: round(ratio, 4) for name, ratio in state_scale_ratios.items()
        },
    }
    if max(gx) - min(gx) > 8 or max(gy) - min(gy) > 8:
        report["errors"].append("idle/walk/run starts do not share one reference point")
    for name, ratio in state_scale_ratios.items():
        difference = abs(ratio - 1)
        if difference > 0.15:
            report["errors"].append(f"{name}: state start scale differs visibly from idle")
        elif difference > 0.10:
            report["warnings"].append(f"{name}: review state start scale against idle")
    return report, loaded


def draw_collider_overlay(draw, collider):
    _, bounds = collider_geometry(collider)
    if collider["type"] == "ellipse":
        draw.ellipse(bounds, outline=(255, 70, 70), width=2)
        return
    points = [(FRAME_SIZE[0] / 2 + point["x"] * FRAME_SIZE[0],
               FRAME_SIZE[1] / 2 + point["y"] * FRAME_SIZE[1]) for point in collider["points"]]
    draw.line(points + [points[0]], fill=(255, 70, 70), width=2)


def save_preview(frames, output, anchor):
    preview = []
    for name, image, collider in frames:
        canvas = composite(image)
        draw = ImageDraw.Draw(canvas)
        metrics = visual_metrics(image)
        draw.line((FRAME_SIZE[0] / 2, 20, FRAME_SIZE[0] / 2, FRAME_SIZE[1]), fill=(70, 130, 255), width=1)
        draw.rectangle(metrics["subjectBox"], outline=(70, 220, 120), width=1)
        draw_collider_overlay(draw, collider)
        draw.line((anchor[0] - 5, anchor[1], anchor[0] + 5, anchor[1]), fill=(255, 210, 40), width=2)
        draw.line((anchor[0], anchor[1] - 5, anchor[0], anchor[1] + 5), fill=(255, 210, 40), width=2)
        draw.rectangle((0, 0, 191, 19), fill=(35, 35, 42))
        draw.text((6, 4), name, fill=(255, 255, 255))
        preview.append(canvas)
    output.parent.mkdir(parents=True, exist_ok=True)
    preview[0].save(output, save_all=True, append_images=preview[1:], duration=100, loop=0, lossless=True)


def main():
    parser = argparse.ArgumentParser(description="Quality-check pethop v5 animation and reference alignment.")
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--report", required=True, type=Path)
    parser.add_argument("--preview", type=Path)
    parser.add_argument("--strict", action="store_true")
    args = parser.parse_args()
    report, frames = analyze(args.manifest.resolve())
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.preview:
        anchor = tuple(report["grid"]["anchorPixels"])
        save_preview(frames, args.preview, anchor)
    print(f"QA {report['id']}: {len(report['errors'])} errors, {len(report['warnings'])} warnings")
    if report["errors"] or (args.strict and report["warnings"]):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
