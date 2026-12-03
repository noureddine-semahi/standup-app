# Stan articulated rig: assets (STAN-ANIM-07B / 07C, Stage 1)

Status: **Stage 1 (artwork + standalone preview) done, awaiting visual approval.** Nothing here is used by the production Assistant. `public/stan/stan-sprite.webp`, `public/stan/stan-rig.webp`, `StanMascot.tsx` and all animation CSS are unchanged.

## How the art was made (honest provenance)
No image-generation tool was available, so **no new character was painted or generated**. Every pixel is copied from Stan's existing artwork and recomposed:
- body and head: the shipped `stan-rig.webp` layers, unchanged
- upper arm / forearm: frame 0 of `stan-sprite.webp`, cut at the elbow
- hands: cut from existing frames: 0 (relaxed fist), 3 (curled), 4 (open palm), 5 (thumbs-up), rotated about the wrist to register on the forearm; the `-l` versions of 3/4/5 are **mirrored** copies of the right hands (lighting is mirrored too)
- the only synthesised pixels: soft (about 2 px) feathering of cut edges, and the round joint cap, which is the original sleeve pixels around the elbow

Regenerate: `node scripts/make-stan-articulated.mjs http://localhost:3000 public/stan/articulated/` (needs Playwright and the dev server).

## Layers (`public/stan/articulated/*.png`, all 228x288, transparent, registered to frame 0)
| Layer | Content |
|---|---|
| `body`, `head` | existing rig body/head (hoodie hem and hips restored where the old one-piece arm took them) |
| `upperarm-{l,r}` | shoulder to elbow plus a round joint cap (drawn on top, hides the joint) |
| `forearm-{l,r}` | elbow to cuff, round top under the cap, 2 px rim of hand under the cuff |
| `hand-{relaxed,curled,open,thumbs}-{l,r}` | hand variants, already positioned on the rest forearm; swap by showing one |

"l"/"r" are the viewer's left/right. `manifest.json` holds the anchors (228x288 coordinates): per arm `shoulder`, `elbow`, `wrist`, forearm `axis` and `jointRadius`.

## Rig contract (z-order and pivots)
`torso(origin hips 114,283) > body, head(origin 112,134), per side: shoulder group(origin shoulder) > forearm group(origin elbow) > [forearm image, wrist group(origin wrist) > hand images], then the upper-arm image on top`. A pose is a set of angles: lean, head tilt, and per side lift (about the shoulder), bend (about the elbow), wrist tilt, and which hand is visible. See `public/stan/articulated/preview.html`.

Future skins/outfits would re-skin the same 228x288 layers to the same registration; no code reads layer content. Nothing for Avatar Place is built.

## Verification
- Assembled neutral vs production frame 0: 34,103 opaque pixels, about 1.4% differ by more than 24/255, all on cut edges (the assembly is the same pixels).
- `src/lib/stanArticulatedAssets.test.ts` checks sizes, alpha, anchors and that tolerance.
- Review images: `public/stan/articulated/review/` (original vs neutral, 7-pose contact sheet, asset sheet).

## Limits (what this cannot do)
- Views are front-on 2D: forearms swing sideways or across the body, they cannot point toward the camera.
- The upper arm is short (about 22 px of visible sleeve), so shoulder motion is small.
- Hands are four fixed shapes (relaxed, curled, open, thumbs-up); no finger-by-finger animation, no pointing, no true "chin cup" (the curled hand approaches the jaw but does not cup it).
- Left-hand variants are mirrored; shading is mirrored with them.
- Shrug raises the forearms but not the shoulders.
- The source art is about 228x288, so poses are soft when scaled well above the Assistant's current size.
- The face (expressions, lip sync) is not part of these layers; Stage 2 would reuse the production face overlay.
