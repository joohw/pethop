# pethop pet package v5

Runtime actions are `idle`, `walk`, optional `run`, `jump`, and reactions. Every action stores directional artwork under `directions` and must provide `right`. `idle`, `walk`, and `jump` are required.

```json
{
  "formatVersion": 5,
  "id": "example-pet",
  "name": "Example Pet",
  "grid": { "width": 192, "height": 208, "anchor": { "x": 0.5, "y": 0.951923 } },
  "actions": {
    "idle": { "directions": { "right": { "frames": [], "fps": 6, "playback": "loop" } } },
    "walk": { "directions": { "right": { "frames": [], "fps": 8, "playback": "loop" } } },
    "jump": { "directions": { "right": { "frames": [], "fps": 10, "playback": "once-hold" } } }
  }
}
```

Each action can explicitly provide up to eight directions: `right`, `left`, `up`, `down`, `up-right`, `up-left`, `down-right`, and `down-left`. Exact artwork wins. Missing left-side directions mirror their right-side counterpart when present, otherwise they mirror `right`. Other missing directions reuse `right` without rotation. Pixel data and colliders are mirrored together. Missing `run` falls back to same-direction `walk`.

The shared grid is `192x208` and its anchor resolves to `(96,198)`. Each explicit animation contains 1–64 transparent PNG/JPEG/WebP frames on that grid, with FPS in `(0,30]`, playback `loop`, `once`, or `once-hold`, and a per-frame ellipse or convex polygon collider.
