import { RollPF } from "@dice/roll.mjs";
import { getHighestChanges } from "@root/utils/apply-changes.mjs";

/**
 * Skill Model
 *
 * @hideconstructor
 */
export class SkillModel extends foundry.abstract.TypeDataModel {
  /** @type {null | Record<string, SkillModel>} */
  subSkills = null;

  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    type: "skill",
    label: "CONFIG.Item.typeLabels.skill",
  });

  /**
   * @hidden
   * @category Foundry API
   */
  static defineSchema() {
    const optional = { required: false, initial: undefined };

    const fields = foundry.data.fields;
    return {
      // Rank
      rank: new fields.NumberField({ integer: true, min: 0, required: false, initial: 0, label: "PF1.Skill.Rank" }),
      // Unique skill identifier
      identifier: new pf1.models.fields.SlugField({ required: true, camelCase: true, allowUpperCase: true, label: "PF1.Identifier" }),
      // Identifier of skill that this should be grouped under
      grouping: new pf1.models.fields.SlugField({ required: false, initial: undefined, camelCase: true, allowUpperCase: true, label: "PF1.Skill.Grouping" }),
      // Rules reference journal UUID
      reference: new fields.StringField({ ...optional, label: "PF1.Skill.Reference" }),
      // Ability score
      ability: new fields.StringField({ ...optional, label: "PF1.AbilityScore.one" }),
      // Can suffer from ACP
      acp: new fields.BooleanField({ required: false, initial: false, label: "PF1.ACP.Label" }),
      // Requires training
      rt: new fields.BooleanField({ required: false, initial: false, label: "PF1.Skill.RT.Label" }),
      // Class skill
      cs: new fields.BooleanField({ initial: false, persisted: false }),
      // Skill sets (adventure, background, etc.)
      sets: new fields.SetField(new fields.StringField({ required: true, blank: false }), { required: false, initial: undefined, label: "PF1.Skill.Sets.Label" }),
      // Explicitly custom skill, controls whether the UI shows delete/edit options
      custom: new fields.BooleanField({ required: false, initial: false, label: "PF1.Custom" }),
      // Can have sub-skills?
      subskills: new fields.BooleanField({ required: false, initial: false, label: "PF1.Skill.Subskills", hint: "PF1.Skill.SubskillsHint" }),
      // Modifier
      mod: new fields.NumberField({ persisted: false, integer: true, initial: 0 }),
    };
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static migrateData(source, ...args) {
    if (typeof source.background === "boolean") {
      source.sets = [source.background ? "background" : "adventure"];
    }

    return super.migrateData(source, ...args);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} changed
   * @param {object} context
   * @param {User} user
   */
  _preUpdate(changed, context, user) {
    super._preUpdate(changed, context, user);

    // No system data changed
    if (!changed.system) return;

    // Enforce identifier and grouping identifier are slugs
    if (changed.system.identifier?.length) {
      changed.system.identifier = this.getFieldForProperty("identifier").conform(changed.system.identifier);
    }
    if (changed.system.grouping?.length) {
      changed.system.grouping = this.getFieldForProperty("grouping").conform(changed.system.grouping);
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  prepareBaseData() {
    super.prepareBaseData();

    this.rank ||= 0;
    this.sets ??= new Set();
    if (this.sets.size === 0) this.sets.add(pf1.config.defaultSkillSet);

    if (this.grouping) {
      this.subskills = false;
    }

    if (this.subskills) {
      this.subSkills = Object.create(null);
    }
  }

  /** @inheritDoc */
  _prepareDependentData() {
    this.cs = this.isClassSkill;
  }

  /** @type {string} Full display name. */
  get fullName() {
    const name = this.parent.name;
    if (this.subskills) {
      return _loc("PF1.Skill.AllSubskills", { grouping: name });
    }
    else if (this.grouping) {
      const parent = this.parentSkill;
      const grouping = parent?.name || pf1.utils.packs.skills[this.grouping]?.label || this.grouping;
      return _loc("PF1.Skill.SubskillLabel", { grouping, skill: name });
    }
    return name;
  }

  /** @type {pf1.documents.ItemPF<pf1.models.item.SkillModel> | void} */
  get parentSkill() {
    if (!this.grouping) return;

    const actor = this.parent.actor;
    if (actor) {
      return actor.itemTypes.skill.find((i) => i.system.identifier === this.grouping && !i.system.grouping);
    }
  }

  /** @type {boolean} Is class skill? */
  get isClassSkill() {
    /** @type {pf1.documents.ActorPF<pf1.models.actor.abstract.BaseCharacterModel>} */
    const actor = this.parent.actor;
    const cs = actor?.system.classSkills;
    if (!cs) return false;
    if (this.grouping && cs.has(this.grouping)) return true;
    return cs.has(this.fullIdentifier);
  }

  /**
   * Roll a Skill Check
   *
   * @param {ActorRollOptions} [options={}]      Options which configure how the skill check is rolled
   * @throws {Error} - If insufficient permissions.
   * @returns {*} The chat message if one was created, or its data if not. `void` if the roll was cancelled.
   */
  async use(options = {}) {
    const item = this.parent;
    const actor = item.actor;
    if (!actor) throw new Error("Can not use skills withotu actor");

    if (options.event)
      options.skipDialog ??= pf1.utils.internal.getSkipDialog("skipRollDialogs", options.event.shiftKey);

    const fid = this.fullIdentifier;

    options.rollData ??= actor.getRollData();
    const { rollData } = options;

    // Add context notes
    const genericNotes = await actor.getContextNotesParsed(`skill.${fid}`, { rollData });
    if (this.grouping)
      genericNotes.push(...(await actor.getContextNotesParsed(`skill.${this.grouping}`, { rollData, all: false })));

    // Add untrained note
    if (this.rt && !this.rank) {
      genericNotes.push({ text: _loc("PF1.Untrained") });
    }

    // Add parts
    const parts = [];

    // Ability damage and penalty
    // HACK: They're not part of the change system properly and are already applied to the ability score,
    // which causes problems here, so we add them only as notes.
    const details = this.ability ? actor.getSourceDetails(`system.abilities.${this.ability}.mod`) : null;
    if (details) {
      for (const { value, name } of details) {
      // TODO: Ability modifier should be restored so these can be set to correctly modify the roll
      // parts.push(`${value}[${name}]`);
        genericNotes.push({ text: `${value} ${name}` });
      }
    }

    // Add Wound Thresholds info
    if (rollData.attributes.woundThresholds?.penalty > 0) {
      const label = pf1.config.woundThresholdConditions[rollData.attributes.woundThresholds.level];
      genericNotes.push({ text: label });
      parts.push(`- @attributes.woundThresholds.penalty[${label}]`);
    }

    // Get relevant conditions if any
    const conds = actor._getContextConditions(`skill.${fid}`);
    for (const cond of conds) genericNotes.push({ text: cond.name });

    /** @type {pf1.dice.D20RollChatOptions["notes"]} */
    const notes = {
      generic: genericNotes,
    };

    const token = options.token ?? actor.token;

    // Add metadata about the skill
    const metadata = { rank: this.rank };
    if (pf1.config.movementSkills.has(fid)) {
      const speeds = actor.system.attributes?.speed ?? {};
      metadata.speed = { base: speeds.land?.total ?? 0 };
      // swim/fly/climb
      if (fid in speeds) {
        metadata.speed[fid] = speeds[fid].total ?? 0;
      }
    }

    const rollOptions = {
      ...options,
      parts,
      flavor: _loc("PF1.Check", { type: this.fullName }),
      notes,
      compendium: { entry: this.reference, type: "JournalEntry" },
      subject: { skill: fid },
      actions: Object.values(pf1.registry.actions.skill.getSkill(fid)),
      speaker: ChatMessage.getSpeaker({ actor, token }),
      messageData: {
        system: {
          subject: { skill: fid },
          config: metadata,
        },
      },

    };

    if (pf1.utils.internal.callOldHook("pf1PreActorRollSkill", "pf1.roll.skill.configure", true, actor, rollOptions, fid) === false) return;
    if (Hooks.call("pf1.roll.skill.configure", actor, fid, rollOptions) === false) return;

    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        // Checking for null or undefined values but accepting 0
        isStatic: !!rollOptions.staticRoll || Number.isNumeric(rollOptions.staticRoll),
        rollTermFormula: rollOptions.dice,
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    // Gather Skill Actions Context notes
    // If the dialog is skipped our source of truth is the given options not the formData
    const actionId = rollOptions.skipDialog ? options.action : rollOptions.formData?.action;
    if (actionId) {
      const action = pf1.registry.actions.skill.get(`${fid}.${actionId}`);
      if (action) {
        notes.action = await actor.getContextNotesParsed(`skillAction.${fid}.${actionId}`, { rollData });
      }
    }

    // Gather changes

    const mainSkill = this.grouping || this.identifier;

    const validChanges = actor.changes.filter((c) => {
      const targets = c.getTargets(actor);
      return (
        targets.includes(`system.skills.${this.path}.mod`)
        // Gather Skill Actions Changes
        || targets.includes(`system.skills.${mainSkill}.actions.${actionId}`)
      );
    });
    const changes = getHighestChanges(validChanges);

    // Add changes
    for (const c of changes) {
      if (!c.value) continue;
      // Hide complex change formulas in parenthesis.
      const label = pf1.utils.formula.safeFlair(c.flavor);
      if (typeof c.value === "string" && RollPF.parse(c.value).length > 1) {
        parts.push(`(${c.value})[${label}]`);
      }
      else {
        parts.push(`${c.value}[${label}]`);
      }
    }

    const result = await pf1.dice.d20Roll(rollOptions);

    if (result) {
      pf1.utils.internal.callOldHook("pf1ActorRollSkill", "pf1.roll.skill", false, actor, result.message, fid);
      Hooks.callAll("pf1.roll.skill", actor, fid, result);
    }

    return result;
  }

  /**
   * @inheritDoc
   * @param {SkillData} source
   */
  static pruneData(source) {
    if (!source.grouping) delete source.grouping;
    if (!source.ability) delete source.ability;
    if (!source.rank) delete source.rank;
    if (!source.reference) delete source.reference;
    if (!source.sets?.length) delete source.sets;
    if (source.rt === false) delete source.rt;
    if (source.custom === false) delete source.custom;
  }

  /** @type {string} */
  get name() {
    return this.parent.name;
  }

  #identifier;
  /** @type {string} */
  get fullIdentifier() {
    if (!this.#identifier) {
      if (this.grouping)
        this.#identifier = `${this.grouping}.${this.identifier}`;
      else
        this.#identifier = this.identifier;
    }
    return this.#identifier;
  }

  #path;
  /** @type {string} */
  get path() {
    if (!this.#path) {
      this.#path = this.grouping ? `${this.grouping}.subSkills.${this.identifier}` : this.identifier;
    }

    return this.#path;
  }

  /**
   * Alias for {@link fullIdentifier}
   *
   * Consistency with other items
   *
   * @internal
   * @type {string}
   */
  get tag() {
    console.warn("use .fullIdentifier instead of .tag");
    return this.fullIdentifier;
  }

  get untrained() {
    return this.rank === 0;
  }

  /**
   * @deprecated Use {@link reference} instead
   */
  get journal() {
    foundry.utils.logCompatibilityWarning("skill.journal is deprecated in favor of skill.reference", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.reference;
  }

  get actions() {
    return Object.values(pf1.registry.actions.skill.getSkill(this.fullIdentifier));
  }

  get isBackground() {
    return this.sets.some((setId) => pf1.config.skillSets[setId]?.background);
  }

  /** @inheritDoc */
  _updateIndirect(subject, value) {
    if (subject.length === 1 && subject[0] === "rank") {
      return this.parent.update({ "system.rank": value });
    }

    return super._updateIndirect(subject, value);
  }
}
