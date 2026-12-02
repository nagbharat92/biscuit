import {
  createButton, createConfirmDialog, createDisclosure, createEmptyState, createMessage, createNameDialog, createPageHeader,
  createPromptField, createReadOnlyDocument, createReferenceItem, createSaveStatus, createSettingRow, createStatus,
  createDocumentDialog, createRadio,
} from "./design-system/components.js";
import { createAutosave } from "./autosave.js";
import { getProject, getArtwork, saveArtwork } from "./storage.js";
import { ImageInputError, validateReference } from "./images.js";
import { namedAction } from "./ui-errors.js";
import { backendStatus, generateImage, GenerationError } from "./generation.js";
import { loadRubric, renderMarkdown, RubricError } from "./rubric.js";
import { approvalIsCurrent, technicalPass, sheetExportMetadata, verifySheetPixels, CONVERSIONS } from "./character-sheet.js";
import { createSourceCompare } from "./source-compare.js";

export function initializeWorkbench({ onBack, onError, onSaved }) {
  const byId = (id) => document.getElementById(id);
  const chatHeader = createPageHeader({
    id: "chat-header", title: "Chat", titleId: "chat-heading", level: 2,
    backLabel: "Back to project", onBack,
  });
  chatHeader.header.classList.add("chat-header");
  document.querySelector(".chat-panel").prepend(chatHeader.header);
  byId("prompt-slot").append(createPromptField({
    id: "message-input", label: "Describe your character or an edit", describedBy: "chat-status",
  }));
  byId("composer-actions").append(
    createButton({ id: "add-reference", label: "+ Reference" }),
    createButton({ id: "send-message", label: "Generate", type: "submit", primary: true, disabled: true }),
  );
  const chatStatus = createStatus({ id: "chat-status" });
  chatStatus.classList.add("chat-status");
  byId("chat-status-slot").append(chatStatus);
  const saveStatus = createSaveStatus({ id: "save-status" });
  byId("save-status-slot").append(saveStatus.element);
  byId("conversation").prepend(createEmptyState({
    id: "conversation-empty", kind: "conversation", text: "Start with an idea.",
  }));
  byId("artboard").append(createEmptyState({
    id: "canvas-empty", kind: "canvas", text: "Your character goes here.",
  }));

  let artwork;
  let project;
  let autosave;
  let pendingUpload;
  let generating = false;
  let preparing = false;
  let imageUrl;
  let selectedVersion = 0;
  let mode = "image";
  const urls = new Map();
  const messageInput = byId("message-input");
  const generationDialog = createConfirmDialog({
    id: "generation-dialog", title: "Send to Azure?",
    description: "To: biscuit-image in your Foundry project. Pay-per-use; processing may occur globally. This request contains details from your private data. Confirm before sending.",
    confirmLabel: "Generate image",
  });
  const requestPreview = document.createElement("div");
  requestPreview.className = "generation-request-preview";
  const requestPrompt = document.createElement("p");
  requestPrompt.className = "body-text";
  const requestNotes = document.createElement("p");
  requestNotes.className = "body-text";
  const requestBrief = document.createElement("p");
  requestBrief.className = "body-text";
  const requestImages = document.createElement("div");
  requestImages.className = "generation-reference-preview";
  const requestInstructions = createReadOnlyDocument({ label: "Project instructions", text: "" });
  const requestRubric = document.createElement("div");
  requestPreview.append(requestPrompt, requestNotes, requestBrief, requestImages, requestInstructions, requestRubric);
  generationDialog.dialog.querySelector(".dialog-content").insertBefore(requestPreview, generationDialog.status);
  document.body.append(generationDialog.dialog);
  const versionToolbar = document.createElement("div");
  versionToolbar.className = "action-group generation-toolbar";
  const previousVersion = createButton({ label: "Previous" });
  const nextVersion = createButton({ label: "Next" });
  const downloadImage = createButton({ label: "Download PNG" });
  const versionStatus = createStatus({ id: "version-status" });
  const approveImage = createButton({ label: "Approve front" });
  const downloadMetadata = createButton({ label: "Download metadata" });
  const zoomButton = createButton({ label: "Zoom: 2x" });
  const compareButton = createButton({ label: "Compare source / 64px" });
  const downloadSource = createButton({ label: "Download source" });
  let zoom = 2;
  versionToolbar.append(previousVersion, versionStatus, nextVersion, downloadImage, downloadMetadata, approveImage, zoomButton, compareButton, downloadSource);
  document.querySelector(".canvas-panel").prepend(versionToolbar);
  const sheetStatus = createStatus({ id: "sheet-review-status" });
  sheetStatus.classList.add("sheet-review-status");
  versionToolbar.after(sheetStatus);
  const workflow = document.createElement("fieldset");
  workflow.className = "sheet-workflow";
  const legend = document.createElement("legend");
  legend.className = "meta-text";
  legend.textContent = "Generation mode";
  workflow.append(legend);
  const modes = [];
  for (const [value, label] of [["image", "Image / edit"], ["front", "Sheet: front"], ["turns", "Sheet: views"]]) {
    const control = createRadio({ name: "generation-mode", value, label, checked: value === mode });
    const text = document.createElement("label");
    text.append(control, document.createTextNode(label));
    workflow.append(text);
    modes.push(control);
    control.addEventListener("change", () => {
      mode = value;
      chatStatus.textContent = value === "image" ? "Image edits use the selected version." :
        value === "front" ? "Generate a 64 x 64 front, review, then approve it." :
          "Generate remaining views from the approved front, not the selected version. Review the result manually.";
    });
  }
  const sourceCompare = createSourceCompare({
    download,
    onSave: async (target, output) => {
      await flush();
      const [latestProject, latestArtwork] = await Promise.all([
        getProject(project.id), getArtwork(project.id, artwork.id),
      ]);
      if (!latestProject || !latestArtwork || latestProject.revision !== target.projectRevision ||
          latestProject.depth !== target.generation.depth || artwork.id !== target.artworkId ||
          latestArtwork.revision !== target.artworkRevision || artwork.revision !== target.artworkRevision) {
        throw new Error("Project settings or artwork changed. Close and reload before comparing again.");
      }
      if (artwork.generations.length >= 20) throw new Error("This artwork has 20 versions. Start another artwork.");
      if (output.sheet.kind !== "front") throw new Error("Conversion did not produce a front candidate.");
      const snapshot = structuredClone(artwork);
      const candidate = {
        id: crypto.randomUUID(), prompt: target.generation.prompt, depth: target.generation.depth,
        createdAt: Date.now(), model: target.generation.model,
        ...(target.generation.instructions ? { instructions: target.generation.instructions } : {}),
        ...output,
      };
      snapshot.generations.push(candidate);
      await verifySheetPixels(candidate, snapshot.generations);
      const saved = await saveArtwork(snapshot, artwork.revision, latestProject.revision);
      artwork = saved;
      selectedVersion = saved.generations.length - 1;
      saveStatus.set("saved");
      onSaved();
      renderImage();
      chatStatus.textContent = "Local candidate saved. Front approval was not changed. Review before approving.";
    },
  });
  compareButton.addEventListener("click", () => {
    if (preparing || generating || sourceCompare.busy) return;
    const generation = artwork.generations[selectedVersion];
    sourceCompare.open(compareButton, {
      generation: structuredClone(generation), projectRevision: project.revision,
      artworkRevision: artwork.revision, artworkId: artwork.id,
      canConvert: generation.depth === project.depth,
    });
  });
  downloadSource.addEventListener("click", () => download(artwork.generations[selectedVersion].sourceBlob, "provider-source.png"));
  const rubricButton = createButton({ label: "Model rubric", id: "model-rubric" });
  workflow.append(rubricButton);
  document.querySelector(".canvas-panel").prepend(workflow);
  const rubricDialog = createDocumentDialog({ id: "model-rubric-dialog", title: "Model rubric" });
  document.body.append(rubricDialog.dialog);
  rubricButton.addEventListener("click", async () => {
    if (preparing || generating) return;
    rubricDialog.body.textContent = "Loading...";
    rubricDialog.open(rubricButton);
    try {
      project = await getProject(project.id);
      if (!project) throw new Error("Project no longer exists.");
      const rubric = await loadRubric(mode === "turns" ? "turns" : "front", project.depth);
      renderMarkdown(rubric.content, rubricDialog.body);
      if (mode === "image") {
        const note = document.createElement("p");
        note.textContent = "This rubric applies only in Sheet: front mode. Image / edit uses Project instructions shown in its confirmation.";
        rubricDialog.body.prepend(note);
      }
    } catch (error) { rubricDialog.body.textContent = error.message; }
  });
  const generatedImage = new Image();
  generatedImage.width = 1024;
  generatedImage.height = 1024;
  generatedImage.className = "generated-artwork";
  generatedImage.alt = "Generated artwork";
  generatedImage.hidden = true;
  const preview = document.createElement("div");
  preview.className = "sheet-preview";
  const directionLabels = document.createElement("div");
  directionLabels.className = "sheet-direction-labels meta-text";
  const frameSpec = document.createElement("p");
  frameSpec.className = "meta-text sheet-frame-spec";
  const frame = document.createElement("div");
  frame.className = "sheet-image-frame";
  const grid = document.createElement("div");
  grid.className = "sheet-grid";
  grid.setAttribute("aria-hidden", "true");
  frame.append(generatedImage, grid);
  preview.append(frameSpec, directionLabels, frame);
  byId("artboard").append(preview);
  const outputNote = createDisclosure({
    label: "Output",
    text: "",
  });
  outputNote.classList.add("generation-output-note");
  document.querySelector(".canvas-panel").append(outputNote);
  let confirmedRequest;
  const requestUrls = [];
  const approvalDialog = createConfirmDialog({
    id: "sheet-approval-dialog", title: "Approve visual review?",
    description: "I reviewed identity, outfit, pose, scale, baseline, clipping, background and pixel quality. Technical checks alone do not prove these. Front approval locks these exact pixels and their palette; settings changes invalidate it for new sheets.",
    confirmLabel: "Approve",
  });
  document.body.append(approvalDialog.dialog);
  let approvalTarget;
  approveImage.addEventListener("click", () => {
    if (preparing || generating) return;
    approvalTarget = artwork.generations[selectedVersion];
    approvalDialog.status.textContent = "";
    approvalDialog.dialog.showModal();
  });
  approvalDialog.confirm.addEventListener("click", async () => {
    if (approvalDialog.confirm.disabled) return;
    approvalDialog.confirm.disabled = approvalDialog.cancel.disabled = true;
    try {
      await flush();
      const latest = await getProject(project.id);
      if (!latest || latest.revision !== project.revision || approvalTarget.depth !== latest.depth) {
        throw new Error("Project settings changed. Reload before approving.");
      }
      const target = artwork.generations.find((item) => item.id === approvalTarget.id);
      if (!target || !technicalPass(target.sheet)) throw new Error("This candidate fails technical checks.");
      await verifySheetPixels(target, artwork.generations);
      const snapshot = structuredClone(artwork);
      if (target.sheet.kind === "front") {
        snapshot.frontApproval = { generationId: target.id, depth: latest.depth, projectRevision: latest.revision };
      } else {
        if (!approvalIsCurrent(artwork, latest) || artwork.frontApproval.generationId !== target.sheet.frontId) {
          throw new Error("The current approved front must match this sheet before consistency approval.");
        }
        snapshot.generations.find((item) => item.id === target.id).sheet.visualApproved = true;
      }
      const saved = await saveArtwork(snapshot, artwork.revision, latest.revision);
      artwork = saved;
      saveStatus.set("saved");
      onSaved();
      approvalDialog.dialog.close();
      renderImage();
    } catch (error) {
      approvalDialog.status.textContent = error.message;
    } finally {
      approvalDialog.confirm.disabled = approvalDialog.cancel.disabled = false;
    }
  });
  approvalDialog.dialog.addEventListener("cancel", (event) => {
    if (approvalDialog.confirm.disabled) event.preventDefault();
  });
  approvalDialog.dialog.addEventListener("close", () => approveImage.focus());

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  downloadMetadata.addEventListener("click", () => {
    const generation = artwork.generations[selectedVersion];
    download(new Blob([JSON.stringify(sheetExportMetadata(generation), null, 2)], { type: "application/json" }),
      `character-${selectedVersion + 1}.json`);
  });
  zoomButton.addEventListener("click", () => { zoom = zoom === 4 ? 1 : zoom * 2; renderImage(); });

  function renderImage() {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = undefined;
    const versions = artwork.generations ?? [];
    const generation = versions[selectedVersion];
    const sheet = generation?.sheet;
    const logical = sheet && sheet.kind !== "raw";
    sheetStatus.hidden = !sheet;
    sheetStatus.textContent = sheet?.kind === "raw" ? "Failed layout / normalization. Raw PNG retained; see Output."
      : !technicalPass(sheet) ? "Failed actual alpha, empty frame or edge-contact check. Approval blocked; see Output."
        : sheet?.visualApproved ? "Technical checks passed. Consistency approved by user."
          : sheet?.kind === "front" && approvalIsCurrent(artwork, project) &&
              artwork.frontApproval.generationId === generation.id
            ? "Technical checks passed. This front is approved."
            : "Technical checks passed. Visual review and explicit approval required.";
    preview.classList.toggle("logical-sheet", Boolean(logical));
    directionLabels.hidden = grid.hidden = !logical;
    frameSpec.hidden = !logical;
    grid.replaceChildren();
    directionLabels.replaceChildren();
    if (logical) {
      frameSpec.textContent = sheet.kind === "front" ? "64 × 64 front · RGBA" : "256 × 64 sheet · 64 × 64 cells · RGBA";
      for (const direction of sheet.kind === "front" ? ["front"] : ["front", "left", "right", "back"]) {
        const label = document.createElement("span");
        label.textContent = direction;
        directionLabels.append(label);
        grid.append(document.createElement("div"));
      }
      preview.style.setProperty("--cell-size", `${64 * zoom}px`);
      directionLabels.style.gridTemplateColumns = grid.style.gridTemplateColumns =
        `repeat(${sheet.kind === "front" ? 1 : 4}, var(--cell-size))`;
      generatedImage.style.width = `${(sheet.kind === "front" ? 64 : 256) * zoom}px`;
      generatedImage.style.height = `${64 * zoom}px`;
      preview.style.width = generatedImage.style.width;
    } else {
      generatedImage.style.removeProperty("width");
      generatedImage.style.removeProperty("height");
      preview.style.removeProperty("width");
    }
    zoomButton.hidden = !logical;
    zoomButton.textContent = `Zoom: ${zoom}x${zoom === 1 ? " (actual)" : ""}`;
    downloadMetadata.hidden = !sheet;
    compareButton.hidden = !sheet || sheet.rubric.stage !== "front";
    downloadSource.hidden = !sheet;
    downloadSource.disabled = !generation?.sourceBlob;
    downloadSource.title = generation?.sourceBlob ? "Original validated provider PNG" : "Original source unavailable for this older version";
    approveImage.hidden = !logical;
    approveImage.disabled = generating || preparing || !technicalPass(sheet) || generation?.depth !== project.depth;
    approveImage.textContent = sheet?.kind === "front" ? "Approve front" : "Approve consistency";
    generatedImage.hidden = !generation;
    byId("canvas-empty").hidden = Boolean(generation);
    versionToolbar.hidden = !generation;
    outputNote.hidden = !generation;
    if (!generation) {
      generatedImage.removeAttribute("src");
      return;
    }
    imageUrl = URL.createObjectURL(generation.blob);
    generatedImage.src = imageUrl;
    generatedImage.alt = generation.prompt;
    outputNote.querySelector("p").textContent = sheet
      ? sheet.kind === "raw" ? `Failed raw draft: ${sheet.failureReason ?? `expected 1024 x 1024, received ${sheet.source.width} x ${sheet.source.height}, or normalization produced no visible pixels.`} Download retained PNG; no sheet approval possible.`
        : `${sheet.kind === "front" ? "64 x 64 front" : "256 x 64 sheet · front / left / right / back"} · ${generation.depth}-bit · ${sheet.palette.length} opaque colors. ${technicalPass(sheet) ? "Alpha, nonempty frames and clear canvas edges checked." : "FAILED technical checks: " + sheet.checks.map((c, i) => `${i + 1}: ${!c.transparent ? "no actual transparency; " : ""}${!c.opaque ? "empty; " : ""}${c.edgeContact ? "edge contact / possible clipping; " : ""}`).join(" ")} ${sheet.visualApproved ? "Consistency approved by user." : "Visual consistency NOT approved."} ${approvalIsCurrent(artwork, project) ? "Front reference approved for current settings." : "No current front approval (settings changes invalidate it)."} ${CONVERSIONS[sheet.conversion?.method ?? "center"]} from 1024px; not native 64px generation. ${sheet.conversion?.origin === "local" ? "Local conversion; no new provider request." : ""} ${generation.sourceBlob ? "Original source retained." : "Original source unavailable for this older version."} No crop, recentering or background removal. Grid/labels are preview only. Review identity, pose, scale, baseline and clipping; conversion does not guarantee quality.`
      : generation.paletteVersion
      ? `${generation.depth}-bit / ${generation.colorCount} colors. Palette enforced${generation.processed ? " by local conversion" : ""}. 1024px PNG; transparency is preserved when present, not inferred. Edits use the selected version as the character anchor.`
      : "This older version predates palette enforcement. It has not been changed. New generations follow the current project rules.";
    versionStatus.textContent = `${selectedVersion + 1} / ${versions.length}`;
    previousVersion.disabled = selectedVersion === 0 || generating;
    nextVersion.disabled = selectedVersion === versions.length - 1 || generating;
  }
  previousVersion.addEventListener("click", () => { selectedVersion -= 1; renderImage(); });
  nextVersion.addEventListener("click", () => { selectedVersion += 1; renderImage(); });
  downloadImage.addEventListener("click", () => {
    const generation = artwork.generations[selectedVersion];
    download(generation.blob, `${artwork.name.replace(/[^a-zA-Z0-9_-]+/g, "-") || "artwork"}-${selectedVersion + 1}.png`);
  });

  function setGenerationBusy(busy) {
    generating = busy;
    for (const control of modes) control.disabled = busy;
    approveImage.disabled = busy || !technicalPass(artwork.generations?.[selectedVersion]?.sheet);
    messageInput.disabled = busy;
    referenceButton.disabled = busy;
    nameRow.action.disabled = busy;
    byId("send-message").disabled = busy || !messageInput.value.trim();
    byId("send-message").setAttribute("aria-busy", String(busy));
    byId("send-message").textContent = busy ? "Generating..." : "Generate";
    for (const button of byId("reference-list").querySelectorAll("button")) button.disabled = busy;
    generationDialog.confirm.disabled = generationDialog.cancel.disabled = busy;
    generationDialog.dialog.setAttribute("aria-busy", String(busy));
    if (busy) generationDialog.dialog.querySelector("h2").focus();
    previousVersion.disabled = selectedVersion === 0 || busy;
    nextVersion.disabled = selectedVersion >= (artwork.generations?.length ?? 0) - 1 || busy;
  }
  generationDialog.dialog.addEventListener("cancel", (event) => {
    if (generating) event.preventDefault();
  });
  generationDialog.dialog.addEventListener("close", () => { confirmedRequest = undefined; });
  generationDialog.dialog.addEventListener("close", () => {
    for (const url of requestUrls.splice(0)) URL.revokeObjectURL(url);
  });
  generationDialog.confirm.addEventListener("click", async () => {
    if (generating || !confirmedRequest) return;
    const request = confirmedRequest;
    setGenerationBusy(true);
    generationDialog.status.textContent = "Generating...";
    chatStatus.textContent = "Generating...";
    try {
      await flush();
      const [latestProject, latestArtwork] = await Promise.all([
        getProject(project.id), getArtwork(project.id, artwork.id),
      ]);
      if (!latestProject || !latestArtwork || latestProject.revision !== request.projectRevision ||
          latestArtwork.revision !== request.artworkRevision ||
          latestArtwork.id !== request.artworkId ||
          (request.sheetStage === "turns" && (!approvalIsCurrent(latestArtwork, latestProject) ||
            latestArtwork.frontApproval.generationId !== request.currentImage?.id))) {
        throw new GenerationError("Project, artwork or front approval changed since confirmation. Close and prepare a new request.", "stale_request");
      }
      const result = await generateImage(request);
      artwork.generations ??= [];
      artwork.generations.push({
        id: crypto.randomUUID(), prompt: request.prompt, depth: request.depth,
        createdAt: Date.now(), model: result.model, blob: result.blob,
        instructions: result.instructions, colorCount: result.colorCount,
        processed: result.processed, paletteVersion: result.paletteVersion,
        ...(result.sheet ? { sheet: result.sheet } : {}),
        ...(result.sourceBlob ? { sourceBlob: result.sourceBlob } : {}),
      });
      selectedVersion = artwork.generations.length - 1;
      const message = { text: request.prompt, depth: request.depth, referenceCount: request.references.length };
      artwork.messages.push(message);
      artwork.draft = "";
      byId("messages").append(createMessage(message));
      byId("conversation-empty").hidden = true;
      messageInput.value = "";
      changed();
      renderImage();
      generationDialog.dialog.close();
      chatStatus.textContent = "Generated.";
      try {
        await autosave.flush();
      } catch (error) {
        chatStatus.textContent = "Generated image isn't saved yet. Retry saving or download it before leaving.";
        onError(error);
      }
    } catch (error) {
      console.error("Image generation failed.", error);
      const text = error instanceof GenerationError || error instanceof ImageInputError
        ? error.message : "Image generation failed. Your prompt and previous versions are unchanged.";
      generationDialog.status.textContent = text;
      chatStatus.textContent = text;
    } finally {
      setGenerationBusy(false);
      if (!generationDialog.dialog.open) messageInput.focus();
    }
  });
  const renameDialog = createNameDialog({
    id: "rename-artwork-dialog", title: "Rename artwork", label: "Artwork name", submitLabel: "Save",
  });
  document.body.append(renameDialog.dialog);
  const nameRow = createSettingRow({
    id: "workbench-artwork", label: "Artwork name", value: "", actionLabel: "Rename",
    onAction: (event) => {
      const target = artwork;
      renameDialog.open({
        value: target.name, returnFocus: event.currentTarget,
        onSubmit: namedAction(async (name) => {
          await flush();
          const saved = await saveArtwork({ ...structuredClone(target), name }, target.revision);
          target.name = saved.name;
          target.revision = saved.revision;
          target.updatedAt = saved.updatedAt;
          nameRow.value.textContent = saved.name;
          byId("editor-title").textContent = saved.name;
          document.title = `${saved.name} | Biscuit`;
          saveStatus.set("saved");
          onSaved();
        }),
      });
    },
  });
  nameRow.action.setAttribute("aria-label", "Rename artwork");
  byId("workbench-name-slot").append(nameRow.row);

  function revokeUrls() {
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  }

  function changed(immediate = false) {
    autosave.changed();
    if (immediate) autosave.flush().catch(onError);
  }

  async function flush() {
    if (pendingUpload) await pendingUpload;
    if (autosave) await autosave.flush();
  }

  function renderReferences() {
    byId("references").hidden = artwork.references.length === 0;
    byId("reference-list").replaceChildren();
    for (const reference of artwork.references) {
      if (!urls.has(reference.id)) urls.set(reference.id, URL.createObjectURL(reference.blob));
      const item = createReferenceItem({ name: reference.name, url: urls.get(reference.id) }, () => {
        artwork.references.splice(artwork.references.indexOf(reference), 1);
        URL.revokeObjectURL(urls.get(reference.id));
        urls.delete(reference.id);
        renderReferences();
        changed(true);
        byId("chat-status").textContent = "Reference removed.";
        byId("add-reference").focus();
      });
      byId("reference-list").append(item);
    }
  }

  const referenceInput = byId("reference-input");
  const referenceButton = byId("add-reference");
  referenceButton.addEventListener("click", () => referenceInput.click());
  referenceInput.addEventListener("change", () => {
    const file = referenceInput.files[0];
    if (!file) return;
    pendingUpload = (async () => {
      referenceButton.disabled = true;
      referenceButton.textContent = "Opening...";
      referenceButton.setAttribute("aria-busy", "true");
      chatStatus.textContent = "";
      try {
        if (artwork.references.length >= 4) {
          throw new ImageInputError("Remove a reference before adding another. The limit is four.");
        }
        const blob = await validateReference(file);
        artwork.references.push({ id: crypto.randomUUID(), name: file.name, blob });
        renderReferences();
        changed();
        chatStatus.textContent = "Reference added.";
        await autosave.flush();
      } catch (error) {
        if (error instanceof ImageInputError) chatStatus.textContent = error.message;
        else if (error instanceof DOMException && ["NotReadableError", "AbortError"].includes(error.name)) {
          chatStatus.textContent = "The image could not be read. Choose it again.";
        } else onError(error);
      } finally {
        referenceInput.value = "";
        referenceButton.disabled = generating;
        referenceButton.textContent = "+ Reference";
        referenceButton.removeAttribute("aria-busy");
      }
    })().finally(() => { pendingUpload = undefined; });
  });

  messageInput.addEventListener("input", () => {
    artwork.draft = messageInput.value;
    byId("send-message").disabled = !messageInput.value.trim();
    changed();
  });
  messageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (messageInput.value.trim()) byId("chat-form").requestSubmit();
    }
  });
  byId("chat-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (generating || preparing) return;
    const text = messageInput.value.trim();
    if (!text) {
      chatStatus.textContent = "Write a description first.";
      messageInput.focus();
      return;
    }
    if (artwork.messages.length >= 1000) {
      chatStatus.textContent = "This artwork has reached 1,000 messages. Start another artwork to continue.";
      return;
    }
    if ((artwork.generations?.length ?? 0) >= 20) {
      chatStatus.textContent = "This artwork has 20 versions. Start a new artwork to continue.";
      return;
    }
    preparing = true;
    try {
      await flush();
      const latestProject = await getProject(project.id);
      if (!latestProject) throw new GenerationError("This project no longer exists in this browser.", "missing");
      project = latestProject;
      byId("workbench-project").textContent = project.name;
      byId("workbench-style").textContent = `${project.depth}-bit`;
      const status = await backendStatus();
      if (!status.configured) {
        chatStatus.textContent = status.reason || "Configure the local Foundry backend first.";
        return;
      }
      if (mode === "turns" && !approvalIsCurrent(artwork, project)) {
        throw new GenerationError("Approve a technically valid front at the current project settings first.");
      }
      const selected = artwork.generations?.[selectedVersion] ?? null;
      if (mode === "image" && selected?.sheet) {
        throw new GenerationError("Sheet versions aren't whole-image edit bases. Select a legacy image to edit, or use Sheet: front / views.");
      }
      const currentImage = mode === "front" ? null : mode === "turns"
        ? artwork.generations.find((item) => item.id === artwork.frontApproval.generationId) : selected;
      const rubric = mode === "image" ? undefined : await loadRubric(mode, project.depth);
      confirmedRequest = structuredClone({
        prompt: text, depth: project.depth, notes: project.notes,
        references: artwork.references, currentImage, instructions: project.instructions,
        sheetStage: mode === "image" ? undefined : mode, rubric,
        projectRevision: project.revision, artworkRevision: artwork.revision, artworkId: artwork.id,
      });
      requestPrompt.textContent = `Prompt: ${text}`;
      requestNotes.textContent = `${project.depth}-bit${project.notes ? `\nProject notes: ${project.notes}` : ""}`;
      requestBrief.textContent = currentImage ? `Selected version's previous request: ${currentImage.prompt}` : "";
      requestBrief.hidden = !currentImage;
      requestInstructions.querySelector("p").textContent = project.instructions.content;
      requestRubric.replaceChildren();
      if (rubric) renderMarkdown(rubric.content, requestRubric);
      requestImages.replaceChildren();
      const currentUrl = currentImage ? URL.createObjectURL(currentImage.blob) : undefined;
      if (currentUrl) requestUrls.push(currentUrl);
      for (const [index, image] of [
        ...(currentImage ? [{ name: mode === "turns" ? "Approved front reference" : "Selected artwork", url: currentUrl }] : []),
        ...artwork.references.map((reference) => ({ name: reference.name, url: urls.get(reference.id) })),
      ].entries()) {
        const figure = document.createElement("figure");
        const preview = new Image(64, 64);
        preview.src = image.url;
        preview.alt = image.name;
        const caption = document.createElement("figcaption");
        caption.textContent = image.name;
        caption.className = "meta-text";
        figure.append(preview, caption);
        figure.dataset.image = index;
        requestImages.append(figure);
      }
      generationDialog.status.textContent = "";
      generationDialog.dialog.showModal();
      generationDialog.dialog.querySelector("h2").focus();
      generationDialog.dialog.scrollTop = 0;
    } catch (error) {
      if (error instanceof GenerationError || error instanceof RubricError) chatStatus.textContent = error.message;
      else onError(error);
    } finally {
      preparing = false;
    }
  });

  return {
    open(nextProject, nextArtwork) {
      project = nextProject;
      artwork = nextArtwork;
      mode = "image";
      modes.forEach((control) => { control.checked = control.value === mode; });
      byId("workbench-project").textContent = project.name;
      nameRow.value.textContent = artwork.name;
      byId("editor-title").textContent = artwork.name;
      byId("workbench-style").textContent = `${project.depth}-bit`;
      byId("messages").replaceChildren(...artwork.messages.map(createMessage));
      byId("conversation-empty").hidden = artwork.messages.length > 0;
      messageInput.value = artwork.draft;
      byId("send-message").disabled = !artwork.draft.trim();
      chatStatus.textContent = "";
      saveStatus.set("saved");
      renderReferences();
      selectedVersion = Math.max(0, (artwork.generations?.length ?? 0) - 1);
      renderImage();
      autosave = createAutosave({
        snapshot: () => artwork,
        save: async (snapshot) => {
          const saved = await saveArtwork(snapshot, artwork.revision);
          artwork.revision = saved.revision;
          artwork.updatedAt = saved.updatedAt;
        },
        onStatus: (state) => {
          saveStatus.set(state);
          if (state === "saved") onSaved();
        },
        onError,
      });
    },
    flush,
    closeNaming() {
      renameDialog.close();
      if (!generating && generationDialog.dialog.open) generationDialog.dialog.close();
      rubricDialog.dialog.close();
      sourceCompare.close();
      if (!approvalDialog.confirm.disabled) approvalDialog.dialog.close();
    },
    close() {
      renameDialog.close();
      autosave?.dispose();
      autosave = undefined;
      revokeUrls();
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      imageUrl = undefined;
      artwork = undefined;
      project = undefined;
    },
    get dirty() { return Boolean(pendingUpload || autosave?.dirty || generating || sourceCompare.busy || approvalDialog.confirm.disabled); },
    get busy() { return renameDialog.busy || generating || preparing || sourceCompare.busy || approvalDialog.confirm.disabled; },
    get namingOpen() { return renameDialog.dialog.open; },
    get projectId() { return project?.id; },
  };
}
