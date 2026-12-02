import {
  createButton, createLinkButton, createConfirmDialog, createDocumentDialog, createDisclosure, createEmptyState, createIconButton, createItemRow,
  createMessage, createPromptField, createRadio, createReferenceItem, createStatus,
  createStyleCard, createStyleOptions, createTextField, setFieldError, createNameDialog,
  createPageHeader, createReadOnlyDocument, createSection, createSettingRow, createNotice, createSaveStatus,
} from "./design-system/components.js";
import {
  drawStylePreview, PreviewUnavailableError, renderStylePreviews,
} from "./design-system/previews.js";
import { initializeStickyHeaders } from "./design-system/sticky-headers.js";
import { createProjectInstructions } from "./project-instructions.js";

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function specimen(label, content) {
  const section = element("section", "specimen");
  section.append(element("h2", "specimen-label", label), content);
  return section;
}

function buttons() {
  const container = element("div", "specimen-stack");
  const row = element("div", "specimen-row");
  const status = createStatus();
  for (const [label, primary, disabled] of [
    ["Primary", true, false], ["Secondary", false, false], ["Disabled", true, true],
  ]) {
    const button = createButton({ label, primary, disabled });
    button.addEventListener("click", () => { status.textContent = `${label} clicked.`; });
    row.append(button);
  }
  container.append(row, status);
  const large = createButton({ label: "Start making", primary: true, large: true });
  large.addEventListener("click", () => { status.textContent = "Large button clicked."; });
  const alignment = element("div", "specimen-row alignment-row");
  alignment.append(
    createButton({ label: "Button" }),
    createIconButton({ label: "Back" }),
    createTextField({ id: "aligned-name", label: "Name", placeholder: "48px" }),
  );
  return [
    specimen("Default", container), specimen("48px controls", alignment), specimen("56px", large),
    specimen("Link", createLinkButton({ label: "Audit report", href: "./design-system-audit.html", newTab: true })),
  ];
}

function cards() {
  const container = element("div", "specimen");
  const grid = element("div", "choices catalog-cards");
  const status = createStatus({ text: "1-bit selected." });
  for (const depth of [1, 2, 4, 8]) {
    grid.append(createStyleCard({ depth, name: "catalog-depth", checked: depth === 1 }));
  }

  grid.addEventListener("change", () => {
    status.textContent = `${grid.querySelector("input:checked").value}-bit selected.`;
  });
  container.append(grid, status);
  renderStylePreviews(grid, status);
  return [container];
}

function iconButtons() {
  const container = element("div", "specimen-stack");
  const row = element("div", "specimen-row");
  const status = createStatus();
  for (const [label, primary, disabled] of [
    ["Back to home", false, false], ["Back", true, false], ["Back unavailable", false, true],
  ]) {
    const button = createIconButton({ label, primary, disabled });
    button.addEventListener("click", () => { status.textContent = `${label} clicked.`; });
    row.append(button);
  }
  container.append(row, status);
  return [specimen("Back", container)];
}

function radios() {
  const group = element("fieldset", "choice-group specimen-stack");
  group.append(element("legend", "specimen-label", "Single selection"));
  for (const [index, label] of ["First", "Second", "Third"].entries()) {
    const option = element("label", "radio-option");
    option.append(
      createRadio({ name: "catalog-radio", value: index, label, checked: index === 0 }),
      document.createTextNode(label),
    );
    group.append(option);
  }
  return [group];
}

function fields() {
  const invalid = createTextField({
    id: "catalog-invalid", label: "Name", description: "80 characters maximum.", required: true,
  });
  setFieldError(invalid, "Enter a name.");
  invalid.querySelector("input").addEventListener("input", (event) => {
    setFieldError(invalid, event.target.value.trim() ? "" : "Enter a name.");
  });
  return [
    specimen("Project name", createTextField({ id: "catalog-name", label: "Project name", value: "My game" })),
    specimen("Project notes", createTextField({
      id: "catalog-notes", label: "Project notes", multiline: true, maxLength: 2000,
    })),
    specimen("Artwork style", createStyleOptions({ id: "catalog-style", label: "Artwork style" })),
    specimen("Inline error", invalid),
    specimen("Character description", createPromptField({
      id: "catalog-prompt", label: "Character description",
    })),
  ];
}

function itemRows() {
  const container = element("div", "item-list");
  const status = createStatus();
  const create = createItemRow({ title: "New project", create: true });
  create.addEventListener("click", () => { status.textContent = "New project selected."; });
  container.append(create);
  for (const [title, detail] of [["My game", "4-bit"], ["Forest traveller", "1 message"]]) {
    const row = createItemRow({ title, detail, href: "#item-cards" });
    row.addEventListener("click", (event) => {
      event.preventDefault();
      status.textContent = `${title} selected.`;
    });
    container.append(row);
  }
  container.append(status);
  return [specimen("Projects and artwork", container)];
}

function dialogs() {
  const container = element("div", "specimen-stack");
  const preview = createConfirmDialog({
    id: "catalog-confirm", title: "Delete project?",
    description: "Preview only. Nothing is deleted.",
    confirmLabel: "Delete permanently",
  });
  const open = createButton({ label: "Open confirmation" });
  const status = createStatus();
  open.addEventListener("click", () => preview.dialog.showModal());
  preview.confirm.addEventListener("click", () => {
    preview.dialog.close();
    status.textContent = "Confirmed.";
  });
  const naming = createNameDialog({ id: "catalog-naming", title: "Name artwork" });
  const name = createButton({ label: "Open naming dialog" });
  const fail = createButton({ label: "Preview save error" });
  name.addEventListener("click", () => naming.open({
    returnFocus: name,
    onSubmit: (value) => { status.textContent = value; },
  }));
  fail.addEventListener("click", () => naming.open({
    value: "Forest traveller", returnFocus: fail,
    onSubmit: async () => { throw new Error("Couldn't save. Try again."); },
  }));
  container.append(open, name, fail, status, preview.dialog, naming.dialog);
  const documentDialog = createDocumentDialog({ id: "catalog-document", title: "Read-only document" });
  const documentButton = createButton({ label: "Open document" });
  documentDialog.body.textContent = "Read-only content; Escape or Close returns focus to this button.";
  documentButton.addEventListener("click", () => documentDialog.open(documentButton));
  container.append(documentButton, documentDialog.dialog);
  return [specimen("Name and confirm", container)];
}

function pageHeaders() {
  const status = createSaveStatus({ id: "catalog-header-save" });
  const header = createPageHeader({
    id: "catalog-header", title: "My game", subtitle: "4-bit / 2 artworks", level: 2,
    backLabel: "Back to projects", onBack: () => header.title.focus(),
    actions: [createButton({ label: "Settings" })], status: status.element,
  });
  return [specimen("Primary header", header.header)];
}

function sections() {
  return [createSection({
    id: "catalog-section", title: "Projects",
    actions: [createButton({ label: "Import" })],
    content: [createItemRow({ title: "New project", create: true })],
  })];
}

function settings() {
  const setting = createSettingRow({
    id: "catalog-setting", label: "Project", value: "My game",
    onAction: () => naming.open({
      value: setting.value.textContent, returnFocus: setting.action,
      onSubmit: (value) => { setting.value.textContent = value; },
    }),
  });
  const naming = createNameDialog({ id: "catalog-setting-name", title: "Rename project" });
  setting.action.setAttribute("aria-label", "Rename project");
  return [specimen("Rename in a dialog", setting.row), naming.dialog];
}

function notices() {
  const retry = createButton({ label: "Retry" });
  const notice = createNotice({
    id: "catalog-notice", messageId: "catalog-notice-message",
    text: "Couldn't save.", actions: [retry],
  });
  retry.addEventListener("click", () => { notice.message.textContent = "Preview only. Try again."; });
  return [specimen("Error and recovery", notice.element)];
}

function disclosures() {
  return [specimen("System-managed document", createReadOnlyDocument({
    label: "Project instructions",
    text: createProjectInstructions({ depth: 1 }).content,
  }))];
}

function referencePreview() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  canvas.dataset.depth = "4";
  drawStylePreview(canvas);
  return canvas.toDataURL("image/png");
}

function references() {
  const container = element("div", "specimen-stack");
  const list = element("ul", "reference-list");
  list.setAttribute("aria-label", "Sample references");
  const status = createStatus();
  const restore = createButton({ label: "Restore", disabled: true });
  const reference = { name: "reference.png", url: referencePreview() };
  function show() {
    list.replaceChildren(createReferenceItem(reference, () => {
      list.replaceChildren();
      status.textContent = "Reference removed.";
      restore.disabled = false;
      restore.focus();
    }));
    restore.disabled = true;
    status.textContent = "";
  }
  restore.addEventListener("click", () => {
    show();
    list.querySelector("button").focus();
  });
  show();
  container.append(list, restore, status);
  return [specimen("Removable reference", container)];
}

function messages() {
  const list = element("ol", "messages");
  list.setAttribute("aria-label", "Example messages");
  list.append(
    createMessage({ text: "A little forest traveller.", depth: 4, referenceCount: 1 }),
    createMessage({ text: "Give them a warm scarf.", depth: 4 }),
  );
  return [specimen("Conversation", list)];
}

function emptyStates() {
  const conversation = element("div", "empty-specimen");
  conversation.append(createEmptyState({ kind: "conversation", text: "Start with an idea." }));
  const canvas = element("div", "empty-specimen");
  canvas.append(createEmptyState({ kind: "canvas", text: "Your character goes here." }));
  return [specimen("Chat", conversation), specimen("Canvas", canvas)];
}

function statuses() {
  const container = element("div", "specimen-stack");
  const status = createStatus();
  const button = createButton({ label: "Show status" });
  button.addEventListener("click", () => { status.textContent = "Reference added."; });
  container.append(button, status);
  const save = createSaveStatus({ id: "catalog-save" });
  const states = element("div", "action-group");
  for (const state of ["saved", "saving", "dirty", "error"]) {
    const button = createButton({ label: state });
    button.addEventListener("click", () => save.set(state));
    states.append(button);
  }
  const savePreview = element("div", "specimen-stack");
  savePreview.append(save.element, states);
  return [
    specimen("Save state", savePreview),
    specimen("Live status", container),
    specimen("Validation", createStatus({ text: "Choose a valid PNG image." })),
  ];
}

function typography() {
  return [
    specimen("Display", element("p", "display-title", "Biscuit")),
    specimen("Title", element("p", "section-title", "Pick a style")),
    specimen("Body", element("p", "body-text", "Describe your character...")),
    specimen("Metadata", element("p", "meta-text", "4-bit / 1 reference")),
  ];
}

function foundations() {
  const colors = element("div", "specimen-row");
  for (const token of ["paper", "ink"]) {
    const item = element("div", "");
    const swatch = element("div", "token-swatch");
    swatch.style.background = `var(--${token})`;
    item.append(swatch, element("p", "token-name", `--${token}`));
    colors.append(item);
  }
  const spacing = element("div", "specimen-stack");
  for (const [token, value] of [
    ["1", 4], ["2", 8], ["3", 12], ["4", 16], ["5", 20], ["6", 24], ["8", 32], ["12", 48],
  ]) {
    const row = element("div", "space-token");
    const bar = element("i", "");
    bar.style.width = `var(--space-${token})`;
    row.append(element("span", "", `${value}px`), bar);
    spacing.append(row);
  }
  const frame = element("div", "pixel-frame frame-specimen");
  frame.setAttribute("role", "img");
  frame.setAttribute("aria-label", "Shared stepped pixel frame");
  return [specimen("Colors", colors), specimen("Spacing", spacing), specimen("Corners", frame)];
}

const catalog = [
  { id: "buttons", title: "Buttons", render: buttons },
  { id: "icon-buttons", title: "Icon buttons", render: iconButtons },
  { id: "cards", title: "Style cards", render: cards },
  { id: "radios", title: "Radio buttons", render: radios },
  { id: "fields", title: "Text fields", render: fields },
  { id: "item-cards", title: "Rows", render: itemRows },
  { id: "dialogs", title: "Dialogs", render: dialogs },
  { id: "headers", title: "Headers", render: pageHeaders },
  { id: "sections", title: "Sections", render: sections },
  { id: "settings", title: "Setting rows", render: settings },
  { id: "notices", title: "Notices", render: notices },
  { id: "disclosures", title: "Disclosures", render: disclosures },
  { id: "references", title: "References", render: references },
  { id: "messages", title: "Messages", render: messages },
  { id: "empty-states", title: "Empty states", render: emptyStates },
  { id: "status", title: "Status", render: statuses },
  { id: "typography", title: "Typography", render: typography },
  { id: "foundations", title: "Foundations", render: foundations },
];

const nav = element("ul", "component-nav");
const catalogHeader = createPageHeader({
  id: "catalog-page-header", title: "Buttons", titleId: "component-title",
  backLabel: "Back to Biscuit", onBack: () => { location.href = "./"; },
});
document.getElementById("component-title").replaceWith(catalogHeader.header);
document.querySelector(".library-footer").replaceChildren(
  createLinkButton({ label: "Home", href: "./" }),
  createLinkButton({ label: "Audit report", href: "./design-system-audit.html" }),
);
for (const component of catalog) {
  const item = document.createElement("li");
  const link = createLinkButton({ label: component.title, href: `#${component.id}` });
  link.dataset.component = component.id;
  item.append(link);
  nav.append(item);
}
document.getElementById("component-nav").append(nav);

function renderCategory() {
  const component = catalog.find((item) => item.id === window.location.hash.slice(1)) ?? catalog[0];
  for (const link of nav.querySelectorAll("a")) {
    if (link.dataset.component === component.id) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.getElementById("component-title").textContent = component.title;
  document.title = `${component.title} | Biscuit`;
  const preview = document.getElementById("component-preview");
  preview.replaceChildren();
  try {
    preview.append(...component.render());
  } catch (error) {
    if (!(error instanceof PreviewUnavailableError)) throw error;
    preview.append(createStatus({ text: error.message }));
    console.warn(error.message);
  }
  document.getElementById("library-announcement").textContent = `${component.title} preview`;
  document.querySelector(".library-content-scroll").scrollTop = 0;
}

window.addEventListener("hashchange", renderCategory);
renderCategory();
initializeStickyHeaders();
