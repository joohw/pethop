# Game frame animation quality

## Design model

Treat each animation as timed key poses rather than evenly spaced decoration. Use this order when applicable:

1. **Anticipation**: a small move opposite the action.
2. **Extreme**: the clearest silhouette and largest readable change.
3. **Contact or impact**: squash, foot contact, hit, or landing.
4. **Recovery**: overshoot and settle back to the loop or hold.

Animation speed and frame progression are separate controls. pethop stores actual independent textures plus `fps`; the runtime selects `floor(elapsed * fps)`. Godot documents the same multiple-texture frame model and independent playback-speed control, while Unity documents keyframes as control points over time:

- https://docs.godotengine.org/en/stable/classes/class_animatedsprite2d.html
- https://docs.unity3d.com/6000.0/Documentation/Manual/animeditor-AnimationCurves.html
- https://learn.unity.com/pathway/game-development/unit/animation/tutorial/add-animation-to-your-game

## Recommended timing

| State | Frames | FPS | Motion requirement |
| --- | ---: | ---: | --- |
| idle | 4-8 | 4-8 | Breathing or weight shift; no frozen loop |
| walk (each direction) | 4-8 | 6-10 | Two opposite contacts and passing poses; feet alternate while the torso stays stable |
| run (each direction) | 4-8 | 10-16 | Stronger flight/contact extremes than walk, not merely faster playback |
| jump | 5-8 | 8-12 | Anticipation, tucked/stretched airborne silhouettes, descent, and landing recovery; the root stays fixed in the frame |
| hit | 4-6 | 12-18 | Fast recoil, strongest extreme, short recovery; non-looping |
| dizzy | 6-8 | 6-10 | Alternating lean or head orbit with a seamless loop |
| sleep | 3-6 | 2-5 | Slow breathing with a quiet loop seam |
| interact | 5-8 | 8-12 | Anticipation, clear gesture, return; normally non-looping |

Use holds by repeating an intentional drawing only when timing needs emphasis. Do not create a nominal animation by duplicating every frame.

## Logical grid, composition, and anchors

- Final output uses one declared `192x208` logical grid with transparency. The manifest anchor is normalized but resolves to pixel `(96,198)`.
- Either author every frame directly in that grid or normalize all source frames together with one global scale. Never fit each frame independently.
- Keep the visible silhouette at least 2 px from every edge; 8-12 px is safer for rotation.
- Keep ordinary poses within roughly 65%-82% of one grid dimension. A jump extreme may reach 88% when safe margins remain; idle or locomotion near 90% looks oversized in the standard 128 DIP desktop cell.
- Keep the visible horizontal center within 12 px of canvas center; 12-18 px needs review; beyond 18 px fails QA.
- Normalize all drawings in the whole package with one shared scale. Per-frame or per-state fitting destroys size continuity and makes state switches pop.
- Use a bottom-center pivot for walking, idle, sleep, squash, and jumping. Use alpha-center for hit spins or floating effects.
- Define the subject reference as the bottom-center of the largest connected character component. Match it to the declared grid anchor across state starts and keep it within 4 px throughout grounded loops.
- Derive the collider from that same connected component. Its center must follow the body, not detached stars, text, dust, or motion lines.
- The engine moves the entity in world space. Do not fake locomotion by letting the sprite drift across its 192x208 frame.
- The same rule applies to jump: gravity and vertical displacement come from the program Transform. Keep the frame-local root on `(96,198)` and express height only through limb, torso, ear, and tail posture.

For a side-view four-frame walk, use `left contact -> passing -> right contact -> passing`. The near and far feet must exchange front/back roles. Keep the head and torso nearly fixed; a cycle where upper-body motion equals or exceeds leg motion is body sway, not a walk.

A five-frame walk uses `near-leg contact -> narrow passing -> far-leg opposite contact -> narrow passing -> late recovery`. Frames 2 and 4 must keep the feet close beneath the torso; they do not perform the contact reversal. Frame 3 must visibly reverse foreground/background leg overlap and silhouette relative to frame 1. Frame 5 prepares the opening contact without duplicating it. Inspect every adjacent pair, including the loop seam: no transition may look frozen while the next transition absorbs most of the stride. QA records the five phase descriptions, lower-body motion per transition, and a max/min spacing ratio; visual review still owns near/far leg identity.

Do not alternate whole-frame rotations to fake weight transfer. Even small symmetric angles become a clock-like rocking loop at 6–10 FPS. Weight should travel through drawn hip compression, shoulder counter-motion, wing overlap, and a restrained head correction while the world-space root stays fixed.

## Quality-control interpretation

`qa_v5_pet.py` checks:

- decoded size, package structure, frame uniqueness, and transparent safe margins;
- mean adjacent-frame visual difference against state-specific thresholds;
- horizontal centering and center jitter;
- the declared grid and anchor, subject reference-to-anchor offset per frame, and stable jump roots across the full sequence;
- subject width, height, and frame occupancy so undersized art is visible in the report;
- apparent-size consistency from connected-subject area within each animation and across every state start, so a correct anchor cannot hide scale popping;
- collider bounds, center error, and width/height coverage against the connected subject in grid coordinates;
- for horizontal walks, four-frame minimum, lower-body dominance, visibly different opposite-contact poses, and balanced motion in both lower foot zones so a permanently planted foot fails;
- for horizontal walks, meaningful change between every adjacent pair and reasonably even lower-body phase spacing, so duplicated or bunched gait poses fail;
- loop seam strength compared with internal motion;
- an animated labeled preview plus a machine-readable JSON report.

The preview uses blue for the grid centerline, yellow for the declared anchor, green for the connected subject bounds, and red for the collider. An automatic pass does not replace visual review. Confirm that all four remain coherent at actual desktop size and that the character identity remains stable.

## Editing transforms

Use `edit_pet_frames.py` for small corrections only:

- `--translate-x/--translate-y`: nudge a pose or repair centering;
- `--rotate`: strengthen a lean or recoil;
- `--scale-x/--scale-y`: squash or stretch;
- `--pivot bottom-center`: keep feet planted;
- `--pivot alpha-center`: rotate around the visible pose;
- `--pivot canvas-center`: rare whole-cell adjustment.

Regenerate source art instead of stacking large transforms. As a practical limit, review any single edit exceeding 12 px translation, 12 degrees rotation, or 15% scale change.
