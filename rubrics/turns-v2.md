# Character sheet: remaining views (v2)

## Model rubric
- The first image is the approved 64 x 64 front. Preserve its identity, proportions, outfit, accessories and exact RGB palette.
- Return exactly one 1024 x 1024 PNG with four equal 512 x 512 cells: front at top-left, left-facing profile at top-right, right-facing profile at bottom-left, back at bottom-right.
- Each cell represents a fixed 64 x 64 canvas, each intended logical pixel an 8 x 8 block. No gaps, extra views, labels or borders.
- Use bold filled silhouettes, broad connected masses and large flat regions, simplified clothing and only a few large identity features with minimal facial detail.
- No hair strands, pencil-sketch texture, fine crosshatching, tiny accessories, gradients or thin isolated strokes.
- Use only the approved front's opaque RGB colors, within this {{depth}}-bit project's {{budget}}-color budget. For 1-bit, use deliberate pure black/white filled design, not a thresholded grayscale sketch. Preserve intentional white artwork.
- Only viewing direction changes. Maintain neutral pose, scale and alignment; logical center x=32 and intended foot baseline y=60 measured from each cell's top-left.
- Keep clear transparent margins. Use real alpha, never checkerboards, white background substitutes, shadows or scenery. Do not crop or recenter individual silhouettes.

## Local normalization and review
- This is provider high-resolution output reduced locally, not native 64px generation. The original PNG is retained.
- Biscuit reduces fixed 8 x 8 blocks with the approved front's selected conversion method (area averaging by default for older fronts), then maps new colors to the approved palette without dithering. No background removal.
- Area can lose thin details; the ink coverage heuristic can thicken lines or retain noise. Neither is AI reconstruction or guaranteed correction.
- The model's redrawn front is discarded. The approved front's decoded pixels are copied unchanged into the first cell.
- Export is exactly 256 x 64 RGBA ordered front, left, right, back. Preview grid and labels are not exported. No strict indexed PNG or engine integration is claimed.
- Actual alpha, empty frames, palette and edge contact are checked; alpha support and artistic quality remain unverified.
- Review identity, pose, scale, baseline, clipping and pixel quality in every view. Technical checks do not prove visual consistency. Explicitly approve consistency; failed drafts remain recoverable.
