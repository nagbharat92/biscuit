import { createButton, createDocumentDialog, createRadio, createStatus } from "./design-system/components.js";
import { CONVERSIONS, normalizeSheet } from "./character-sheet.js";

export function createSourceCompare({ onSave, download }) {
  const modal = createDocumentDialog({ id: "source-compare-dialog", title: "Source / 64px comparison" });
  modal.dialog.classList.add("source-compare-dialog");
  document.body.append(modal.dialog);
  const closeButton = modal.dialog.querySelector(".dialog-content > button");
  let busy = false;
  const urls = [];
  const status = createStatus({ id: "source-compare-status" });
  function setBusy(value) {
    busy = value;
    closeButton.disabled = value;
    modal.dialog.setAttribute("aria-busy", String(value));
  }
  modal.dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
  modal.dialog.addEventListener("close", () => {
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
    modal.body.replaceChildren();
  });
  const paragraph = (text) => {
    const p = document.createElement("p");
    p.className = "body-text";
    p.textContent = text;
    return p;
  };
  function figure(blob, text, logical = true) {
    const element = document.createElement("figure");
    const caption = document.createElement("figcaption");
    caption.className = "meta-text";
    caption.textContent = text;
    const frame = document.createElement("div");
    frame.className = logical ? "comparison-pixels" : "comparison-source";
    const image = new Image();
    image.alt = text;
    image.src = URL.createObjectURL(blob);
    urls.push(image.src);
    frame.append(image);
    if (logical) {
      const grid = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      grid.setAttribute("viewBox", "0 0 256 256");
      grid.setAttribute("class", "comparison-grid");
      grid.setAttribute("aria-hidden", "true");
      const lines = document.createElementNS("http://www.w3.org/2000/svg", "path");
      lines.setAttribute("d", Array.from({ length: 64 }, (_, i) => {
        const at = i * 4 + 0.5;
        return `M${at} 0V256M0 ${at}H256`;
      }).join(""));
      lines.setAttribute("stroke", "currentColor");
      lines.setAttribute("fill", "none");
      grid.append(lines);
      frame.append(grid);
    }
    element.append(caption, frame);
    return element;
  }
  return {
    get busy() { return busy; },
    close() { if (!busy) modal.dialog.close(); },
    async open(trigger, target) {
      if (modal.dialog.open || busy) return;
      const generation = target.generation;
      const sheet = generation.sheet;
      modal.body.replaceChildren();
      status.textContent = "";
      modal.open(trigger);
      setBusy(true);
      const content = document.createElement("div");
      content.className = "comparison-images";
      const logical = sheet.kind === "front";
      const currentMethod = sheet.conversion?.method ?? "center";
      modal.body.append(paragraph(
        "Compare provider defects with conversion loss. Local previews do not call Azure or change saved art. Saving adds an unapproved candidate; your approved front stays unchanged."),
      paragraph("Area can lose thin details. Ink quantizes first and keeps dark ink covering at least 1/8 of a block and its opaque area; it can thicken lines or retain noise. Center discards all but one pixel per block. No AI reconstruction or quality guarantee."),
      paragraph("64px candidates use 4x integer scale (3x on narrow screens). Source preview is scaled; download it for original pixels."),
      content);
      let chosen = currentMethod;
      const candidates = new Map();
      const choices = document.createElement("fieldset");
      choices.className = "sheet-workflow";
      const legend = document.createElement("legend");
      legend.textContent = "Conversion for new candidate";
      choices.append(legend);
      const save = createButton({ label: "Save as new candidate", primary: true, disabled: true });
      const gridButton = createButton({ label: "Show 64px grid", disabled: !logical });
      gridButton.setAttribute("aria-pressed", "false");
      gridButton.addEventListener("click", () => {
        const active = modal.body.classList.toggle("show-comparison-grid");
        gridButton.setAttribute("aria-pressed", String(active));
        gridButton.textContent = active ? "Hide 64px grid" : "Show 64px grid";
      });
      modal.body.classList.remove("show-comparison-grid");
      const sourceDownload = createButton({ label: "Download source PNG", disabled: !generation.sourceBlob });
      sourceDownload.addEventListener("click", () => download(generation.sourceBlob, "provider-source.png"));
      modal.body.append(sourceDownload, gridButton, choices, save, status);
      save.addEventListener("click", async () => {
        if (busy || !candidates.has(chosen) || chosen === currentMethod) return;
        setBusy(true);
        save.disabled = true;
        choices.disabled = true;
        status.textContent = "Saving local candidate...";
        try {
          await onSave(target, candidates.get(chosen));
          setBusy(false);
          modal.dialog.close();
        } catch (error) {
          status.textContent = `Not saved. ${error.message}`;
        } finally {
          setBusy(false);
          choices.disabled = false;
          save.disabled = chosen === currentMethod;
        }
      });
      try {
        if (generation.sourceBlob) {
          content.append(figure(generation.sourceBlob,
            `Source: ${sheet.source.width} × ${sheet.source.height} actual pixels (scaled preview)`, false));
        } else content.append(paragraph("Original source unavailable for this older version. The 64px output is not an original; it has not been reconstructed."));
        content.append(figure(generation.blob, logical ?
          `Current: 64 × 64 · ${CONVERSIONS[currentMethod]} · ${generation.depth}-bit` :
          `Current raw: ${sheet.source.width} × ${sheet.source.height}`, logical));
        if (!generation.sourceBlob || !target.canConvert || sheet.source.width !== 1024 || sheet.source.height !== 1024) {
          choices.hidden = save.hidden = true;
          if (!target.canConvert) status.textContent = "Project depth differs from this version. Reload current settings; old-depth output cannot be reconverted silently.";
          return;
        }
        status.textContent = "Computing local comparisons...";
        for (const method of Object.keys(CONVERSIONS)) {
          const output = await normalizeSheet(generation.sourceBlob, generation.depth, sheet.rubric, undefined, method, "local");
          candidates.set(method, output);
          const label = document.createElement("label");
          const radio = createRadio({
            name: "local-conversion", value: method, label: CONVERSIONS[method],
            checked: method === currentMethod,
          });
          radio.disabled = output.sheet.kind !== "front";
          label.append(radio, document.createTextNode(CONVERSIONS[method]));
          choices.append(label);
          radio.addEventListener("change", () => {
            chosen = method;
            save.disabled = method === currentMethod;
          });
          if (method !== currentMethod) {
            content.append(output.sheet.kind === "front" ?
              figure(output.blob, `${CONVERSIONS[method]}: 64 × 64 · ${generation.depth}-bit`) :
              paragraph(`${CONVERSIONS[method]}: ${output.sheet.failureReason}`));
          }
        }
        status.textContent = "Choose a conversion, then explicitly save. Previewing does not approve or replace anything.";
      } catch (error) {
        status.textContent = `Comparison failed. Source and current candidate are unchanged. ${error.message}`;
        save.disabled = true;
      } finally { setBusy(false); }
    },
  };
}
