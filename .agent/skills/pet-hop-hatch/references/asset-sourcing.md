# Mature animation reference sourcing

Use a third-party pack only when its license explicitly permits the intended reuse and redistribution. Prefer CC0/public-domain sources. Record the source page, author, license, downloaded archive name, canvas size, animation names, and the date checked. Keep the untouched archive and license evidence outside the built-in pet directory.

## Acceptance gate

- Individual chronological frames or a clearly indexed sprite sheet; no preview GIF as the only source.
- At least 256 pixels on the character's long axis for high-resolution redraw work.
- A real locomotion cycle with opposite left/right contacts, passing poses, recoil, and a quiet loop seam.
- At least idle, locomotion, jump or vertical action, impact/damage, and recovery/death/settle reference actions.
- Stable identity, viewing angle, volume, ground line, and timing across the source sequence.
- License terms are consistent between the creator page and the archive. Reject ambiguous, contradictory, non-redistributable, or source-closed terms for built-ins.

## Redraw protocol

1. Preserve the source timing and contact order, not its visual identity unless the license allows direct use.
2. Approve one new identity master before drawing secondary states.
3. Redraw every key silhouette. A cutout rig, affine wobble, or repeated pose is a prototype only.
4. Split with `--normalize-shared`, then hatch with `--preserve-layout` so intentional airborne and recoil motion survives.
5. Compare the final walk against the source contact map and run strict QA plus real-app visual review.

## Current reference baseline

- RGS_Dev, **Character Prototype Animated CC0**
- Source: https://opengameart.org/content/character-prototype-animated
- License: CC0; credit not required
- Archive: `animated_prototype_character.zip`
- 223 separate 512x512 PNG files; base character includes idle, walk, run, jump, hit, death, roll, slide, and attack actions.
- Use as motion/timing reference. Do not ship the white prototype character as the product identity.
