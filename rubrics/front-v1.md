# Character sheet: front reference (v1)

## Model rubric
- Create one original full-body character facing front in a neutral standing pose.
- Return exactly one 1024 x 1024 PNG: one canvas, not a collage or sheet.
- Design for a 64 x 64 logical frame. Each logical pixel occupies a 16 x 16 block; use crisp square edges.
- Keep all foreground inside the canvas with a clear transparent margin. Do not draw labels, borders, shadows, scenery or a checkerboard.
- Use real alpha transparency, not a white or patterned substitute. Do not remove white character details.
- Use at most {{budget}} opaque RGB colors for this {{depth}}-bit project; transparency is outside that budget.
- Use a shared anchor at logical (32, 60): horizontal center and intended foot baseline, measured from the top-left of the fixed canvas. Keep the character's feet near y=60 and avoid clipping.

## Local normalization and review
- The provider is asked for 1024 x 1024, not native 64 x 64. Biscuit samples the center of each fixed 16 x 16 block into 64 x 64, with no foreground crop, recentering or dithering.
- Local palette enforcement and binary alpha normalization are deterministic; no background removal is attempted.
- Actual alpha, empty frames, palette and edge contact are checked locally. Alpha support in this deployment is unverified.
- Technical checks cannot establish pose, identity, scale, baseline, clean pixel art or absence of baked patterns. Review visually before explicitly approving this front as the identity and exact palette reference.
