import { RollPF } from "@dice/roll.mjs";
import { ActorSheetPF } from "./actor-sheet.mjs";

/**
 * Abstract sheet for `character` and `npc` shared functionality.
 *
 * @hideconstructor
 */
export class BaseCharacterSheetPF extends ActorSheetPF {
  static DEFAULT_OPTIONS = {
    window: {
      controls: [
        {
          icon: "fa-solid fa-bed",
          label: "PF1.Rest",
          action: "rest",
          ownership: "OWNER",
        },
        {
          icon: "fa-solid fa-shield-heart",
          label: "PF1.Defenses",
          action: "defensesCard",
          ownership: "OBSERVER",
        },
      ],
    },
  };

  static TABS = {
    primary: {
      initial: "summary",
      // TODO: Move this to character/npc specific subclass
      tabs: [
        { id: "summary", label: "PF1.Summary" },
        { id: "attributes", label: "PF1.Attributes" },
        { id: "combat", label: "PF1.Combat" },
        { id: "inventory", label: "PF1.Inventory" },
        { id: "feats", label: "PF1.Features" },
        { id: "skills", label: "PF1.Skills" },
        { id: "spellbook", label: "PF1.Spells" },
        { id: "buffs", label: "PF1.Buffs" },
        { id: "biography", label: "PF1.Biography" },
        { id: "notes", label: "PF1.Notes" },
        { id: "settings", label: "PF1.Settings" },
      ],
    },
    skills: {
      tabs: [],
    },
    spellbooks: {
      tabs: [],
    },
  };

  /**
   * @override
   * @hidden
   */
  _getTabsConfig(group) {
    const config = super._getTabsConfig(group);

    switch (group) {
      case "primary": {
        const noBooks = foundry.utils.isEmpty(this.actor.system._source.spells);
        if (noBooks) config.tabs.findSplice((t) => t.id === "spellbook");
        break;
      }
      case "spellbooks": {
        let best;
        for (const bookId of Object.keys(this.actor.system._source.spells ?? {})) {
          const book = this.actor.system.spells[bookId];
          best ??= book;
          if (book.cl.total > best?.cl?.total) best = book;
          config.tabs.push({
            id: bookId,
            label: book.label,
          });
        }
        config.initial = best?.id;
        break;
      }
      case "skills": {
        const useBGSkills = game.settings.get("pf1", "allowBackgroundSkills");
        if (useBGSkills) {
          config.initial = "adventure";
          config.tabs = [
            { id: "adventure", label: "PF1.SkillTypeAdventure" },
            { id: "background", label: "PF1.SkillTypeBackground" },
          ];
        }

        break;
      }
    }

    return config;
  }

  /**
   * @hidden
   * @override
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    context.race = this.actor.race?.toObject();
    context.usesAnySpellbook = Object.values(this.actor.system.spells ?? {}).some((book) => book.inUse);
    context.skillsLocked = this._skillsLocked;

    context.inCharacterGeneration = this.inCharacterGeneration;

    context.hasProficiencies = context.isCharacter || pf1.settings.npcProficiencies;

    // BAB iteratives
    if (!context.unchainedActions) {
      const bab = context.rollData.attributes?.bab?.total;
      if (bab > 0) {
        const numAttacks = 1 + RollPF.safeRollSync(pf1.config.iterativeExtraAttacks, { bab }).total || 0;
        const iters = Array.fromRange(numAttacks).map(
          (attackCount) => bab + RollPF.safeRollSync(pf1.config.iterativeAttackModifier, { attackCount }).total
        );
        context.iteratives = `+${iters.join(" / +")}`;
      }
    }

    // Generic melee and ranged attack bonuses
    {
      const attributes = context.system.attributes,
        /** @type {Record<string, AbilityScoreData>} */
        abilities = context.system.abilities,
        sizeModifier = Object.values(pf1.config.sizeMods)[context.system.traits.size.value],
        baseBonus = attributes.attack.shared + attributes.attack.general + sizeModifier,
        meleeAbility = abilities[attributes.attack.meleeAbility]?.mod ?? 0,
        rangedAbility = abilities[attributes.attack.rangedAbility]?.mod ?? 0;

      context.genericAttacks = {
        melee: {
          ability: attributes.attack.meleeAbility,
          abilityMod: meleeAbility,
          modifier: baseBonus + attributes.attack.melee + meleeAbility,
        },
        ranged: {
          ability: attributes.attack.rangedAbility,
          abilityMod: rangedAbility,
          modifier: baseBonus + attributes.attack.ranged + rangedAbility,
        },
      };
    }

    // Ability Scores
    context.abilities = foundry.utils.deepClone(context.system.abilities);
    for (const [a, abl] of Object.entries(context.abilities)) {
      abl.label = pf1.config.abilities[a];
      abl.enabled = !this.actor.changeFlags.has(`noAblScore.${a}`);
      abl.totalLabel = abl.enabled ? abl.total : "—";
    }

    // Update skill labels
    context.skills = foundry.utils.deepClone(context.system.skills);
    for (const [skillId, skill] of Object.entries(context.skills)) {
      const sklConfig = pf1.config.skills[skillId];

      skill.key = skillId;
      skill.path = skillId;
      skill.skillId = skillId;
      skill.label = sklConfig?.label || skill.name || skillId;
      skill.arbitrary = sklConfig?.subskills ?? false;
      skill.compendiumEntry = sklConfig?.journal || skill.journal || null;
      skill.untrained = skill.rt === true && !(skill.rank > 0);

      if (skill.subSkills != null) {
        for (const [subSkillId, subSkill] of Object.entries(skill.subSkills)) {
          subSkill.key = `${skillId}.${subSkillId}`;
          subSkill.path = `${skillId}.subSkills.${subSkillId}`;
          subSkill.skillId = skillId;
          subSkill.subSkillId = subSkillId;
          subSkill.label ||= subSkill.name;
          subSkill.compendiumEntry = subSkill.journal || null;
          subSkill.untrained = subSkill.rt === true && !(subSkill.rank > 0);
          subSkill.custom = true; // All subskills are custom
        }
      }
    }

    // Feat count
    {
      const feats = this.actor.getFeatCount();
      // Additional values
      feats.bonus = feats.formula + feats.changes;
      feats.issues = 0;
      if (feats.missing > 0 || feats.excess) feats.issues += 1;
      if (feats.disabled > 0) feats.issues += 1;
      context.featCount = feats;
    }

    // Prepare skillsets
    this._prepareSkillsets(context);
    this._prepareSkills(context);

    this._buildMagicItemList(context);

    const collator = pf1.utils.i18n.sortCollator;

    // Conditions
    // Conditions inherited from items
    const inheritedEffects = this.actor.appliedEffects.filter(
      (ae) => ae.parent instanceof Item && ae.statuses.size > 0
    );
    const condImmunities = this.actor.getConditionImmunities();

    const racial = {};
    if (this.actor.statuses.has("incorporeal")) {
      if (this.actor.system.traits.creatureSubtypes.standard.has("incorporeal"))
        racial.incorporeal = game.i18n.localize("PF1.Race");
    }

    context.conditions = pf1.registry.conditions
      .filter((cond) => cond.showInBuffsTab)
      .map((cond) => ({
        id: cond.id,
        img: cond.texture,
        immune: condImmunities.has(cond.id),
        active: this.actor.statuses.has(cond.id),
        items: new Set(inheritedEffects.filter((ae) => ae.statuses.has(cond.id)).map((ae) => ae.parent)),
        get inherited() {
          return this.items.size > 0;
        },
        racial: racial[cond.id],
        label: cond.name,
        compendium: cond.journal,
      }))
      .sort((a, b) => collator.compare(a.label, b.label));

    if (context.usesAnySpellbook) {
      context.choices.casterProgression = Object.fromEntries(
        Object.entries(pf1.config.caster.progression).map(([key, data]) => [key, data.label])
      );
      context.choices.casterPreparation = Object.fromEntries(
        Object.entries(pf1.config.caster.type).map(([key, data]) => [key, data.label])
      );
    }

    // Armor Class
    context.ac = foundry.utils.deepClone(context.system.attributes.ac);
    for (const [key, ac] of Object.entries(context.ac)) {
      ac.label = pf1.config.ac[key];
    }

    // Saving Throws
    context.saves = foundry.utils.deepClone(context.system.attributes.savingThrows);
    for (const [a, savingThrow] of Object.entries(context.saves)) {
      savingThrow.label = pf1.config.savingThrows[a]?.label;
    }

    // Traits
    context.labels.senses = this._prepareSenseLabels();
    context.labels.anySenses = !foundry.utils.isEmpty(context.labels.senses);
    context.traits = {
      dr: pf1.utils.internal.parseResistances(this.actor.system.traits?.dr, "dr"),
      eres: pf1.utils.internal.parseResistances(this.actor.system.traits?.eres, "eres"),
    };

    const traitKeys = [
      "di",
      "dv",
      "ci",
      "armorProf",
      "languages",
      "weaponGroups",
      "weaponProf",
      "creatureTypes",
      "creatureSubtypes",
    ];

    for (const key of traitKeys) {
      /** @type {pf1.documents.components.Trait} */
      const trait = context.system.traits[key];
      if (!trait || trait.empty) {
        context.traits[key] = { cssClass: "inactive" };
        continue;
      }

      context.traits[key] = trait.clone({ sheet: true });
    }

    // Enrich descriptions
    const enrichHTMLOptions = {
      secrets: context.isOwner,
      rollData: context.rollData,
      relativeTo: this.actor,
      evaluate: false,
    };
    const bio = context.system.details?.biography?.value;
    const pBio = bio ? CONFIG.ux.TextEditor.enrichHTML(bio, enrichHTMLOptions) : Promise.resolve();
    pBio.then((html) => {
      context.biographyHTML = html;
    });
    const notes = context.system.details?.notes?.value;
    const pNotes = notes ? CONFIG.ux.TextEditor.enrichHTML(notes, enrichHTMLOptions) : Promise.resolve();
    pNotes.then((html) => {
      context.notesHTML = html;
    });
    await Promise.all([pBio, pNotes]);

    return context;
  }

  _buildMagicItemList(context) {
    // Create a table of magic items, only for GM
    if (game.user.isGM) {
      context.magicItems = {
        identified: [],
        unidentified: [],
      };

      const magicItems = this.actor.items.filter((o) => {
        if (!o.isPhysical) return false;
        if (!o.system.carried) return false;
        if (o.system.quantity === 0) return false;

        const school = o.system.aura?.school;
        const cl = o.system.cl;
        return school?.length > 0 && cl > 0;
      });

      for (const item of magicItems) {
        const itemData = {
          name: item.name,
          unidentifiedName: item.system.unidentified?.name,
          img: item.img,
          id: item.id,
          cl: item.system.cl,
          aura: {
            strength: pf1.config.auraStrengths[item.auraStrength],
            school: pf1.config.spellSchools[item.system.aura?.school] || item.system.aura?.school,
          },
          identifyDC: 15 + item.system.cl,
          identified: item.system.identified === true,
          quantity: item.system.quantity || 0,
        };

        if (itemData.identified) context.magicItems.identified.push(itemData);
        else context.magicItems.unidentified.push(itemData);
      }
    }
  }
}
