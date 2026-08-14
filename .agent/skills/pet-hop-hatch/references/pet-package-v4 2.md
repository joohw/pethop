# pethop pet package v4

## Directory contract

- Include exactly one `*.pet.json` manifest plus referenced image frames.
- Set `formatVersion` to `4`.
- Use a lowercase kebab-case `id` and a non-empty `name` of at most 60 characters.
- Use only relative POSIX image paths. Permit PNG, JPEG, and WebP decoding; never execute image content.
- Keep each frame within repository image-size limits. Keep ZIP and extracted data at or below 10 MiB and at most 64 entries.

## State vocabulary

Use these nine first-class states in order:

`idle`, `move-right`, `move-left`, `move-up`, `move-down`, `hit`, `dizzy`, `sleep`, `interact`.

Each state has this shape:

```json
{
  "animation": {
    "frames": [
      {
        "image": "./states/idle/000.webp",
        "collider": {
          "type": "ellipse",
          "radiusX": 0.36,
          "radiusY": 0.42,
          "offsetX": 0,
          "offsetY": 0.04
        }
      }
    ],
    "fps": 6,
    "playback": "loop"
  },
  "transitions": "*"
}
```

Allow 1-64 frames per animation within the package-wide 64-entry limit, positive FPS, and `loop`, `once`, or `once-hold` playback. Require a collider on every frame. Animation QA requires at least two distinct frames per state even though the runtime accepts one.

## Collider contract

Use normalized coordinates relative to the current frame's 192x208 draw size.

- Ellipse: positive `radiusX` and `radiusY`, optional finite `offsetX` and `offsetY`.
- Polygon: 3-16 finite `{x,y}` points in convex winding order.

Fit colliders to the visible body, not transient particles. Recompute the collider after an image transform.

## Standard 63-frame profile

| State | Frames | FPS | Playback |
| --- | ---: | ---: | --- |
| idle | 6 | 6 | loop |
| move-right | 8 | 10 | loop |
| move-left | 8 | 10 | loop |
| move-up | 8 | 10 | loop |
| move-down | 8 | 10 | loop |
| hit | 5 | 14 | once-hold |
| dizzy | 8 | 8 | loop |
| sleep | 4 | 4 | loop |
| interact | 8 | 10 | once |

The hatcher accepts real drawn state-frame directories. Its 3x3 compatibility path derives readable anticipation, extreme, impact, and recovery motion while preserving one anchor and one identity.

## Visual QA

Inspect at 192x208 and actual desktop scale. Reject clipped alpha, chroma fringe, empty or inert frames, baseline jumps, size popping, wrong directions, identity drift, weak impacts, and bad loop seams. Run `qa_v4_pet.py` and inspect its animated preview.

## Runtime separation

The package owns decoded art, animation timing, and frame colliders. The runtime owns physics, state selection, scene transforms, networking, and desktop coordinates. Do not add scene resources, Canvas objects, scripts, or absolute pixels to the manifest.
