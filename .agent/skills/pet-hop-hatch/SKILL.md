---
name: pet-hop-hatch
description: Create, animate, edit, quality-check, package, and register pethop formatVersion 5 pets with explicit start/middle/end pose contracts, rejection of structurally wrong motion, per-action right-facing defaults, up to eight directional variants, a shared 192x208 grid, stable anchors, and collisionShapes/collisionTrack resources.
---

# pethop Hatch

Build readable frame animation around gameplay semantics. Keep source art, deterministic edits, QA, packaging, and app registration as separate repeatable stages.

## Model actions correctly

Use `idle`, `walk`, optional `run`, `jump`, and reactions as first-level actions. Every manifest action stores artwork under `directions`, must provide `right`, and may provide up to eight explicit variants. Legacy v3/v4 `move-*` names are converted once when an asset loads.

Read [references/action-pose-contracts.md](references/action-pose-contracts.md) and [references/animation-quality.md](references/animation-quality.md) before drawing. Read [references/pet-package-v5.md](references/pet-package-v5.md) before packaging. Follow [references/asset-sourcing.md](references/asset-sourcing.md) for outside references.

## Workflow

1. Approve one identity master. Preserve silhouette, palette, face, scale, facing, and the bottom-center reference point.
2. Write a pose plan before drawing. For every action, state what the first frame establishes, what the middle frames prove, and how the final frame exits or closes the loop. Reject a sequence whose middle frames show an unrelated action, whose endpoints cannot transition cleanly, or whose locomotion lacks opposite contacts. Use the action contracts reference as the acceptance checklist.
3. Draw genuine keyframes on a shared transparent `192x208` logical grid. Put the root reference at `(96, 198)` in every grounded frame. Source images may have other dimensions only when hatch normalization is enabled. For the default two-direction mirrored package:

   ```text
   source-frames/
     idle/ jump/ walk-right/
     run-right/                 # optional speed tier
     hit/ dizzy/ sleep/ interact/  # optional actions
   ```

   Use at least four frames for every walk/run cycle and show `left contact -> passing -> right contact -> passing`. For exactly five frames, use `near-leg contact -> narrow passing -> far-leg opposite contact -> narrow passing -> late recovery toward near-leg contact`. Frames 2 and 4 are transitions: keep both feet near the torso and do not reverse the visible near/far leg order early. Frame 3 is the only midpoint contact reversal; prove it through limb overlap, shading, and a silhouette opposite frame 1. Frame 5 approaches frame 1 without duplicating it. Both foot zones must visibly animate, and adjacent gait changes must be reasonably even; a cycle where one foot remains planted, two neighboring poses look frozen, or one transition absorbs most of the stride is invalid. For 4-way, add `walk-up`, `walk-down` and matching run folders. For 8-way, also add `*-up-right` and `*-down-right`. With `derive: mirror-x`, do not duplicate left folders. Never rotate a whole character to derive up/down or diagonals.
   Split generated sprite sheets with `scripts/split_frame_sheet.py`. When an image tool bakes a gray checkerboard instead of true alpha, use `--flood-neutral-background`; it clears only the light neutral area connected to cell edges and preserves enclosed whites such as eyes. After chroma removal, `--alpha-cutoff` can discard faint color-key haze. For compressed solid-color backgrounds, increase `--chroma-distance` and `--chroma-feather` while visually verifying that character colors remain intact. Use `--prune-thin-artifacts` for unsupported one-pixel branches that remain attached to an otherwise valid silhouette; always inspect toes, hair, and feather tips afterward. Use `--clip-rect LEFT TOP RIGHT BOTTOM` only to clear known sheet-edge artifacts; it never repositions the pose.
   Generated sheets often approximate rather than obey equal cells. If a fixed split cuts ears, feet, or tails into a neighboring frame, remove the whole-sheet background first and rerun with `--detect-subjects`; it extracts the declared number of connected poses and sorts them row-major before shared normalization. Never ship a fixed-grid crop merely because its largest body component passes QA.
4. Hatch the v5 package. `--normalize-grid auto` preserves already gridded `192x208` input and globally scales/repositions differently sized source images into one grid. Use `always` to realign all source frames or `never` to reject non-grid input. Hatch writes image-only visual frames, reusable top-level `collisionShapes`, and a time-based `collisionTrack` for every explicit animation:

   ```sh
   python scripts/hatch_v5_pet.py --frames-dir /absolute/source-frames \
     --directions 2 --derive mirror-x --id example-pet --name "Example Pet" \
     --normalize-grid auto --output-dir /absolute/example-pet
   ```

5. Make deterministic corrections. Omit `--in-place` for a dry run. The editor preserves the canvas, registers a reusable shape, and updates the edited frame boundary in `collisionTrack`:

   ```sh
   python scripts/edit_pet_frames.py /absolute/example-pet/example-pet.pet.json \
     --animation walk-right --frames 1,3-4 --rotate 3 \
     --translate-x 2 --translate-y -2 --scale-x 1.03 \
     --pivot bottom-center --in-place
   ```

6. Validate structure, then run visual QA and inspect the animated preview:

   ```sh
   python scripts/validate_v5_pet.py /absolute/example-pet/example-pet.pet.json
   python scripts/qa_v5_pet.py /absolute/example-pet/example-pet.pet.json \
     --report /absolute/qa/report.json --preview /absolute/qa/animation.webp
   ```

   The report labels every frame `start`, `middle`, or `end` and embeds the corresponding pose guidance. The preview overlays the grid center in blue, declared anchor in yellow, connected subject bounds in green, and the active collision shape in red. Inspect all four together. Fix errors rather than weakening thresholds. Use `--strict` only when warnings are intentionally resolved.
7. Export a deterministic package and validate the archive:

   ```sh
   python scripts/pet-package-zip.py pack /absolute/example-pet/example-pet.pet.json \
     --output /absolute/example-pet.pethop
   python scripts/pet-package-zip.py validate /absolute/example-pet.pethop
   ```

8. For a built-in pet, place only the manifest and referenced frames under `assets/pets/<pet-id>/`; update its stable bundle hash and README, increment the app patch version once, run `npm run check`, `npm test`, and `npm run test:network`, then restart Electron and inspect real transitions.

Keep source art, prompts, reference packs, license evidence, QA reports, and previews outside the shipped `.pethop` package.

## Quality gate

- `idle`, `walk`, and `jump` are required. `run`, `hit`, `dizzy`, `sleep`, and `interact` are optional; every provided action requires `directions.right`.
- Every explicit animation needs start, middle, and end coverage with at least three genuinely distinct frames; walk/run need at least four.
- Every manifest declares `grid.width`, `grid.height`, and normalized `grid.anchor`; new v5 packages use `192x208` and the shared `(96,198)` root.
- Grounded `idle`, `walk`, and `run` frames—not only their starts—keep the connected subject reference on the declared grid anchor. Frame/state switches must not pop.
- Keep one character scale across the whole package. QA compares connected-subject area within each animation and every state start against `idle`; do not resize frames independently to fill their cells.
- Keep ordinary poses within roughly `65%–82%` of one grid dimension; a jump extreme may reach `88%` when it still preserves safe margins. A package whose ordinary actions fill nearly 90% of the cell will look oversized at the standard 128 DIP desktop cell even when every frame is mutually consistent.
- Jump frames keep the same bottom-center root on the declared anchor. Show anticipation, tucked or stretched airborne silhouettes, and landing through redrawn anatomy only; world-space vertical motion belongs to the program Transform, never to frame-local sprite translation.
- Visual frames contain only `{ image }`. Every animation owns a `collisionTrack` that starts at time zero and selects a reusable top-level `collisionShapes` resource or explicitly disables collision. Validate the active shape against the subject in the same logical grid; detached effects never drive it.
- Treat pose semantics as a release gate: start frames establish continuity, middle frames prove the named action, and end frames either recover toward the next state or close a readable loop. Automatic QA is evidence, not permission to ignore a visually wrong action.
- Walk/run must alternate left/right foot contact. Lower-body motion must dominate upper-body sway.
- In a five-frame side walk, frames 1 and 3 are the two contact extremes; frames 2 and 4 are narrow passing poses, and frame 5 is a partial recovery. Reject frame 3 when its visible foreground-leg silhouette matches frame 1, even if pixel-difference metrics pass.
- Do not add alternating whole-sprite rotation to simulate weight transfer in walk/run loops. At playback speed it reads as a mechanical pendulum; draw shoulder, pelvis, wing, and head compensation inside each pose instead.
- Walk/run QA compares motion in the lower-left and lower-right foot zones; both must contribute materially to the cycle.
- Keep the subject centered, unclipped, and large enough to occupy at least 65% of one frame dimension unless the design intentionally needs more negative space.
- Use independently drawn silhouette changes. Translation, rotation, squash, and mirroring are editing tools, not substitutes for final frame animation.
- Emit only `formatVersion: 5`. Never include scripts, absolute paths, physics state, Canvas objects, or network payloads.
