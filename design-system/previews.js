const paper = [255, 255, 255];
const ink = [0, 0, 0];
const outline = [65, 24, 36];
const greenPalette = [[24, 48, 39], [72, 107, 62], [164, 184, 109], paper];
const leafPalette = [[33, 65, 37], [64, 110, 46], [112, 155, 60], [180, 204, 103]];
const stemPalette = [[87, 51, 37], [160, 108, 61]];
const redPalette = [
  [100, 22, 47], [143, 27, 47], [182, 32, 45], [216, 45, 45],
  [239, 67, 47], [249, 104, 61], [255, 157, 93], [255, 215, 154],
];

export class PreviewUnavailableError extends Error {}

function blend(a, b, t) {
  return a.map((channel, index) => Math.round(channel + (b[index] - channel) * t));
}

// Every palette treatment uses the same original silhouette and native grid.
function fruitPart(x, y) {
  if (y >= 11 && y <= 18) {
    const inset = Math.abs(y - 14);
    if (x >= 35 + inset && x <= 49 - inset) return "leaf";
  }
  if ((y >= 13 && y <= 18 && x >= 31 && x <= 33) ||
      (y >= 18 && y <= 24 && x >= 30 && x <= 32)) return "stem";
  if (y < 21 || y > 53) return "background";
  const inset = y < 25 ? 20 - (y - 21) * 2
    : y < 29 ? 14
    : y < 40 ? 12
    : y < 44 ? 13
    : y < 48 ? 15
    : y < 51 ? 18
    : y < 53 ? 21 : 25;
  if (x < inset || x > 63 - inset) return "background";
  if (y < 23 && x >= 29 + (y - 21) * 2 && x <= 34 - (y - 21) * 2) return "background";
  if (y === 53 && x >= 31 && x <= 32) return "background";
  return "apple";
}

function fruitLight(x, y) {
  const nx = (x - 32) / 22;
  const ny = (y - 36) / 20;
  const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
  return Math.max(0, Math.min(1, 0.12 - nx * 0.5 - ny * 0.35 + nz * 0.6));
}

function fruitColor(x, y, depth, richReds, richGreens, richBrowns) {
  const part = fruitPart(x, y);
  if (part === "background") return null;
  const light = fruitLight(x, y);
  const edge = [[-1, 0], [1, 0], [0, -1], [0, 1]]
    .some(([dx, dy]) => fruitPart(x + dx, y + dy) === "background");
  const glint = x >= 21 && x <= 24 && y >= 27 && y <= 33;
  if (depth === 1) {
    const vein = part === "leaf" && y === 15 && x >= 38 && x <= 43;
    return (part === "apple" && glint) || vein ? paper : ink;
  }
  if (depth === 2) {
    if (edge || part === "stem") return greenPalette[0];
    if (part === "leaf") return greenPalette[y < 15 ? 2 : 1];
    return greenPalette[glint ? 3 : light > 0.7 ? 2 : light > 0.35 ? 1 : 0];
  }
  if (edge) return outline;
  if (depth === 4) {
    if (part === "stem") return stemPalette[x === 31 ? 1 : 0];
    if (part === "leaf") return leafPalette[Math.max(0, Math.min(3, 18 - y))];
    if (glint) return redPalette[7];
    if (x >= 20 && x <= 25 && y >= 26 && y <= 35) return redPalette[6];
    return redPalette[light > 0.78 ? 4 : light > 0.52 ? 3 : light > 0.27 ? 2 : 0];
  }
  if (part === "stem") return richBrowns[Math.min(richBrowns.length - 1, x + y - 44)];
  if (part === "leaf") return richGreens[Math.max(0, Math.min(richGreens.length - 1, 18 - y + x - 38))];
  return richReds[Math.round(light * (richReds.length - 1))];
}

export function drawStylePreview(canvas) {
  const depth = Number(canvas.dataset.depth);
  const context = canvas.getContext("2d");
  if (!context) throw new PreviewUnavailableError("Artwork previews are unavailable in this browser.");
  const image = context.createImageData(64, 64);
  const richReds = Array.from({ length: 10 }, (_, index) => {
    const position = index / 9 * (redPalette.length - 2);
    const stop = Math.min(redPalette.length - 2, Math.floor(position));
    return blend(redPalette[stop], redPalette[stop + 1], position - stop);
  });
  const richGreens = Array.from({ length: 8 }, (_, i) => blend(leafPalette[0], leafPalette[3], i / 7));
  const richBrowns = Array.from({ length: 4 }, (_, i) => blend(stemPalette[0], stemPalette[1], i / 3));
  const card = canvas.closest(".choice");
  const lightMonochrome = depth === 1 && card &&
    card.querySelector("input").checked !== window.matchMedia("(prefers-color-scheme: dark)").matches;
  for (let i = 0; i < 64 * 64; i += 1) {
    const color = fruitColor(i % 64, Math.floor(i / 64), depth, richReds, richGreens, richBrowns);
    if (color === null) continue;
    const pixel = lightMonochrome ? color === ink ? paper : ink : color;
    image.data.set([...pixel, 255], i * 4);
  }
  context.putImageData(image, 0, 0);
}

export function renderStylePreviews(root, status) {
  try {
    root.querySelectorAll("canvas[data-depth]").forEach(drawStylePreview);
    const monochrome = root.querySelector('canvas[data-depth="1"]');
    if (monochrome) {
      const redraw = () => drawStylePreview(monochrome);
      root.addEventListener("change", redraw);
    }
  } catch (error) {
    if (!(error instanceof PreviewUnavailableError)) throw error;
    status.textContent = error.message;
    status.hidden = false;
    status.classList.remove("visually-hidden");
    console.warn(error.message);
  }
}

window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  document.querySelectorAll('.choice canvas[data-depth="1"]').forEach(drawStylePreview);
});
