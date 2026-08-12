# pethop action pose contracts

Use these contracts before generating art and again during visual QA. A valid animation is a short state transition with readable start, middle, and end roles—not a collection of unrelated poses.

## Frame roles

- **Start** establishes the incoming state, facing, scale, ground contact, and action anticipation. It must not look like the previous action already finished.
- **Middle** proves the named action through one or more unmistakable extremes. Translation, rotation, or squash alone does not count as a new pose.
- **End** either returns toward a compatible base pose for a one-shot or creates a clean lead-in to frame zero for a loop. Do not duplicate frame zero merely to hide a bad seam.

Every action needs at least three genuinely distinct frames. Walk and run need at least four because they must show two opposite contacts and passing/flight poses.

## Per-action contract

| Action | Start frame | Middle frames | End frame | Reject when |
| --- | --- | --- | --- | --- |
| `idle` | Grounded neutral pose on the declared anchor | Breathing, blink, or restrained weight-shift extreme | Settles toward the opening pose and closes a quiet loop | The character walks in place, slides, changes scale, or the loop snaps |
| `walk` | First clear near-leg foot contact | Passing pose, opposite far-leg contact, then another passing phase; in five frames the contact reversal belongs specifically to frame 3 while frames 2 and 4 remain narrow transitions | Leads naturally back to the first contact; frame 5 may be a partial late recovery | Frame 3 preserves frame 1's foreground-leg silhouette, frames 2 or 4 become contact/kick extremes, one foot stays planted, adjacent poses repeat, phase spacing is strongly uneven, torso sway dominates the feet, or the sprite drifts across the grid |
| `run` | Strong contact/compression | Flight or passing extreme plus opposite contact | Recovery/flight pose that returns to the first contact | It is only walk art at a higher FPS, has no flight/contact contrast, or rocks as one rigid sprite |
| `jump` | Anticipation/takeoff silhouette aligned with walk and the shared root | Tucked, stretched, apex, or descent silhouettes while the frame-local root stays on the same anchor | Landing/recovery silhouette aligned with walk and the shared root | Any frame translates the whole character inside the canvas, the middle lacks a distinct airborne silhouette, or scale/root changes |
| `hit` | Readable impact onset from a compatible base pose | Strongest recoil, compression, or directional knockback silhouette | Stable held recoil for `once-hold`, or a readable recovery | The middle is merely translated idle, impact direction reverses without cause, or the end becomes an unrelated action |
| `dizzy` | First lean/orbit phase with balance visibly compromised | Opposite lean, head orbit, or alternating recovery extreme | Counter-pose that closes the loop | It reads as walking, repeats one rigid rotation, or the loop changes scale/anchor |
| `sleep` | Settled sleeping pose with intentional ground contact | Slow breathing compression/expansion or a small sleep accent | Quietly returns into the opening pose | It resembles standing idle, body contact jumps, or detached `Z`/effects determine the collider |
| `interact` | Grounded anticipation aimed at the interaction | Clearest wave, heart, punch, or other requested gesture | Returns toward idle and preserves identity | Gesture is absent, only an effect moves, the middle depicts another action, or the final pose cannot transition back |

## Direction contract

- Exact directional artwork must preserve the same action phase order and timing intent.
- Mirroring is allowed for left-side variants; mirror the active collision shape with the artwork.
- Never rotate a side-facing character to synthesize `up`, `down`, or diagonal art.
- Direction changes may alter foreshortening and limb overlap, but not identity, scale, frame role, or root semantics.

## Automatic rejection versus visual review

`qa_v5_pet.py` rejects missing start/middle/end coverage, duplicate motion, invalid walk/run contacts, planted-foot cycles, large root or scale drift, jump frames that translate inside the canvas, indistinct jump/hit/interact extremes, and severe loop seams. It records `posePhase` and per-action `poseGuidance` in the JSON report.

Visual review must still reject semantic mistakes that pixels alone cannot name reliably: a punch drawn as a wave, a sleep pose that looks injured, a hit reaction facing the wrong source, broken anatomy, identity drift, or an action whose timing feels wrong at desktop size.
