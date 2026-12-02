import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  sampleCell, reduceCell, packViews, checkFrames, paletteOf, technicalPass, approvalIsCurrent,
  validateSheetMetadata, validateSheetReferences, sheetExportMetadata,
} from "../character-sheet.js";
import { loadRubric } from "../rubric.js";

const front = { width: 64, height: 64, data: new Uint8ClampedArray(64 * 64 * 4) };
for (let y = 8; y < 60; y++) for (let x = 20; x < 44; x++) {
  front.data.set([0, 0, 0, 255], (y * 64 + x) * 4);
}
const source = { width: 1024, height: 1024, data: new Uint8ClampedArray(1024 * 1024 * 4) };
for (let y = 64; y < 480; y++) for (let x = 160; x < 352; x++) {
  for (const [dx, dy] of [[512, 0], [0, 512], [512, 512]]) {
    source.data.set([45, 32, 29, 255], ((y + dy) * 1024 + x + dx) * 4);
  }
}
const rubric = { filename: "rubrics/front-v1.md", version: 1, stage: "front", depth: 1, content: "# Fixture" };
const metadata = {
  schema: "biscuit-character-sheet", version: 1, kind: "front",
  source: { width: 1024, height: 1024 }, rubric,
  frontId: null, visualApproved: false, palette: [[0, 0, 0]], checks: checkFrames(front),
};

test("fixed packing is 256x64, preserves every front pixel, locks palette", () => {
  const sheet = packViews(source, front, [[0, 0, 0]]);
  assert.equal(sheet.width, 256);
  assert.equal(sheet.height, 64);
  for (let y = 0; y < 64; y++) {
    assert.deepEqual(sheet.data.slice(y * 1024, y * 1024 + 256), front.data.slice(y * 256, (y + 1) * 256));
  }
  assert.deepEqual(paletteOf(sheet.data), [[0, 0, 0]]);
  assert.equal(technicalPass({ kind: "sheet", checks: checkFrames(sheet) }), true);
  assert.throws(() => sampleCell({ ...source, width: 512 }), /1024/);
});

test("actual alpha and edge checks reject opaque checkerboards, empty and clipped frames", () => {
  const opaque = { ...front, data: new Uint8ClampedArray(front.data.length).fill(255) };
  for (let i = 0; i < opaque.data.length; i += 4) {
    const c = (i / 4) % 2 ? 255 : 0;
    opaque.data.set([c, c, c, 255], i);
  }
  assert.equal(technicalPass({ kind: "front", checks: checkFrames(opaque) }), false);
  assert.equal(checkFrames(opaque)[0].transparent, 0);
  const clipped = { ...front, data: front.data.slice() };
  clipped.data.set([0, 0, 0, 255], 0);
  assert.equal(checkFrames(clipped)[0].edgeContact, true);
  assert.equal(technicalPass({ kind: "front", checks: checkFrames({ ...front, data: new Uint8ClampedArray(front.data.length) }) }), false);
});

test("metadata is strict, references independent of selection, settings invalidate approval", () => {
  const generation = { id: "front", depth: 1, sheet: metadata };
  validateSheetMetadata(metadata, generation);
  const artwork = { generations: [generation], frontApproval: { generationId: "front", depth: 1, projectRevision: 3 } };
  validateSheetReferences(artwork);
  assert.equal(approvalIsCurrent(artwork, { depth: 1, revision: 3 }), true);
  assert.equal(approvalIsCurrent(artwork, { depth: 2, revision: 3 }), false);
  assert.equal(approvalIsCurrent(artwork, { depth: 1, revision: 4 }), false);
  assert.throws(() => validateSheetMetadata({ ...metadata, palette: [[300, 0, 0]] }, generation));
  assert.throws(() => validateSheetReferences({ ...artwork, generations: [] }));
  validateSheetReferences({ generations: [{ id: "legacy" }] });
  const exported = sheetExportMetadata(generation);
  assert.deepEqual(exported.cells[0], { direction: "front", x: 0, y: 0, width: 64, height: 64 });
});

test("runtime rubric uses the actual Markdown source and fails closed", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => new Response(await readFile(new URL(`../${url.slice(2)}`, import.meta.url)));
    const result = await loadRubric("turns", 2);
    assert.equal(result.content, (await readFile(new URL("../rubrics/turns-v2.md", import.meta.url), "utf8"))
      .replaceAll("{{depth}}", "2").replaceAll("{{budget}}", "4"));
    globalThis.fetch = async () => new Response("missing", { status: 404 });
    await assert.rejects(loadRubric("front", 1), /unavailable/);
  } finally { globalThis.fetch = original; }
});

test("area is alpha-aware and deterministic; ink preserves 1/8 off-center strokes, not isolated specks", () => {
  const input = { width: 1024, height: 1024, data: new Uint8ClampedArray(1024 * 1024 * 4) };
  // First block is opaque white with an off-center two-pixel-wide black line:
  // 32/256 = 1/8, while center samples white.
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const c = x < 2 ? 0 : 255;
    input.data.set([c, c, c, 255], (y * 1024 + x) * 4);
  }
  const area = reduceCell(input);
  const ink = reduceCell(input, "ink");
  assert.deepEqual([...sampleCell(input).data.slice(0, 4)], [255, 255, 255, 255]);
  assert.deepEqual([...area.data.slice(0, 4)], [223, 223, 223, 255]);
  assert.deepEqual([...ink.data.slice(0, 4)], [0, 0, 0, 255]);
  assert.equal(ink.width, 64);
  assert.equal(ink.height, 64);
  assert.deepEqual(reduceCell(input, "ink"), ink);
  // 31 pixels is below the exact coverage threshold, not rounded to 1/8.
  input.data.set([255, 255, 255, 255], (15 * 1024 + 1) * 4);
  assert.ok(reduceCell(input, "ink").data[0] > 128);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    input.data.set([255, 255, 255, 255], (y * 1024 + x) * 4);
  }
  input.data.set([0, 0, 0, 255], 0);
  assert.ok(reduceCell(input, "ink").data[0] > 128, "one isolated black speck is not retained as ink");
  // Invisible magenta must not tint 50% opaque white. No background inference.
  input.data.fill(0);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    input.data.set(x < 8 ? [255, 255, 255, 255] : [255, 0, 255, 0], (y * 1024 + x) * 4);
  }
  assert.deepEqual([...reduceCell(input).data.slice(0, 4)], [255, 255, 255, 255]);
  assert.deepEqual([...reduceCell(input, "ink").data.slice(0, 4)], [255, 255, 255, 255]);
  // Partial alpha participates proportionally, not as an unweighted RGB mean.
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    input.data.set(x < 8 ? [255, 0, 0, 255] : [0, 0, 255, 128], (y * 1024 + x) * 4);
  }
  assert.deepEqual([...reduceCell(input).data.slice(0, 4)], [170, 0, 85, 255]);
  input.data.fill(0);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 2; x++) {
    input.data.set([0, 0, 0, 255], (y * 1024 + x) * 4);
  }
  assert.equal(reduceCell(input).data[3], 0, "area cannot promise a thin transparent stroke");
  assert.deepEqual([...reduceCell(input, "ink").data.slice(0, 4)], [0, 0, 0, 255]);
  input.data.fill(0);
  assert.equal(reduceCell(input).data.some(Boolean), false);
  assert.equal(reduceCell(input, "ink").data.some(Boolean), false);
  assert.throws(() => reduceCell(input, "magic"), /Invalid/);
});

test("conversion metadata is bounded and legacy exports retain center sampling", () => {
  const generation = { id: "front", depth: 1, sheet: metadata };
  assert.match(sheetExportMetadata(generation).normalization, /center sample 16x16/);
  const converted = { ...metadata, conversion: { version: 1, method: "area", origin: "local" } };
  validateSheetMetadata(converted, generation);
  assert.match(sheetExportMetadata({ ...generation, sheet: converted }).sourceGeneration.meaning, /no model invocation/);
  for (const conversion of [
    { version: 1, method: "magic", origin: "local" },
    { version: 2, method: "area", origin: "local" },
    { version: 1, method: "area", origin: "local", extra: true },
  ]) assert.throws(() => validateSheetMetadata({ ...metadata, conversion }, generation));
});
