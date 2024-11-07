import { ItemPF } from "./item-pf.mjs";
import { RollPF } from "@dice/roll.mjs";

/**
 * Class-like item
 *
 * For base classes, NPC classes, racial HD, and mythic paths.
 */
export class ItemClassPF extends ItemPF {
  /** @override */
  static system = Object.freeze({
    ...super.system,
    hasActions: false,
  });

  /**
   * @internal
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);
    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff

    // Set level marker
    if (changed.system.level !== undefined && changed.system.level !== this.system.level) {
      context.pf1 ??= {};
      context.pf1.level ??= {};
      context.pf1.level.old = this.system.level;
    }

    // Ensure class associations remain in level order
    const classLinks = changed.system.links?.classAssociations;
    if (classLinks?.length) {
      classLinks.forEach((link) => (link.level ||= 1));
      classLinks.sort((a, b) => a.level - b.level);
    }
  }

  /**
   * @override
   * @param {object} data - Creation data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onCreate(data, context, userId) {
    super._onCreate(data, context, userId);

    if (userId !== game.user.id) return;
    const actor = this.actor;
    if (!actor) return;

    // Adjust associations if any exist
    const level = this.system.level ?? 0;
    if (level > 0) {
      this._onLevelChange(0, level, { event: "create" });
    }

    // Create spellbook if the class has spellcasting defined
    if (this.system.casting?.type) {
      const bookData = { ...this.system.casting, class: this.system.tag };
      actor.createSpellbook(bookData);
    }
  }

  /**
   * @override
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onDelete(context, userId) {
    super._onDelete(context, userId);

    if (userId !== game.user.id) return;
    const actor = this.actor;
    if (!actor) return;

    // Adjust associations if any exist
    const prevLevel = this.system.level;
    if (prevLevel > 0) {
      this._onLevelChange(prevLevel, 0, { event: "delete" });
    }

    // Disable book associated with this class, if it has spellcasting defined
    const tag = this.system.tag;
    if (!tag || !this.system.casting?.type) return;
    const books = actor.system.attributes.spells.spellbooks ?? {};
    const usedBook = Object.entries(books).find(([_, book]) => !!book.class && book.class === tag);
    if (usedBook === undefined) return;
    const [bookId, book] = usedBook;
    if (book.inUse) {
      actor.update({ [`system.attributes.spells.spellbooks.${bookId}.inUse`]: false });
    }
  }

  /**
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    // Do following processing only on the triggering user
    if (game.user.id !== userId) return;

    // Update class associations if level changed
    const newLevel = changed.system?.level;
    if (newLevel !== undefined) {
      const prevLevel = context.pf1?.level?.old ?? 0;
      this._onLevelChange(prevLevel, newLevel ?? 0, { event: "update" });
    }
  }

  /**
   * Add or remove class associations on level change.
   *
   * @param {number} curLevel Current level, before the change.
   * @param {number} newLevel New level, after the change.
   * @param {object} [options] - Additional options
   * @param {"delete"|"update"|"create"} [options.event] - Relevant event
   */
  async _onLevelChange(curLevel = 0, newLevel = 0, { event } = {}) {
    const actor = this.actor;
    if (!actor) return;

    if (curLevel === newLevel) return;

    // Add items associated to this class
    if (newLevel > curLevel) {
      const associations = this.system.links?.classAssociations ?? [];
      const newAssociations = associations.filter((link) => link.level > curLevel && link.level <= newLevel);

      const sources = new Map();

      const newItems = [];
      for (const link of newAssociations) {
        const item = await fromUuid(link.uuid);
        if (!item) {
          const msg = `Could not find class association: ${link.uuid}`;
          console.warn(link.uuid, msg, this);
          ui.notifications?.warn(msg, { console: false });
          continue;
        }

        sources.set(item.uuid, link);

        // Apply Foundry's transformations for importing (automatically calls .toObject())
        // This adds _stats.compendiumSource, removes extraneous permissions, resets sorting, etc.
        const itemData = game.items.fromCompendium(item, { clearFolder: true });

        // Set associated class
        itemData.system.class = this.system.tag;

        newItems.push({ data: itemData, link });
      }

      if (newItems.length) {
        const itemsCreationData = newItems.sort((a, b) => a.link.level - b.link.level).map((o) => o.data);
        // Put new items at end of their types
        const _typeSorting = {};
        for (const item of itemsCreationData) {
          _typeSorting[item.type] ??= actor.itemTypes[item.type].sort((a, b) => b.sort - a.sort)[0]?.sort ?? 0;
          _typeSorting[item.type] += CONST.SORT_INTEGER_DENSITY;
          item.sort = _typeSorting[item.type];
        }
        const items = await actor.createEmbeddedDocuments("Item", itemsCreationData);

        const classAssociations = {};
        const updateData = { flags: { pf1: { links: { classAssociations } } } };
        for (const item of items) {
          const link = sources.get(item._stats?.compendiumSource);

          // Set class association flags
          classAssociations[item.id] = link?.level ?? 1;
        }

        await this.update(updateData, { render: false });
      }
    }

    // Remove items associated to this class
    if (newLevel < curLevel) {
      const associations = foundry.utils.deepClone(this.getFlag("pf1", "links.classAssociations") || {});

      const itemIds = [];
      for (const [id, level] of Object.entries(associations)) {
        const item = actor.items.get(id);
        if (!item) {
          delete associations[id];
          continue;
        }

        if (level > newLevel) {
          itemIds.push(item.id);
          delete associations[id];
        }
      }

      if (event !== "delete") await this.setFlag("pf1", "links.classAssociations", associations);

      await Item.implementation.deleteDocuments(itemIds, { parent: actor });
    }

    // Call level change hook
    Hooks.callAll("pf1ClassLevelChange", this.actor, this, curLevel, newLevel);
  }

  /**
   * @override
   */
  prepareBaseData() {
    super.prepareBaseData();
    const itemData = this.system;
    // Reset cached HD/MT
    // Can't prepare here as the actor uses this info before item preparation is done.
    itemData.hitDice = undefined;
    itemData.mythicTier = undefined;

    // Soft fill default casting details when missing
    if (itemData.casting?.type) {
      itemData.casting.progression ??= "high";
      itemData.casting.ability ??= "int";
      itemData.casting.spells ??= "arcane";
      itemData.casting.domainSlots ??= 1;
      itemData.casting.cantrips ??= true;
    }
  }

  /**
   * @override
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    const itemData = this.system;

    const useFractional = game.settings.get("pf1", "useFractionalBaseBonuses");

    // Prepare class base save
    {
      const saveFormulas = useFractional
        ? pf1.config.classFractionalSavingThrowFormulas
        : pf1.config.classSavingThrowFormulas;

      for (const save of Object.keys(pf1.config.savingThrows)) {
        const classType = itemData.subType || "base";
        let formula;
        const saveData = itemData.savingThrows[save];
        const saveType = saveData.value;
        if (saveType === "custom") {
          formula = saveData.custom || "0";
        } else {
          formula = saveFormulas[classType][saveType];
        }
        if (formula == null) formula = "0";
        const total = RollPF.safeRollSync(formula, { level: itemData.level, hitDice: this.hitDice }).total;
        saveData.base = total;
        if (useFractional) saveData.good = saveFormulas[classType].goodSave === true && saveType === "high";
      }
    }

    // Prepare BAB
    {
      const babFormulas = useFractional ? pf1.config.classFractionalBABFormulas : pf1.config.classBABFormulas;

      const babType = itemData.bab;
      let formula;
      if (babType === "custom") {
        formula = itemData.babFormula || "0";
      } else {
        formula = babFormulas[babType] || "0";
      }
      itemData.babBase = RollPF.safeRollSync(formula, { level: itemData.level, hitDice: this.hitDice }).total;
    }

    // Feed info back to actor
    // Unlinked actors sometimes call item prep when actor isn't prepped and they're lacking .system
    if (this.actor?.system) this._registerOnActor();
  }

  /**
   * Register this item on actor in relevant places.
   *
   * @internal
   * @returns {void}
   */
  _registerOnActor() {
    const actor = this.actor;
    if (!actor.classes) return; // actor prep has not run for some reason (unlinked actor)

    const itemData = this.system;

    // Don't record a link of tag is missing or empty.
    if (!itemData.tag) return void console.error("Class doesn't have a tag", this);

    if (!itemData.subType) console.warn(`${this.name} lacks class type`, this);

    const healthConfig = game.settings.get("pf1", "healthConfig").getClassHD(this);

    const isBaseClass = (itemData.subType || "base") === "base";
    const isMythic = itemData.subType === "mythic";

    actor.classes[itemData.tag] = {
      _id: this.id,
      level: itemData.level,
      unlevel: itemData.level,
      name: this.name,
      hd: itemData.hd,
      hitDice: this.hitDice,
      mythicTier: this.mythicTier,
      bab: itemData.bab,
      hp: healthConfig.auto,
      type: itemData.subType,
      isBase: isBaseClass,
      isMythic,
      savingThrows: {
        fort: itemData.savingThrows.fort.base,
        ref: itemData.savingThrows.ref.base,
        will: itemData.savingThrows.will.base,
      },
      fc: {
        hp: isBaseClass ? itemData.fc.hp.value : 0,
        skill: isBaseClass ? itemData.fc.skill.value : 0,
        alt: isBaseClass ? itemData.fc.alt.value : 0,
      },
    };
  }

  /**
   * Hit Dice
   *
   * @type {number}
   */
  get hitDice() {
    const itemData = this.system;
    if (itemData.hitDice === undefined) {
      if (itemData.subType === "mythic") {
        itemData.hitDice = 0;
      } else if (itemData.customHD?.length > 0) {
        const rollData = { item: { level: this.system.level } };
        itemData.hitDice = RollPF.safeRollSync(itemData.customHD, rollData).total;
      } else {
        itemData.hitDice = itemData.level;
      }
    }

    return itemData.hitDice;
  }

  /**
   * Mythic Tier
   *
   * @type {number}
   */
  get mythicTier() {
    this.system.mythicTier ??= this.subType === "mythic" ? this.system.level : 0;
    return this.system.mythicTier;
  }

  /**
   * @remarks This item type can not be recharged.
   * @override
   */
  recharge() {
    return;
  }

  /** @inheritDoc */
  getLabels({ rollData, isolated } = {}) {
    const labels = super.getLabels({ rollData, isolated });

    const itemData = this.system;
    labels.subType = pf1.config.classTypes[itemData.subType];

    labels.bab = pf1.config.classBAB[itemData.bab];
    labels.saves = {
      fort: pf1.config.classSavingThrows[itemData.savingThrows?.fort?.value],
      ref: pf1.config.classSavingThrows[itemData.savingThrows?.ref?.value],
      will: pf1.config.classSavingThrows[itemData.savingThrows?.will?.value],
    };

    labels.hitDie = itemData.hd;
    if (itemData.subType !== "mythic") labels.hitDie = game.i18n.format("PF1.DieSize", { size: itemData.hd });

    labels.hasFCB = itemData.fc?.hp > 0 || itemData.fc?.skill > 0 || itemData.fc?.alt > 0;

    // Remove labels that are meaningless for classes
    delete labels.activation;

    return labels;
  }
}
