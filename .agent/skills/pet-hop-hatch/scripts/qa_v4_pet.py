#!/usr/bin/env python3

import argparse
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageStat

from pet_frame_tools import FRAME_SIZE, STATE_ORDER, visual_metrics
from validate_v4_pet import PackageError, validate_manifest


MIN_MOTION = {
    "idle": 0.018, "move-right": 0.040, "move-left": 0.040,
    "move-up": 0.050, "move-down": 0.048, "hit": 0.045,
    "dizzy": 0.045, "sleep": 0.010, "interact": 0.045,
}


def composite(image):
    background = Image.new("RGBA", image.size, (244, 238, 229, 255))
    return Image.alpha_composite(background, image.convert("RGBA")).convert("RGB")


def motion_score(first, second):
    difference = ImageChops.difference(composite(first), composite(second))
    return sum(ImageStat.Stat(difference).mean) / (3 * 255)


def regional_motion(first, second, box):
    return motion_score(first.crop(box), second.crop(box))


def frame_path(manifest_path, reference):
    relative = reference[2:] if reference.startswith("./") else reference
    return manifest_path.parent / Path(*relative.split("/"))


def analyze(manifest_path):
    result = validate_manifest(manifest_path)
    report = {
        "id": result["id"], "errors": [], "warnings": [],
        "referencePoint": {}, "states": {},
    }
    loaded = {}
    first_references = []
    grounded_start_occupancy = []
    for state in STATE_ORDER:
        definitions = result["manifest"]["states"][state]["animation"]["frames"]
        images = [Image.open(frame_path(manifest_path, item["image"])).convert("RGBA") for item in definitions]
        metrics = [visual_metrics(image) for image in images]
        loaded[state] = {
            "frames": images,
            "fps": result["manifest"]["states"][state]["animation"]["fps"],
            "colliders": [item["collider"] for item in definitions],
            "metrics": metrics,
        }
        centers_x = [item["centerX"] for item in metrics]
        centers_y = [item["centerY"] for item in metrics]
        reference_x = [item["referenceX"] for item in metrics]
        reference_y = [item["referenceY"] for item in metrics]
        subject_widths = [item["subjectBox"][2] - item["subjectBox"][0] for item in metrics]
        subject_heights = [item["subjectBox"][3] - item["subjectBox"][1] for item in metrics]
        subject_occupancy = [
            max(width / FRAME_SIZE[0], height / FRAME_SIZE[1])
            for width, height in zip(subject_widths, subject_heights)
        ]
        first_references.append((state, reference_x[0], reference_y[0]))
        if state in {"idle", "move-right", "move-left", "dizzy", "sleep", "interact"}:
            grounded_start_occupancy.append((state, subject_occupancy[0]))
        margins = [
            min(item["box"][0], item["box"][1], FRAME_SIZE[0] - item["box"][2], FRAME_SIZE[1] - item["box"][3])
            for item in metrics
        ]
        scores = [motion_score(first, second) for first, second in zip(images, images[1:] + images[:1])]
        unique = len({hashlib.sha256(image.tobytes()).hexdigest() for image in images})
        mean_motion = sum(scores) / len(scores)
        max_center_x_error = max(abs(value - FRAME_SIZE[0] / 2) for value in centers_x)
        center_jitter = max(centers_x) - min(centers_x)
        collider_center_errors = []
        collider_coverages_x = []
        collider_coverages_y = []
        for definition, metric in zip(definitions, metrics):
            collider = definition["collider"]
            if collider["type"] == "polygon":
                collider_points = [
                    (FRAME_SIZE[0] / 2 + point["x"] * FRAME_SIZE[0],
                     FRAME_SIZE[1] / 2 + point["y"] * FRAME_SIZE[1])
                    for point in collider["points"]
                ]
                collider_x = (min(point[0] for point in collider_points) + max(point[0] for point in collider_points)) / 2
                collider_y = (min(point[1] for point in collider_points) + max(point[1] for point in collider_points)) / 2
                collider_radius_x = (max(point[0] for point in collider_points) - min(point[0] for point in collider_points)) / 2
                collider_radius_y = (max(point[1] for point in collider_points) - min(point[1] for point in collider_points)) / 2
            else:
                collider_x = FRAME_SIZE[0] / 2 + collider.get("offsetX", 0) * FRAME_SIZE[0]
                collider_y = FRAME_SIZE[1] / 2 + collider.get("offsetY", 0) * FRAME_SIZE[1]
                collider_radius_x = collider["radiusX"] * FRAME_SIZE[0]
                collider_radius_y = collider["radiusY"] * FRAME_SIZE[1]
            subject = metric["subjectBox"]
            subject_x = (subject[0] + subject[2]) / 2
            subject_y = (subject[1] + subject[3]) / 2
            collider_center_errors.append(((collider_x - subject_x) ** 2 + (collider_y - subject_y) ** 2) ** .5)
            subject_half_width = max(1, (subject[2] - subject[0]) / 2)
            subject_half_height = max(1, (subject[3] - subject[1]) / 2)
            collider_coverages_x.append(collider_radius_x / subject_half_width)
            collider_coverages_y.append(collider_radius_y / subject_half_height)
        state_report = {
            "frames": len(images), "uniqueFrames": unique,
            "meanMotion": round(mean_motion, 4), "minimumMotion": MIN_MOTION[state],
            "maxCenterXError": round(max_center_x_error, 2),
            "centerXJitter": round(center_jitter, 2),
            "centerYRange": round(max(centers_y) - min(centers_y), 2),
            "referenceXRange": round(max(reference_x) - min(reference_x), 2),
            "referenceYRange": round(max(reference_y) - min(reference_y), 2),
            "subjectWidthRange": [min(subject_widths), max(subject_widths)],
            "subjectHeightRange": [min(subject_heights), max(subject_heights)],
            "subjectOccupancyRange": [round(min(subject_occupancy), 3), round(max(subject_occupancy), 3)],
            "maxColliderCenterError": round(max(collider_center_errors), 2),
            "colliderCoverageX": [round(min(collider_coverages_x), 3), round(max(collider_coverages_x), 3)],
            "colliderCoverageY": [round(min(collider_coverages_y), 3), round(max(collider_coverages_y), 3)],
            "minimumMargin": min(margins),
        }
        if state in {"move-right", "move-left"}:
            pairs = list(zip(images, images[1:] + images[:1]))
            upper_scores = [regional_motion(first, second, (0, 0, FRAME_SIZE[0], 126)) for first, second in pairs]
            lower_scores = [regional_motion(first, second, (0, 126, FRAME_SIZE[0], FRAME_SIZE[1])) for first, second in pairs]
            opposite_scores = [
                regional_motion(images[index], images[(index + 2) % len(images)], (0, 126, FRAME_SIZE[0], FRAME_SIZE[1]))
                for index in range(len(images))
            ] if len(images) >= 4 else [0]
            upper_motion = sum(upper_scores) / len(upper_scores)
            lower_motion = sum(lower_scores) / len(lower_scores)
            opposite_motion = sum(opposite_scores) / len(opposite_scores)
            state_report.update({
                "upperBodyMotion": round(upper_motion, 4),
                "lowerBodyMotion": round(lower_motion, 4),
                "oppositeContactMotion": round(opposite_motion, 4),
            })
            if len(images) < 4:
                report["errors"].append(f"{state}: walk cycle needs at least four frames for alternating contacts")
            if lower_motion < upper_motion * 1.08:
                report["errors"].append(f"{state}: walk motion is dominated by body sway instead of the feet")
            if opposite_motion < .025:
                report["errors"].append(f"{state}: opposite foot-contact poses are not visibly distinct")
        report["states"][state] = state_report
        if unique < 2:
            report["errors"].append(f"{state}: animation contains no distinct frames")
        if mean_motion < MIN_MOTION[state]:
            report["errors"].append(
                f"{state}: motion {mean_motion:.4f} is below {MIN_MOTION[state]:.4f}"
            )
        if min(margins) < 2:
            report["errors"].append(f"{state}: visible pixels touch the frame edge")
        if max(subject_occupancy) < .65:
            report["warnings"].append(f"{state}: subject occupies less than 65% of the frame")
        if max_center_x_error > 18:
            report["errors"].append(f"{state}: character is more than 18 px off horizontal center")
        elif max_center_x_error > 12:
            report["warnings"].append(f"{state}: character is more than 12 px off horizontal center")
        if center_jitter > 18:
            report["warnings"].append(f"{state}: horizontal center shifts {center_jitter:.1f} px")
        if max(collider_center_errors) > 6:
            report["errors"].append(
                f"{state}: collider center misses the subject center by {max(collider_center_errors):.1f} px"
            )
        if min(collider_coverages_x + collider_coverages_y) < .62 or max(collider_coverages_x + collider_coverages_y) > 1.08:
            report["errors"].append(f"{state}: collider coverage is outside 0.62-1.08 of the subject")
        if state in {"idle", "move-right", "move-left", "dizzy", "sleep", "interact"}:
            if max(reference_x) - min(reference_x) > 12:
                report["errors"].append(f"{state}: subject reference X shifts more than 12 px")
            if max(reference_y) - min(reference_y) > 12:
                report["errors"].append(f"{state}: foot/reference baseline shifts more than 12 px")
        if result["manifest"]["states"][state]["animation"]["playback"] == "loop":
            internal = scores[:-1] or scores
            if scores[-1] > max(0.03, sum(internal) / len(internal) * 2.5):
                report["warnings"].append(f"{state}: loop seam is much stronger than internal motion")
    xs = [item[1] for item in first_references]
    ys = [item[2] for item in first_references]
    report["referencePoint"] = {
        "target": [FRAME_SIZE[0] / 2, 198],
        "stateStartXRange": round(max(xs) - min(xs), 2),
        "stateStartYRange": round(max(ys) - min(ys), 2),
        "states": {state: [round(x, 2), round(y, 2)] for state, x, y in first_references},
    }
    if max(xs) - min(xs) > 8:
        report["errors"].append("state starts do not share one horizontal subject reference point")
    if max(ys) - min(ys) > 12:
        report["errors"].append("state starts do not share one foot/reference baseline")
    occupancy_values = [item[1] for item in grounded_start_occupancy]
    report["referencePoint"]["groundedStateStartOccupancyRange"] = round(
        max(occupancy_values) - min(occupancy_values), 3
    )
    report["referencePoint"]["groundedStateStartOccupancy"] = {
        state: round(value, 3) for state, value in grounded_start_occupancy
    }
    if max(occupancy_values) - min(occupancy_values) > .16:
        report["errors"].append("grounded state starts change apparent character size by more than 16%")
    return report, loaded


def preview(animations, path, fps=12, duration_seconds=2):
    width, height = FRAME_SIZE
    labels = 18
    frames = []
    for tick in range(fps * duration_seconds):
        sheet = Image.new("RGB", (width * 3, (height + labels) * 3), (244, 238, 229))
        draw = ImageDraw.Draw(sheet)
        time = tick / fps
        for index, state in enumerate(STATE_ORDER):
            state_frames = animations[state]["frames"]
            state_fps = animations[state]["fps"]
            frame_index = int(time * state_fps) % len(state_frames)
            frame = state_frames[frame_index]
            x, y = (index % 3) * width, (index // 3) * (height + labels)
            tile = Image.new("RGBA", FRAME_SIZE, (244, 238, 229, 255))
            tile.alpha_composite(frame)
            sheet.paste(tile.convert("RGB"), (x, y))
            metric = animations[state]["metrics"][frame_index]
            collider = animations[state]["colliders"][frame_index]
            if collider["type"] == "polygon":
                points = [
                    (x + FRAME_SIZE[0] / 2 + point["x"] * FRAME_SIZE[0],
                     y + FRAME_SIZE[1] / 2 + point["y"] * FRAME_SIZE[1])
                    for point in collider["points"]
                ]
                draw.polygon(points, outline=(0, 190, 210), width=2)
            else:
                center_x = x + FRAME_SIZE[0] / 2 + collider.get("offsetX", 0) * FRAME_SIZE[0]
                center_y = y + FRAME_SIZE[1] / 2 + collider.get("offsetY", 0) * FRAME_SIZE[1]
                radius_x = collider["radiusX"] * FRAME_SIZE[0]
                radius_y = collider["radiusY"] * FRAME_SIZE[1]
                draw.ellipse(
                    (center_x - radius_x, center_y - radius_y, center_x + radius_x, center_y + radius_y),
                    outline=(0, 190, 210), width=2,
                )
            reference_x = x + metric["referenceX"]
            reference_y = y + metric["referenceY"]
            draw.line((reference_x - 5, reference_y, reference_x + 5, reference_y), fill=(255, 70, 80), width=2)
            draw.line((reference_x, reference_y - 5, reference_x, reference_y + 5), fill=(255, 70, 80), width=2)
            draw.text((x + 4, y + height + 2), state, fill=(45, 38, 34))
        frames.append(sheet)
    path.parent.mkdir(parents=True, exist_ok=True)
    frames[0].save(
        path, format="WEBP", save_all=True, append_images=frames[1:],
        duration=round(1000 / fps), loop=0, quality=88, method=4,
    )


def main():
    parser = argparse.ArgumentParser(description="Quality-check pethop animation motion, centering, clipping, and loops.")
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--preview", type=Path)
    parser.add_argument("--strict", action="store_true", help="treat warnings as failures")
    args = parser.parse_args()
    try:
        report, animations = analyze(args.manifest.resolve())
        if args.report:
            args.report.parent.mkdir(parents=True, exist_ok=True)
            args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if args.preview:
            preview(animations, args.preview.resolve())
        for issue in report["warnings"]:
            print(f"WARNING {issue}")
        for issue in report["errors"]:
            print(f"ERROR {issue}")
        if report["errors"] or (args.strict and report["warnings"]):
            raise PackageError(
                f"quality check failed with {len(report['errors'])} error(s) and {len(report['warnings'])} warning(s)"
            )
        print(f"OK {report['id']}: animation quality passed")
    except (OSError, ValueError, PackageError) as error:
        parser.exit(1, f"ERROR {error}\n")


if __name__ == "__main__":
    main()
