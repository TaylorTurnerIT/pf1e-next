/**
 * In-memory server-side document store wired directly into Foundry v14's REAL
 * `ClientDatabaseBackend` via `game.socket.emit("modifyDocument" | "modifyDocumentBatch", ...)`.
 *
 * Every CRUD operation (`Actor.create`, `actor.update`, `actor.createEmbeddedDocuments`,
 * `actor.updateEmbeddedDocuments`, `actor.deleteEmbeddedDocuments`, `actor.delete`,
 * `Combat.create`, `pack.getIndex`, `pack.getDocument`, etc.) executes Foundry v14's
 * authentic `ClientDatabaseBackend` lifecycle (`cleanData`, `_preCreate`, `_preUpdate`,
 * `updateSource({ dryRun: true })`, `_onCreate`, `_onUpdate`, `_onDelete`, `parent.reset()`,
 * `prepareData()`, hooks, `ForcedDeletion` / `-=key`, and dotted-key expansion) with
 * zero LevelDB and zero Socket.IO.
 */

const EMBEDDED_COLLECTION_NAMES = {
  Actor: {
    Item: "items",
    ActiveEffect: "effects",
  },
  Item: {
    ActiveEffect: "effects",
  },
  Scene: {
    Token: "tokens",
    Wall: "walls",
    AmbientLight: "lights",
    AmbientSound: "sounds",
    Drawing: "drawings",
    Note: "notes",
    Region: "regions",
    Tile: "tiles",
    MeasuredTemplate: "templates",
  },
  Combat: {
    Combatant: "combatants",
    CombatantGroup: "groups",
  },
  JournalEntry: {
    JournalEntryPage: "pages",
    JournalEntryCategory: "categories",
  },
  RollTable: {
    TableResult: "results",
  },
  Playlist: {
    PlaylistSound: "sounds",
  },
  Cards: {
    Card: "cards",
  },
  Region: {
    RegionBehavior: "behaviors",
  },
  Token: {
    ActorDelta: "delta",
  },
};

/**
 * Recursively assign missing `_id` values to embedded document objects inside a source payload.
 *
 * @param {string} parentType - Document name of the parent (e.g. `"Actor"`).
 * @param {object} data - Source document data mutated in place.
 */
function ensureEmbeddedIds(parentType, data) {
  const { foundry } = globalThis;
  const embeddedMap = EMBEDDED_COLLECTION_NAMES[parentType];
  if (!embeddedMap || !data || typeof data !== "object") return;
  for (const [childType, fieldName] of Object.entries(embeddedMap)) {
    const arr = data[fieldName];
    if (!Array.isArray(arr)) continue;
    for (const child of arr) {
      if (!child || typeof child !== "object") continue;
      if (!child._id) child._id = foundry.utils.randomID();
      ensureEmbeddedIds(childType, child);
    }
  }
}

/**
 * Parse a Foundry UUID into a world collection key + embedded traversal path.
 *
 * @param {string} uuid - Foundry document UUID (e.g. `"Actor.abc123"` or `"Scene.s1.Token.t1"`).
 * @returns {{ collectionKey: string, docId: string, embedded: string[] } | null} Parsed segments.
 */
function parseWorldUuid(uuid) {
  if (typeof uuid !== "string" || !uuid) return null;
  const parts = uuid.split(".");
  if (parts.length < 2 || parts[0] === "Compendium") return null;
  return {
    collectionKey: parts[0],
    docId: parts[1],
    embedded: parts.slice(2),
  };
}

/**
 * In-memory backing store that answers `modifyDocument` and `modifyDocumentBatch`
 * requests dispatched by Foundry's real `ClientDatabaseBackend`.
 */
export class MemoryDatabaseStore {
  /**
   * @param {object} options - Store options.
   * @param {import("./memory-compendium.mjs").MemoryCompendiumStore} options.compendiums - Compendium store.
   */
  constructor({ compendiums }) {
    this.compendiums = compendiums;
    /** @type {Map<string, Map<string, object>>} */
    this.world = new Map();
  }

  /**
   * Return (creating if needed) the in-memory map for a primary document collection.
   *
   * @param {string} type - Primary document name (e.g. `"Actor"`, `"Combat"`, `"Setting"`).
   * @returns {Map<string, object>} Map keyed by document `_id`.
   */
  _getWorldMap(type) {
    let map = this.world.get(type);
    if (!map) {
      map = new Map();
      this.world.set(type, map);
    }
    return map;
  }

  /**
   * Resolve the backing array or Map storing documents for a `(type, operation)` target.
   *
   * @param {string} type - Target document name.
   * @param {object} operation - Foundry database operation.
   * @returns {{ kind: "map", store: Map<string, object> } | { kind: "array", store: object[] } | null} Target container.
   */
  _resolveTargetStore(type, operation) {
    if (!operation.parentUuid) {
      return { kind: "map", store: this._getWorldMap(type) };
    }
    const parsed = parseWorldUuid(operation.parentUuid);
    if (!parsed) return null;
    let current = this._getWorldMap(parsed.collectionKey).get(parsed.docId);
    if (!current) return null;

    let currentType = parsed.collectionKey;
    for (let i = 0; i < parsed.embedded.length; i += 2) {
      const embType = parsed.embedded[i];
      const embId = parsed.embedded[i + 1];
      const fieldName = EMBEDDED_COLLECTION_NAMES[currentType]?.[embType];
      if (!fieldName || !Array.isArray(current[fieldName])) return null;
      current = current[fieldName].find((d) => d._id === embId);
      if (!current) return null;
      currentType = embType;
    }

    const targetField = EMBEDDED_COLLECTION_NAMES[currentType]?.[type];
    if (!targetField) return null;
    if (!Array.isArray(current[targetField])) {
      current[targetField] = [];
    }
    return { kind: "array", store: current[targetField] };
  }

  /**
   * Process a single Foundry `DocumentSocketRequest` and return a plain response
   * object suitable for `new foundry.abstract.DocumentSocketResponse(response)`.
   *
   * @param {object} request - Foundry `DocumentSocketRequest`.
   * @returns {object} Server-compatible socket response payload.
   */
  handleModifyDocument(request) {
    const { type, action, operation } = request;
    const userId = globalThis.game?.user?.id ?? "headless-gm";
    const timestamp = Date.now();

    if (action === "get") {
      if (operation.pack) {
        const result = this.compendiums.getDocuments(operation.pack, operation);
        return { request, action, type, operation, userId, timestamp, result };
      }
      const target = this._resolveTargetStore(type, operation);
      const result = [];
      if (target) {
        const values = target.kind === "map" ? [...target.store.values()] : target.store;
        for (const doc of values) {
          result.push(globalThis.foundry.utils.deepClone(doc));
        }
      }
      return { request, action, type, operation, userId, timestamp, result };
    }

    if (action === "create") {
      const result = this._handleCreate(type, operation);
      return { request, action, type, operation, userId, timestamp, result };
    }

    if (action === "update") {
      const result = this._handleUpdate(type, operation);
      return { request, action, type, operation, userId, timestamp, result };
    }

    if (action === "delete") {
      const result = this._handleDelete(type, operation);
      return { request, action, type, operation, userId, timestamp, result };
    }

    throw new Error(`Unsupported memory backend action: ${String(action)}`);
  }

  /**
   * Handle a batched Foundry `modifyDocumentBatch` request.
   *
   * @param {object[]} requests - Array of `DocumentSocketRequest` objects.
   * @returns {{ results: object[] }} Batch response payload.
   */
  handleModifyDocumentBatch(requests) {
    const results = requests.map((req) => this.handleModifyDocument(req));
    return { results };
  }

  /**
   * Persist created documents in memory, converting pending Document instances into raw source
   * objects and preserving Foundry's exact `_id` / embedded document structure.
   *
   * @param {string} type - Document name.
   * @param {object} operation - Create operation.
   * @returns {object[]} Created raw document objects.
   */
  _handleCreate(type, operation) {
    const { foundry } = globalThis;
    const target = this._resolveTargetStore(type, operation);
    if (!target) {
      throw new Error(`Parent document not found for create ${type} (${operation.parentUuid ?? "world"})`);
    }

    const created = [];
    for (const rawOrDoc of operation.data ?? []) {
      const source = typeof rawOrDoc?.toObject === "function"
        ? rawOrDoc.toObject(true)
        : foundry.utils.deepClone(rawOrDoc);
      if (!source._id) source._id = foundry.utils.randomID();
      ensureEmbeddedIds(type, source);
      if (target.kind === "map") {
        target.store.set(source._id, foundry.utils.deepClone(source));
      }
      else {
        target.store.push(foundry.utils.deepClone(source));
      }
      created.push(source);
    }
    return created;
  }

  /**
   * Apply update diffs in memory using Foundry's REAL `mergeObject` (preserving exact
   * `-=key` deletion, `ForcedDeletion`, `ForcedReplacement`, and dotted-key semantics).
   *
   * @param {string} type - Document name.
   * @param {object} operation - Update operation.
   * @returns {object[]} Applied update diff objects.
   */
  _handleUpdate(type, operation) {
    const { foundry } = globalThis;
    const target = this._resolveTargetStore(type, operation);
    if (!target) {
      throw new Error(`Parent document not found for update ${type} (${operation.parentUuid ?? "world"})`);
    }

    const applied = [];
    const recursive = operation.recursive !== false;
    for (const change of operation.updates ?? []) {
      const id = change._id;
      const existing = target.kind === "map"
        ? target.store.get(id)
        : target.store.find((d) => d._id === id);
      if (!existing) {
        throw new Error(`Document ${type}.${id} does not exist in memory store`);
      }

      // Expand dotted keys (e.g. "system.abilities.str.value": 18) and honor `-=key` + `_del` / `_replace`.
      const expanded = foundry.utils.expandObject(change);
      foundry.utils.mergeObject(existing, expanded, {
        inplace: true,
        recursive,
        applyOperators: true,
        insertKeys: true,
        insertValues: true,
      });
      // Strip any residual DataFieldOperator wrappers from the persisted source copy.
      const cleaned = foundry.utils.applyDataOperators(existing);
      if (target.kind === "map") {
        target.store.set(id, cleaned);
      }
      else {
        const idx = target.store.findIndex((d) => d._id === id);
        if (idx !== -1) target.store[idx] = cleaned;
      }

      // Return the original diff (preserving DataFieldOperator instances for ClientDatabaseBackend).
      applied.push(change);
    }
    return applied;
  }

  /**
   * Delete documents from the in-memory store.
   *
   * @param {string} type - Document name.
   * @param {object} operation - Delete operation.
   * @returns {string[]} Deleted document IDs.
   */
  _handleDelete(type, operation) {
    const target = this._resolveTargetStore(type, operation);
    if (!target) return [];

    const deleted = [];
    const ids = operation.deleteAll
      ? (target.kind === "map" ? [...target.store.keys()] : target.store.map((d) => d._id))
      : [...(operation.ids ?? [])];

    for (const id of ids) {
      if (target.kind === "map") {
        if (target.store.delete(id)) deleted.push(id);
      }
      else {
        const idx = target.store.findIndex((d) => d._id === id);
        if (idx !== -1) {
          target.store.splice(idx, 1);
          deleted.push(id);
        }
      }
    }
    return deleted;
  }

  /**
   * Clear all persisted world documents (preserving registered compendium packs and
   * optionally preserving settings/user records).
   *
   * @param {object} [options] - Reset options.
   * @param {string[]} [options.preserveTypes] - Primary document types to keep.
   */
  resetWorld({ preserveTypes = ["Setting", "User"] } = {}) {
    const keep = new Set(preserveTypes);
    for (const key of this.world.keys()) {
      if (!keep.has(key)) {
        this.world.delete(key);
      }
    }
  }
}

/**
 * Create a lightweight in-memory `game.socket` emitter compatible with Foundry's
 * `SocketInterface.dispatch()` and `ClientDatabaseBackend._activateSocketListeners()`.
 *
 * @param {MemoryDatabaseStore} dbStore - Backing memory database store.
 * @returns {{ emit: Function, on: Function, off: Function, once: Function, connected: boolean }} Socket adapter.
 */
export function createMemorySocket(dbStore, { templateLoader } = {}) {
  const listeners = new Map();

  return {
    connected: true,
    on(eventName, fn) {
      let arr = listeners.get(eventName);
      if (!arr) {
        arr = [];
        listeners.set(eventName, arr);
      }
      arr.push(fn);
      return this;
    },
    off(eventName, fn) {
      const arr = listeners.get(eventName);
      if (!arr) return this;
      if (fn) {
        const idx = arr.indexOf(fn);
        if (idx !== -1) arr.splice(idx, 1);
      }
      else {
        listeners.delete(eventName);
      }
      return this;
    },
    once(eventName, fn) {
      const wrapper = (...args) => {
        this.off(eventName, wrapper);
        fn(...args);
      };
      return this.on(eventName, wrapper);
    },
    emit(eventName, payload, callback) {
      try {
        if (eventName === "modifyDocument") {
          const response = dbStore.handleModifyDocument(payload);
          if (typeof callback === "function") callback(response);
          return this;
        }
        if (eventName === "modifyDocumentBatch") {
          const response = dbStore.handleModifyDocumentBatch(payload);
          if (typeof callback === "function") callback(response);
          return this;
        }
        if (eventName === "template") {
          if (typeof templateLoader === "function") {
            const resp = templateLoader(payload);
            if (typeof callback === "function") callback(resp);
            return this;
          }
          if (typeof callback === "function") callback({ path: payload, html: "" });
          return this;
        }
        if (eventName === "manageCompendium" || eventName === "world") {
          if (typeof callback === "function") callback({ result: null });
          return this;
        }
        // System/module custom socket events are no-ops in single-client headless mode.
        if (typeof callback === "function") callback({ ok: true });
      }
      catch (err) {
        if (typeof callback === "function") {
          callback({ error: { message: err.message, stack: err.stack } });
        }
        else {
          throw err;
        }
      }
      return this;
    },
  };
}
