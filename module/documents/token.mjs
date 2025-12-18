const convertDistance = (d) => pf1.utils.convertDistance(d)[0];

/**
 * Token Document extension
 *
 * @hideconstructor
 */
export class TokenDocumentPF extends TokenDocument {
  /**
   * @hidden
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);

    if (context.recursive === false) return;

    const flags = changed.flags?.pf1;
    if (flags) {
      // Delete flags instead of turning them false
      const deleteFlags = ["staticSize", "disableLowLight", "customVisionRules"];
      for (const flag of deleteFlags) {
        if (flags[flag] === false) {
          flags[`-=${flag}`] = null;
          delete flags[flag];
        }
      }
    }
  }

  /**
   * Called by getTrackedAttributes() when not dealing with data models.
   *
   * @override
   * @hidden
   */
  static _getTrackedAttributesFromObject(data, path = []) {
    if (path[0] === "conditions") return { bar: [], value: [] };

    const attr = super._getTrackedAttributesFromObject(data, path);

    if (path[0] === "attributes") {
      if (path.length === 1) {
        // These are necessary for token config inclusion which does not delve into hp, vigor or wounds for some reason
        // This has no effect on combat tracker resources for some reason
        attr.value.push(
          ["attributes", "hp", "value"],
          ["attributes", "hp", "offset"],
          ["attributes", "hp", "max"],
          ["attributes", "hp", "temp"],
          ["attributes", "hp", "nonlethal"],
          ["attributes", "vigor", "value"],
          ["attributes", "vigor", "offset"],
          ["attributes", "vigor", "max"],
          ["attributes", "vigor", "temp"],
          ["attributes", "wounds", "value"],
          ["attributes", "wounds", "offset"],
          ["attributes", "wounds", "max"]
        );
      }

      const hpPart = path[1];
      // Needed by combat tracker and token resources for consistent availability of bars
      if (path.length === 2 && pf1.const.healthKeys.has(hpPart)) {
        attr.value.push(
          ["attributes", hpPart, "value"],
          ["attributes", hpPart, "max"],
          ["attributes", hpPart, "offset"]
        );
        attr.bar.push(["attributes", hpPart]);
      }
    }

    // If data is missing entirely, AC will not be listed but the others will
    if (!data) {
      attr.value.push(["attributes", "ac", "normal", "total"]);
    }

    return attr;
  }

  /**
   * Override to add in HP for vehicles.
   *
   * @override
   * @hidden
   */
  static _getTrackedAttributesFromSchema(schema, path = []) {
    const attr = super._getTrackedAttributesFromSchema(schema, path);

    if (path[0] === "attributes") {
      if (path.length === 2 && path[1] === "hp") {
        // Add derived values
        attr.value.push(["attributes", "hp", "value"], ["attributes", "hp", "max"]);
        attr.bar.push(["attributes", "hp"]);
      }
    }

    return attr;
  }

  /**
   * Hijack Token health bar rendering to include temporary and temp-max health in the bar display
   *
   * @override
   * @hidden
   * @param {string} barName - Bar name
   * @param {object} [options] - Additional options
   * @param {string} [options.alternative] - Alt bar path to use
   * @returns {object | null} - Attribute to be displayed if any
   * Synced with Foundry v13.348
   */
  getBarAttribute(barName, { alternative } = {}) {
    let data;
    try {
      data = super.getBarAttribute(barName, { alternative });
    } catch {
      return null; // Foundry API uses null, though they don't test against it
    }

    // Make resources editable
    if (data?.attribute.startsWith("resources.")) data.editable = true;

    const offsetAttributes = ["attributes.hp", "attributes.wounds", "attributes.vigor"];
    if (offsetAttributes.includes(data?.attribute)) {
      // Add temp HP on top
      const temp = foundry.utils.getProperty(this.actor?.system, data.attribute + ".temp") || 0;
      data.value += temp;
      // Allow editing
      data.editable = true;
    }

    return data;
  }

  /**
   * @override
   * @hidden
   */
  _initialize(options) {
    Object.defineProperties(this, {
      _initializedSenses: {
        value: false,
        configurable: false,
        enumerable: false,
        writable: true,
      },
    });
    return super._initialize(options);
  }

  /**
   * @override
   * @hidden
   */
  prepareBaseData() {
    this._initializedSenses = false;

    // HACK: Can not sync senses here as synthetic actor has not been prepared yet.
    // See _prepareDetectionModes() for more details.

    super.prepareBaseData();
  }

  /**
   * @override
   * @hidden
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    // HACK: Sync senses here when synthetic actor is finally available
    this._syncSenses();
    this._initializedSenses = true;

    // HACK: Tell Foundry to prepare detection modes for real. Hopefully this never breaks.
    this._prepareDetectionModes();
  }

  /**
   * HACK: Override to prevent Foundry preparing detection modes ahead of time to actor being ready.
   *
   * Foundry calls this in prepareBaseData() before the synthetic actor is ready,
   * system must thus call it again after the synthetic actor and syncing of senses has been completed.
   *
   * @override
   * @hidden
   */
  _prepareDetectionModes() {
    // Ignore Foundry's own initial call to this
    if (this._initializedSenses === false) return;

    return super._prepareDetectionModes();
  }

  /**
   * Synchronize senses from actor.
   *
   * @internal
   */
  _syncSenses() {
    if (!this.actorId) return;
    if (!pf1.settings.vision) return;
    if (this.getFlag("pf1", "customVisionRules")) return;
    const actor = this.actor;
    if (!actor) return;

    this.detectionModes = [];

    // Get base range from source data
    const baseRange = this._source.sight.range;

    this.sight.visionMode = "basic";

    const _detectionMode = foundry.canvas.perception.DetectionMode;
    const BASIC_MODE_ID = _detectionMode.BASIC_MODE_ID;

    // TODO: Make this query some system function instead of assuming certain structure
    const senses = actor.system.traits?.senses ?? {};

    // Basic detection
    const basicMode = { id: BASIC_MODE_ID, enabled: true, range: baseRange };
    this.detectionModes.push(basicMode);
    // Light perception
    const vision = senses.lv?.total ?? Infinity;
    const lightPerception = { id: "lightPerception", enabled: true, range: vision };
    this.detectionModes.push(lightPerception);

    // Darkvision, also includes blindsight until we have a better representation
    const darkvision = senses.dv?.total ?? 0;
    const blindsight = senses.bs?.total ?? 0;
    const blackAndWhite = Math.max(darkvision, blindsight);

    if (blackAndWhite > 0) {
      this.sight.visionMode = "darkvision";
      // Upgrade basic mode range if greater
      basicMode.range = Math.max(baseRange, convertDistance(blackAndWhite));
    }

    // -----------------------

    // See invisibility
    if (senses.si) {
      this.detectionModes.push({ id: "seeInvisibility", enabled: true, range: basicMode.range });
    }

    // True seeing
    const trueseeing = senses.tr?.total ?? 0;
    if (trueseeing > 0) {
      // Add normal vision within range of true seeing
      const trr = convertDistance(trueseeing);
      basicMode.range = Math.max(trr, basicMode.range);
      if (trueseeing > blackAndWhite) this.sight.visionMode = "basic";

      this.detectionModes.push({ id: "seeInvisibility", enabled: true, range: trr, limited: true });
    }

    this.sight.range = Math.max(baseRange, basicMode.range);

    // Tremor sense
    if (senses.ts?.total) {
      this.detectionModes.push({ id: "feelTremor", enabled: true, range: convertDistance(senses.ts?.total) });
    }

    // Lifesense
    if (senses.ls?.total) {
      this.detectionModes.push({ id: "lifesense", enabled: true, range: convertDistance(senses.ls?.total) });
    }

    // Blind sense
    if (senses.bse?.total) {
      this.detectionModes.push({ id: "blindSense", enabled: true, range: convertDistance(senses.bse?.total) });
    }

    // Blind sight
    if (senses.bs?.total) {
      this.detectionModes.push({ id: "blindSight", enabled: true, range: convertDistance(senses.bs?.total) });
    }

    // Thought sense
    if (senses.ths?.total) {
      this.detectionModes.push({ id: "thoughtsense", enabled: true, range: convertDistance(senses.ths?.total) });
    }

    // Sort detection modes
    this.detectionModes.sort(this.constructor._sortDetectionModes);

    // Update vision advanced fields with current mode's defaults
    const visionDefaults = CONFIG.Canvas.visionModes[this.sight.visionMode]?.vision?.defaults || {};
    for (const fieldName of ["attenuation", "brightness", "saturation", "contrast"]) {
      if (fieldName in visionDefaults) {
        this.sight[fieldName] = visionDefaults[fieldName];
      }
    }
  }

  /**
   * @internal
   * @param a
   * @param b
   */
  static _sortDetectionModes(a, b) {
    const _detectMode = foundry.canvas.perception.DetectionMode;

    // Favor basic sight
    if (a.id === _detectMode.BASIC_MODE_ID) return -1;
    if (b.id === _detectMode.BASIC_MODE_ID) return 1;

    // Light perception should be next
    if (a.id === "lightPerception") return -1;
    if (b.id === "lightPerception") return 1;

    const src = { a: CONFIG.Canvas.detectionModes[a.id], b: CONFIG.Canvas.detectionModes[b.id] };
    return (src.a?.constructor.PRIORITY ?? 0) - (src.b?.constructor.PRIORITY ?? 0);
  }

  /**
   * Allowed movement modes.
   *
   * @todo
   * - Hook this up in token HUD movement action selection.
   * @remarks
   * - Returns null if there's no restrictions (e.g. no actor).
   *
   * @experimental
   * @type {Set<string>|null}
   */
  get allowedMovement() {
    const actor = this.actor;
    if (!actor) return null;

    const movement = new Set(["walk", "crawl", "swim", "climb"]);

    const isProne = actor.statuses.has("prone");

    // Prone modification to movement
    if (isProne) {
      movement.delete("walk");
      movement.delete("swim");
      movement.delete("climb");
    }
    // Movements available if not prone
    else {
      const movementModes = ["fly", "burrow"];
      for (const movementId of movementModes) {
        if (actor.system.attributes?.speed?.[movementId]?.total) movement.add(movementId);
      }
    }

    return movement;
  }

  /**
   * @override
   * @hidden
   * @param {object} movement - Movement info
   * @param {object} context - Update operation
   * @param {User} user - Triggering user
   */
  _onUpdateMovement(movement, context, user) {
    super._onUpdateMovement(movement, context, user);

    if (!this.actor) return;
    if (!user.isSelf) return;
    if (movement.pending?.waypoins?.length) return; // Pending movements still

    // Ruler is off, assume keyboard movement or programmatic movement, ergo no auto-reset
    if (movement.showRuler === false) return;

    // Reset movement action if it was forced movement
    if (pf1.config.tokenRuler.autoReset.has(this.movementAction)) {
      let action = null;
      for (let i = this.movementHistory.length - 1; i >= 0; i--) {
        const waypoint = this.movementHistory[i];
        if (!pf1.config.tokenRuler.autoReset.has(waypoint.action)) {
          action = waypoint.action;
          break;
        }
      }

      console.debug(`PF1 | Resetting forced movement to ${action ?? "default"}`);
      this.update({ movementAction: action });
    }
  }

  /**
   * @internal
   * @experimental
   * @todo - Record this info in conditions registry.
   */
  static MOVEMENT_DISABLING_CONDITIONS = new Set([
    "stunned",
    "petrified",
    "sleeping",
    "paralyzed",
    "unconscious",
    "helpless",
  ]);

  /**
   * @todo
   * - Query actor itself for what it should do.
   * @override
   * @hidden
   */
  _inferMovementAction() {
    if (!this.actor) return super._inferMovementAction();

    const statuses = this.actor.statuses;
    const immobile = statuses.intersects(this.constructor.MOVEMENT_DISABLING_CONDITIONS);
    if (immobile) return super._inferMovementAction();

    if (statuses.has("prone")) return "crawl";
    if (statuses.has("burrow")) return "burrow";
    if (statuses.has("fly")) return "fly";
    if (statuses.has("swim")) return "swim";

    if (!["character", "npc"].includes(this.actor.type)) return super._inferMovementAction();

    // Otherwise get best movement
    // BUG: This can result in swim speed being picked on land
    // BUG: This does not support all actor types
    const movement = Object.entries(this.actor.system.attributes?.speed ?? {})
      .map(([type, info]) => ({
        type,
        speed: info?.total ?? 0,
      }))
      .sort((a, b) => b.speed - a.speed);

    const fastest = movement[0];
    if (fastest) {
      if (fastest.type === "land") return "walk";
      return fastest.type;
    }

    return super._inferMovementAction();
  }
}
