import { ProjectStorageError } from "./storage.js";

export function errorMessage(error) {
  if (!(error instanceof ProjectStorageError)) return "Something went wrong. Please retry.";
  const messages = {
    quota: "Storage is full. Free space, then retry.",
    conflict: "Changed in another tab. Reload the saved version.",
    missing: "This item no longer exists in this browser.",
    blocked: "Close other Biscuit tabs, then retry.",
    unavailable: "Browser storage is unavailable. Check browser settings and retry.",
  };
  return messages[error.code] ?? error.message;
}

export function namedAction(action) {
  return async (name) => {
    try {
      return await action(name);
    } catch (error) {
      if (!(error instanceof ProjectStorageError)) throw error;
      throw new Error(errorMessage(error), { cause: error });
    }
  };
}
