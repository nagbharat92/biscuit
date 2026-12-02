// Run only in a disposable browser context on 127.0.0.1:4317. No provider calls.
import * as sheet from "../character-sheet.js";
import * as storage from "../storage.js";
import { makeBackup, restoreBackup } from "../backup.js";
import { encodePng, generateImage } from "../generation.js";
import { loadRubric, renderMarkdown } from "../rubric.js";

function assert(value, message) { if (!value) throw new Error(message); }
async function rejects(action, message) {
  let rejected = false;
  try { await action(); } catch { rejected = true; }
  assert(rejected, message);
}

export async function fixtureImage(stage = "front", opaque = false) {
  const width = 1024;
  const data = new Uint8ClampedArray(width * width * 4);
  if (opaque) {
    for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
      const c = (Math.floor(x / 32) + Math.floor(y / 32)) % 2 ? 255 : 0;
      data.set([c, c, c, 255], (y * width + x) * 4);
    }
  } else {
    const size = stage === "front" ? 1024 : 512;
    const step = size / 64;
    for (const [cx, cy] of stage === "front" ? [[0, 0]] : [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      for (let y = 8 * step; y < 60 * step; y++) for (let x = 20 * step; x < 44 * step; x++) {
        // White is an intentional character detail, never removed as a background.
        const color = x < 32 * step ? 0 : 255;
        data.set([color, color, color, 255], ((cy * size + y) * width + cx * size + x) * 4);
      }
    }
  }
  return sheet.writePixels({ width, height: width, data });
}

export async function fixtureResponse(request) {
  return {
    image: { base64: await encodePng(await fixtureImage(request.sheetStage)) },
    model: "fixture-no-inference", instructions: request.instructions, rubric: request.rubric,
  };
}

export async function runBrowserTests() {
  const results = [];
  const source = await fixtureImage();
  const rubric = await loadRubric("front", 1);
  const front = {
    id: crypto.randomUUID(), prompt: "Fixture", depth: 1, model: "fixture", createdAt: Date.now(),
    ...(await sheet.normalizeSheet(source, 1, rubric)),
  };
  assert(sheet.technicalPass(front.sheet), "front technical pass");
  assert(front.sheet.palette.length === 2, "white detail and black retained");
  assert(front.sheet.conversion.method === "area", "new default is area");
  assert(await encodePng(front.sourceBlob) === await encodePng(source), "original provider PNG bytes retained exactly");
  await sheet.verifySheetPixels(front, [front]);
  results.push("64px front + alpha/palette verified");
  const linePixels = await sheet.readPixels(source);
  for (let y = 20 * 16; y < 21 * 16; y++) for (let x = 36 * 16; x < 36 * 16 + 2; x++) {
    linePixels.data.set([0, 0, 0, 255], (y * 1024 + x) * 4);
  }
  const lineSource = await sheet.writePixels(linePixels);
  const conversions = {};
  for (const method of ["area", "ink", "center"]) {
    conversions[method] = await sheet.normalizeSheet(lineSource, 1, rubric, undefined, method, "local");
    const decoded = await sheet.readPixels(conversions[method].blob);
    assert(decoded.width === 64 && decoded.height === 64 && conversions[method].sheet.palette.length <= 2, "logical dimensions and palette");
    assert(decoded.data[(20 * 64 + 36) * 4] === (method === "ink" ? 0 : 255), "only coverage heuristic retains off-center 1/8 dark stroke");
  }
  await rejects(() => sheet.verifySheetPixels({
    ...front, ...conversions.area, sheet: { ...conversions.area.sheet, conversion: { version: 1, method: "ink", origin: "local" } },
  }, []), "reject forged valid method when output differs from source conversion");
  results.push("actual PNG conversion: 1/8 off-center ink retained vs area/center, strict method/pixel verification");
  const turnsRubric = await loadRubric("turns", 1);
  const turns = {
    id: crypto.randomUUID(), prompt: "Views", depth: 1, model: "fixture", createdAt: Date.now(),
    ...(await sheet.normalizeSheet(await fixtureImage("turns"), 1, turnsRubric, front)),
  };
  await sheet.verifySheetPixels(turns, [front, turns]);
  assert(sheet.technicalPass(turns.sheet), "turns technical pass");
  assert((await sheet.readPixels(turns.blob)).width === 256, "exact sheet width");
  results.push("256x64 packing + decoded front pixel equality");
  const opaque = await sheet.normalizeSheet(await fixtureImage("front", true), 1, rubric);
  assert(!sheet.technicalPass(opaque.sheet), "opaque checkerboard rejected");
  const wrong = await sheet.writePixels({ width: 128, height: 128, data: new Uint8ClampedArray(128 * 128 * 4) });
  const raw = await sheet.normalizeSheet(wrong, 1, rubric);
  assert(raw.sheet.kind === "raw" && raw.blob === wrong, "malformed layout raw image recovered");
  const transparent = await sheet.writePixels({ width: 1024, height: 1024, data: new Uint8ClampedArray(1024 * 1024 * 4) });
  const empty = await sheet.normalizeSheet(transparent, 1, rubric);
  assert(empty.sheet.kind === "raw" && /transparent/.test(empty.sheet.failureReason), "empty normalization preserves source with descriptive reason");
  assert(await encodePng(empty.blob) === await encodePng(transparent), "failed empty output raw bytes retained");
  results.push("opaque checkerboard and wrong-size recovery");

  const doc = document.createElement("div");
  renderMarkdown("# Safe\n- <img src=x onerror=alert(1)>\n- [link](https://bad.invalid)\n\n## More", doc);
  assert(doc.querySelectorAll("li").length === 2 && !doc.querySelector("img,a,script"), "safe semantic Markdown");
  results.push("Markdown real list, no HTML or links executed");
  const { project, artwork } = await storage.createProject({ name: "Disposable sheet test", depth: 1 });
  artwork.generations = [front, turns, {
    id: crypto.randomUUID(), prompt: "Legacy", model: "fixture", depth: 1, createdAt: Date.now(), blob: source,
  }];
  artwork.frontApproval = { generationId: front.id, depth: 1, projectRevision: project.revision };
  const saved = await storage.saveArtwork(artwork, artwork.revision, project.revision);
  const loaded = await storage.getArtwork(project.id, artwork.id);
  assert(loaded.generations[0].sheet.rubric.content === rubric.content, "storage rubric preserved");
  assert(sheet.approvalIsCurrent(loaded, project), "front approval preserved");
  assert(!loaded.generations[2].sheet, "legacy untouched");
  assert(await encodePng(loaded.generations[0].sourceBlob) === await encodePng(source), "source bytes survive IndexedDB");
  const oversizedSource = structuredClone(loaded);
  oversizedSource.generations[0].sourceBlob = new Blob([new Uint8Array(16 * 1024 * 1024 + 1)], { type: "image/png" });
  await rejects(() => storage.saveArtwork(oversizedSource, oversizedSource.revision, project.revision), "reject source above 16 MB before decode");
  const wrongDimensions = structuredClone(loaded);
  wrongDimensions.generations[0].sourceBlob = wrong;
  await rejects(() => storage.saveArtwork(wrongDimensions, wrongDimensions.revision, project.revision), "reject source dimensions before saving");
  const backup = await makeBackup(project.id);
  const imported = await restoreBackup(backup.blob);
  assert(sheet.approvalIsCurrent(imported.artwork, imported.project), "import approval remapped");
  await sheet.verifySheetPixels(imported.artwork.generations[1], imported.artwork.generations);
  assert(imported.artwork.generations[0].sheet.rubric.content === rubric.content, "backup rubric snapshot preserved");
  assert(await encodePng(imported.artwork.generations[0].sourceBlob) === await encodePng(source), "source bytes survive backup");
  assert(await encodePng(imported.artwork.generations[1].sourceBlob) === await encodePng(turns.sourceBlob), "views source bytes survive backup");
  const forged = JSON.parse(await backup.blob.text());
  forged.artworks[0].generations[1].sheet.palette = [[90, 1, 2]];
  await rejects(() => restoreBackup(new Blob([JSON.stringify(forged)])), "reject forged palette");
  const forgedFront = JSON.parse(await backup.blob.text());
  forgedFront.artworks[0].generations[1].sheet.frontId = "missing";
  await rejects(() => restoreBackup(new Blob([JSON.stringify(forgedFront)])), "reject missing front");
  for (const mutate of [
    (value) => { value.sourceBase64 = ""; },
    (value) => { value.sourceBase64 = "not a PNG"; },
    (value) => { value.sheet.source.width = 512; },
    (value) => { value.sheet.conversion.method = "magic"; },
    (value) => { value.sheet.conversion.version = 2; },
    (value) => { delete value.sourceBase64; },
  ]) {
    const forgedSource = JSON.parse(await backup.blob.text());
    mutate(forgedSource.artworks[0].generations[0]);
    await rejects(() => restoreBackup(new Blob([JSON.stringify(forgedSource)])), "reject forged source or conversion");
  }
  const mismatchedSource = JSON.parse(await backup.blob.text());
  mismatchedSource.artworks[0].generations[0].sourceBase64 = await encodePng(await fixtureImage("front", true));
  await rejects(() => restoreBackup(new Blob([JSON.stringify(mismatchedSource)])), "reject source with same dimensions but mismatched conversion pixels");
  const driftedViews = await sheet.readPixels(turns.blob);
  driftedViews.data.set([255, 255, 255, 255], (10 * 256 + 25) * 4);
  await rejects(async () => sheet.verifySheetPixels({ ...turns, blob: await sheet.writePixels(driftedViews) }, [front, turns]),
    "reject approved front pixel drift");
  const before = await storage.getArtwork(imported.project.id, imported.artwork.id);
  const originalFetchForLocal = window.fetch;
  let localApiCalls = 0;
  try {
    window.fetch = (url, options) => {
      if (String(url).includes("/api/") || String(url).startsWith("./api/")) {
        localApiCalls++;
        throw new Error("No API call permitted for local conversions.");
      }
      return originalFetchForLocal(url, options);
    };
    const converted = await sheet.normalizeSheet(source, 1, rubric, undefined, "ink", "local");
    before.generations.push({
      ...front, ...converted, id: crypto.randomUUID(), createdAt: Date.now(),
    });
    const previousApproval = structuredClone(before.frontApproval);
    const locallySaved = await storage.saveArtwork(before, before.revision, imported.project.revision);
    const localBackup = await makeBackup(imported.project.id);
    const localImported = await restoreBackup(localBackup.blob);
    assert(localImported.artwork.generations.at(-1).sheet.conversion.method === "ink", "local method persisted and backed up");
    assert(!localImported.artwork.generations.at(-1).sheet.visualApproved, "approval not inherited");
    assert(JSON.stringify(locallySaved.frontApproval) === JSON.stringify(previousApproval), "previous approval unchanged");
    assert(await encodePng(locallySaved.generations[0].blob) === await encodePng(front.blob), "old pixels unchanged");
    assert(localApiCalls === 0, "no API calls for normalize / save / backup");
  } finally { window.fetch = originalFetchForLocal; }
  // A historical sheet really has no source; never reconstruct one on read/save.
  const historical = structuredClone(front);
  delete historical.sourceBlob;
  delete historical.sheet.conversion;
  historical.id = crypto.randomUUID();
  historical.sheet.rubric = { ...rubric, filename: "rubrics/front-v1.md", version: 1,
    content: (await originalFetchForLocal("./rubrics/front-v1.md").then((r) => r.text())).replaceAll("{{depth}}", "1").replaceAll("{{budget}}", "2") };
  const historicalArtwork = await storage.getArtwork(imported.project.id, imported.artwork.id);
  historicalArtwork.generations.push(historical);
  const savedHistorical = await storage.saveArtwork(historicalArtwork, historicalArtwork.revision, imported.project.revision);
  assert(!savedHistorical.generations.at(-1).sourceBlob && !savedHistorical.generations.at(-1).sheet.conversion, "historical sheet remains source-free");
  const historicImport = await restoreBackup((await makeBackup(imported.project.id)).blob);
  assert(!historicImport.artwork.generations.at(-1).sourceBlob &&
    historicImport.artwork.generations.at(-1).sheet.rubric.version === 1, "source-free historical v1 survives backup unchanged");
  results.push("retained source byte equality, local ink save/backup without API, forged source rejection and historical center history");
  const changed = await storage.updateProject(project.id, project.revision, { depth: 2 });
  assert(!sheet.approvalIsCurrent(loaded, changed), "depth invalidates front approval");
  await rejects(() => storage.saveArtwork(saved, saved.revision, project.revision), "reject stale project approval write");
  await rejects(() => storage.saveArtwork(artwork, artwork.revision), "reject stale artwork write");
  const changedBack = await storage.updateProject(project.id, changed.revision, { depth: 1 });
  assert(!sheet.approvalIsCurrent(loaded, changedBack), "changing depth back doesn't resurrect approval");
  results.push("IndexedDB + backup roundtrip, strict reference validation, stale/depth guards and legacy history");

  const originalFetch = window.fetch;
  let calls = 0;
  let requestFront = front;
  try {
    window.fetch = async (url, options) => {
      if (String(url).endsWith("api/generate")) {
        calls++;
        const request = JSON.parse(options.body);
        assert(request.rubric.content === turnsRubric.content, "exact shown rubric sent");
        assert(request.currentImage.base64 === await encodePng(requestFront.blob), "approved front is edit anchor");
        return Response.json(await fixtureResponse(request));
      }
      return originalFetch(url, options);
    };
    for (const candidate of [front, { ...front, ...conversions.ink }]) {
      requestFront = candidate;
      const beforeCalls = calls;
      const result = await generateImage({
        prompt: "Views", depth: 1, notes: "", references: [], currentImage: candidate,
        instructions: project.instructions, sheetStage: "turns", rubric: turnsRubric,
      });
      assert(calls === beforeCalls + 1 && result.sheet.kind === "sheet", "one intercepted submission, no retry");
      assert(result.sheet.conversion.method === candidate.sheet.conversion.method, "views use the approved front's method");
      await sheet.verifySheetPixels({ ...turns, ...result }, [candidate]);
    }
    results.push("actual generateImage rubric/anchor parity, inherited area/ink method, one intercepted request per invocation");
  } finally { window.fetch = originalFetch; }
  // Browser-decodable PNG with inert trailing fixture bytes: exercise the
  // source budget without changing dimensions or making a provider request.
  const padded = new Blob([source, new Uint8Array(4 * 1024 * 1024 - source.size)], { type: "image/png" });
  const budget = await storage.createProject({ name: "Disposable source budget", depth: 1 });
  const budgetFront = { ...front, ...await sheet.normalizeSheet(padded, 1, rubric) };
  budget.artwork.generations = Array.from({ length: 13 }, () => ({ ...budgetFront, id: crypto.randomUUID() }));
  await storage.saveArtwork(budget.artwork, budget.artwork.revision, budget.project.revision);
  await rejects(() => makeBackup(budget.project.id), "source bytes must count toward the 64 MB backup budget");
  results.push("16 MB source limit, dimensions and 64 MB source-inclusive backup budget");
  return { results, projectId: imported.project.id, artworkId: imported.artwork.id };
}
