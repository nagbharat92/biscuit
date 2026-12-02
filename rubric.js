const FILES = { front: "front-v2.md", turns: "turns-v2.md" };
export class RubricError extends Error {}

export async function loadRubric(stage, depth) {
  if (!FILES[stage] || ![1, 2, 4, 8].includes(depth)) throw new RubricError("Invalid rubric profile.");
  const filename = `rubrics/${FILES[stage]}`;
  let response;
  try {
    response = await fetch(`./${filename}`, { cache: "no-store" });
  } catch (error) {
    throw new RubricError("Model rubric unavailable. Reload before generating.", { cause: error });
  }
  if (!response.ok) throw new RubricError("Model rubric unavailable. Reload before generating.");
  const source = await response.text();
  if (!source.startsWith("# Character sheet:") || source.length > 12000) {
    throw new RubricError("Model rubric is invalid. Reload before generating.");
  }
  const content = source.replaceAll("{{depth}}", String(depth)).replaceAll("{{budget}}", String(2 ** depth));
  return { filename, version: 2, stage, depth, content };
}

// Deliberately small Markdown subset: headings, unordered lists and paragraphs.
// All source, including HTML and link syntax, is literal text, never HTML.
export function renderMarkdown(source, container) {
  container.replaceChildren();
  let list;
  for (const line of source.split("\n")) {
    if (!line.trim()) { list = undefined; continue; }
    const heading = /^(#{1,3}) (.+)$/.exec(line);
    const bullet = /^- (.+)$/.exec(line);
    let element;
    if (bullet) {
      if (!list) { list = document.createElement("ul"); container.append(list); }
      element = document.createElement("li");
      element.textContent = bullet[1];
      list.append(element);
    } else {
      list = undefined;
      element = document.createElement(heading ? `h${Math.min(heading[1].length + 1, 4)}` : "p");
      element.className = heading ? "section-title" : "body-text";
      element.textContent = heading ? heading[2] : line;
      container.append(element);
    }
  }
}
