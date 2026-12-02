import rulebook from "./project-rules.json" with { type: "json" };

export function createProjectInstructions(project) {
  if (![1, 2, 4, 8].includes(project.depth)) throw new RangeError("Unsupported project bit depth.");
  const lines = [
    "BISCUIT PROJECT INSTRUCTIONS",
    "System managed. Not editable.",
    `Rules version: ${rulebook.version}`,
    `Project profile: ${rulebook.profile}`,
    `Project style: ${project.depth}-bit`,
    "",
    "PROJECT RULES",
    ...rulebook.general.map((rule) => `- ${rule}`),
    "",
    "PALETTE RULES",
    ...rulebook.depths[String(project.depth)].map((rule) => `- ${rule}`),
    "",
    "CHARACTER REFINEMENT",
    ...rulebook.refinement.map((rule) => `- ${rule}`),
  ];
  return {
    filename: "project-instructions.txt",
    version: rulebook.version,
    profile: rulebook.profile,
    depth: project.depth,
    content: lines.join("\n"),
  };
}
