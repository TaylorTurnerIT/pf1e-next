import { ItemPF } from "./item-pf.mjs";
import { RollPF } from "@dice/roll.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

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
    subtypeName: true,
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
      context.pf1.item ??= {};
      context.pf1.item[this.id] ??= {};
      context.pf1.item[this.id].oldLevel = this.system.level;
    }

    // Ensure class associations remain in level order
    const classLinks = changed.system.links?.classAssociations;
    if (classLinks?.length) {
      for (const link of classLinks) link.level ||= 1;
      classLinks.sort((a, b) => a.level - b.level);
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
  prepareDerivedData() {
    super.prepareDerivedData();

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

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpConfig = game.settings.get("pf1", "healthConfig");
    const classHpConfig = hpConfig.getClassHD(this);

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
      hp: classHpConfig.auto,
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
    return this.system.hitDice ?? 0;
  }

  /**
   * Mythic Tier
   *
   * @type {number}
   */
  get mythicTier() {
    return this.system.mythicTier ?? 0;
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

    return this.system.getLabels(labels, { rollData, isolated });
  }

  /** @inheritdoc */
  async getDescription({
    chatcard = false,
    data = {},
    rollData,
    header = true,
    body = true,
    footer = true,
    isolated = false,
  } = {}) {
    let bodyContent = "";
    if (body) {
      bodyContent = this.system.description.value;
      if (!bodyContent?.length) {
        const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }
    }

    const footerContent = footer
      ? renderCachedTemplate("systems/pf1/templates/items/footers/class-footer.hbs", {
          ...data,
          ...(await this.getDescriptionData({ rollData, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    if (body && footer) {
      bodyContent = `<div class="description-body">` + bodyContent + "</div>";
    }

    return bodyContent + footerContent;
  }

  /**
   * @inheritdoc
   */
  async getDescriptionData({ rollData, isolated = false } = {}) {
    const system = this.system;

    const context = await super.getDescriptionData({ rollData, isolated });
    rollData ||= context.rollData;

    // Hit Die / Health
    context.isMythic = this.subType === "mythic";
    if (context.isMythic) context.health = system.hd;
    else context.hitDie = game.i18n.format("PF1.DieSize", { size: system.hd });

    const collator = pf1.utils.i18n.sortCollator;

    // Class skills
    context.classSkills = [...system.classSkills]
      .map((key) => {
        const skill = this.actor?.getSkillInfo(key) ?? { name: pf1.config.skills[key]?.label || key };
        return {
          ...skill,
          key,
        };
      })
      .sort((a, b) => collator.compare(a.name, b.name));

    // Wealth
    if (system.wealth) {
      const minWealth = RollPF.safeRollSync(system.wealth, rollData, undefined, undefined, { minimize: true }).total;
      const maxWealth = RollPF.safeRollSync(system.wealth, rollData, undefined, undefined, { maximize: true }).total;
      context.wealth = {
        formula: system.wealth.replaceAll("*", "×").replaceAll("/", "÷"),
        min: minWealth,
        max: maxWealth,
        average: Math.floor((minWealth + maxWealth) / 2),
      };
    }

    // Alignment
    context.alignment = system.alignment;

    // Skills/Level
    context.skillsPerLevel = system.skillsPerLevel;

    return context;
  }
}
