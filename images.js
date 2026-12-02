export class ImageInputError extends Error {}

export async function validateReference(blob) {
  return validatePng(blob, { maxBytes: 8 * 1024 * 1024, maxEdge: 1024 });
}

export async function validateGeneratedImage(blob) {
  return validatePng(blob, { maxBytes: 16 * 1024 * 1024, maxEdge: 2048 });
}

async function validatePng(blob, { maxBytes, maxEdge }) {
  if (blob.size > maxBytes) throw new ImageInputError(`Choose a PNG smaller than ${maxBytes / 1024 / 1024} MB.`);
  const header = new Uint8Array(await blob.slice(0, 24).arrayBuffer());
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (header.length !== 24 || signature.some((value, i) => header[i] !== value) ||
      String.fromCharCode(...header.slice(12, 16)) !== "IHDR") {
    throw new ImageInputError("Choose a valid PNG image.");
  }
  const view = new DataView(header.buffer);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (!width || !height || width > maxEdge || height > maxEdge) {
    throw new ImageInputError(`Choose a PNG no larger than ${maxEdge} x ${maxEdge} pixels.`);
  }
  const png = new Blob([blob], { type: "image/png" });
  const url = URL.createObjectURL(png);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch (error) {
    if (error instanceof DOMException && error.name === "EncodingError") {
      throw new ImageInputError("This PNG could not be opened. Try another image.");
    }
    throw error;
  } finally {
    URL.revokeObjectURL(url);
  }
  return png;
}
