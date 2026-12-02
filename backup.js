import { exportProject, importProject, ProjectStorageError } from "./storage.js";
import { ImageInputError, validateGeneratedImage, validateReference } from "./images.js";
import { encodePng } from "./generation.js";
import { enforceProjectPalette } from "./palette.js";
import { verifySheetPixels, validateSheetReferences } from "./character-sheet.js";

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_REFERENCE_BASE64 = Math.ceil(8 * 1024 * 1024 / 3) * 4;

function invalid(message) {
  throw new ProjectStorageError("validation", message);
}

export async function makeBackup(projectId) {
  const { project, artworks } = await exportProject(projectId);
  const estimated = artworks.reduce((size, artwork) =>
    size + JSON.stringify({ ...artwork, references: [], generations: [] }).length * 3 +
      [...artwork.references, ...(artwork.generations ?? [])].reduce((bytes, image) =>
        bytes + Math.ceil(image.blob.size / 3) * 4 + Math.ceil((image.sourceBlob?.size ?? 0) / 3) * 4, 0), 0);
  if (estimated > MAX_BYTES) invalid("This project is too large for a 64 MB backup.");
  const encoded = [];
  for (const artwork of artworks) {
    const references = [];
    for (const reference of artwork.references) {
      references.push({ id: reference.id, name: reference.name, base64: await encodePng(reference.blob) });
    }
    const generations = [];
    for (const generation of artwork.generations ?? []) {
      const { blob, sourceBlob, ...metadata } = generation;
      generations.push({ ...metadata, base64: await encodePng(blob),
        ...(sourceBlob ? { sourceBase64: await encodePng(sourceBlob) } : {}) });
    }
    encoded.push({ ...artwork, references, generations });
  }
  const blob = new Blob([JSON.stringify({
    format: "biscuit-project", version: 1, project, artworks: encoded,
  })], { type: "application/json" });
  if (blob.size > MAX_BYTES) invalid("This project is too large for a 64 MB backup.");
  const filename = `${project.name.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 60) || "project"}.biscuit`;
  return { blob, filename };
}

export async function restoreBackup(file) {
  if (file.size > MAX_BYTES) invalid("Choose a Biscuit backup smaller than 64 MB.");
  let backup;
  try {
    backup = JSON.parse(await file.text());
  } catch (error) {
    if (error instanceof SyntaxError) invalid("This isn't a valid Biscuit backup.");
    throw error;
  }
  if (!backup || backup.format !== "biscuit-project" || backup.version !== 1 ||
      !backup.project || !Array.isArray(backup.artworks) || backup.artworks.length === 0) {
    invalid("This backup format or version isn't supported.");
  }
  const artworks = [];
  for (const artwork of backup.artworks) {
    if (!artwork || !Array.isArray(artwork.references) || artwork.references.length > 4) {
      invalid("This backup contains invalid references.");
    }
    const references = [];
    for (const reference of artwork.references) {
      if (!reference || typeof reference.base64 !== "string" ||
          reference.base64.length > MAX_REFERENCE_BASE64) {
        invalid("This backup contains an invalid PNG reference.");
      }
      let binary;
      try {
        binary = atob(reference.base64);
      } catch (error) {
        if (error instanceof DOMException && error.name === "InvalidCharacterError") {
          invalid("This backup contains an invalid PNG reference.");
        }
        throw error;
      }
      let blob;
      try {
        blob = await validateReference(new Blob([Uint8Array.from(binary, (character) => character.charCodeAt(0))]));
      } catch (error) {
        if (error instanceof ImageInputError) invalid(error.message);
        throw error;
      }
      references.push({ id: reference.id, name: reference.name, blob });
    }
    if (artwork.generations !== undefined && (!Array.isArray(artwork.generations) || artwork.generations.length > 20)) {
      invalid("This backup contains invalid generated versions.");
    }
    const generations = [];
    for (const generation of artwork.generations ?? []) {
      if (!generation || typeof generation.base64 !== "string" ||
          generation.base64.length > Math.ceil(16 * 1024 * 1024 / 3) * 4) {
        invalid("This backup contains an invalid generated image.");
      }
      let binary;
      try {
        binary = atob(generation.base64);
      } catch (error) {
        if (error instanceof DOMException && error.name === "InvalidCharacterError") invalid("This backup contains invalid image bytes.");
        throw error;
      }
      let blob;
      try {
        blob = await validateGeneratedImage(new Blob([Uint8Array.from(binary, (character) => character.charCodeAt(0))]));
      } catch (error) {
        if (error instanceof ImageInputError) invalid(error.message);
        throw error;
      }
      if (generation.paletteVersion !== undefined) {
        const verified = await enforceProjectPalette(blob, generation.depth);
        if (verified.processed || verified.colorCount !== generation.colorCount) {
          invalid("A generated image doesn't match its saved palette constraints.");
        }
      }
      const { base64, sourceBase64, sourceBlob: forbiddenSource, ...metadata } = generation;
      if (forbiddenSource !== undefined) invalid("Source images must contain encoded PNG bytes.");
      let sourceBlob;
      if (sourceBase64 !== undefined) {
        if (typeof sourceBase64 !== "string" || sourceBase64.length > Math.ceil(16 * 1024 * 1024 / 3) * 4) {
          invalid("This backup contains an invalid source PNG (16 MB maximum).");
        }
        try {
          const source = atob(sourceBase64);
          sourceBlob = await validateGeneratedImage(new Blob([
            Uint8Array.from(source, (character) => character.charCodeAt(0)),
          ]));
        } catch (error) {
          if (error instanceof ImageInputError || (error instanceof DOMException && error.name === "InvalidCharacterError")) {
            invalid("This backup contains invalid source PNG bytes.");
          }
          throw error;
        }
        if (!metadata.sheet) invalid("A source PNG must belong to a sheet generation.");
      }
      generations.push({ ...metadata, blob, ...(sourceBlob ? { sourceBlob } : {}) });
    }
    const restored = { ...artwork, references, generations };
    validateSheetReferences(restored);
    for (const generation of generations) {
      if (generation.sheet) await verifySheetPixels(generation, generations);
    }
    artworks.push(restored);
  }
  return importProject({ project: backup.project, artworks });
}
