# Character sheet: remaining views (v1)

## Model rubric
- The first image is the approved 64 x 64 front reference. Preserve this character's identity, proportions, outfit, accessories and exact RGB palette.
- Return exactly one 1024 x 1024 PNG with four equal 512 x 512 cells: front at top-left, left-facing profile at top-right, right-facing profile at bottom-left, back at bottom-right.
- Each cell represents a fixed 64 x 64 logical canvas, with each logical pixel occupying an 8 x 8 block. No gaps, labels, borders or extra views.
- Only the viewing direction changes. Use the same neutral standing pose, visual scale, alignment and intended foot baseline in every cell.
- Shared anchor is logical (32, 60), measured from each cell's top-left: horizontal center and intended foot baseline. Keep clear transparent margins on every cell. Do not crop or recenter individual silhouettes.
- Use only the opaque RGB colors in the first image, within this {{depth}}-bit project's {{budget}}-color budget. Transparency is outside that budget.
- Use real alpha transparency; never draw checkerboards, white substitutes, shadows or scenery. Do not remove white character details.

## Local normalization and review
- Biscuit samples the center of each fixed 8 x 8 block into 64 x 64 cells, then maps new view colors to the approved front palette by nearest RGB distance without dithering.
- The model's redrawn front is discarded. The approved front's decoded pixels are copied unchanged into the first cell.
- The export is exactly 256 x 64 RGBA PNG ordered front, left, right, back. The preview grid and labels are not exported. This is not a strict indexed PNG or a generic engine integration.
- Actual alpha, empty frames, palette and edge contact are checked. Alpha support in this deployment is unverified; no background removal is attempted.
- Fixed packing does not guarantee pose, identity, scale, baseline, unclipped anatomy or pixel art quality. Review every view manually and explicitly approve consistency; failed drafts remain recoverable.
