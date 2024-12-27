import { ActorPF } from "@actor/actor-pf.mjs";
import { getSourceInfo, getChangeFlat, addDefaultChanges } from "@actor/utils/apply-changes.mjs";

/**
 * Shared functionality for {@link pf1.documents.actor.ActorCharacterPF | PCs} and {@link pf1.documents.actor.ActorNPCPF | NPCs}.
 *
 * @todo Move PC/NPC functionality from ActorPF here.
 *
 * @abstract
 */
export class BaseCharacterPF extends ActorPF {
  /**
   * @protected
   * @override
   */
  prepareBaseData() {
    super.prepareBaseData();

    const system = this.system;

    system.traits ??= {};

    // Prepare size data
    const baseSize = system.traits.size || "med";
    const sizeValue = Object.keys(pf1.config.sizeChart).indexOf(baseSize);
    system.traits.size = {
      base: baseSize,
      value: sizeValue,
    };

    // Prepare age category data
    const baseAge = system.traits.ageCategory || "adult";
    const ageValue = Object.keys(pf1.config.ageCategories).indexOf(baseAge);
    system.traits.ageCategory = {
      base: baseAge,
      value: ageValue,
      physical: ageValue,
      mental: ageValue,
    };
  }

  /** @inheritDoc  */
  _prepareTypeChanges(changes) {
    addDefaultChanges(this, changes);
  }

  /** @inheritDoc */
  _setSourceDetails() {
    super._setSourceDetails();

    const baseLabel = game.i18n.localize("PF1.Base");

    // Add base values to certain bonuses
    this._addSourceDetail("system.attributes.ac.normal.total", baseLabel, 10);
    this._addSourceDetail("system.attributes.ac.touch.total", baseLabel, 10);
    this._addSourceDetail("system.attributes.ac.flatFooted.total", baseLabel, 10);
    this._addSourceDetail("system.attributes.cmd.total", baseLabel, 10);
    this._addSourceDetail("system.attributes.cmd.flatFootedTotal", baseLabel, 10);

    // Add ability score data
    for (const [key, abl] of Object.entries(this.system.abilities)) {
      this._addSourceDetail(`system.abilities.${key}.total`, baseLabel, abl.value);
      // Add ability penalty, damage and drain
      if (abl.damage > 0) {
        this._addSourceDetail(
          `system.abilities.${key}.mod`,
          game.i18n.localize("PF1.AbilityDamage", -Math.floor(Math.abs(abl.damage) / 2))
        );
      }
      if (abl.userPenalty > 0) {
        this._addSourceDetail(
          `system.abilities.${key}.mod`,
          game.i18n.localize("PF1.AbilityPenalty"),
          -Math.floor(Math.abs(abl.userPenalty) / 2)
        );
      }
      if (abl.drain > 0) {
        this._addSourceDetail(
          `system.abilities.${key}.total`,
          game.i18n.localize("PF1.AbilityDrain"),
          -Math.abs(abl.drain)
        );
      }
    }

    // Add wound threshold data
    const hpconf = game.settings.get("pf1", "healthConfig").variants;
    const hpconfvariant = this.type === "npc" ? hpconf.npc : hpconf.pc;
    const wtUsage = hpconfvariant.useWoundThresholds;
    if (wtUsage > 0) {
      const wtData = this.getWoundThresholdData({ healthConfig: hpconfvariant });

      if (wtData.level > 0) {
        const penalty = -wtData.penalty;
        for (const fk of pf1.config.woundThresholdChangeTargets) {
          const paths = getChangeFlat(this, fk, "untyped", penalty);
          for (const path of paths) {
            if (!path) continue;
            this._addSourceDetail(path, pf1.config.woundThresholdConditions[wtData.level], penalty);
          }
        }
      }
    }
  }

  /**
   * @internal
   */
  _prepareTraits() {
    this.system.traits ??= {};
    const traits = this.system.traits;

    const damageTypes = pf1.registry.damageTypes.getLabels();
    const traitsMap = {
      di: damageTypes,
      dv: damageTypes,
      ci: pf1.config.conditionTypes,
      languages: pf1.config.languages,
      armorProf: pf1.config.armorProficiencies,
      weaponProf: pf1.config.weaponProficiencies,
      creatureTypes: pf1.config.creatureTypes,
      creatureSubtypes: pf1.config.creatureSubtypes,
    };

    for (const [key, labels] of Object.entries(traitsMap)) {
      const trait = {
        base: traits[key],
        custom: new Set(),
        standard: new Set(),
        get total() {
          return this.standard.union(this.custom);
        },
        get names() {
          return [...this.standard.map((t) => labels[t] || t), ...this.custom];
        },
      };

      traits[key] = trait;

      Object.defineProperty(trait, "value", {
        get() {
          foundry.utils.logCompatibilityWarning(`actor.system.traits.${key}.value is deprecated.`, {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          });
          return this.standard;
        },
      });
      if (Array.isArray(trait.base)) {
        const canon = traitsMap[key];
        for (const c of trait.base) {
          if (canon[c]) trait.standard.add(c);
          else trait.custom.add(c);
        }
      }
    }
  }

  /**
   * Finalize preparing armor, weapon, and language proficiencies and other traits.
   *
   * @inheritDoc
   * @protected
   */
  _finalizeTraits() {
    const traits = this.system.traits;

    const traitsMap = {
      armorProf: pf1.config.armorProficiencies,
      weaponProf: pf1.config.weaponProficiencies,
      languages: pf1.config.languages,
      creatureTypes: pf1.config.creatureTypes,
      creatureSubtypes: pf1.config.creatureSubtypes,
    };

    const validItems = this.items.filter((i) => i.isActive);

    for (const [traitKey, labels] of Object.entries(traitsMap)) {
      const trait = traits[traitKey];
      if (!trait) {
        console.error(this.name, "actor trait", traitKey, "is missing");
        continue;
      }

      // Iterate over all items to create one array of non-custom proficiencies
      for (const item of validItems) {
        const itemTrait = item.system[traitKey];
        // Check only items able to grant proficiencies
        if (!itemTrait) continue;
        if (!itemTrait.total) console.error(item.name, "missing total!", itemTrait, item);
        if (itemTrait.total.size == 0) continue;

        // Get existing sourceInfo for item with this name, create sourceInfo if none is found
        // Remember whether sourceInfo can be modified or has to be pushed at the end
        let sInfo = getSourceInfo(this.sourceInfo, `system.traits.${traitKey}`).positive.find(
          (o) => o.name === item.name
        );
        const hasInfo = !!sInfo;
        if (!sInfo) sInfo = { name: item.name, value: [] };
        else if (typeof sInfo.value === "string") sInfo.value = sInfo.value.split(", ");

        // Regular proficiencies
        for (const traitId of itemTrait.standard) {
          // Add localized source info if item's info does not have this proficiency already
          const label = labels[traitId];
          if (!sInfo.value.includes(label)) sInfo.value.push(label);
          // Add raw proficiency key
          trait.standard.add(traitId);
        }

        // Add readable custom profs to sources and overall collection
        for (const name of itemTrait.custom) {
          if (!sInfo.value.includes(name)) sInfo.value.push(name);
        }

        if (sInfo.value.length > 0) {
          // Dedupe if adding to existing sourceInfo
          if (hasInfo) sInfo.value = [...new Set(sInfo.value)];
          // Transform arrays into presentable strings
          sInfo.value = pf1.utils.i18n.join(sInfo.value);
          // If sourceInfo was not a reference to existing info, push it now
          if (!hasInfo) getSourceInfo(this.sourceInfo, `system.traits.${traitKey}`).positive.push(sInfo);
        }
      }
    }
  }
}
