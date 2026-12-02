# Character sheet: front reference (v2)

## Model rubric
- Create one original full-body character facing front in a neutral standing pose.
- Return exactly one 1024 x 1024 PNG: one canvas, not a collage or sheet.
- Design for readability at 64 x 64. Use a bold filled silhouette, broad connected masses and large flat color regions. Each intended logical pixel occupies a 16 x 16 block with crisp square edges.
- Simplify clothing into a few connected shapes. Limit identity features to a few large distinctive marks; use minimal facial details.
- No hair strands, pencil-sketch texture, thin isolated strokes, fine crosshatching, gradients or tiny accessories. Do not rely on subpixel outlines or texture for identity.
- Use at most {{budget}} opaque RGB colors for this {{depth}}-bit project. Transparency is outside that budget.
- For 1-bit specifically, design deliberately with pure black and white flat filled regions, a connected silhouette and broad contrasting features. Do not draw a grayscale sketch that needs thresholding. White artwork must remain visible and intentional.
- Keep a clear transparent margin, with feet near logical y=60 and horizontal center x=32, measured from the fixed canvas top-left. Avoid clipping; no crop or recentering.
- Use real alpha transparency. Do not draw a background, checkerboard, labels, borders, shadows or scenery. Never substitute white for transparency.

## Local normalization and review
- The provider returns 1024 x 1024, not native 64 x 64. Biscuit retains that PNG and reduces it locally using the chosen method, initially alpha-aware area averaging, then a deterministic limited palette and binary alpha. No background removal or dithering.
- A local comparison offers area averaging, an ink-preserving coverage heuristic and historical center sampling. Area averaging can lose thin details; the ink heuristic can thicken lines and retain noise. Neither reconstructs art or guarantees quality.
- Actual alpha, nonempty frames, palette and edge contact are checked. Alpha support in this deployment and artistic quality are unverified.
- Compare source and logical output before approving. Review identity, pose, scale, baseline, clipping and clean pixel readability. Do not request more paid views until this front is worthwhile. Explicit approval locks the exact front pixels and palette.
