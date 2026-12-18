# pethop pet package v5

Runtime actions are `idle`, `walk`, optional `run`, `jump`, and reactions. Every action stores directional artwork under `directions` and must provide `right`. `idle`, `walk`, and `jump` are required.

```json
{
  "formatVersion": 5,
  "id": "example-pet",
  "name": "Example Pet",
  "grid": { "width": 192, "height": 208, "anchor": { "x": 0.5, "y": 0.951923 } },
  "collisionShapes": {
    "body": { "type": "ellipse", "radiusX": 0.38, "radiusY": 0.4, "offsetX": 0, "offsetY": 0.06 }
  },
  "actions": {
    "idle": { "directions": { "right": {
      "frames": [{ "image": "./actions/idle/000.webp" }],
      "collisionTrack": [{ "time": 0, "shape": "body" }],
      "fps": 6,
      "playback": "loop"
    } } },
    "walk": { "directions": { "right": {
      "frames": [{ "image": "./actions/walk-right/000.webp" }],
      "collisionTrack": [{ "time": 0, "shape": "body" }],
      "fps": 8,
      "playback": "loop"
    } } },
    "jump": { "directions": { "right": {
      "frames": [{ "image": "./actions/jump/000.webp" }],
      "collisionTrack": [{ "time": 0, "enabled": false }],
      "fps": 10,
      "playback": "once-hold"
    } } }
  }
}
```

Visual frames contain only `{ image }`. `collisionShapes` contains 1-128 reusable ellipse or strictly convex polygon resources. Every explicit animation has 1-64 strictly increasing `collisionTrack` keys, begins at time zero, and either references a declared shape or uses `{ "enabled": false }`.

Each action can explicitly provide up to eight directions: `right`, `left`, `up`, `down`, `up-right`, `up-left`, `down-right`, and `down-left`. Exact artwork wins. Missing left-side directions mirror their right-side counterpart when present, otherwise they mirror `right`. Other missing directions reuse `right` without rotation. Artwork and active shapes mirror together. Missing `run` falls back to same-direction `walk` at runtime.

The shared grid is `192x208` and the Hatch anchor resolves to `(96,198)`. Images are transparent PNG/JPEG/WebP frames on that grid, FPS is in `(0,30]`, and playback is `loop`, `once`, or `once-hold`. A frame is at time `frameIndex / fps`; the active collision key is the last key at or before that time.
