# pethop pet package v3

## Atlas contract

- Grid: 8 columns × 9 rows
- Cell: 192×208 pixels
- Full template: 1536×1872 pixels
- Background: transparent
- Cell origin: top-left
- Frame coordinates: `x = column * 192`, `y = row * 208`
- Default normalized anchor: `{ "x": 0.5, "y": 0.9 }`

| Row | Animation | Required | Default playback |
| ---: | --- | --- | --- |
| 0 | `idle` | yes | `loop` |
| 1 | `move-right` | yes | `loop` |
| 2 | `move-left` | no | `loop` |
| 3 | `move-up` | no | `loop` |
| 4 | `move-down` | no | `loop` |
| 5 | `hit` | no | `once-hold` |
| 6 | `dizzy` | no | `loop` |
| 7 | `sleep` | no | `loop` |
| 8 | `interact` | no | `once` |

Every concrete animation uses between 1 and 8 columns. A derived animation uses `source` and may use `flipX`; it does not declare `row`, `frames`, `fps`, or `playback`.

## Manifest

```json
{
  "formatVersion": 3,
  "id": "example-pet",
  "name": "Example Pet",
  "sprite": {
    "image": "./spritesheet.webp",
    "cellWidth": 192,
    "cellHeight": 208,
    "columns": 8,
    "anchor": { "x": 0.5, "y": 0.9 }
  },
  "animations": {
    "idle": {
      "row": 0,
      "frames": [0, 1, 2, 3, 4, 5],
      "fps": 4,
      "playback": "loop"
    },
    "move-right": {
      "row": 1,
      "frames": [0, 1, 2, 3, 4, 5, 6, 7],
      "fps": 10,
      "playback": "loop"
    },
    "move-left": {
      "source": "move-right",
      "flipX": true
    }
  }
}
```

Allowed playback values are `loop`, `once`, and `once-hold`. Frame arrays may repeat or reorder columns, but every value must be an integer from 0 through 7.

## Runtime fallback

Apply the first available animation:

| Requested | Fallback |
| --- | --- |
| `move-left` | flipped `move-right` |
| `move-up` | `move-right` |
| `move-down` | `move-right` |
| `hit` | direction-appropriate movement |
| `dizzy` | `hit`, then `idle` |
| `sleep` | `idle` |
| `interact` | `idle` |

The runtime owns directional transforms. A missing vertical animation may reuse movement with rotation/stretch selected from velocity.

## State separation

The package describes visuals, not physics. pethop maps physical states such as dragging, rising, falling, landing, wall cling, and slingshot aim to a first-class animation and a Transform. Scenes may choose an animation but may not introduce package assets or new first-class animation names.

Animation changes reset animation time. Physical-state changes that resolve to the same animation preserve animation time.

For positioning and display mapping, calculate bounds from the union of every referenced concrete frame. Do not derive the movable area or stable collider from only one frame.

## ZIP distribution contract

Use ZIP as the standard installable deliverable. Keep the unpacked manifest, atlas, source strips, and generation scripts outside the ZIP as development sources.

- Include exactly one `*.pet.json` manifest.
- Reference the atlas through a relative POSIX `sprite.image` path.
- Support only PNG, JPEG, or WebP atlases, with a maximum atlas size of 2 MiB.
- Limit the ZIP itself and its total uncompressed file data to 10 MiB.
- Limit the archive to 64 entries.
- Reject absolute paths, drive-prefixed paths, backslashes, duplicate entries, root traversal, encryption, and symbolic links.

The bundled packer emits a deterministic two-file archive containing `<pet-id>.pet.json` and `spritesheet.<ext>`. It normalizes `sprite.image` in the archived manifest without changing the development manifest.
