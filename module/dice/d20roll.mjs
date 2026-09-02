import { RollPF } from "./roll.mjs";

/**
 * A class adding additional functionality to `Roll` class for d20 based Pathfinder rolls.
 */
export class D20RollPF extends RollPF {
  /**
   * @hidden
   * @category Foundry API
   * @type {D20RollOptions}
   */
  options;

  /**
   * Temporary context info.
   *
   * @type {D20RollContext}
   */
  context;

  /**
   * Standard roll used by the system (1d20).
   *
   * @readonly
   */
  static STANDARD_ROLL = "1d20";

  /**
   * @deprecated Use {@link STANDARD_ROLL} instead.
   */
  static set standardRoll(v) {
    foundry.utils.logCompatibilityWarning("D20RollPF.standardRoll is deprecated in favor of D20RollPF.STANDARD_ROLL", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    this.STANDARD_ROLL = v;
  }

  /**
   * @deprecated Use {@link STANDARD_ROLL} instead.
   */
  static get standardRoll() {
    foundry.utils.logCompatibilityWarning("D20RollPF.standardRoll is deprecated in favor of D20RollPF.STANDARD_ROLL", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.STANDARD_ROLL;
  }

  /**
   * @param {string} formula - The roll formula to parse
   * @param {object} [data] - The data object against which to parse attributes within the formula
   * @param {Partial<pf1.dice.D20RollConstructorOptions>} [options] - Options
   * @param {D20RollContext} [context] - Context
   */
  constructor(formula, data, options = {}, context = {}) {
    super(formula, data, options);
    this.options = foundry.utils.mergeObject(this.constructor.DEFAULT_OPTIONS, options, { inplace: false });

    // Cleanup redundant options
    if (!Number.isFinite(this.options.critical)) delete this.options.critical;
    if (this.options.check) delete this.options.check; // Keep only if set to false
    if (!this.options.flavor) delete this.options.flavor;
    if (!Number.isFinite(this.options.staticRoll)) delete this.options.staticRoll;
    if (!Number.isFinite(this.options.dc)) delete this.options.dc;
    if (!this.options.action) delete this.options.action;

    this.context = context;

    this._applyStaticRoll();
  }

  /**
   * Reset base check
   *
   * @hidden
   * @internal
   * @protected
   */
  _resetCheck() {
    if (this._evaluated) return;
    const d20 = this.d20;
    const isDie = d20 instanceof foundry.dice.terms.Die;
    if (!isDie) return; // TODO: Support resetting to d20

    d20.results = [];
    d20._evaluated = false;
    delete d20.method;
  }

  /**
   * Apply static roll, such as Take 10/20
   *
   * @internal
   * @protected
   * @param {boolean} [force] - Ignore evaluated state of the roll and apply static roll config anyway.
   */
  _applyStaticRoll(force = false) {
    // Spoof only if check isn't disabled
    if (this.options.check === false) return;
    // _evaluate() has _evaluated already set true and the override is needed
    if (this._evaluated && force !== true) return;

    const d20 = this.d20;
    const result = d20.total;

    const isNumeric = d20 instanceof foundry.dice.terms.NumericTerm;
    const isDie = d20 instanceof foundry.dice.terms.Die;

    if (isNumeric) {
      this.options.staticRoll = result;
    }
    else if (isDie) {
      /* NOP */
    }
    else {
      // Conflict between numeric term and static roll
      throw new Error(`Invalid D20RollPF formula provided: ${this._formula}`);
    }

    if (!this.isStatic) return;

    const die = isDie ? d20.toJSON() : {};

    // Configure static roll
    die.number = 1;
    die.faces = 20;
    die.results = [
      {
        result: this.options.staticRoll,
        active: true,
      },
    ];

    die.method = "takeX"; // add custom resolver, takeX doesn't exist for now
    die._evaluated = true;

    // Record spoofed term
    this.terms[0] = new foundry.dice.terms.Die(die);
  }

  /**
   * Default options for D20Rolls
   *
   * @hidden
   * @internal
   * @protected
   * @type {Partial<D20RollOptions>}
   */
  static DEFAULT_OPTIONS = {
    critical: 20,
  };

  static get defaultOptions() {
    foundry.utils.logCompatibilityWarning("D20RollPF.defaultOptions is deprecated in favor of D20RollPF.DEFAULT_OPTIONS", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return foundry.utils.deepClone(this.DEFAULT_OPTIONS);
  }

  /**
   * The default handlebars template used to render the roll's dialog
   *
   * @readonly
   * @type {string}
   */
  static DIALOG_TEMPLATE = "systems/pf1/templates/chat/roll-dialog.hbs";

  /**
   * The default handlebars template used to render the roll's chat message
   *
   * @hidden
   * @category Foundry API
   * @type {string}
   */
  static CHAT_TEMPLATE = /** @type {const} */ ("systems/pf1/templates/chat/roll-ext.hbs");

  /**
   * Static roll results
   *
   * @readonly
   * @enum {number}
   */
  static STATIC_ROLL = {
    TEN: 10,
    TWENTY: 20,
  };

  /**
   * The D20 die this roll is based on.
   *
   * @readonly
   * @type {foundry.dice.terms.Die}
   */
  get d20() {
    // this.dice[0] returns wrong number if formula had, for example, a die roll inside parenthesis.
    return this.terms[0];
  }

  /**
   * Is this a proper check?
   *
   * If not, there's no base d20 roll.
   *
   * @type {boolean}
   */
  get isCheck() {
    return this.options.check !== false;
  }

  /**
   * Is this roll a critical success?
   *
   * @remarks
   * - Returns `undefined` if roll isn't evaluated.
   *
   * @type {boolean | void}
   */
  get isCrit() {
    if (!this._evaluated) return;
    if (!Number.isFinite(this.options.critical)) return false;
    return this.d20.total >= this.options.critical;
  }

  /**
   * Is this roll a natural 20?
   *
   * @remarks
   * - Returns `undefined` if roll isn't evaluated.
   *
   * @type {boolean | void}
   */
  get isNat20() {
    if (!this._evaluated) return;
    return this.d20.total === 20;
  }

  /**
   * Is this roll a natural 1?
   *
   * @remarks
   * - Returns `undefined` if roll isn't evaluated.
   *
   * @type {boolean | void}
   */
  get isNat1() {
    if (!this._evaluated) return;
    return this.d20.total === 1;
  }

  /**
   * Difficulty Class
   *
   * @type {number | void}
   */
  get dc() {
    return this.options.dc;
  }

  /**
   * Is this roll a success against its DC?
   *
   * @remarks
   * - Returns `undefined` if no DC is known or if the roll is not evaluated yet.
   *
   * @type {boolean | void}
   */
  get isSuccess() {
    if (!this._evaluated) return;
    const dc = this.dc;
    if (!Number.isFinite(dc)) return;
    return dc <= this.total;
  }

  /**
   * Is this roll a failure against its DC?
   *
   * @remarks
   * - Returns `undefined` if no DC is known or if the roll is not evaluated yet.
   *
   * @type {boolean | void}
   */
  get isFailure() {
    if (!this._evaluated) return;
    const dc = this.dc;
    if (!Number.isFinite(dc)) return;
    return dc > this.total;
  }

  /**
   * DC offset
   *
   * @remarks
   * - Returns NaN if no DC is defined.
   * - Returns NaN if the roll has not been evaluated.
   *
   * @type {number}
   */
  get offset() {
    if (!this._evaluated) return NaN;
    return this.total - this.dc;
  }

  /**
   * How many 5s over the DC is this?
   *
   * Primarily meant for things like Heal check bonus healing or similar.
   *
   * @remarks
   * - Returns NaN if no DC is defined.
   *
   * @type {number}
   */
  get overBy5() {
    return Math.floor(this.offset / 5);
  }

  /**
   * Is this roll a misfire.
   *
   * @remarks
   * - Requires `options.misfire` to be defined.
   * - Returns `undefined` if roll is not yet evaluated.
   *
   * @type {boolean | void}
   */
  get isMisfire() {
    if (!this._evaluated) return;
    return this.natural <= (this.options.misfire ?? 0);
  }

  /**
   * Natural roll value.
   *
   * @remarks
   * - Returns `undefined` if the roll isn't evaluated.
   *
   * @type {number | void}
   */
  get natural() {
    if (!this._evaluated) return;
    return this.d20.total;
  }

  /**
   * Is static roll (e.g. Take 20)
   *
   * @type {boolean}
   */
  get isStatic() {
    return this.d20.method === "takeX" || Number.isFinite(this.options.staticRoll);
  }

  get isManual() {
    return this.d20.method === "manual";
  }

  /**
   * Is not an actual roll.
   *
   * @type {boolean}
   */
  get isNonRoll() {
    return this.d20.constructor.name !== "Die" && this.options.check === false;
  }

  get isAbnormal() {
    if (this.isNonRoll) return false; // Technically abnormal but not override
    return this.isStatic || !this.isNormal;
  }

  /**
   * Is a normal d20
   *
   * @type {boolean}
   */
  get isNormal() {
    return this.d20.expression === this.constructor.STANDARD_ROLL;
  }

  /**
   * Modifier on the roll besides natural roll.
   *
   * @remarks
   * - Returns `undefined` if the roll isn't evaluated.
   *
   * @type {number | void}
   */
  get bonus() {
    if (!this._evaluated) return;
    return this.total - this.natural;
  }

  /**
   * The flavor this roll was created with.
   *
   * @type {string}
   */
  get flavor() {
    return this.options.flavor;
  }

  /**
   * The action associated with this roll if any.
   *
   * @type {pf1.registry.actions.SubAction | void}
   */
  get action() {
    const { subject, action } = this.options;
    if (!subject) return;
    if (!action) return;

    const [category] = Object.keys(subject);
    const key = subject[category];

    /**
     * Subject to registry key mapping when {@link category} is "core".
     *
     * @type {Record<string, keyof typeof pf1.registry>}
     */
    const subjectToRegistryKey = {
      concentration: "concentration",
    };

    switch (category) {
      case "skill":
        // Support skills with their layered selection (action specific to a skill)
        return pf1.registry.actions.skill.getSkill(key)[action];
      case "ability":
        return pf1.registry.actions.ability.getAbility(key)[action];
      case "core": {
        const regId = subjectToRegistryKey[key];
        return pf1.registry.actions[regId].get(action);
      }
    }
  }

  /**
   * @deprecated Use {@link pf1.dice.dialog.prompt} instead. To be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @param {pf1.dice.dialog.PromptOptions} [options]
   * @returns {Promise<pf1.dice.dialog.PromptFormData | null>}
   */
  async promptDialog(options = {}) {
    foundry.utils.logCompatibilityWarning(
      "pf1.dice.D20RollPF#promptDialog() is deprecated in favor of pf1.dice.dialog.prompt()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );

    return pf1.dice.dialog.prompt(options);
  }

  /**
   * Process user's input from the dialog and apply it to the roll and its options.
   *
   * @protected
   * @param {pf1.dice.dialog.PromptFormData} formData - Form data
   */
  _processDialogResult(formData) {
    // this.options.bonus is not supported. It is only used to transmit the dialog result out and have unified handling for it.
    if (formData.bonus) this.options.bonus = formData.bonus;
    else delete this.options.bonus;

    if (formData.action) this.options.action = formData.action;
    else delete this.options.action;

    // d20 override
    if (formData.d20?.length || Number.isFinite(formData.d20)) {
      const baseDice = this.constructor.parse(String(formData.d20), this.data);
      // d20 override is plain number, will be converted to die later
      if (baseDice[0] instanceof foundry.dice.terms.NumericTerm) {
        this.options.staticRoll = baseDice[0].total;
      }
      // d20 override is abnormal
      else if (baseDice[0] instanceof foundry.dice.terms.Die) {
        this.terms = [...baseDice, ...this.terms.slice(1)];
        this.options.staticRoll = formData.d20;
      }
    }
    // Ensure d20 roll override provided by API but cleared in prompt behaves as expected
    else {
      delete this.options.staticRoll;
      if (this.d20._evaluated) this._resetCheck();
    }

    // Difficulty Class
    const haveDC = formData.dc?.length;
    if (haveDC) {
      const dcRoll = RollPF.safeRollSync(formData.dc, this.data, undefined, undefined, { minimize: true });
      if (dcRoll.err) {
        ui.notifications.warn("PF1.Warning.InvalidInput", { localize: true, console: false });
        console.error("Invalid DC formula:", formData.dc, "\n", dcRoll.err);
      }
      else {
        formData.dc = dcRoll.total;
      }
    }
    else {
      delete this.options.dc; // superfluous?
    }

    // Set DC to user input
    if (Number.isFinite(formData.dc)) this.options.dc = formData.dc;
    // Apply action-based DC if no custom DC is present
    else if (!haveDC) this.options.dc = this.action?.evaluateDC(this.data)?.total;

    /** @hidden */
    this._formula = this.constructor.getFormula(this.terms);
  }

  /**
   * Template context for Roll#render()
   *
   * @override
   * @hidden
   * @category Foundry API
   */
  async _prepareChatRenderContext({ flavor, isPrivate, ...options }) {
    const d20 = this.d20.total,
      bonus = this.bonus;

    return {
      // onDemand: true,
      isPrivate,
      formula: isPrivate ? "???" : this.formula,
      flavor: isPrivate ? null : (flavor ?? this.options.flavor),
      user: game.user.id,
      details: isPrivate ? "" : await this.getTooltip(),
      roll: this,
      d20, // Natural d20 roll
      total: isPrivate ? "?" : pf1.utils.limitPrecision(this.total, 2), // Total result
      bonus: pf1.utils.limitPrecision(bonus, 2, "round"), // Total bonus to the roll
      precision: Math.floor((this.total - Math.floor(this.total)) * 100), // Extra precision
      isCrit: this.isCrit,
      isMisfire: this.isMisfire,
      isNat20: this.isNat20,
      isNat1: this.isNat1,
      dc: this.dc,
      hasDC: Number.isFinite(this.dc),
      isSuccess: this.isSuccess,
      isFailure: this.isFailure,
      natural: this.natural,
      options: this.options,
      isStatic: this.isStatic,
      isManual: this.isManual,
      method: CONFIG.Dice.fulfillment.methods[this.d20.method],
      isNormal: this.isNormal,
      isNonRoll: this.isNonRoll,
      isAbnormal: this.isAbnormal,
      get abnormalTooltip() {
        if (this.isStatic) return _loc("PF1.TakeX", { number: this.d20 });
        else if (this.isAbnormal) return _loc("PF1.CustomRollDesc");
        else return "";
      },
      journal: this.options.journal, // TODO: If Foundry ever gives access to message itself, use the journal in that instead
      action: this.action,
    };
  }

  /**
   * Transform this roll into a `ChatMessage` displaying the result.
   * This function can either create a `ChatMessage` (by default) or return the data object that would be used to create one.
   *
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} messageData - The data object to use when creating the message
   * @param {pf1.dice.D20RollChatOptions} options - Additional options which configure how the message is created
   * @returns {Promise<pf1.documents.ChatMessagePF | object>} The created ChatMessage document, or the object of data that would be used to create one
   */
  async toMessage(messageData = {}, options = {}) {
    if (!this._evaluated) await this.evaluate();

    const { notes = {} } = options;

    // @deprecated
    // Transform old property format to something appropriate for chat message data
    if (options.properties) {
      foundry.utils.logCompatibilityWarning(
        "D20RollChatOptions.properties is deprecated in favor of notes",
        {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        },
      );
      const props = options.properties?.filter((prop) => !!prop.value?.length) ?? [];
      for (const prop of props) {
        if (!prop.id) {
          console.warn("PF1 | Chat Message | Received old property with no ID:\n", prop);
          continue;
        }
        if (prop.value?.length > 0) {
          const categoryId = prop.id || "misc";
          if (!prop.id) {
            console.warn("PF1 | Chat Message | Shunting undefined note group to misc:", prop);
          }
          if (!pf1.config.chatNotes[categoryId]) {
            console.warn("PF1 | Chat Message | Unrecognized note group ID:", categoryId);
          }
          notes[categoryId] ??= [];
          notes[categoryId].push(
            ...prop.value.map((n) => {
              const note = { ...n };
              if (!note.source) delete note.source;
              return note;
            }),
          );
        }
      }
    }

    // @deprecated
    if (options.rollMode) {
      foundry.utils.logCompatibilityWarning("rollMode parameter is deprecated in favor of messageMode", {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      });
      options.messageMode ??= Roll._mapLegacyRollMode(options.rollMode);
    }

    messageData = foundry.utils.mergeObject(
      {
        type: "check",
        style: CONST.CHAT_MESSAGE_STYLES.OTHER,
        sound: options.noSound ? undefined : CONFIG.sounds.dice,
        system: {
          dc: this.dc,
          reference: options.reference,
          subject: options.subject,
          journal: options.compendium?.entry, // Unused due to Foundry limitations
        },
      },
      messageData,
    );

    // Add activation cost to notes
    // TODO (#4435): This is not very usable for module developers, it should be somewhere else
    if (this.action?.activation) {
      // TODO (#4435): Activation cost should be added on the `rollSkill` method instead but it relies on #4615
      notes.generic ??= [];
      notes.generic.push({ text: pf1.utils.chat.parseActivationLabel(this.action.activation) });
    }

    // Remove note groups with no notes
    for (const [key, value] of Object.entries(notes)) {
      if (!(value?.length > 0)) delete notes[key];
    }

    if (!foundry.utils.isEmpty(notes)) messageData.system.notes = notes;

    // Record compendium entry in roll so roll render has access to it
    // Can be simplified if core implements https://github.com/foundryvtt/foundryvtt/issues/12569
    if (options.compendium?.entry) this.options.journal ??= options.compendium?.entry;

    // merge/expandObject would otherwise destroy the `Roll` instance
    messageData.rolls = [this];

    // Add combat reference if such exists
    const actor = ChatMessage.getSpeakerActor(messageData.speaker);
    if (actor && game.combat?.combatants.some((c) => c.actor === actor)) {
      foundry.utils.setProperty(messageData, "system.combat", game.combat.id);
    }

    let messageMode = options.messageMode || game.settings.get("core", "messageMode");
    // Prevent IC message mode
    if (messageMode === pf1.const.messageMode.ic)
      messageMode = pf1.const.messageMode.public;

    ChatMessage.applyMode(messageData, messageMode);

    if (options.create ?? true) {
      return ChatMessage.create(messageData);
    }
    else {
      return messageData;
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async _evaluate(options) {
    this._applyStaticRoll(true);
    await super._evaluate(options);
    return this;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _evaluateSync(options) {
    this._applyStaticRoll(true);
    super._evaluateSync(options);
    return this;
  }

  /**
   * @hidden
   * @internal
   * @param {string} bonus
   */
  _addBonus(bonus) {
    const bonusTerms = this.constructor.parse(String(bonus), this.data);
    if (bonusTerms[0].operator !== "+") bonusTerms.unshift(new foundry.dice.terms.OperatorTerm({ operator: "+" }));
    this.terms.push(...bonusTerms);

    /** @hidden */
    this._formula = this.constructor.getFormula(this.terms);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async getTooltip() {
    const d20 = this.d20;
    if (d20?.constructor.name === "Die") {
      // Add in flavor for base check if missing
      d20.options ??= {};
      d20.options.flavor ||= _loc("PF1.Roll.Check.Label");
    }

    return super.getTooltip();
  }
}

/**
 * Performs a d20 roll.
 *
 * @example Rolling a 1d20 + an actor's BAB + 2 for good behavior
 * ```js
 * const actor = game.actors.getName("Righteous Paladin");
 * await pf1.dice.d20Roll({
 *   skipDialog: true, // Roll without a dialog
 *   flavor: "BAB", // Add a flavor/title to the roll
 *   parts: [`${actor.system.attributes.bab.total}[BAB]`], // Use the actor's BAB
 *   dice: "2d20kh", // Roll 2 d20s and keep the highest
 *   bonus: "2[Good Behavior]", // Add a static bonus of 2
 *   messageMode: "gm", // Make roll only visible to user and GM
 * });
 * ```
 * @param {Partial<D20RollOptions>} [options] - Options
 * @returns {Promise<D20RollResult | null>} Object defining resolved roll and the message, or null if cancelled
 */
export async function d20Roll(options = {}) {
  const {
    staticRoll = null,
    chatMessage = true,
    compendium,
    noSound = false,
    flavor = "",
    parts = [],
    dice = pf1.dice.D20RollPF.STANDARD_ROLL,
    rollData = {},
    subject,
    speaker,
    messageData,
    dc,
    reference,
    notes,
    properties,
  } = options;

  let { action, bonus = "", messageMode, formData } = options;

  const formula = [dice, ...parts].join(" + ");

  const roll = new pf1.dice.D20RollPF(
    formula,
    rollData,
    { flavor, staticRoll, bonus, dc, subject, action },
    { speaker },
  );

  if (formData) {
    roll._processDialogResult(formData);

    messageMode = formData.messageMode;
    bonus = formData.bonus;
  }

  if (bonus) roll._addBonus(bonus);

  if (pf1.utils.internal.callOldHook("pf1PreD20Roll", "pf1.roll.d20.configure", true, roll, options) === false) return null;
  if (Hooks.call("pf1.roll.d20.configure", roll, options) === false) return null;

  await roll.evaluate({ allowInteractive: options.interactive !== false });

  const message = await roll.toMessage(
    {
      ...messageData,
      speaker,
    },
    { create: chatMessage, noSound, notes, properties, compendium, subject, dc, reference, messageMode },
  );

  return {
    message,
    roll,
  };
}
