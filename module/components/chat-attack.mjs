import { RollPF } from "@dice/roll.mjs";

/** @import { AmmoUsage } from "./chat-attack"; */

export class ChatAttack {
  /** @type {WeakRef<pf1.models.components.Action>} */
  #action;
  get action() {
    return this.#action?.deref();
  }

  label;

  /** @type {pf1.components.ActionUse} */
  actionUse;

  /** @type {pf1.components.ActionUseData} */
  get shared() {
    return this.actionUse.shared;
  }

  /** @type {pf1.dice.D20RollPF | null} */
  attack = null;
  hasRange = false;
  /** @type {pf1.dice.D20RollPF | null} */
  critConfirm = null;

  hasAttack = false;
  hasCritConfirm = false;

  hasDamage = false;
  damage = new AttackDamage();
  damageRows = [];
  nonlethal = false;
  critDamage = new AttackDamage();

  /** @type {AmmoUsage | null} */
  ammo = null;

  get hasCards() {
    return !foundry.utils.isEmpty(this.cards);
  }

  cards = {};

  /** @type {Array<ParsedContextNoteEntry>} */
  effectNotes = [];
  effectNotesHTML = "";

  /**
   * Display notes instead of attack table
   *
   * @type {boolean}
   */
  get notesOnly() {
    return !(this.hasDamage || this.hasAttack);
  }

  targets = null;

  /**
   *
   * @param {pf1.models.components.Action} action
   * @param {object} options
   * @param {string} options.label
   * @param {object} options.rollData
   * @param {Token[]} options.targets
   * @param {pf1.components.ActionUse} options.actionUse
   * @param options.shared
   */
  constructor(action, { label = "", rollData = {}, targets = null, actionUse = null } = {}) {
    this.actionUse = actionUse;
    this.rollData = rollData;
    this.setAction(action);
    this.label = label;
    this.hasRange = action.item.hasRange;
    this.targets = targets;
  }

  /**
   * Relevant method from `CONFIG.Dice.fulfillment.methods`
   *
   * @type {object | void}
   */
  get rollMethod() {
    return CONFIG.Dice.fulfillment.methods[this.attack.d20?.method];
  }

  /** @type {Actor} */
  get actor() {
    return this.action?.actor;
  }

  /**
   * @param {string} ammoId
   */
  setAmmo(ammoId) {
    const ammoItem = this.actor.items.get(ammoId);
    if (!ammoItem) {
      this.ammo = null;
      return;
    }

    /** @type {AmmoUsage} */
    this.ammo = {
      id: ammoId,
      img: ammoItem.img,
      name: ammoItem.name,
      misfire: false,
    };
  }

  /**
   * Sets the attack's item reference.
   *
   * @param {pf1.models.components.Action} action - The action to reference.
   */
  setAction(action) {
    if (action == null) {
      this.rollData = null;
      this.#action = null;
      return;
    }

    this.#action = new WeakRef(action);
    this.isHealing = action.isHealing;

    this.setRollData();
  }

  /**
   * Applies changes to the roll data.
   */
  setRollData() {
    const { config, rollData, action } = this.shared;

    // Set critical hit multiplier
    rollData.critMult = 1;
    rollData.critCount = 0;

    // Determine ability multiplier
    // TODO: Move this to ActionUse; this should only have per attack modification, not base value
    let held = config.held || action.held || "1h";
    if (held === "oh" && this.actor?.changeFlags.has("doubleSlice")) held = "1h";
    rollData.ablMult = config.damageAbilityMultiplier ?? pf1.config.abilityDamageHeldMultipliers[held] ?? 1;
  }

  /**
   * Convert effect notes array into enriched HTML
   */
  async setEffectNotesHTML() {
    if (this.effectNotes.length === 0) {
      this.effectNotesHTML = "";
      return;
    }

    const content = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1/templates/chat/parts/item-notes.hbs",
      {
        notes: this.effectNotes,
        css: "effect-notes",
        header: game.i18n.localize("PF1.CardNotes.effect.many"),
      },
    );

    const enrichOptions = {
      rollData: this.rollData,
      relativeTo: this.action.actor,
    };

    this.effectNotesHTML = await CONFIG.ux.TextEditor.enrichHTML(content, enrichOptions);
  }

  // TODO (jsdoc): document this properly. It's missing information regarding the parameters and functionality.
  /**
   * @param {object} [options]
   * @param {boolean} [options.noAttack]
   * @param {string} [options.bonus]
   * @param {string[]} [options.extraParts]
   * @param {boolean} [options.critical]
   * @param {import("@root/components/action-use").ConditionalParts} [options.conditionalParts]
   */
  async addAttack({ noAttack = false, bonus = null, extraParts = [], critical = false, conditionalParts = {} } = {}) {
    if (!this.action.item) return;

    const actor = this.action.actor;

    this.hasAttack = true;

    const extraChanges = [];

    if (critical === true) {
      if (this.action.critConfirmBonus) {
        const critConfirm = this.action.critConfirmBonus;
        const parsedConfirmResult = RollPF.parse(critConfirm);
        if (parsedConfirmResult.length > 1)
          extraParts.push(`(${critConfirm})[${game.i18n.localize("PF1.Critical.Confirm")}]`);
        else if (parsedConfirmResult[0].flavor) extraParts.push(critConfirm);
        else extraParts.push(`${critConfirm}[${game.i18n.localize("PF1.Critical.Confirm")}]`);
      }

      extraChanges.push(...actor.changes.filter((c) => c.target === "critConfirm"));

      // Add conditionals for critical confirmation
      if (conditionalParts["attack.crit"]?.length) extraParts.push(...conditionalParts["attack.crit"]);
    }
    else {
      // Add conditional attack bonus
      if (conditionalParts["attack.normal"]?.length) extraParts.push(...conditionalParts["attack.normal"]);
    }

    // Add broken penalty
    const broken = this.rollData.item.broken;
    if (broken && !critical) {
      const label = game.i18n.localize("PF1.Broken");
      extraParts.push(`-2[${label}]`);
    }

    // Armor as DR
    if (!noAttack) {
      if (critical && !game.settings.get("pf1", "critConfirm")) {
        // Defense DC
        this.critConfirm = this.actionUse?.getDefenseDC(this.attack) ?? RollPF.safeRollSync("0");
        this.critConfirm.armorAsDR = true;
        this.critConfirm.options.flavor = game.i18n.localize("PF1.Critical.Label");
        noAttack = true;
      }
    }

    // Remove empty parts (e.g. zero iterative penalty)
    extraParts = extraParts.filter((partFormula) => {
      if (!partFormula) return false;
      const baseFormula = pf1.utils.formula.unflair(partFormula);
      // Ignore parts with variables
      if (baseFormula.includes("@")) return true;

      const roll = Roll.create(partFormula);

      // Ignore parts with dice
      if (!roll.isDeterministic) return true;

      // Drop anything that resolves to zero
      roll.evaluateSync();
      return roll.total !== 0;
    });

    // Roll attack
    if (!noAttack) {
      const roll = await this.action.rollAttack({
        data: this.rollData,
        bonus,
        extraParts,
        extraChanges,
        shared: this.actionUse.shared,
      });

      if (critical === true) this.critConfirm = roll;
      else {
        this.attack = roll;
        this.method = CONFIG.Dice.fulfillment.methods[roll.d20.method];
      }

      // Add crit confirm
      const baseCritMult = this.rollData.action.ability.critMult ?? 2;
      if (!critical && !this.action.isCombatManeuver && roll.isCrit && baseCritMult > 1) {
        this.hasCritConfirm = true;
        this.rollData.critMult = Math.max(1, baseCritMult + (this.rollData.critMultBonus ?? 0));
        if (broken) this.rollData.critMult = 1;

        await this.addAttack({ bonus, extraParts, critical: true, conditionalParts });
      }

      // Add tooltip
      roll.options.flavor = critical ? game.i18n.localize("PF1.Critical.Confirm") : this.label;
    }
  }

  async addDamage({ flavor = null, extraParts = [], critical = false, conditionalParts = {} } = {}) {
    if (!this.action.item) return;

    this.hasDamage = true;
    const dmg = critical ? this.critDamage : this.damage;

    const rollData = foundry.utils.deepClone(this.rollData);
    // Enforce critical multiplier
    rollData.critCount = 0;

    // Roll damage
    const repeatCount = critical ? Math.max(1, rollData.critMult - 1) : 1;
    for (let repeat = 0; repeat < repeatCount; ++repeat) {
      if (critical) rollData.critCount++;
      dmg.rolls.push(
        ...(await this.action.rollDamage({
          data: rollData,
          extraParts,
          critical,
          conditionalParts,
          shared: this.actionUse.shared,
        })),
      );
    }

    // Add normal data
    if (!flavor) {
      if (critical) {
        flavor = game.i18n.localize("PF1.Damage.Critical");
      }
      else {
        flavor = this.isHealing ? game.i18n.localize("PF1.Heal.Label") : game.i18n.localize("PF1.Damage.Label");
      }
    }

    // Determine total damage
    let totalDamage = dmg.rolls.reduce((cur, p) => {
      return cur + p.total;
    }, 0);
    if (critical) {
      totalDamage = this.damage.rolls.reduce((cur, p) => {
        return cur + p.total;
      }, totalDamage);
    }

    // Handle minimum damage rule
    if (!this.isHealing && totalDamage < 1) {
      totalDamage = 1;
      flavor = game.i18n.localize("PF1.Nonlethal");
      this.nonlethal = true;
    }

    // Handle nonlethal attacks
    if (this.rollData.action.nonlethal || this.action.item.system.properties?.has("nnl")) {
      this.nonlethal = true;
      flavor = game.i18n.localize("PF1.Nonlethal");
    }

    // Finalize data
    dmg.flavor = flavor;
    dmg.total = totalDamage;
  }

  async addEffectNotes({ rollData } = {}) {
    /** @type {Array<ParsedContextNoteEntry>} */
    this.effectNotes = [];

    const item = this.action.item;
    if (!item) return;

    const actor = item.actor;

    if (actor) {
      const noteSources = ["attacks.effect"];
      if (item.type === "spell") noteSources.push("spellEffect"); // Spell specific notes

      for (const source of noteSources) {
        this.effectNotes.push(...(await actor.getContextNotesParsed(source, { rollData })));
      }
    }

    // Add item notes, no source due to originating from self
    const itemEffectNotes = Object.values(item.system.notes ?? {})
      .filter((n) => n.type === "effect")
      .map((n) => ({ text: n.text }));
    if (itemEffectNotes?.length) this.effectNotes.push(...itemEffectNotes);

    // Add action notes, no source due to originating from self
    if (this.action.notes.effect.length) {
      this.effectNotes.push(...this.action.notes.effect.map((text) => ({ text })));
    }

    // Misfire
    if (this.ammo?.misfire) {
      let label = game.i18n.localize("PF1.Misfire");
      const explosionRadius = this.action.item?.system.ammo?.explode ?? 0;
      if (explosionRadius) {
        const radius = pf1.utils.convertDistance(explosionRadius, "ft")[0];
        const unit = pf1.settings.distance.metric ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;
        label += ` (${radius} ${unit})`;
      }

      this.effectNotes.push({ text: label });
    }
  }

  _createInlineRoll(roll, d20 = false, critical = false) {
    const classes = ["inline-dsn-hidden"];
    if (d20) {
      if (critical && roll.armorAsDR) classes.push("defense-dc");
      if (roll.isNat20) classes.push("natural-20", "success");
      if (roll.isNat1) classes.push("natural-1", "failure");
      if (!critical && roll.isCrit) classes.push("critical-threat");
    }
    return roll.toAnchor({ classes });
  }

  /**
   * Generate inline rolls
   */
  _createInlineRolls() {
    if (this.attack) this.attack.inlineRoll = this._createInlineRoll(this.attack, true);
    if (this.critConfirm) this.critConfirm.inlineRoll = this._createInlineRoll(this.critConfirm, true, true);

    for (const row of this.damageRows) {
      if (row.normal) row.normal.inlineRoll = this._createInlineRoll(row.normal);
      if (row.crit) row.crit.inlineRoll = this._createInlineRoll(row.crit);
    }
  }

  finalize() {
    // Determine damage rows for chat cards
    // this.damageRows = [];
    for (let a = 0; a < Math.max(this.damage.rolls.length, this.critDamage.rolls.length); a++) {
      this.damageRows.push({ normal: null, crit: null });
    }
    for (let a = 0; a < this.damage.rolls.length; a++) {
      this.damageRows[a].normal = this.damage.rolls[a];
    }
    for (let a = 0; a < this.critDamage.rolls.length; a++) {
      this.damageRows[a].crit = this.critDamage.rolls[a];
    }

    this._createInlineRolls();

    return this;
  }
}

/**
 * ChatAttack damage instance
 *
 * @hideconstructor
 */
class AttackDamage {
  flavor = "";

  total = 0;

  /** @type {DamageRoll[]} */
  rolls = [];

  get isActive() {
    return this.rolls.length > 0;
  }

  get half() {
    return Math.floor(this.total / 2);
  }
}
