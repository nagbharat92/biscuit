import { enforceProjectPalette } from "./palette.js";
import { ImageInputError, validateGeneratedImage } from "./images.js";

export const DIRECTIONS = ["front", "left", "right", "back"];
export const ANCHOR = { x: 32, y: 60, convention: "top-left origin; intended horizontal center / foot baseline; not auto-aligned" };
export const CONVERSIONS = Object.freeze({
  area: "Area average",
  ink: "Ink / outline preserving",
  center: "Center sample (historical)",
});
const CONVERSION_DETAILS = {
  area: "exact fixed-block premultiplied-alpha area average",
  ink: "source palette quantization; darkest ink below luminance 128/255 retained at >=1/8 whole-block and opaque-alpha coverage; area fallback",
  center: "one center pixel per fixed block; other source pixels discarded",
};

function nearest(rgb, palette) {
  let closest = palette[0], distance = Infinity;
  for (const color of palette) {
    const score = color.reduce((sum, value, channel) => sum + (value - rgb[channel]) ** 2, 0);
    if (score < distance) { distance = score; closest = color; }
  }
  return closest;
}

const luminance = (rgb) => 299 * rgb[0] + 587 * rgb[1] + 114 * rgb[2];

export async function readPixels(blob) {
  const image = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new ImageInputError("Canvas is unavailable.");
    context.drawImage(image, 0, 0);
    return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
  } finally { image.close(); }
}

export async function writePixels({ width, height, data }) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new ImageInputError("PNG encoding failed.")), "image/png",
  ));
}

export function paletteOf(pixels) {
  const colors = new Map();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3]) {
      const rgb = Array.from(pixels.slice(i, i + 3));
      colors.set(rgb.join(","), rgb);
    }
  }
  return [...colors.values()].sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]));
}

export function checkFrames({ width, height, data }) {
  if (height !== 64 || ![64, 256].includes(width)) throw new ImageInputError("Expected 64 x 64 or 256 x 64.");
  return Array.from({ length: width / 64 }, (_, cell) => {
    let transparent = 0;
    let opaque = 0;
    let edgeContact = false;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const alpha = data[(y * width + cell * 64 + x) * 4 + 3];
      if (!alpha) transparent++;
      else {
        opaque++;
        if (!x || !y || x === 63 || y === 63) edgeContact = true;
      }
    }
    return { transparent, opaque, edgeContact };
  });
}

export function technicalPass(sheet) {
  return sheet?.kind !== "raw" && sheet?.checks?.length > 0 &&
    sheet.checks.every((check) => check.transparent > 0 && check.opaque > 0 && !check.edgeContact);
}

export function approvalIsCurrent(artwork, project) {
  const approval = artwork.frontApproval;
  const front = artwork.generations?.find((item) => item.id === approval?.generationId);
  return Boolean(approval && approval.depth === project.depth && approval.projectRevision === project.revision &&
    front?.depth === project.depth && front?.sheet?.kind === "front" && technicalPass(front.sheet));
}

export function sampleCell(source, cellX = 0, cellY = 0, size = 1024) {
  if (source.width !== 1024 || source.height !== 1024) {
    throw new ImageInputError("Layout rejected: the provider must return exactly 1024 x 1024.");
  }
  const data = new Uint8ClampedArray(64 * 64 * 4);
  const step = size / 64;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const from = ((cellY * size + Math.floor((y + 0.5) * step)) * 1024 +
      cellX * size + Math.floor((x + 0.5) * step)) * 4;
    data.set(source.data.subarray(from, from + 4), (y * 64 + x) * 4);
  }
  return { width: 64, height: 64, data };
}

// Exact integer blocks, no canvas resize. RGB is weighted by alpha, not by
// invisible RGB. Ink requires at least 1/8 of a whole block AND opaque weight.
export function reduceCell(source, method = "area", palette = [[0, 0, 0], [255, 255, 255]], cellX = 0, cellY = 0, size = 1024) {
  if (!Object.hasOwn(CONVERSIONS, method) || ![512, 1024].includes(size) ||
      !Number.isInteger(cellX) || !Number.isInteger(cellY) ||
      cellX < 0 || cellY < 0 || (cellX + 1) * size > 1024 || (cellY + 1) * size > 1024 ||
      !palette.length) throw new ImageInputError("Invalid conversion method or cell.");
  if (method === "center") return sampleCell(source, cellX, cellY, size);
  if (source.width !== 1024 || source.height !== 1024) throw new ImageInputError("Expected 1024 x 1024 source.");
  const data = new Uint8ClampedArray(64 * 64 * 4);
  const step = size / 64;
  const blockWeight = step * step * 255;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    let alpha = 0;
    const sums = [0, 0, 0];
    const bins = new Map();
    for (let dy = 0; dy < step; dy++) for (let dx = 0; dx < step; dx++) {
      const i = (((cellY * size + y * step + dy) * 1024) + cellX * size + x * step + dx) * 4;
      const weight = source.data[i + 3];
      if (!weight) continue;
      const sample = source.data.subarray(i, i + 3);
      const rgb = method === "ink" ? nearest(sample, palette) : sample;
      alpha += weight;
      for (let c = 0; c < 3; c++) sums[c] += rgb[c] * weight;
      if (method === "ink") {
        const color = rgb;
        bins.set(color, (bins.get(color) ?? 0) + weight);
      }
    }
    if (!alpha) continue;
    const to = (y * 64 + x) * 4;
    let ink;
    for (const [color, weight] of bins) {
      if (luminance(color) < 128000 && weight * 8 >= blockWeight && weight * 8 >= alpha &&
          (!ink || luminance(color) < luminance(ink))) ink = color;
    }
    if (ink) data.set([...ink, 255], to);
    else if (alpha * 2 >= blockWeight) data.set([...sums.map((sum) => Math.round(sum / alpha)), 255], to);
  }
  return { width: 64, height: 64, data };
}

export function packViews(source, front, palette, method = "area") {
  if (front.width !== 64 || front.height !== 64 || !palette.length) throw new ImageInputError("Invalid approved front.");
  const frames = [front, reduceCell(source, method, palette, 1, 0, 512),
    reduceCell(source, method, palette, 0, 1, 512), reduceCell(source, method, palette, 1, 1, 512)];
  const data = new Uint8ClampedArray(256 * 64 * 4);
  frames.forEach((frame, cell) => {
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const from = (y * 64 + x) * 4;
      const to = (y * 256 + cell * 64 + x) * 4;
      if (cell === 0) {
        data.set(frame.data.subarray(from, from + 4), to);
      } else if (frame.data[from + 3] >= 128) {
        let closest = palette[0];
        let distance = Infinity;
        for (const rgb of palette) {
          const score = rgb.reduce((sum, value, channel) => sum + (value - frame.data[from + channel]) ** 2, 0);
          if (score < distance) { distance = score; closest = rgb; }
        }
        data.set([...closest, 255], to);
      }
    }
  });
  return { width: 256, height: 64, data };
}

export async function normalizeSheet(blob, depth, rubric, front, method = "area", origin = "provider") {
  if (!Object.hasOwn(CONVERSIONS, method) || !["provider", "local"].includes(origin)) throw new ImageInputError("Invalid conversion.");
  const sourceBlob = await validateGeneratedImage(blob);
  const source = await readPixels(blob);
  const common = {
    schema: "biscuit-character-sheet", version: 1, rubric,
    source: { width: source.width, height: source.height },
    frontId: front?.id ?? null, visualApproved: false,
    conversion: { version: 1, method, origin },
  };
  if (source.width !== 1024 || source.height !== 1024) {
    return { blob, sourceBlob, sheet: { ...common, kind: "raw", palette: [], checks: [],
      failureReason: "Layout rejected: expected exactly 1024 x 1024." } };
  }
  let output;
  if (rubric.stage === "front") {
    try {
      let palette = [[0, 0, 0], [255, 255, 255]];
      if (method === "ink" && depth !== 1) palette = (await enforceProjectPalette(sourceBlob, depth)).palette;
      const converted = await enforceProjectPalette(await writePixels(reduceCell(source, method, palette)), depth);
      output = await readPixels(converted.blob);
      blob = converted.blob;
    } catch (error) {
      if (!(error instanceof ImageInputError)) throw error;
      return { blob: sourceBlob, sourceBlob, sheet: { ...common, kind: "raw", palette: [], checks: [],
        failureReason: `Normalization failed: ${error.message}` } };
    }
  } else {
    if (!front || front.depth !== depth || !technicalPass(front.sheet)) throw new ImageInputError("Approve a valid front first.");
    output = packViews(source, await readPixels(front.blob), front.sheet.palette, method);
    blob = await writePixels(output);
  }
  return {
    blob, sourceBlob, sheet: { ...common, kind: rubric.stage === "front" ? "front" : "sheet",
      palette: paletteOf(output.data), checks: checkFrames(output) },
  };
}

function exactKeys(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}

export function validateSheetMetadata(sheet, generation) {
  const fail = () => { throw new ImageInputError("Invalid character-sheet metadata."); };
  const optional = ["conversion", "failureReason"].filter((key) => Object.hasOwn(sheet ?? {}, key));
  if (!exactKeys(sheet, ["schema", "version", "kind", "source", "rubric", "frontId", "visualApproved", "palette", "checks", ...optional]) ||
      sheet.schema !== "biscuit-character-sheet" || sheet.version !== 1 ||
      !["front", "sheet", "raw"].includes(sheet.kind) || typeof sheet.visualApproved !== "boolean") fail();
  if (!exactKeys(sheet.source, ["width", "height"]) ||
      ![sheet.source.width, sheet.source.height].every((n) => Number.isInteger(n) && n > 0 && n <= 2048)) fail();
  const rubric = sheet.rubric;
  if (!exactKeys(rubric, ["filename", "version", "stage", "depth", "content"]) ||
      !["front", "turns"].includes(rubric.stage) || ![1, 2].includes(rubric.version) ||
      rubric.filename !== `rubrics/${rubric.stage}-v${rubric.version}.md` || rubric.depth !== generation.depth ||
      typeof rubric.content !== "string" || !rubric.content.trim() || rubric.content.length > 12000) fail();
  if (sheet.conversion !== undefined && (!exactKeys(sheet.conversion, ["version", "method", "origin"]) ||
      sheet.conversion.version !== 1 || !Object.hasOwn(CONVERSIONS, sheet.conversion.method) ||
      !["provider", "local"].includes(sheet.conversion.origin))) fail();
  if (sheet.failureReason !== undefined && (sheet.kind !== "raw" || typeof sheet.failureReason !== "string" ||
      !sheet.failureReason.trim() || sheet.failureReason.length > 1000)) fail();
  if (rubric.stage === "front" ? sheet.frontId !== null :
    typeof sheet.frontId !== "string" || !sheet.frontId.trim() || sheet.frontId.length > 200) fail();
  if (!Array.isArray(sheet.palette) || sheet.palette.length > 2 ** generation.depth ||
      sheet.palette.some((rgb) => !Array.isArray(rgb) || rgb.length !== 3 ||
        rgb.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) ||
      new Set(sheet.palette.map((rgb) => rgb.join(","))).size !== sheet.palette.length) fail();
  if (!Array.isArray(sheet.checks) || sheet.checks.length !== (sheet.kind === "raw" ? 0 : sheet.kind === "front" ? 1 : 4)) fail();
  for (const check of sheet.checks) {
    if (!exactKeys(check, ["transparent", "opaque", "edgeContact"]) ||
        ![check.transparent, check.opaque].every((n) => Number.isInteger(n) && n >= 0 && n <= 4096) ||
        check.transparent + check.opaque !== 4096 || typeof check.edgeContact !== "boolean") fail();
  }
  if (sheet.kind === "raw") {
    if (sheet.palette.length || sheet.visualApproved) fail();
  } else if (sheet.source.width !== 1024 || sheet.source.height !== 1024 ||
      (sheet.kind === "front") !== (rubric.stage === "front") || !sheet.palette.length ||
      (sheet.visualApproved && (sheet.kind !== "sheet" || !technicalPass(sheet)))) fail();
  return structuredClone(sheet);
}

export function validateSheetReferences(artwork) {
  for (const generation of artwork.generations) {
    if (generation.sheet?.rubric.stage !== "turns") continue;
    const front = artwork.generations.find((item) => item.id === generation.sheet.frontId);
    if (!front || front.sheet?.kind !== "front" || front.depth !== generation.depth || !technicalPass(front.sheet) ||
        generation.sheet.palette.some((rgb) => !front.sheet.palette.some((color) => color.join() === rgb.join()))) {
      throw new ImageInputError("The character-sheet front reference or palette is invalid.");
    }
  }
  if (artwork.frontApproval !== undefined) {
    const approval = artwork.frontApproval;
    const front = artwork.generations.find((item) => item.id === approval?.generationId);
    if (!exactKeys(approval, ["generationId", "depth", "projectRevision"]) ||
        !Number.isSafeInteger(approval.projectRevision) || approval.projectRevision < 0 ||
        !front || front.depth !== approval.depth || front.sheet?.kind !== "front" || !technicalPass(front.sheet)) {
      throw new ImageInputError("Invalid approved front reference.");
    }
  }
}

export async function verifySheetPixels(generation, generations) {
  const sheet = validateSheetMetadata(generation.sheet, generation);
  const pixels = await readPixels(generation.blob);
  if (generation.sourceBlob !== undefined) {
    const blob = generation.sourceBlob;
    if (!(blob instanceof Blob) || blob.type !== "image/png" || !blob.size || blob.size > 16 * 1024 * 1024 ||
        !sheet.conversion) throw new ImageInputError("Invalid retained source PNG.");
    await validateGeneratedImage(blob);
    const source = await readPixels(blob);
    if (source.width !== sheet.source.width || source.height !== sheet.source.height) throw new ImageInputError("Source PNG dimensions don't match.");
    if (sheet.kind === "raw" && (pixels.data.length !== source.data.length ||
        source.data.some((value, i) => value !== pixels.data[i]))) throw new ImageInputError("Raw PNG differs from its retained source.");
    if (sheet.kind !== "raw") {
      const expected = await normalizeSheet(blob, generation.depth, sheet.rubric,
        generations.find((item) => item.id === sheet.frontId), sheet.conversion.method, sheet.conversion.origin);
      const decoded = await readPixels(expected.blob);
      if (expected.sheet.kind !== sheet.kind || decoded.data.length !== pixels.data.length ||
          decoded.data.some((value, i) => value !== pixels.data[i])) throw new ImageInputError("Source PNG / conversion doesn't match candidate pixels.");
    }
  } else if (sheet.conversion) throw new ImageInputError("Conversion metadata requires its retained source.");
  if (sheet.kind === "raw") {
    if (pixels.width !== sheet.source.width || pixels.height !== sheet.source.height) throw new ImageInputError("Raw image dimensions don't match.");
    return;
  }
  if (pixels.width !== (sheet.kind === "front" ? 64 : 256) || pixels.height !== 64 ||
      JSON.stringify(checkFrames(pixels)) !== JSON.stringify(sheet.checks) ||
      JSON.stringify(paletteOf(pixels.data)) !== JSON.stringify(sheet.palette)) {
    throw new ImageInputError("Sheet PNG doesn't match its dimensions, alpha checks or palette.");
  }
  for (let i = 0; i < pixels.data.length; i += 4) {
    if (![0, 255].includes(pixels.data[i + 3]) ||
        (!pixels.data[i + 3] && pixels.data.slice(i, i + 3).some(Boolean)) ||
        (generation.depth === 1 && pixels.data[i + 3] &&
          ![0, 255].some((v) => pixels.data[i] === v && pixels.data[i + 1] === v && pixels.data[i + 2] === v))) {
      throw new ImageInputError("Sheet pixels violate binary alpha or project palette rules.");
    }
  }
  if (sheet.kind === "sheet") {
    const front = generations.find((item) => item.id === sheet.frontId);
    if (!front) throw new ImageInputError("Missing front reference.");
    const reference = await readPixels(front.blob);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64 * 4; x++) {
      if (pixels.data[y * 256 * 4 + x] !== reference.data[y * 64 * 4 + x]) {
        throw new ImageInputError("Sheet front pixels differ from the approved reference.");
      }
    }
  }
}

export function sheetExportMetadata(generation) {
  const sheet = generation.sheet;
  return {
    ...sheet, generationId: generation.id, depth: generation.depth, model: generation.model,
    sourceGeneration: { id: generation.id, createdAt: generation.createdAt, model: generation.model,
      meaning: sheet.conversion?.origin === "local" ? "Local conversion of retained provider PNG; no model invocation." :
        "Provider output; source dimensions precede local normalization." },
    frameSize: { width: 64, height: 64 },
    imageSize: sheet.kind === "raw" ? sheet.source : { width: sheet.kind === "front" ? 64 : 256, height: 64 },
    cells: (sheet.kind === "raw" ? [] : sheet.kind === "front" ? ["front"] : DIRECTIONS)
      .map((direction, index) => ({ direction, x: index * 64, y: 0, width: 64, height: 64 })),
    paletteConvention: "opaque RGB only; alpha excluded; RGBA PNG, not indexed",
    anchor: ANCHOR,
    normalization: sheet.kind === "raw" ? "none; rejected layout or empty normalization" : sheet.conversion ?
      `${CONVERSIONS[sheet.conversion.method]} v${sheet.conversion.version}; ${CONVERSION_DETAILS[sheet.conversion.method]}; local palette, binary alpha; approved front copied for views; no background removal` :
      sheet.kind === "front" ? "center sample 16x16 blocks; local palette and binary alpha" :
        "center sample fixed 512 cells in 2x2; nearest approved RGB; binary alpha; approved front copied",
    technicalPass: technicalPass(sheet),
    visualChecks: "User must review identity, pose, scale, baseline, clipping and pixel quality. No automatic visual guarantee.",
    interoperability: "Biscuit metadata only; no engine integration claimed",
  };
}
