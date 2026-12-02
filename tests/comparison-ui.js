// Accept a Playwright Browser; all data lives in a fresh disposable context.
// No dependency install or live backend/provider calls are needed.
export async function runComparisonUiTests(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const results = [];
  let apiCalls = 0;
  const assert = (value, message) => { if (!value) throw new Error(message); };
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", (route) => { apiCalls++; return route.abort(); });
    await page.goto("http://127.0.0.1:4317/");
    async function create(mode = "normal") {
      return page.evaluate(async (mode) => {
        const storage = await import("./storage.js");
        const sheet = await import("./character-sheet.js");
        const fixtures = await import("./tests/browser-sheet.js");
        const { loadRubric } = await import("./rubric.js");
        const { project, artwork } = await storage.createProject({ name: `Disposable UI ${mode}`, depth: 1 });
        const front = {
          id: crypto.randomUUID(), prompt: "Synthetic fixture only", model: "fixture-no-inference",
          depth: 1, createdAt: Date.now(),
          ...await sheet.normalizeSheet(await fixtures.fixtureImage(), 1, await loadRubric("front", 1)),
        };
        if (mode === "legacy") {
          delete front.sourceBlob;
          delete front.sheet.conversion;
          front.sheet.rubric = {
            ...front.sheet.rubric, filename: "rubrics/front-v1.md", version: 1,
            content: (await fetch("./rubrics/front-v1.md").then((r) => r.text()))
              .replaceAll("{{depth}}", "1").replaceAll("{{budget}}", "2"),
          };
        }
        artwork.generations = Array.from({ length: mode === "limit" ? 20 : 1 }, (_, i) =>
          ({ ...front, id: i ? crypto.randomUUID() : front.id }));
        artwork.frontApproval = { generationId: front.id, depth: 1, projectRevision: project.revision };
        const saved = await storage.saveArtwork(artwork, artwork.revision, project.revision);
        return { projectId: project.id, artworkId: artwork.id, revision: saved.revision, frontId: front.id,
          route: `#project/${project.id}/artwork/${artwork.id}` };
      }, mode);
    }
    const dialog = page.locator("#source-compare-dialog");
    const compare = () => page.getByRole("button", { name: "Compare source / 64px", exact: true });
    const radio = (name) => dialog.getByRole("radio", { name, exact: true });
    const save = () => dialog.getByRole("button", { name: "Save as new candidate", exact: true });
    async function open(fixture) {
      if (fixture) await page.goto(`http://127.0.0.1:4317/${fixture.route}`);
      await compare().click();
      await dialog.getByText("Choose a conversion, then explicitly save.", { exact: false }).waitFor();
    }
    async function state(fixture) {
      return page.evaluate(async (f) => {
        const { getArtwork } = await import("./storage.js");
        const a = await getArtwork(f.projectId, f.artworkId);
        return { count: a.generations.length, revision: a.revision,
          method: a.generations.at(-1).sheet.conversion?.method,
          approval: a.frontApproval.generationId, approved: a.generations.at(-1).sheet.visualApproved,
          source: Boolean(a.generations[0].sourceBlob), message: document.querySelector("#chat-status").textContent };
      }, fixture);
    }
    const fixture = await create();
    await open(fixture);
    assert(await dialog.locator("h2").evaluate((e) => e === document.activeElement), "initial heading focus");
    assert(await dialog.locator(".comparison-images figure").count() === 4, "source/current/ink/center shown");
    await radio("Ink / outline preserving").check();
    let saved = await state(fixture);
    assert(saved.revision === fixture.revision && saved.count === 1, "preview and selection must not write");
    await dialog.getByRole("button", { name: "Show 64px grid", exact: true }).click();
    async function geometry(expected) {
      const measured = await dialog.evaluate((e) => ({
        overflow: e.scrollWidth > e.clientWidth,
        widths: [...e.querySelectorAll(".comparison-pixels img")].map((i) => i.getBoundingClientRect().width),
        font: getComputedStyle(e).fontFamily,
        stroke: getComputedStyle(e.querySelector("path")).stroke,
      }));
      assert(!measured.overflow && measured.widths.every((w) => w === expected), "integer scale / no horizontal overflow");
      assert(measured.font.includes("Silkscreen"), "shared font");
      return measured;
    }
    await geometry(256);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    assert((await geometry(256)).stroke === "rgb(255, 255, 255)", "grid tracks dark theme");
    await page.setViewportSize({ width: 320, height: 740 });
    await geometry(192);
    await page.keyboard.press("Escape");
    assert(await compare().evaluate((e) => e === document.activeElement), "Escape restores trigger focus");
    results.push("Desktop / 390px / 320px dark integer rendering, grid, focus, preview without writes");

    await open();
    await radio("Ink / outline preserving").check();
    const guards = await page.evaluate(() => {
      const original = IDBObjectStore.prototype.put;
      window.restoreFixturePut = () => { IDBObjectStore.prototype.put = original; };
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "artworks") throw new DOMException("Synthetic quota failure", "QuotaExceededError");
        return original.apply(this, args);
      };
      const d = document.querySelector("#source-compare-dialog");
      [...d.querySelectorAll("button")].find((b) => b.textContent === "Save as new candidate").click();
      const cancel = new Event("cancel", { cancelable: true });
      d.dispatchEvent(cancel);
      return { blocked: cancel.defaultPrevented, busy: d.getAttribute("aria-busy"),
        closeDisabled: [...d.querySelectorAll("button")].find((b) => b.textContent === "Close").disabled };
    });
    assert(guards.blocked && guards.busy === "true" && guards.closeDisabled, "busy Escape/Close guards");
    await dialog.getByText("Not saved.", { exact: false }).waitFor();
    saved = await state(fixture);
    assert(saved.count === 1 && saved.revision === fixture.revision && saved.source &&
      !saved.message.includes("Local candidate saved"), "save failure retains source/history without success message");
    await page.evaluate(() => window.restoreFixturePut());
    await save().click();
    await dialog.waitFor({ state: "hidden" });
    saved = await state(fixture);
    assert(saved.count === 2 && saved.method === "ink" && !saved.approved && saved.approval === fixture.frontId,
      "explicit retry persists new unapproved ink candidate, original approval unchanged");
    await page.reload();
    await open();
    assert(await radio("Ink / outline preserving").isChecked(), "method selection survives reload");
    await radio("Area average").check();
    await page.evaluate(async (f) => {
      const s = await import("./storage.js");
      const a = await s.getArtwork(f.projectId, f.artworkId);
      await s.saveArtwork({ ...a, name: "External edit" }, a.revision);
    }, fixture);
    await save().click();
    await dialog.getByText("Not saved.", { exact: false }).waitFor();
    assert((await state(fixture)).count === 2, "stale artwork does not overwrite");
    await page.keyboard.press("Escape");
    results.push("Quota failure/retry, no inherited approval, reload method persistence, stale artwork guard");

    await page.reload();
    await open();
    await radio("Area average").check();
    await page.evaluate(async (f) => {
      const s = await import("./storage.js");
      const p = await s.getProject(f.projectId);
      await s.updateProject(p.id, p.revision, { depth: 2 });
    }, fixture);
    await save().click();
    await dialog.getByText("Not saved.", { exact: false }).waitFor();
    assert((await state(fixture)).count === 2, "stale depth must not save");
    await page.keyboard.press("Escape");
    await page.reload();
    await compare().click();
    await dialog.getByText("Project depth differs", { exact: false }).waitFor();
    assert(!await save().isVisible(), "old depth cannot silently reconvert");
    await page.keyboard.press("Escape");
    results.push("Stale project/depth rejection; old-depth output remains unchanged");

    const historical = await create("legacy");
    await page.goto(`http://127.0.0.1:4317/${historical.route}`);
    await compare().click();
    await dialog.getByText("Original source unavailable for this older version.", { exact: false }).waitFor();
    assert(await dialog.locator(".comparison-source").count() === 0 &&
      await dialog.locator(".comparison-pixels").count() === 1 && !await save().isVisible(),
    "no fake original or conversion for historical source-free outputs");
    await page.keyboard.press("Escape");
    const limit = await create("limit");
    await open(limit);
    await radio("Ink / outline preserving").check();
    await save().click();
    await dialog.getByText("This artwork has 20 versions.", { exact: false }).waitFor();
    saved = await state(limit);
    assert(saved.count === 20 && saved.revision === limit.revision, "20-version limit leaves history unchanged");
    assert(apiCalls === 0 && errors.length === 0, "no API calls or page errors");
    results.push("Historical source unavailable, 20-version cap, zero API calls or page errors");
    return { results, apiCalls };
  } finally { await context.close(); }
}
