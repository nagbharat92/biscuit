import {
  createButton, createConfirmDialog, createDisclosure, createItemRow, createLinkButton,
  createNameDialog, createNotice, createPageHeader, createReadOnlyDocument, createSaveStatus, createSection,
  createSettingRow, createStatus, createStyleCard, createStyleOptions, createTextField, setFieldError,
} from "./design-system/components.js";
import { renderStylePreviews } from "./design-system/previews.js";
import { initializeStickyHeaders } from "./design-system/sticky-headers.js";
import { initializeWorkbench } from "./workbench.js";
import { createAutosave } from "./autosave.js";
import { makeBackup, restoreBackup } from "./backup.js";
import { errorMessage, namedAction } from "./ui-errors.js";
import {
  createArtwork, createProject, deleteProject, getArtwork, getProject,
  listArtworks, listProjects, ProjectStorageError, setLastArtwork, updateProject,
} from "./storage.js";

const byId = (id) => document.getElementById(id);
const projectPath = (id) => `#project/${id}`;
const artworkPath = (projectId, id) => `${projectPath(projectId)}/artwork/${id}`;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
let currentProject;
let settingsSave;
let activeHash;
let routing = false;
let routeAgain = false;
let creating = false;

const notice = createNotice({ id: "app-notice", messageId: "app-error" });
notice.element.classList.add("app-notice");
document.body.prepend(notice.element);
function problem(error) {
  console.error(error);
  notice.element.hidden = false;
  notice.message.textContent = errorMessage(error);
  retry.textContent = workbench.dirty || settingsSave?.dirty ? "Retry save" : "Retry";
  reloadSaved.hidden = !(error instanceof ProjectStorageError && ["conflict", "missing"].includes(error.code));
}
function clearProblem() { notice.element.hidden = true; }
function run(action) { return Promise.resolve().then(action).catch(problem); }

const workbench = initializeWorkbench({
  onBack: () => { location.hash = projectPath(workbench.projectId); },
  onError: problem, onSaved: clearProblem,
});
const retry = createButton({ label: "Retry save" });
retry.addEventListener("click", () => run(async () => {
  if (workbench.dirty || settingsSave?.dirty) {
    await flushActive();
    clearProblem();
  } else await renderRoute();
}));
const reloadSaved = createButton({ label: "Reload saved version" });
notice.actions.append(retry, reloadSaved);
const discardDialog = createConfirmDialog({
  id: "discard-dialog", title: "Reload saved version?",
  description: "Unsaved changes will be discarded. Open the last saved version?",
  confirmLabel: "Discard and reload",
});
document.body.append(discardDialog.dialog);
reloadSaved.addEventListener("click", () => discardDialog.dialog.showModal());
discardDialog.confirm.addEventListener("click", () => {
  discardDialog.dialog.close();
  workbench.close();
  settingsSave?.dispose();
  settingsSave = undefined;
  activeHash = undefined;
  clearProblem();
  run(renderRoute);
});

const createProjectDialog = createNameDialog({
  id: "create-project-dialog", title: "New project", label: "Project name", submitLabel: "Create project",
});
const createArtworkDialog = createNameDialog({
  id: "create-artwork-dialog", title: "New artwork", label: "Artwork name", submitLabel: "Create artwork",
});
const renameProjectDialog = createNameDialog({
  id: "rename-project-dialog", title: "Rename project", label: "Project name", submitLabel: "Save",
});
const nameDialogs = [createProjectDialog, createArtworkDialog, renameProjectDialog];
for (const { dialog } of nameDialogs) document.body.append(dialog);

const designLink = () => createLinkButton({
  label: "Design system", href: "./components.html",
});
const homeHeader = createPageHeader({
  id: "home-header", title: "Biscuit", titleId: "home-title", actions: [designLink()],
});
const newHeader = createPageHeader({
  id: "new-header", title: "New project", titleId: "new-title",
  backLabel: "Back to home", onBack: () => { location.hash = ""; }, actions: [designLink()],
});
const settingsButton = createButton({ label: "Project settings" });
settingsButton.addEventListener("click", () => {
  location.hash = `${projectPath(currentProject.id)}/settings`;
});
const projectHeader = createPageHeader({
  id: "project-header", title: "", titleId: "project-title", subtitleId: "project-detail",
  backLabel: "Back to home", onBack: () => { location.hash = ""; }, actions: [settingsButton],
});
const settingsStatus = createSaveStatus({ id: "settings-save" });
const settingsHeader = createPageHeader({
  id: "settings-header", title: "Project settings", titleId: "settings-heading",
  backLabel: "Back to project", onBack: () => { location.hash = projectPath(currentProject.id); },
  status: settingsStatus.element,
});
const errorHeader = createPageHeader({
  id: "error-header", title: "Couldn't open page", titleId: "error-title",
  backLabel: "Back to home", onBack: () => { location.hash = ""; },
});
for (const [id, header] of [
  ["home-screen", homeHeader], ["welcome-screen", newHeader], ["project-screen", projectHeader],
  ["settings-screen", settingsHeader], ["error-screen", errorHeader],
]) byId(id).prepend(header.header);
const routeRetry = createButton({ label: "Retry" });
routeRetry.addEventListener("click", () => run(renderRoute));
byId("route-retry-slot").append(routeRetry);

const importBackup = createButton({ label: "Import" });
importBackup.setAttribute("aria-label", "Import backup");
importBackup.addEventListener("click", () => byId("backup-input").click());
const homeStatus = createStatus({ id: "home-status" });
const projectList = document.createElement("div");
projectList.id = "project-list";
projectList.className = "item-list";
byId("home-projects-slot").append(createSection({
  id: "projects-section", title: "Projects", actions: [importBackup],
  content: [homeStatus, projectList],
}));
const artworkList = document.createElement("div");
artworkList.id = "artwork-list";
artworkList.className = "item-list";
byId("project-artworks-slot").append(createSection({
  id: "artwork-section", title: "Artwork", content: [artworkList],
}));

const styleForm = byId("style-form");
const choices = byId("style-choices");
for (const depth of [1, 2, 4, 8]) {
  choices.append(createStyleCard({ depth, checked: depth === 1, required: depth === 1 }));
}
const startMaking = createButton({ label: "Start making", id: "start-making", type: "submit", primary: true });
byId("start-making-slot").append(startMaking);
function updateSelection() {
  const chosen = styleForm.querySelector("input:checked");
  byId("maker-status").textContent = "";
  styleForm.querySelector("fieldset").removeAttribute("aria-invalid");
  document.querySelector(".selection").textContent = chosen
    ? `${chosen.value}-bit selected. Up to ${2 ** Number(chosen.value)} colors for your character.`
    : "Choose a style.";
}
styleForm.addEventListener("change", updateSelection);
renderStylePreviews(choices, document.querySelector(".selection"));
styleForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const chosen = styleForm.querySelector("input:checked");
  if (!chosen) {
    byId("maker-status").textContent = "Choose a style.";
    styleForm.querySelector("fieldset").setAttribute("aria-invalid", "true");
    styleForm.querySelector("input").focus();
    return;
  }
  const depth = Number(chosen.value);
  const originHash = location.hash;
  createProjectDialog.open({
    returnFocus: startMaking,
    onSubmit: namedAction(async (name) => {
      creating = true;
      try {
        const { project, artwork } = await createProject({ name, depth });
        styleForm.reset();
        updateSelection();
        choices.dispatchEvent(new Event("change"));
        if (location.hash === originHash) location.hash = artworkPath(project.id, artwork.id);
      } finally {
        creating = false;
      }
    }),
  });
});

async function flushActive() {
  await workbench.flush();
  if (settingsSave) await settingsSave.flush();
}
function showScreen(id, title) {
  for (const screen of document.querySelectorAll(".screen")) screen.hidden = screen.id !== id;
  document.body.dataset.screen = id === "making-screen" ? "maker" : "projects";
  document.title = `${title} | Biscuit`;
  byId("route-status").textContent = title;
}
function setBusy(busy) {
  for (const screen of document.querySelectorAll(".screen")) screen.inert = busy;
  byId("route-status").textContent = busy ? "Opening page..." : "";
}
async function showHome() {
  showScreen("home-screen", "Projects");
  homeStatus.textContent = "Opening projects...";
  const projects = await listProjects();
  projectList.replaceChildren(
    createItemRow({ title: "New project", href: "#new", create: true }),
    ...projects.map((project) => createItemRow({
      title: project.name, detail: `${project.depth}-bit / ${dateFormat.format(project.updatedAt)}`,
      href: projectPath(project.id),
    })),
  );
  homeStatus.textContent = "";
}
async function showProject(project) {
  const artworks = await listArtworks(project.id);
  showScreen("project-screen", project.name);
  projectHeader.title.textContent = project.name;
  projectHeader.subtitle.textContent = `${project.depth}-bit / ${artworks.length} artwork${artworks.length === 1 ? "" : "s"}`;
  projectHeader.subtitle.hidden = false;
  byId("project-notes-slot").replaceChildren();
  if (project.notes) byId("project-notes-slot").append(createDisclosure({ label: "Notes", text: project.notes }));
  const newArtwork = createItemRow({ title: "New artwork", create: true });
  newArtwork.setAttribute("aria-haspopup", "dialog");
  newArtwork.setAttribute("aria-controls", createArtworkDialog.dialog.id);
  newArtwork.addEventListener("click", () => {
    const originHash = location.hash;
    createArtworkDialog.open({
      returnFocus: newArtwork,
      onSubmit: namedAction(async (name) => {
        const artwork = await createArtwork(project.id, { name });
        if (location.hash === originHash) location.hash = artworkPath(project.id, artwork.id);
      }),
    });
  });
  artworkList.replaceChildren(newArtwork, ...artworks.map((artwork) => createItemRow({
    title: artwork.name,
    detail: `${artwork.messages.length} message${artwork.messages.length === 1 ? "" : "s"} / ${dateFormat.format(artwork.updatedAt)}`,
    href: artworkPath(project.id, artwork.id),
  })));
}

function showSettings(project) {
  showScreen("settings-screen", "Project settings");
  const nameRow = createSettingRow({
    id: "settings-name", label: "Project name", value: project.name, actionLabel: "Rename",
    onAction: (event) => {
      renameProjectDialog.open({
        value: currentProject.name, returnFocus: event.currentTarget,
        onSubmit: namedAction(async (name) => {
          await flushActive();
          const saved = await updateProject(project.id, currentProject.revision, { name });
          currentProject = saved;
          nameRow.value.textContent = saved.name;
          settingsStatus.set("saved");
          clearProblem();
        }),
      });
    },
  });
  nameRow.action.setAttribute("aria-label", "Rename project");
  const style = document.createElement("div");
  style.className = "settings-style";
  style.append(
    createStyleOptions({ id: "settings-depth", label: "Artwork style", depth: project.depth }),
  );
  const instructions = createReadOnlyDocument({
    label: "Project instructions", text: project.instructions.content, id: "settings-instructions",
  });
  const fields = document.createElement("div");
  fields.className = "settings-fields";
  fields.append(nameRow.row, style, instructions, createTextField({
    id: "settings-notes", label: "Project notes", value: project.notes, multiline: true, maxLength: 2000,
  }));
  const form = document.createElement("form");
  form.id = "settings-form";
  form.noValidate = true;
  form.append(fields);
  byId("settings-general-slot").replaceChildren(createSection({
    id: "project-settings-section", title: "Project", content: [form],
  }));
  settingsStatus.set("saved");
  settingsSave = createAutosave({
    snapshot: () => {
      const notes = byId("settings-notes");
      const message = notes.value.length > 2000 ? "Use 2,000 characters or fewer." : "";
      setFieldError(notes, message);
      if (message) throw new ProjectStorageError("validation", message);
      return { depth: Number(byId("settings-depth").querySelector("input:checked").value), notes: notes.value };
    },
    save: async (patch) => {
      currentProject = await updateProject(project.id, currentProject.revision, patch);
      instructions.querySelector("p").textContent = currentProject.instructions.content;
    },
    onStatus: (state) => {
      settingsStatus.set(state);
      if (state === "saved") clearProblem();
    },
    onError: problem,
  });
  form.addEventListener("input", () => settingsSave.changed());
  form.addEventListener("submit", (event) => { event.preventDefault(); run(flushActive); });
  storageStatus.textContent = "";
}

const protectStorage = createButton({ label: "Protect local storage" });
protectStorage.disabled = !navigator.storage?.persist;
const storageStatus = createStatus({ id: "storage-status" });
protectStorage.addEventListener("click", () => run(async () => {
  protectStorage.disabled = true;
  try {
    const granted = await navigator.storage.persist();
    storageStatus.textContent = granted
      ? "Protected. Clearing site data still removes projects."
      : "Not granted. Projects remain saved locally.";
  } finally {
    protectStorage.disabled = false;
  }
}));
const downloadBackup = createButton({ label: "Download backup" });
downloadBackup.addEventListener("click", () => {
  downloadBackup.disabled = true;
  const id = currentProject.id;
  run(async () => {
    try {
      await flushActive();
      const { blob, filename } = await makeBackup(id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      storageStatus.textContent = "Backup download started.";
    } finally {
      downloadBackup.disabled = false;
    }
  });
});
const storageActions = document.createElement("div");
storageActions.className = "action-group";
storageActions.append(protectStorage, downloadBackup);
byId("settings-storage-slot").append(createSection({
  id: "storage-section", title: "Storage", content: [
    storageActions, storageStatus,
    createDisclosure({
      label: "About local storage",
      text: "Projects are saved in this browser, not the cloud. Other browsers and site addresses have separate projects. Clearing site data or ending a private session removes them. Backups contain chats and reference images; keep them safe.",
    }),
  ],
}));
byId("backup-input").addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (!file) return;
  importBackup.disabled = true;
  const originHash = location.hash;
  homeStatus.textContent = "Importing backup...";
  run(async () => {
    try {
      const { project } = await restoreBackup(file);
      if (location.hash === originHash) location.hash = projectPath(project.id);
      else if (!location.hash) await showHome();
    } finally {
      event.target.value = "";
      importBackup.disabled = false;
      homeStatus.textContent = "";
    }
  });
});

const deletion = createConfirmDialog({
  id: "delete-dialog", title: "Delete project?", description: "", confirmLabel: "Delete permanently",
});
document.body.append(deletion.dialog);
let deletionTarget;
deletion.dialog.addEventListener("close", () => { deletionTarget = undefined; });
const deleteButton = createButton({ label: "Delete project" });
byId("settings-delete-slot").append(createSection({
  id: "delete-section", title: "Delete project",
  description: "Removes all artwork, chats and references.", content: [deleteButton],
}));
deleteButton.addEventListener("click", () => run(async () => {
  const id = currentProject.id;
  await flushActive();
  if (currentProject?.id !== id || byId("settings-screen").hidden || activeHash !== location.hash) return;
  deletionTarget = { ...currentProject };
  deletion.status.textContent = "";
  byId("delete-dialog-description").textContent =
    `Permanently delete "${deletionTarget.name}" and all its artwork, chats and references? This cannot be undone.`;
  deletion.dialog.showModal();
}));
function preventDeletionCancel(event) { event.preventDefault(); }
deletion.confirm.addEventListener("click", () => {
  const target = deletionTarget;
  deletion.confirm.disabled = deletion.cancel.disabled = deleteButton.disabled = true;
  deletion.dialog.addEventListener("cancel", preventDeletionCancel);
  run(async () => {
    try {
      await deleteProject(target.id, target.revision);
      if (currentProject?.id === target.id) {
        settingsSave?.dispose();
        settingsSave = undefined;
      }
      deletion.dialog.close();
      clearProblem();
      location.hash = "";
    } catch (error) {
      deletion.status.textContent = errorMessage(error);
      throw error;
    } finally {
      deletion.confirm.disabled = deletion.cancel.disabled = deleteButton.disabled = false;
      deletion.dialog.removeEventListener("cancel", preventDeletionCancel);
    }
  });
});

async function renderRoute() {
  if (routing) { routeAgain = true; return; }
  if (nameDialogs.some((dialog) => dialog.busy) || workbench.busy || deletion.confirm.disabled) {
    if (activeHash !== undefined) history.replaceState(null, "", `${location.pathname}${location.search}${activeHash}`);
    return;
  }
  routing = true;
  for (const { dialog } of nameDialogs) if (dialog.open) dialog.close();
  workbench.closeNaming();
  if (deletion.dialog.open) deletion.dialog.close();
  if (discardDialog.dialog.open) discardDialog.dialog.close();
  setBusy(true);
  try {
    try {
      await flushActive();
    } catch (error) {
      if (activeHash !== undefined) history.replaceState(null, "", `${location.pathname}${location.search}${activeHash}`);
      problem(error);
      return;
    }
    workbench.close();
    settingsSave?.dispose();
    settingsSave = undefined;
    currentProject = undefined;
    clearProblem();
    const hash = location.hash;
    const match = hash.match(/^#project\/([a-zA-Z0-9-]+)(?:\/(settings)|\/artwork\/([a-zA-Z0-9-]+))?$/);
    if (!hash || hash === "#") await showHome();
    else if (hash === "#new") showScreen("welcome-screen", "New project");
    else if (match) {
      const project = await getProject(match[1]);
      if (!project) throw new ProjectStorageError("missing", "This project isn't saved in this browser.");
      currentProject = project;
      if (match[2]) showSettings(project);
      else if (match[3]) {
        const artwork = await getArtwork(project.id, match[3]);
        if (!artwork) throw new ProjectStorageError("missing", "This artwork isn't available.");
        showScreen("making-screen", artwork.name);
        workbench.open(project, artwork);
        try {
          currentProject = await setLastArtwork(project.id, artwork.id);
        } catch (error) {
          if (!(error instanceof ProjectStorageError)) throw error;
          problem(error);
        }
      } else await showProject(project);
    } else if (/^#make\/[1248]$/.test(hash)) {
      styleForm.querySelector(`input[value="${hash.at(-1)}"]`).checked = true;
      choices.dispatchEvent(new Event("change"));
      history.replaceState(null, "", `${location.pathname}${location.search}#new`);
      showScreen("welcome-screen", "New project");
    } else throw new ProjectStorageError("missing", "This page doesn't exist.");
    activeHash = location.hash;
    window.scrollTo(0, 0);
  } catch (error) {
    console.error(error);
    showScreen("error-screen", "Couldn't open page");
    byId("route-error").textContent = errorMessage(error);
    clearProblem();
    activeHash = location.hash;
  } finally {
    routing = false;
    setBusy(false);
    const screen = document.querySelector(".screen:not([hidden])");
    const focusTarget = screen?.id === "making-screen" ? byId("message-input") : screen?.querySelector("h1");
    focusTarget?.focus({ preventScroll: true });
    if (routeAgain || activeHash !== location.hash) { routeAgain = false; run(renderRoute); }
  }
}
window.addEventListener("hashchange", () => run(renderRoute));
window.addEventListener("beforeunload", (event) => {
  if (workbench.dirty || workbench.namingOpen || settingsSave?.dirty || creating || nameDialogs.some(({ dialog }) => dialog.open)) {
    event.preventDefault();
    event.returnValue = "";
  }
});
document.addEventListener("visibilitychange", () => { if (document.hidden) run(flushActive); });
window.addEventListener("focus", () => {
  if (!routing && !nameDialogs.some(({ dialog }) => dialog.open) && (activeHash === "" || activeHash === "#")) run(showHome);
});
initializeStickyHeaders();
run(renderRoute);
