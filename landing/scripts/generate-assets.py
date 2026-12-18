"""Build the static landing assets from the desktop build's own pet packages.

Usage:
    python scripts/generate-assets.py

The sprite sheets contain the real animation frames shipped in ``assets/pets``
so the website never illustrates a pet that is not actually in the app. Run the
script again after a built-in pet's frames or the app icon change.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

LANDING = Path(__file__).resolve().parent.parent
REPO = LANDING.parent
PUBLIC = LANDING / "public"
LIB = LANDING / "lib"

PET_ACTIONS = {
    "orange-owl": {
        "manifest": "assets/pets/default/default.pet.json",
        "source": REPO / "assets/pets/default/actions",
        "actions": {
            "idle": ("idle", "idle"),
            "walk": ("walk-right", "walk"),
            "interact": ("interact", "interact"),
            "sleep": ("sleep", "sleep"),
        },
    },
    "sparkle-mouse": {
        "manifest": "assets/pets/sparkle-mouse/sparkle-mouse.pet.json",
        "source": REPO / "assets/pets/sparkle-mouse/actions",
        "actions": {
            "idle": ("idle", "idle"),
            "walk": ("walk-right", "walk"),
            "run": ("run-right", "run"),
            "interact": ("interact", "interact"),
        },
    },
    "delivery-penguin": {
        "manifest": "assets/pets/delivery-penguin/delivery-penguin.pet.json",
        "source": REPO / "assets/pets/delivery-penguin/states",
        "actions": {
            "idle": ("idle", "idle"),
            "walk": ("move-right", "move-right"),
            "interact": ("interact", "interact"),
            "sleep": ("sleep", "sleep"),
        },
    },
}


def load_frames(folder: Path) -> list[Image.Image]:
    paths = sorted(folder.glob("*.webp"))
    if not paths:
        raise FileNotFoundError(f"No animation frames found in {folder}")
    frames = [Image.open(path).convert("RGBA") for path in paths]
    sizes = {frame.size for frame in frames}
    if len(sizes) != 1:
        raise ValueError(f"Animation frames in {folder} have different sizes: {sizes}")
    return frames


def build_sprite_sheets() -> None:
    manifest: dict[str, dict[str, object]] = {}
    for pet, spec in PET_ACTIONS.items():
        target = PUBLIC / "pets" / pet
        target.mkdir(parents=True, exist_ok=True)
        manifest_path = spec["manifest"]
        source = json.loads((REPO / manifest_path).read_text(encoding="utf-8"))
        actions: dict[str, object] = {}
        for output_name, (folder, source_name) in spec["actions"].items():
            frames = load_frames(spec["source"] / folder)
            width, height = frames[0].size
            sheet = Image.new("RGBA", (width * len(frames), height), (0, 0, 0, 0))
            for index, frame in enumerate(frames):
                sheet.paste(frame, (index * width, 0), frame)
            out = target / f"{output_name}.webp"
            sheet.save(out, "WEBP", quality=92, method=6, alpha_quality=100)
            print(f"{out.relative_to(LANDING)} -> {sheet.size[0]}x{sheet.size[1]} ({len(frames)} frames)")

            if "actions" in source:
                animation = source["actions"][source_name]["directions"]["right"]
            else:
                animation = source["states"][source_name]["animation"]
            if len(animation["frames"]) != len(frames):
                raise ValueError(f"Manifest and frames disagree for {pet}/{source_name}")
            actions[output_name] = {
                "sourceAction": source_name,
                "frames": len(frames),
                "fps": animation["fps"],
                "playback": animation["playback"],
                "frameWidth": width,
                "frameHeight": height,
            }

        manifest[pet] = {
            "name": source["name"],
            "manifest": manifest_path,
            "actions": actions,
        }

    LIB.mkdir(parents=True, exist_ok=True)
    target = LIB / "pet-animations.json"
    target.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{target.relative_to(LANDING)} -> {len(manifest)} pets")


def build_cursor_icons() -> None:
    target = PUBLIC / "cursors"
    target.mkdir(parents=True, exist_ok=True)
    for name in ("pet-grab.png", "pet-slingshot.png", "pet-punch.png", "pet-heart.png"):
        source = REPO / "assets/cursors" / name
        destination = target / name
        shutil.copyfile(source, destination)
        print(f"{destination.relative_to(LANDING)} -> copied from assets/cursors")


def save_icon(source: Image.Image, size: int, path: Path) -> None:
    resized = source.resize((size, size), Image.Resampling.LANCZOS)
    resized.save(path, "PNG", optimize=True)
    print(f"{path.relative_to(LANDING)} -> {size}x{size}")


def build_icons() -> None:
    PUBLIC.mkdir(parents=True, exist_ok=True)
    source = Image.open(REPO / "assets/app-icon.png").convert("RGBA")

    save_icon(source, 512, PUBLIC / "app-icon.png")
    save_icon(source, 192, PUBLIC / "icon-192.png")
    save_icon(source, 180, PUBLIC / "apple-touch-icon.png")
    save_icon(source, 32, PUBLIC / "favicon-32.png")

    ico_sizes = [16, 32, 48]
    source.save(
        PUBLIC / "favicon.ico",
        format="ICO",
        sizes=[(size, size) for size in ico_sizes],
    )
    print(f"public/favicon.ico -> {', '.join(f'{size}x{size}' for size in ico_sizes)}")


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def build_og_image() -> None:
    fonts = Path("C:/Windows/Fonts")
    regular = str(fonts / "msyh.ttc")
    bold = str(fonts / "msyhbd.ttc")
    latin_bold = str(fonts / "segoeuib.ttf")
    latin = str(fonts / "segoeui.ttf")

    width, height = 1200, 630
    canvas = Image.new("RGB", (width, height), "#fbf7ec")
    draw = ImageDraw.Draw(canvas)

    # Warm, high-contrast backdrop that still matches the page's paper palette.
    draw.ellipse((710, -120, 1370, 540), fill="#f6d7c1")
    draw.ellipse((840, 250, 1250, 660), fill="#f2b79b")
    draw.rounded_rectangle((56, 44, 1144, 586), radius=44, outline="#1e2a22", width=2)
    draw.ellipse((70, 382, 314, 626), fill="#dcebdd")
    draw.ellipse((980, 64, 1092, 176), fill="#f4e3a6")

    icon = Image.open(PUBLIC / "app-icon.png").convert("RGBA").resize((72, 72), Image.Resampling.LANCZOS)
    canvas.paste(icon, (88, 78), icon)

    draw.text((178, 82), "pethop", font=font(latin_bold, 46), fill="#1e2a22")
    draw.text((1112, 98), "pet-hop.online", font=font(latin, 24), fill="#4f5e54", anchor="ra")

    draw.text((88, 204), "把桌面，借给一只", font=font(bold, 68), fill="#1e2a22")
    draw.text((88, 300), "会串门的小家伙。", font=font(bold, 68), fill="#d95f42")
    draw.text((92, 416), "可以联机的桌面宠物", font=font(bold, 29), fill="#26362c")
    draw.text(
        (92, 468),
        "拖拽 · 弹弓 · 捶打 · 爱心 · 朋友串门",
        font=font(regular, 23),
        fill="#5f6d63",
    )
    draw.text((92, 524), "Windows / macOS", font=font(latin, 21), fill="#7a867c")

    def frame(pet: str, action: str, index: int = 0) -> Image.Image:
        sheet = Image.open(PUBLIC / "pets" / pet / f"{action}.webp").convert("RGBA")
        frame_width = sheet.height * 192 // 208
        return sheet.crop((index * frame_width, 0, (index + 1) * frame_width, sheet.height))

    def place(pet_image: Image.Image, scale: float, x: int, y: int) -> None:
        size = (round(pet_image.width * scale), round(pet_image.height * scale))
        resized = pet_image.resize(size, Image.Resampling.LANCZOS)
        draw.ellipse(
            (x + size[0] * 0.18, y + size[1] * 0.84, x + size[0] * 0.82, y + size[1] * 0.98),
            fill=(30, 42, 34, 40),
        )
        canvas.paste(resized, (x, y), resized)

    place(frame("delivery-penguin", "idle"), 1.08, 700, 344)
    place(frame("sparkle-mouse", "run"), 1.0, 978, 356)
    place(frame("orange-owl", "idle"), 1.72, 792, 116)

    canvas.save(PUBLIC / "og.png", "PNG", optimize=True)
    print("public/og.png -> 1200x630")


def main() -> None:
    build_sprite_sheets()
    build_cursor_icons()
    build_icons()
    build_og_image()


if __name__ == "__main__":
    main()
