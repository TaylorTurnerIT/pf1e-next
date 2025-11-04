import { ItemPF } from "./item-pf.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Attack item
 *
 * Non-specific combat related actions. Mainly used to populate the combat tab.
 */
export class ItemAttackPF extends ItemPF {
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

    // Remove held option if type changed to natural attack
    if (changed.system.subType === "natural") {
      changed.system.held = null;
    }
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    // Init weapon-like type if missing
    if (this.subType === "weapon") {
      this.system.weapon ??= {};
      this.system.weapon.category ||= "simple";
      this.system.weapon.type ||= "light";
    }
  }

  /**
   * Pretend-physical item.
   *
   * Used in action handling only.
   *
   * @type {boolean}
   */
  get isQuasiPhysical() {
    return ["weapon", "item"].includes(this.subType);
  }

  /**
   * Is pretend broken?
   *
   * @see {@link pf1.documents.item.ItemPhysicalPF.isBroken}
   * @type {boolean}
   */
  get isBroken() {
    if (!this.isQuasiPhysical) return false;
    return this.system.broken === true;
  }

  /**
   * @inheritDoc
   */
  getProficiency(weapon = true) {
    if (!weapon) throw new Error("Attacks do not support non-weapon proficiency");

    return this.isProficient;
  }

  /**
   * @inheritDoc
   */
  get isProficient() {
    if (this.system.proficient) return true;

    // Non-weapon attacks always proficient
    if (this.subType !== "weapon") return true;

    return this.actor?.hasWeaponProficiency?.(this) ?? true;
  }

  /**
   * Creates attack from provided item.
   *
   * @remarks - Only supports weapon item type.
   * @param {Item} item - Source item
   * @throws {Error} - On unsupported type
   * @returns {object} - Attack item data
   */
  static fromItem(item) {
    if (item.type !== "weapon") throw new Error(`Unsupported item type "${item.type}"`);

    const srcData = item.toObject().system;

    // Convert single-use to 1 max charge
    const uses = srcData.uses ?? {};
    if (uses.per === "single") {
      uses.per = "charges";
      uses.maxFormula = "1";
    }

    // Get attack template
    const attackItem = {
      name: item.name,
      type: "attack",
      img: item.img,
      system: {
        subType: "weapon",
        weapon: {
          category: srcData.subType,
          type: srcData.weaponSubtype,
        },
        description: {
          value: `<p>@Embed[${item.getRelativeUUID(item.actor)} cite=false caption=false]</p>`,
        },
        held: srcData.held,
        masterwork: srcData.masterwork,
        proficient: srcData.proficient,
        enh: srcData.enh,
        broken: item.isBroken,
        timeworn: srcData.timeworn,
        cursed: srcData.cursed,
        artifact: srcData.artifact,
        baseTypes: srcData.baseTypes,
        tags: srcData.tags,
        ammo: srcData.ammo,
        weaponGroups: srcData.weaponGroups,
        actions: srcData.actions ?? [],
        material: srcData.material,
        alignments: srcData.alignments,
        attackNotes: srcData.attackNotes ?? [],
        effectNotes: srcData.effectNotes ?? [],
      },
    };

    // Ensure action IDs are correct and unique
    for (const action of attackItem.system.actions) {
      action._id = foundry.utils.randomID(16);
    }

    return attackItem;
  }

  /** @inheritDoc */
  async getDescription({
    chatcard = false,
    data = {},
    actionId,
    rollData,
    header = true,
    body = true,
    isolated = false,
  } = {}) {
    const headerContent = header
      ? renderCachedTemplate("systems/pf1/templates/items/headers/attack-header.hbs", {
          ...data,
          ...(await this.getDescriptionData({ rollData, actionId, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    let bodyContent = "";
    if (body) {
      bodyContent = this.system.description.value;
      if (!bodyContent?.length) {
        const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }
    }

    return headerContent + bodyContent;
  }

  /** @inheritDoc */
  getLabels({ actionId, rollData } = {}) {
    const labels = super.getLabels({ actionId, rollData });

    const itemData = this.system;
    labels.subType = pf1.config.attackTypes[this.subType];

    if (this.subType === "weapon") {
      // Type and subtype labels
      const wcat = itemData.weapon?.category || "simple";
      const wtype = itemData.weapon?.type || "light";

      labels.weapon ??= {};
      const cat = pf1.config.weaponTypes[wcat];
      labels.weapon.category = cat?._label;
      labels.weapon.type = cat?.[wtype];

      labels.properties = Object.entries(this.system.properties ?? {})
        .filter(([_, enabled]) => enabled)
        .map(([id]) => pf1.config.weaponProperties[id] || id);
    }

    // Add weapon groups
    if (this.system.weaponGroups?.base?.size) {
      const groups = this.system.weaponGroups.names;
      labels.weaponGroups = pf1.utils.i18n.join(groups);
    }

    // Add weapon properties as specials
    if (this.system.properties) {
      const specials = [];
      for (const [key, enabled] of Object.entries(this.system.properties)) {
        if (enabled) specials.push(pf1.config.weaponProperties[key] || key);
      }

      labels.weaponSpecials = pf1.utils.i18n.join(specials);
    }

    return labels;
  }
}
