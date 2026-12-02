import { createProjectInstructions } from './project-instructions.js';
import { validateSheetMetadata, validateSheetReferences, verifySheetPixels } from './character-sheet.js';

const DATABASE_NAME = 'biscuit-projects';
const DATABASE_VERSION = 1;
const DEPTHS = new Set([1, 2, 4, 8]);
const MAX_REFERENCE_BYTES = 8 * 1024 * 1024;
const MAX_MESSAGES = 1000;

let connection;
let opening;

export class ProjectStorageError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'ProjectStorageError';
    this.code = code;
  }
}

function invalid(message) {
  throw new ProjectStorageError('validation', message);
}

function nativeError(error, action) {
  if (error instanceof ProjectStorageError) return error;
  // Keep programming errors visible rather than disguising them as storage failures.
  if (!(error instanceof DOMException)) return error;
  const codes = {
    QuotaExceededError: 'quota',
    ConstraintError: 'conflict',
    DataError: 'validation',
    DataCloneError: 'validation',
  };
  return new ProjectStorageError(
    codes[error.name] || 'unavailable',
    `${action}: ${error.message || error.name}`,
    { cause: error },
  );
}

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalid(`${label} must be an object.`);
  }
}

function text(value, label, max, nonempty = false) {
  if (typeof value !== 'string' || value.length > max ||
      (nonempty && !value.trim())) {
    invalid(`${label} must be ${nonempty ? 'non-empty ' : ''}text of at most ${max} characters.`);
  }
  return value;
}

function identifier(value, label = 'ID') {
  return text(value, label, 200, true);
}

function name(value) {
  return text(value, 'Name', 80, true);
}

function depth(value) {
  if (!DEPTHS.has(value)) invalid('Depth must be 1, 2, 4 or 8.');
  return value;
}

function revision(value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    invalid('Revision must be a positive safe integer.');
  }
  return value;
}

function nextRevision(value) {
  revision(value);
  return revision(value + 1);
}

function timestamp(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    invalid('Timestamps must be non-negative safe integers.');
  }
  return value;
}

function validateProject(value) {
  record(value, 'Project');
  identifier(value.id, 'Project ID');
  name(value.name);
  depth(value.depth);
  text(value.notes, 'Notes', 2000);
  timestamp(value.createdAt);
  timestamp(value.updatedAt);
  identifier(value.lastArtworkId, 'Last artwork ID');
  revision(value.revision);
  return { ...value, instructions: createProjectInstructions(value) };
}

function validateInstructionsSnapshot(value, expectedDepth) {
  record(value, 'Project instructions');
  if (value.filename !== 'project-instructions.txt' || value.profile !== 'character' ||
      value.depth !== expectedDepth || !Number.isSafeInteger(value.version) || value.version < 1) {
    invalid('Invalid project instructions snapshot.');
  }
  text(value.content, 'Project instructions', 12000, true);
  return {
    filename: value.filename, version: value.version, profile: value.profile,
    depth: value.depth, content: value.content,
  };
}

function serializeArtwork(value) {
  record(value, 'Artwork');
  identifier(value.id, 'Artwork ID');
  identifier(value.projectId, 'Project ID');
  name(value.name);
  timestamp(value.createdAt);
  timestamp(value.updatedAt);
  revision(value.revision);
  text(value.draft, 'Draft', 2000);
  if (!Array.isArray(value.messages) || value.messages.length > MAX_MESSAGES) {
    invalid(`Artwork must have at most ${MAX_MESSAGES} messages.`);
  }
  const messages = Array.from(value.messages, (message) => {
    record(message, 'Message');
    text(message.text, 'Message', 2000, true);
    depth(message.depth);
    if (!Number.isInteger(message.referenceCount) ||
        message.referenceCount < 0 || message.referenceCount > 4) {
      invalid('Message reference count must be an integer from 0 to 4.');
    }
    return {
      text: message.text,
      depth: message.depth,
      referenceCount: message.referenceCount,
    };
  });
  if (!Array.isArray(value.references) || value.references.length > 4) {
    invalid('Artwork must have at most four references.');
  }
  const ids = new Set();
  const references = Array.from(value.references, (reference) => {
    record(reference, 'Reference');
    identifier(reference.id, 'Reference ID');
    text(reference.name, 'Reference name', 255, true);
    if (ids.has(reference.id)) invalid('Reference IDs must be unique.');
    ids.add(reference.id);
    if (!(reference.blob instanceof Blob) ||
        reference.blob.type !== 'image/png' ||
        reference.blob.size === 0 || reference.blob.size > MAX_REFERENCE_BYTES) {
      invalid('References must be non-empty PNG Blobs no larger than 8 MB.');
    }
    return { id: reference.id, name: reference.name, blob: reference.blob };
  });
  if (value.generations !== undefined && (!Array.isArray(value.generations) || value.generations.length > 20)) {
    invalid('Artwork must have at most 20 generated versions.');
  }
  const generationIds = new Set();
  const generations = (value.generations ?? []).map((generation) => {
    record(generation, 'Generated version');
    identifier(generation.id, 'Generated version ID');
    if (generationIds.has(generation.id)) invalid('Generated version IDs must be unique.');
    generationIds.add(generation.id);
    text(generation.prompt, 'Generation prompt', 2000, true);
    text(generation.model, 'Generation model', 80, true);
    depth(generation.depth);
    timestamp(generation.createdAt);
    if (!(generation.blob instanceof Blob) || generation.blob.type !== 'image/png' ||
        generation.blob.size === 0 || generation.blob.size > 16 * 1024 * 1024) {
      invalid('Generated versions must be PNG Blobs no larger than 16 MB.');
    }
    const metadata = {};
    if (generation.sheet !== undefined) {
      metadata.sheet = validateSheetMetadata(generation.sheet, generation);
    }
    if (generation.sourceBlob !== undefined) {
      if (!metadata.sheet?.conversion || !(generation.sourceBlob instanceof Blob) ||
          generation.sourceBlob.type !== 'image/png' || !generation.sourceBlob.size ||
          generation.sourceBlob.size > 16 * 1024 * 1024) invalid('Invalid retained source PNG (16 MB maximum).');
      metadata.sourceBlob = generation.sourceBlob;
    } else if (metadata.sheet?.conversion) invalid('Conversion metadata requires its retained source PNG.');
    if (generation.instructions !== undefined) {
      metadata.instructions = validateInstructionsSnapshot(generation.instructions, generation.depth);
    }
    if (generation.paletteVersion !== undefined) {
      if (generation.paletteVersion !== 1 || !Number.isInteger(generation.colorCount) ||
          generation.colorCount < 1 || generation.colorCount > 2 ** generation.depth ||
          typeof generation.processed !== 'boolean' || !metadata.instructions) {
        invalid('Invalid generated palette metadata.');
      }
      metadata.paletteVersion = generation.paletteVersion;
      metadata.colorCount = generation.colorCount;
      metadata.processed = generation.processed;
    }
    return {
      id: generation.id, prompt: generation.prompt, model: generation.model,
      depth: generation.depth, createdAt: generation.createdAt, blob: generation.blob,
      ...metadata,
    };
  });
  const serialized = {
    id: value.id,
    projectId: value.projectId,
    name: value.name,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    revision: value.revision,
    draft: value.draft,
    messages,
    references,
    generations,
  };
  if (value.frontApproval !== undefined) serialized.frontApproval = structuredClone(value.frontApproval);
  validateSheetReferences(serialized);
  return serialized;
}

function newId() {
  return globalThis.crypto.randomUUID();
}

function forget(db) {
  if (connection === db) connection = undefined;
}

function openDatabase() {
  if (connection) return Promise.resolve(connection);
  if (opening) return opening;
  const attempt = new Promise((resolve, reject) => {
    let request;
    let abandoned = false;
    let upgradeError;
    try {
      if (!globalThis.indexedDB) {
        throw new ProjectStorageError('unavailable', 'IndexedDB is not available in this browser.');
      }
      request = globalThis.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    } catch (error) {
      reject(nativeError(error, 'Could not open project storage'));
      return;
    }
    request.onblocked = () => {
      abandoned = true;
      reject(new ProjectStorageError(
        'blocked',
        'Project storage is blocked by another tab. Close other Biscuit tabs and retry.',
      ));
    };
    request.onupgradeneeded = () => {
      if (abandoned) {
        request.transaction.abort();
        return;
      }
      try {
        const db = request.result;
        db.createObjectStore('projects', { keyPath: 'id' });
        const artworks = db.createObjectStore('artworks', { keyPath: 'id' });
        artworks.createIndex('projectId', 'projectId', { unique: false });
      } catch (error) {
        upgradeError = nativeError(error, 'Could not create project storage');
        request.transaction.abort();
      }
    };
    request.onerror = () => {
      reject(upgradeError || nativeError(request.error, 'Could not open project storage'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (abandoned) {
        db.close();
        return;
      }
      db.onversionchange = () => {
        forget(db);
        db.close();
      };
      db.onclose = () => forget(db);
      connection = db;
      resolve(db);
    };
  });
  opening = attempt;
  attempt.then(
    () => { if (opening === attempt) opening = undefined; },
    () => { if (opening === attempt) opening = undefined; },
  );
  return attempt;
}

async function transact(storeNames, mode, operation) {
  let transaction;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const db = await openDatabase();
    try {
      transaction = db.transaction(storeNames, mode);
      break;
    } catch (error) {
      if (error?.name === 'InvalidStateError') {
        forget(db);
        db.close();
        if (attempt === 0) continue;
      }
      throw nativeError(error, 'Could not start project storage transaction');
    }
  }
  return new Promise((resolve, reject) => {
    let result;
    let failure;
    function abort(error) {
      failure = nativeError(error, 'Project storage transaction failed');
      try {
        transaction.abort();
      } catch (abortError) {
        reject(failure);
      }
    }
    function request(request, onSuccess) {
      request.onsuccess = () => {
        if (failure) return;
        try {
          onSuccess(request.result);
        } catch (error) {
          abort(error);
        }
      };
      return request;
    }
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(
      failure || nativeError(
        transaction.error || new DOMException('Transaction aborted.', 'AbortError'),
        'Project storage transaction failed',
      ),
    );
    transaction.onerror = (event) => {
      failure ||= nativeError(
        event.target.error || transaction.error,
        'Project storage transaction failed',
      );
    };
    try {
      operation({
        store: (storeName) => transaction.objectStore(storeName),
        request,
        done: (value) => { result = value; },
      });
    } catch (error) {
      abort(error);
    }
  });
}

function requireProject(project) {
  if (!project) throw new ProjectStorageError('missing', 'This project no longer exists.');
  return validateProject(project);
}

function requireArtwork(artwork, projectId) {
  if (!artwork || artwork.projectId !== projectId) {
    throw new ProjectStorageError('missing', 'This artwork no longer exists in this project.');
  }
  return serializeArtwork(artwork);
}

function compareRevision(value, expected) {
  if (value.revision !== expected) {
    throw new ProjectStorageError(
      'conflict',
      'This record changed in another tab. Reload it before saving.',
    );
  }
}

function blankArtwork(projectId, artworkName, now) {
  return {
    id: newId(), projectId, name: artworkName,
    createdAt: now, updatedAt: now, revision: 1,
    draft: '', messages: [], references: [], generations: [],
  };
}

export async function listProjects() {
  return transact(['projects'], 'readonly', ({ store, request, done }) => {
    request(store('projects').getAll(), (projects) => {
      const normalized = projects.map(validateProject);
      done(normalized.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)));
    });
  });
}

export async function getProject(id) {
  identifier(id, 'Project ID');
  return transact(['projects'], 'readonly', ({ store, request, done }) => {
    request(store('projects').get(id), (project) => {
      done(project === undefined ? undefined : validateProject(project));
    });
  });
}

export async function createProject(options) {
  record(options, 'Project options');
  const projectName = name(options.name);
  const projectDepth = depth(options.depth);
  const now = Date.now();
  const id = newId();
  const artwork = blankArtwork(id, 'Untitled artwork', now);
  const project = {
    id, name: projectName, depth: projectDepth, notes: '',
    createdAt: now, updatedAt: now, lastArtworkId: artwork.id, revision: 1,
    instructions: createProjectInstructions({ depth: projectDepth }),
  };
  return transact(['projects', 'artworks'], 'readwrite', ({ store, done }) => {
    store('projects').add(project);
    store('artworks').add(artwork);
    done({ project, artwork });
  });
}

export async function updateProject(id, expectedRevision, changes) {
  identifier(id, 'Project ID');
  revision(expectedRevision);
  record(changes, 'Project changes');
  const patch = {};
  for (const key of Object.keys(changes)) {
    if (!['name', 'depth', 'notes'].includes(key)) invalid(`Cannot update project field "${key}".`);
    patch[key] = key === 'name' ? name(changes[key])
      : key === 'depth' ? depth(changes[key]) : text(changes[key], 'Notes', 2000);
  }
  return transact(['projects'], 'readwrite', ({ store, request, done }) => {
    const projects = store('projects');
    request(projects.get(id), (value) => {
      const project = requireProject(value);
      compareRevision(project, expectedRevision);
      const updated = {
        ...project, ...patch,
        updatedAt: Math.max(Date.now(), project.updatedAt),
        revision: nextRevision(project.revision),
        instructions: createProjectInstructions({ ...project, ...patch }),
      };
      projects.put(updated);
      done(updated);
    });
  });
}

export async function deleteProject(id, expectedRevision) {
  identifier(id, 'Project ID');
  revision(expectedRevision);
  return transact(['projects', 'artworks'], 'readwrite', ({ store, request }) => {
    const projects = store('projects');
    const artworks = store('artworks');
    request(projects.get(id), (value) => {
      const project = requireProject(value);
      compareRevision(project, expectedRevision);
      projects.delete(id);
      request(artworks.index('projectId').openKeyCursor(id), function remove(cursor) {
        if (!cursor) return;
        artworks.delete(cursor.primaryKey);
        cursor.continue();
      });
    });
  });
}

export async function createArtwork(projectId, options) {
  identifier(projectId, 'Project ID');
  record(options, 'Artwork options');
  const artworkName = name(options.name);
  return transact(['projects', 'artworks'], 'readwrite', ({ store, request, done }) => {
    const projects = store('projects');
    request(projects.get(projectId), (value) => {
      const project = requireProject(value);
      const now = Math.max(Date.now(), project.updatedAt);
      const artwork = blankArtwork(projectId, artworkName, now);
      store('artworks').add(artwork);
      projects.put({ ...project, updatedAt: now, lastArtworkId: artwork.id });
      done(artwork);
    });
  });
}

export async function listArtworks(projectId) {
  identifier(projectId, 'Project ID');
  return transact(['artworks'], 'readonly', ({ store, request, done }) => {
    request(store('artworks').index('projectId').getAll(projectId), (artworks) => {
      const validated = artworks.map((artwork) => requireArtwork(artwork, projectId));
      done(validated.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)));
    });
  });
}

export async function getArtwork(projectId, artworkId) {
  identifier(projectId, 'Project ID');
  identifier(artworkId, 'Artwork ID');
  return transact(['projects', 'artworks'], 'readonly', ({ store, request, done }) => {
    request(store('projects').get(projectId), (project) => {
      if (!project) return done(undefined);
      validateProject(project);
      request(store('artworks').get(artworkId), (artwork) => {
        done(!artwork || artwork.projectId !== projectId
          ? undefined : requireArtwork(artwork, projectId));
      });
    });
  });
}

export async function saveArtwork(artwork, expectedRevision, expectedProjectRevision) {
  const snapshot = serializeArtwork(artwork);
  for (const generation of snapshot.generations) {
    if (generation.sourceBlob) await verifySheetPixels(generation, snapshot.generations);
  }
  revision(expectedRevision);
  compareRevision(snapshot, expectedRevision);
  return transact(['projects', 'artworks'], 'readwrite', ({ store, request, done }) => {
    const projects = store('projects');
    const artworks = store('artworks');
    request(projects.get(snapshot.projectId), (value) => {
      const project = requireProject(value);
      if (expectedProjectRevision !== undefined) compareRevision(project, expectedProjectRevision);
      request(artworks.get(snapshot.id), (value) => {
        const previous = requireArtwork(value, snapshot.projectId);
        compareRevision(previous, expectedRevision);
        if (snapshot.createdAt !== previous.createdAt) {
          invalid('Artwork creation time cannot be changed.');
        }
        const now = Math.max(Date.now(), previous.updatedAt, project.updatedAt);
        const updated = {
          ...snapshot, updatedAt: now, revision: nextRevision(previous.revision),
        };
        artworks.put(updated);
        projects.put({ ...project, updatedAt: now, lastArtworkId: updated.id });
        done(updated);
      });
    });
  });
}

export async function setLastArtwork(projectId, artworkId) {
  identifier(projectId, 'Project ID');
  identifier(artworkId, 'Artwork ID');
  return transact(['projects', 'artworks'], 'readwrite', ({ store, request, done }) => {
    const projects = store('projects');
    request(projects.get(projectId), (value) => {
      const project = requireProject(value);
      request(store('artworks').get(artworkId), (artwork) => {
        requireArtwork(artwork, projectId);
        const updated = {
          ...project,
          lastArtworkId: artworkId,
          updatedAt: Math.max(Date.now(), project.updatedAt),
        };
        projects.put(updated);
        done(updated);
      });
    });
  });
}

export async function exportProject(id) {
  identifier(id, 'Project ID');
  return transact(['projects', 'artworks'], 'readonly', ({ store, request, done }) => {
    request(store('projects').get(id), (value) => {
      const project = requireProject(value);
      request(store('artworks').index('projectId').getAll(id), (values) => {
        const artworks = values.map((artwork) => requireArtwork(artwork, id));
        artworks.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
        done({ project, artworks });
      });
    });
  });
}

export async function importProject(backup) {
  record(backup, 'Project backup');
  const source = validateProject(backup.project);
  const sourceProject = {
    id: source.id,
    name: source.name,
    depth: source.depth,
    notes: source.notes,
    lastArtworkId: source.lastArtworkId,
  };
  if (!Array.isArray(backup.artworks) || backup.artworks.length === 0) {
    invalid('Project backups must contain at least one artwork.');
  }
  const sourceIds = new Set();
  const snapshots = Array.from(backup.artworks, (value) => {
    const artwork = serializeArtwork(value);
    if (artwork.projectId !== sourceProject.id) {
      invalid('Every backup artwork must belong to the backup project.');
    }
    if (sourceIds.has(artwork.id)) {
      invalid('Backup artwork IDs must be unique.');
    }
    sourceIds.add(artwork.id);
    return artwork;
  });
  for (const artwork of snapshots) for (const generation of artwork.generations) {
    if (generation.sheet) await verifySheetPixels(generation, artwork.generations);
  }
  if (!sourceIds.has(sourceProject.lastArtworkId)) {
    invalid('The last artwork must be included in the project backup.');
  }
  const now = Date.now();
  const projectId = newId();
  const remappedIds = new Map(snapshots.map((artwork) => [artwork.id, newId()]));
  const artworks = snapshots.map((artwork) => ({
    ...artwork,
    id: remappedIds.get(artwork.id),
    projectId,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    ...(artwork.frontApproval ? { frontApproval: {
      ...artwork.frontApproval,
      projectRevision: artwork.frontApproval.projectRevision === source.revision ? 1 : 0,
    } } : {}),
  }));
  const project = {
    id: projectId,
    name: sourceProject.name,
    depth: sourceProject.depth,
    notes: sourceProject.notes,
    createdAt: now,
    updatedAt: now,
    lastArtworkId: remappedIds.get(sourceProject.lastArtworkId),
    revision: 1,
    instructions: createProjectInstructions(sourceProject),
  };
  const artwork = artworks.find((value) => value.id === project.lastArtworkId);
  return transact(['projects', 'artworks'], 'readwrite', ({ store, done }) => {
    store('projects').add(project);
    const artworkStore = store('artworks');
    artworks.forEach((value) => artworkStore.add(value));
    done({ project, artwork });
  });
}
