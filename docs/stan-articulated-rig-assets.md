# Stan articulated rig: asset checkpoint (STAN-ANIM-07B, Phase 1)

Status: **blocked on artwork, awaiting approval.** No dependent gestures are implemented or shipped.

## What exists today
- `public/stan/stan-sprite.webp`: 8 flattened frames (228x288). Frames are separate renders (12-50% pixel difference per band), so swapping between them cannot produce a clean gesture.
- `public/stan/stan-rig.webp`: frame 0 cut into four layers (body | left arm | right arm | head), 912x288. Each arm is **one rigid piece**; the sleeve, forearm and hand are painted together with no hidden overlap behind the elbow.
- Genuinely independent today: head tilt/nod, whole-arm swing at the shoulder, shoulder/body breathing.
- Not possible without new art: elbow bend, open palm, hand-to-chin, a natural wave beyond the two original wave frames, finger articulation. Rotating the whole rigid arm to fake these would distort the sleeve and hand, so it is deliberately not done.

## Minimum new artwork (transparent WebP/PNG, 228x288 canvas, registered to frame 0)
All layers share Stan's existing lighting, palette, outline weight and hoodie details. They are repainted from the frame-0 pixels (not redesigned), so he stays recognisably the same character.

| # | Layer | Purpose | Notes |
|---|-------|---------|-------|
| 1 | Upper arm L, Upper arm R | shoulder to elbow | sleeve ends under a rounded elbow cap |
| 2 | Forearm + cuff L/R (neutral) | elbow to wrist | extra 10-14 px of sleeve **overlapping under** the upper arm so the joint never opens a gap |
| 3 | Hand set, right | open palm, relaxed, thumbs-up, fist | 4 poses, wrist-aligned to the forearm end |
| 4 | Hand set, left | open palm, relaxed, chin-touch (curled index/thumb) | 3 poses |
| 5 | Wave hand (right) | 2 frames, palm-forward | for a natural wave rotating at the wrist |

Total: 2 upper arms + 2 forearms + 7 hand poses + 2 wave frames, about 13 small cut-outs. The existing body and head layers are reused unchanged.

## What this enables (state-driven CSS, no 3D engine)
- Speaking: alternating open-hand gestures (upper arm + forearm + open palm)
- Thinking: left hand to chin with a thoughtful head tilt
- Success: thumbs-up with a small arm raise; Greeting: wave at the wrist
- Confused: small shrug with open palms

## Layer contract (Avatar Place readiness, documented only)
- Every layer is 228x288, same origin, transparent background. Joint pivots are listed in the ANIM-07 block of `globals.css` and would be extended with elbow and wrist pivots per layer.
- A future outfit or skin is the same set of layers re-skinned to the same registration. Nothing in the rig reads layer content, so swapping an atlas needs no code change.
- Nothing else is built for it now (no outfit system, rewards or credits).

## Decision needed
Approve producing the layers above (hand-repainted from frame 0, no paid animation service), or provide them. Until then the Assistant keeps the shipped ANIM-07 motion and the original wave and thumbs-up frames.
