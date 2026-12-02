import { ImageInputError, validateGeneratedImage } from "./images.js";
import { enforceProjectPalette } from "./palette.js";
import { normalizeSheet } from "./character-sheet.js";

export class GenerationError extends Error {
  constructor(message, code = "unavailable") {
    super(message);
    this.code = code;
  }
}

export async function backendStatus() {
  let response;
  try {
    response = await fetch("./api/status", { cache: "no-store" });
  } catch (error) {
    if (error instanceof TypeError) throw new GenerationError("Local backend is unavailable. Start npm run dev.");
    throw error;
  }
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    throw new GenerationError("Image generation requires the local Biscuit backend.");
  }
  return response.json();
}

export async function encodePng(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(binary);
}

export async function decodePng(base64) {
  if (typeof base64 !== "string" || base64.length > Math.ceil(16 * 1024 * 1024 / 3) * 4) {
    throw new GenerationError("The model returned an invalid image.", "invalid_response");
  }
  let binary;
  try {
    binary = atob(base64);
  } catch (error) {
    if (error instanceof DOMException && error.name === "InvalidCharacterError") {
      throw new GenerationError("The model returned an invalid image.", "invalid_response");
    }
    throw error;
  }
  return validateGeneratedImage(new Blob([
    Uint8Array.from(binary, (character) => character.charCodeAt(0)),
  ], { type: "image/png" }));
}

export async function generateImage({ prompt, depth, notes, references, currentImage, instructions, sheetStage, rubric }) {
  const images = [];
  for (const reference of references) {
    images.push({ name: reference.name, base64: await encodePng(reference.blob) });
  }
  const current = currentImage ? { name: "current-artwork.png", base64: await encodePng(currentImage.blob) } : null;
  let response;
  try {
    response = await fetch("./api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt, depth, notes, references: images, currentImage: current, instructions, sheetStage, rubric,
        characterBrief: currentImage?.prompt ?? "",
      }),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new GenerationError("Connection lost. The request may have been billed. Nothing was retried.", "connection");
    }
    throw error;
  }
  let result;
  try {
    result = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new GenerationError("The backend returned an invalid response.", "invalid_response");
    throw error;
  }
  if (!response.ok) {
    const retryAfter = result.error?.retryAfter;
    const wait = Number.isInteger(retryAfter) && retryAfter > 0 && retryAfter <= 86400
      ? ` Wait ${retryAfter} seconds before another request.` : "";
    throw new GenerationError((result.error?.message || "Image generation failed.") + wait, result.error?.code);
  }
  const blob = await decodePng(result.image?.base64);
  if (!result.instructions || result.instructions.content !== instructions?.content ||
      result.instructions.depth !== depth || result.instructions.version !== instructions.version) {
    throw new GenerationError("The returned instructions don't match this project. The request may have been billed; reload before another request.", "instructions_changed");
  }
  if (sheetStage) {
    if (!result.rubric || Object.keys(result.rubric).length !== 5 ||
        ["filename", "version", "stage", "depth", "content"].some((key) => result.rubric[key] !== rubric?.[key])) {
      throw new GenerationError("Returned model rubric changed. The request may have been billed; nothing was retried.", "rubric_changed");
    }
    const output = await normalizeSheet(blob, depth, rubric, currentImage,
      sheetStage === "turns" ? (currentImage?.sheet.conversion?.method ?? "area") : "area");
    return { ...output, model: result.model, instructions: result.instructions };
  }
  let output;
  try {
    output = await enforceProjectPalette(blob, depth);
  } catch (error) {
    if (error instanceof ImageInputError) {
      throw new GenerationError(`An image was returned, but its project palette couldn't be applied. ${error.message} The request may have been billed; nothing was retried.`, "palette_processing");
    }
    throw error;
  }
  return {
    blob: output.blob, model: result.model, instructions: result.instructions,
    colorCount: output.colorCount, processed: output.processed, paletteVersion: 1,
  };
}
