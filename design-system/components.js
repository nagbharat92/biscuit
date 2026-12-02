function textElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

export function createButton({ label, id, primary = false, large = false, disabled = false, type = "button" }) {
  const button = textElement("button", "pixel-button pixel-frame", label);
  button.type = type;
  if (id) button.id = id;
  button.classList.toggle("primary", primary);
  button.classList.toggle("button-large", large);
  button.disabled = disabled;
  return button;
}

export function createLinkButton({ label, href, newTab = false, primary = false }) {
  const link = textElement("a", "pixel-button pixel-frame", label);
  link.href = href;
  link.classList.toggle("primary", primary);
  if (newTab) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  return link;
}

export function createRadio({ name, value, label, checked = false, required = false }) {
  const input = document.createElement("input");
  input.type = "radio";
  input.className = "pixel-radio";
  input.name = name;
  input.value = String(value);
  input.checked = checked;
  input.defaultChecked = checked;
  input.required = required;
  input.setAttribute("aria-label", label);
  return input;
}

export function createIconButton({ label, icon = "back", id, primary = false, disabled = false }) {
  if (icon !== "back") throw new RangeError("Unsupported button icon.");
  const button = createButton({ label: "", id, primary, disabled });
  button.classList.add("icon-button");
  button.setAttribute("aria-label", label);
  button.title = label;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M10 4H14V8H10V10H22V14H10V16H14V20H10V16H6V14H2V10H6V8H10Z");
  svg.append(path);
  button.append(svg);
  return button;
}

export function createStyleCard({ depth, name = "bit-depth", checked = false, required = false }) {
  if (![1, 2, 4, 8].includes(depth)) throw new RangeError("Unsupported character bit depth.");
  const card = document.createElement("label");
  card.className = "choice pixel-frame";
  const heading = document.createElement("span");
  heading.className = "choice-heading";
  heading.append(
    textElement("span", "", `${depth}-bit`),
    createRadio({ name, value: depth, label: `${depth}-bit, up to ${2 ** depth} colors`, checked, required }),
  );
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  canvas.dataset.depth = String(depth);
  canvas.setAttribute("aria-hidden", "true");
  card.append(heading, canvas, textElement("span", "color-count", `${2 ** depth} colors`));
  return card;
}

export function createPromptField({ id, label, placeholder = "Describe your character...", describedBy }) {
  const field = document.createElement("div");
  field.className = "prompt-field pixel-frame";
  const caption = textElement("label", "visually-hidden", label);
  caption.htmlFor = id;
  const input = document.createElement("textarea");
  input.id = id;
  input.rows = 3;
  input.maxLength = 2000;
  input.placeholder = placeholder;
  if (describedBy) input.setAttribute("aria-describedby", describedBy);
  field.append(caption, input);
  return field;
}

export function createReferenceItem(reference, onRemove) {
  const item = document.createElement("li");
  item.className = "reference-item";
  const image = new Image(48, 48);
  image.src = reference.url;
  image.alt = reference.name;
  const remove = createButton({ label: "x" });
  remove.classList.add("reference-remove");
  remove.setAttribute("aria-label", `Remove reference ${reference.name}`);
  remove.addEventListener("click", onRemove);
  item.append(image, remove);
  return item;
}

export function createMessage({ text, depth, referenceCount = 0 }) {
  const item = document.createElement("li");
  item.className = "message";
  const context = [
    `${depth}-bit`,
    referenceCount ? `${referenceCount} reference${referenceCount === 1 ? "" : "s"}` : "",
  ].filter(Boolean).join(" / ");
  item.append(
    textElement("span", "message-label", "You"),
    textElement("p", "", text),
    textElement("span", "message-context", context),
  );
  return item;
}

export function createEmptyState({ kind, text, id }) {
  if (!["canvas", "conversation"].includes(kind)) throw new RangeError("Unsupported empty state.");
  const state = textElement("p", `${kind}-empty`, text);
  if (id) state.id = id;
  return state;
}

export function createStatus({ id, text = "" } = {}) {
  const status = textElement("p", "status", text);
  if (id) status.id = id;
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  return status;
}

export function createTextField({ id, label, value = "", placeholder = "", multiline = false, required = false, maxLength = 80, description = "" }) {
  const field = document.createElement("div");
  field.className = "text-field";
  const caption = textElement("label", "field-label", label);
  caption.htmlFor = id;
  const frame = document.createElement("div");
  frame.className = "field-frame pixel-frame";
  const input = document.createElement(multiline ? "textarea" : "input");
  if (!multiline) input.type = "text";
  else input.rows = 4;
  input.id = id;
  input.value = value;
  input.placeholder = placeholder;
  input.required = required;
  input.maxLength = maxLength;
  frame.append(input);
  field.append(caption, frame);
  if (description) {
    const hint = textElement("p", "field-description meta-text", description);
    hint.id = `${id}-description`;
    input.setAttribute("aria-describedby", hint.id);
    field.append(hint);
  }
  const error = textElement("p", "field-error", "");
  error.id = `${id}-error`;
  error.setAttribute("role", "alert");
  error.hidden = true;
  field.append(error);
  return field;
}

export function setFieldError(fieldOrInput, message) {
  const input = fieldOrInput.matches("input, textarea")
    ? fieldOrInput : fieldOrInput.querySelector("input, textarea");
  if (!input?.id) throw new TypeError("A field with an input ID is required.");
  const field = input.closest(".text-field, .prompt-field");
  if (!field) throw new TypeError("The input must belong to a shared field.");
  const errorId = `${input.id}-error`;
  let error = Array.from(field.querySelectorAll(".field-error")).find((node) => node.id === errorId);
  if (!error) {
    error = textElement("p", "field-error", "");
    error.id = errorId;
    error.setAttribute("role", "alert");
    field.append(error);
  }
  error.textContent = message;
  error.hidden = !message;
  const descriptions = new Set((input.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
  descriptions.delete(errorId);
  if (message) {
    input.setAttribute("aria-invalid", "true");
    descriptions.add(errorId);
  } else input.removeAttribute("aria-invalid");
  if (descriptions.size) input.setAttribute("aria-describedby", [...descriptions].join(" "));
  else input.removeAttribute("aria-describedby");
  field.classList.toggle("has-error", Boolean(message));
}

export function createStyleOptions({ id, label, depth = 1 }) {
  if (![1, 2, 4, 8].includes(depth)) throw new RangeError("Unsupported character bit depth.");
  const field = document.createElement("fieldset");
  field.id = id;
  field.className = "choice-group style-options-field";
  field.append(textElement("legend", "field-label", label));
  const options = document.createElement("div");
  options.className = "style-options";
  for (const value of [1, 2, 4, 8]) {
    const option = document.createElement("label");
    option.className = "style-option pixel-frame";
    option.append(
      createRadio({ name: id, value, label: `${value}-bit`, checked: value === depth }),
      textElement("span", "", `${value}-bit`),
    );
    options.append(option);
  }
  field.append(options);
  return field;
}

export function createItemRow({ title, detail = "", href, create = false }) {
  const row = document.createElement(href ? "a" : "button");
  row.className = "item-row pixel-frame";
  if (href) row.href = href;
  else row.type = "button";
  if (create) {
    row.classList.add("item-row-create");
    const icon = textElement("span", "item-row-icon", "+");
    icon.setAttribute("aria-hidden", "true");
    row.append(icon);
  }
  row.append(textElement("span", "item-title", title));
  if (detail) row.append(textElement("span", "item-detail meta-text", detail));
  return row;
}

export function createDisclosure({ label, text }) {
  const details = document.createElement("details");
  details.className = "disclosure";
  details.append(
    textElement("summary", "", label),
    textElement("p", "body-text", text),
  );
  return details;
}

export function createReadOnlyDocument({ label, text, id }) {
  const disclosure = createDisclosure({ label, text });
  disclosure.classList.add("document-disclosure");
  if (id) disclosure.id = id;
  disclosure.querySelector("p").setAttribute("aria-label", `${label}, read only`);
  return disclosure;
}

function createDialogShell({ id, title }) {
  const dialog = document.createElement("dialog");
  dialog.id = id;
  dialog.className = "pixel-dialog";
  dialog.setAttribute("aria-labelledby", `${id}-title`);
  const content = document.createElement("div");
  content.className = "dialog-content pixel-frame";
  const heading = textElement("h2", "section-title", title);
  heading.id = `${id}-title`;
  heading.tabIndex = -1;
  content.append(heading);
  dialog.append(content);
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
    const controls = [...dialog.querySelectorAll(
      'button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
    )].filter((node) => node.getClientRects().length && getComputedStyle(node).visibility !== "hidden");
    const first = controls[0];
    const last = controls.at(-1);
    const active = document.activeElement;
    if (!first) {
      event.preventDefault();
      heading.focus();
    } else if (event.shiftKey && (active === first || !controls.includes(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !controls.includes(active))) {
      event.preventDefault();
      first.focus();
    }
  });
  return { dialog, content };
}

export function createConfirmDialog({ id, title, description = "", confirmLabel = "Confirm" }) {
  const { dialog, content } = createDialogShell({ id, title });
  const body = textElement("p", "body-text dialog-description", description);
  body.id = `${id}-description`;
  const describe = () => {
    if (body.textContent.trim()) dialog.setAttribute("aria-describedby", body.id);
    else dialog.removeAttribute("aria-describedby");
  };
  describe();
  new MutationObserver(describe).observe(body, { childList: true, characterData: true, subtree: true });
  const actions = document.createElement("div");
  actions.className = "dialog-actions";
  const cancel = createButton({ label: "Cancel" });
  cancel.autofocus = true;
  cancel.addEventListener("click", () => dialog.close());
  const confirm = createButton({ label: confirmLabel, primary: true });
  const status = createStatus();
  actions.append(cancel, confirm);
  content.append(body, status, actions);
  return { dialog, confirm, cancel, status };
}

export function createDocumentDialog({ id, title }) {
  const { dialog, content } = createDialogShell({ id, title });
  const documentBody = document.createElement("div");
  documentBody.className = "markdown-document";
  const close = createButton({ label: "Close" });
  close.autofocus = true;
  close.addEventListener("click", () => dialog.close());
  content.append(documentBody, close);
  let returnFocus;
  dialog.addEventListener("close", () => returnFocus?.isConnected && returnFocus.focus());
  return {
    dialog, body: documentBody,
    open(trigger) {
      returnFocus = trigger;
      dialog.showModal();
      content.querySelector("h2").focus();
      dialog.scrollTop = 0;
    },
  };
}

export function createNameDialog({ id, title, label = "Name", submitLabel = "Save", maxLength = 80 }) {
  const { dialog, content } = createDialogShell({ id, title });
  const form = document.createElement("form");
  form.noValidate = true;
  const field = createTextField({ id: `${id}-name`, label, required: true, maxLength });
  const input = field.querySelector("input");
  const error = field.querySelector(".field-error");
  const failure = textElement("p", "field-error dialog-error", "");
  failure.id = `${id}-failure`;
  failure.setAttribute("role", "alert");
  failure.hidden = true;
  const actions = textElement("div", "dialog-actions action-group", "");
  const submit = createButton({ label: submitLabel, primary: true, type: "submit" });
  submit.classList.add("button-with-progress");
  const submitText = textElement("span", "button-label", submitLabel);
  const progressText = textElement("span", "button-progress", "Saving...");
  progressText.setAttribute("aria-hidden", "true");
  submit.replaceChildren(submitText, progressText);
  const cancel = createButton({ label: "Cancel" });
  actions.append(cancel, submit);
  form.append(field, failure, actions);
  content.append(form);
  let busy = false;
  let action;
  let trigger;
  function setBusy(value) {
    busy = value;
    input.disabled = submit.disabled = cancel.disabled = value;
    form.setAttribute("aria-busy", String(value));
    dialog.setAttribute("aria-busy", String(value));
    submit.classList.toggle("is-busy", value);
    submitText.setAttribute("aria-hidden", String(value));
    progressText.setAttribute("aria-hidden", String(!value));
    if (value) content.querySelector(".section-title").focus({ preventScroll: true });
  }
  function close() {
    if (!busy && dialog.open) dialog.close();
  }
  cancel.addEventListener("click", close);
  dialog.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    if (!dialog.open && trigger?.isConnected) trigger.focus();
  });
  input.addEventListener("input", () => setFieldError(input, ""));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const name = input.value.trim();
    if (!name || name.length > maxLength) {
      setFieldError(input, !name ? "Enter a name." : `Use ${maxLength} characters or fewer.`);
      input.focus();
      return;
    }
    setFieldError(input, "");
    failure.textContent = "";
    failure.hidden = true;
    setBusy(true);
    try {
      await action(name);
      setBusy(false);
      close();
    } catch (failure) {
      console.error("Name could not be saved.", failure);
      setBusy(false);
      const message = failure instanceof Error ? failure.message : "Couldn't save. Try again.";
      const notification = form.querySelector(".dialog-error");
      notification.textContent = message;
      notification.hidden = false;
      input.focus();
    }
  });
  function open({ value = "", onSubmit, returnFocus } = {}) {
    if (typeof onSubmit !== "function") throw new TypeError("A naming dialog needs an onSubmit action.");
    if (busy) return;
    trigger = returnFocus ?? document.activeElement;
    action = onSubmit;
    input.value = value;
    setFieldError(input, "");
    failure.textContent = "";
    failure.hidden = true;
    setBusy(false);
    if (!dialog.open) dialog.showModal();
    input.focus();
    input.select();
  }
  return { dialog, form, input, submit, cancel, error, open, close, get busy() { return busy; } };
}

export function createPageHeader({ id, title, titleId, subtitle = "", subtitleId, backLabel, onBack, actions = [], status, level = 1 }) {
  if (![1, 2, 3, 4, 5, 6].includes(level)) throw new RangeError("Unsupported heading level.");
  const header = textElement("header", "page-header sticky-header", "");
  header.id = id;
  const inner = textElement("div", "page-header-inner page-container", "");
  if (backLabel) {
    const back = createIconButton({ label: backLabel });
    if (onBack) back.addEventListener("click", onBack);
    inner.append(back);
  }
  const identity = textElement("div", "page-header-identity", "");
  const heading = textElement(`h${level}`, "section-title", title);
  heading.id = titleId || `${id}-title`;
  heading.tabIndex = -1;
  const describeTitle = () => { heading.title = heading.textContent; };
  describeTitle();
  new MutationObserver(describeTitle).observe(heading, { childList: true, characterData: true, subtree: true });
  const metadata = textElement("p", "meta-text", subtitle);
  metadata.id = subtitleId || `${id}-subtitle`;
  metadata.hidden = !subtitle;
  new MutationObserver(() => {
    metadata.hidden = !metadata.textContent.trim();
  }).observe(metadata, { childList: true, characterData: true, subtree: true });
  identity.append(heading, metadata);
  const group = textElement("div", "action-group page-header-actions", "");
  group.append(...actions);
  if (status) group.append(status);
  inner.append(identity, group);
  header.append(inner);
  return { header, title: heading, subtitle: metadata, actions: group, status };
}

export function createSection({ id, title, description = "", actions = [], content = [] }) {
  const section = textElement("section", "ds-section", "");
  section.id = id;
  const heading = textElement("h2", "section-title", title);
  heading.id = `${id}-heading`;
  section.setAttribute("aria-labelledby", heading.id);
  const head = textElement("div", "section-heading", "");
  head.append(heading);
  if (actions.length) {
    const group = textElement("div", "action-group", "");
    group.append(...actions);
    head.append(group);
  }
  section.append(head);
  if (description) section.append(textElement("p", "body-text", description));
  section.append(...content);
  return section;
}

export function createSettingRow({ id, label, value, actionLabel = "Rename", onAction }) {
  const row = textElement("div", "setting-row", "");
  row.id = id;
  const identity = textElement("div", "setting-identity", "");
  const caption = textElement("p", "meta-text", label);
  const visible = textElement("p", "setting-value", value);
  visible.id = `${id}-value`;
  identity.append(caption, visible);
  const action = createButton({ id: `${id}-action`, label: actionLabel });
  if (onAction) action.addEventListener("click", onAction);
  row.append(identity, action);
  return { row, value: visible, action };
}

export function createNotice({ id, messageId, text = "", kind = "error", actions = [] }) {
  const element = textElement("div", "notice", "");
  element.id = id;
  element.dataset.kind = kind;
  const message = textElement("p", "body-text", text);
  message.id = messageId;
  message.setAttribute("role", "alert");
  const group = textElement("div", "action-group", "");
  group.append(...actions);
  element.append(message, group);
  element.hidden = !text;
  return { element, message, actions: group };
}

export function createSaveStatus({ id } = {}) {
  const element = createStatus({ id });
  element.classList.add("save-status");
  const labels = { saved: "Saved", saving: "Saving...", dirty: "Unsaved", error: "Couldn't save" };
  function set(state) {
    if (!Object.hasOwn(labels, state)) throw new RangeError("Unsupported save state.");
    element.textContent = labels[state];
    element.dataset.state = state;
    element.title = state === "saved" ? "Saved on this device" : labels[state];
    element.setAttribute("aria-label", element.title);
  }
  set("saved");
  return { element, set };
}
