---
name: pet-hop-hatch
description: Create, convert, inspect, package, and validate pethop formatVersion 3 animated pet ZIPs and their 8x9 sprite atlases. Use when building a pethop pet, preparing a frame grid, authoring a .pet.json manifest, mapping animation rows, exporting a ready-to-import ZIP, checking package limits, or adapting Codex-style 192x208 sprite cells to pethop.
---

# pethop Hatch

Create pethop pets from approved character art or an existing compatible sprite atlas. Keep the package format deterministic; use image generation only when the user asks to create or redraw animation art.

## Workflow

1. Read [references/pet-package-v3.md](references/pet-package-v3.md).
2. Start from `assets/pethop-frame-grid.svg` or regenerate it:

   ```sh
   node scripts/generate-frame-grid.js --output /absolute/path/to/pethop-frame-grid.svg
   ```

3. Fill cells without changing the `192x208` cell size, eight-column order, row meanings, character scale, or ground anchor.
4. Export one transparent PNG or WebP atlas. Do not leave labels, guides, shadows, scenery, or checkerboards in the exported atlas.
5. Create `<pet-id>.pet.json` using `assets/example.pet.json` as the starting point.
6. Validate the development manifest and atlas:

   ```sh
   node scripts/validate-pet-package.js /absolute/path/to/<pet-id>.pet.json
   ```

7. Visually inspect every loop at rendered pet size. Reject clipping, baseline jumps, size popping, identity drift, wrong movement direction, inert loops, and accidental transparent holes.
8. Export the deterministic installation ZIP:

   ```sh
   python scripts/pet-package-zip.py pack /absolute/path/to/<pet-id>.pet.json \
     --output /absolute/path/to/<pet-id>-pethop-v3.zip
   ```

9. Validate the exported ZIP, then hand off the ZIP as the standard deliverable:

   ```sh
   python scripts/pet-package-zip.py validate /absolute/path/to/<pet-id>-pethop-v3.zip
   ```

Keep the manifest, atlas, strips, and generation scripts as development sources. Put only the normalized manifest and referenced atlas in the generated ZIP; do not ship source art or executable scripts in a pet package.

## Fixed animation vocabulary

Use only these first-class animations, in this fixed row order:

`idle`, `move-right`, `move-left`, `move-up`, `move-down`, `hit`, `dizzy`, `sleep`, `interact`.

Require `idle` and `move-right`. Other animations may use `source` and `flipX`, or fall back at runtime according to the reference. Do not add scene-specific animations. Scenes select a first-class animation and apply Transform values.

## Art rules

- Preserve one character identity, scale, palette, silhouette, and anchor across every frame.
- Keep locomotion cycles visibly alternating and seamless.
- Use `move-right` as the canonical locomotion cycle.
- Derive `move-left` with `source` plus `flipX` only for genuinely symmetric characters; otherwise draw it independently.
- Draw `move-up` and `move-down` when vertical motion must read distinctly. If omitted, pethop uses the documented directional fallback.
- Keep `hit` and `interact` transient. Keep `idle`, movement, `dizzy`, and `sleep` loopable.
- Express aim, wall cling, flight, landing, and scene actions through a base animation plus Transform. Do not allocate atlas rows for them.

## Package boundaries

- Treat `formatVersion: 3` as a breaking pethop format. Do not emit legacy `pet.image`, `pet.poses`, or `version: 1|2`.
- Keep physics and state transitions out of the package manifest.
- Keep scripts and absolute desktop coordinates out of pet packages.
- Never infer runtime state transitions from animation completion.
- Treat the ZIP as the installable distribution artifact and the manifest plus atlas as editable source artifacts.
- Enforce one `.pet.json`, relative POSIX paths, a 2 MiB atlas limit, a 10 MiB archive and extracted-size limit, and at most 64 ZIP entries.
