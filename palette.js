import { ImageInputError, validateGeneratedImage } from "./images.js";

const BIN_COUNT = 32 * 32 * 32;

function binFor(r, g, b) {
  return ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
}

function describeBox(entries) {
  const min = [255, 255, 255];
  const max = [0, 0, 0];
  let weight = 0;
  for (const entry of entries) {
    weight += entry.count;
    for (let channel = 0; channel < 3; channel++) {
      min[channel] = Math.min(min[channel], entry.rgb[channel]);
      max[channel] = Math.max(max[channel], entry.rgb[channel]);
    }
  }
  let axis = 0;
  for (let channel = 1; channel < 3; channel++) {
    if (max[channel] - min[channel] > max[axis] - min[axis]) axis = channel;
  }
  return {
    entries,
    weight,
    axis,
    score: entries.length > 1 ? (max[axis] - min[axis]) * Math.sqrt(weight) : -1,
  };
}

function medianCut(counts, sums, budget) {
  const entries = [];
  for (let bin = 0; bin < BIN_COUNT; bin++) {
    if (!counts[bin]) continue;
    entries.push({
      bin,
      count: counts[bin],
      rgb: sums.map((sum) => sum[bin] / counts[bin]),
    });
  }
  const boxes = [describeBox(entries)];
  while (boxes.length < budget) {
    let chosen = -1;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].score >= 0 && (chosen < 0 || boxes[i].score > boxes[chosen].score)) chosen = i;
    }
    if (chosen < 0) break;
    const box = boxes[chosen];
    box.entries.sort((a, b) => a.rgb[box.axis] - b.rgb[box.axis] || a.bin - b.bin);
    let weight = 0;
    let split = 0;
    do {
      weight += box.entries[split++].count;
    } while (weight < box.weight / 2 && split < box.entries.length - 1);
    boxes[chosen] = describeBox(box.entries.slice(0, split));
    boxes.push(describeBox(box.entries.slice(split)));
  }
  const mapping = new Uint32Array(BIN_COUNT);
  for (const box of boxes) {
    const rgb = sums.map((sum) => Math.round(
      box.entries.reduce((total, entry) => total + sum[entry.bin], 0) / box.weight,
    ));
    const color = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
    for (const entry of box.entries) mapping[entry.bin] = color;
  }
  return mapping;
}

function encodePng(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new ImageInputError("The palette-constrained PNG could not be encoded."));
    }, "image/png");
  });
}

/**
 * Constrain opaque RGB colors, without dithering, resizing, or grid reconstruction.
 * Transparency is binary (alpha >= 128 is opaque); palette excludes transparent pixels.
 */
export async function enforceProjectPalette(blob, depth) {
  if (![1, 2, 4, 8].includes(depth)) {
    throw new ImageInputError("Project bit depth must be 1, 2, 4, or 8.");
  }
  const png = await validateGeneratedImage(blob);
  // The validator returns a Blob, not its decoded image, so Canvas needs its own decode.
  const url = URL.createObjectURL(png);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new ImageInputError("Canvas is unavailable; the project palette could not be enforced.");
    context.imageSmoothingEnabled = false;
    context.drawImage(image, 0, 0);
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = imageData.data;
    const budget = 2 ** depth;
    const colors = new Set();
    const counts = depth === 1 ? null : new Uint32Array(BIN_COUNT);
    const sums = depth === 1 ? null : Array.from({ length: 3 }, () => new Float64Array(BIN_COUNT));
    let processed = false;
    let opaqueCount = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const alpha = pixels[i + 3];
      if (alpha < 128) {
        if (r || g || b || alpha) processed = true;
        pixels[i] = pixels[i + 1] = pixels[i + 2] = pixels[i + 3] = 0;
        continue;
      }
      opaqueCount++;
      if (alpha !== 255) processed = true;
      pixels[i + 3] = 255;
      if (depth === 1) {
        const value = (299 * r + 587 * g + 114 * b) >= 128000 ? 255 : 0;
        if (r !== value || g !== value || b !== value) processed = true;
        pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
      } else {
        if (colors.size <= budget) colors.add((r << 16) | (g << 8) | b);
        const bin = binFor(r, g, b);
        counts[bin]++;
        sums[0][bin] += r;
        sums[1][bin] += g;
        sums[2][bin] += b;
      }
    }
    if (!opaqueCount) throw new ImageInputError("The generated image is fully transparent after alpha normalization.");
    if (depth !== 1 && colors.size > budget) {
      const mapping = medianCut(counts, sums, budget);
      for (let i = 0; i < pixels.length; i += 4) {
        if (!pixels[i + 3]) continue;
        const color = mapping[binFor(pixels[i], pixels[i + 1], pixels[i + 2])];
        const r = color >>> 16;
        const g = (color >>> 8) & 255;
        const b = color & 255;
        if (pixels[i] !== r || pixels[i + 1] !== g || pixels[i + 2] !== b) processed = true;
        pixels[i] = r;
        pixels[i + 1] = g;
        pixels[i + 2] = b;
      }
    }
    colors.clear();
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3]) colors.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
    }
    const palette = [...colors].sort((a, b) => a - b)
      .map((color) => [color >>> 16, (color >>> 8) & 255, color & 255]);
    context.putImageData(imageData, 0, 0);
    const output = await encodePng(canvas);
    // Canvas fixes the dimensions; inspect encoded size/signature without another image decode.
    if (output.size > 16 * 1024 * 1024) {
      throw new ImageInputError("The palette-constrained PNG exceeds 16 MB.");
    }
    const header = new Uint8Array(await output.slice(0, 24).arrayBuffer());
    const view = new DataView(header.buffer);
    if (header.length !== 24 || [137, 80, 78, 71, 13, 10, 26, 10].some((value, i) => header[i] !== value) ||
        String.fromCharCode(...header.slice(12, 16)) !== "IHDR" ||
        view.getUint32(16) !== canvas.width || view.getUint32(20) !== canvas.height) {
      throw new ImageInputError("The palette-constrained PNG could not be validated.");
    }
    return { blob: output, colorCount: palette.length, palette, depth, processed };
  } finally {
    URL.revokeObjectURL(url);
  }
}
