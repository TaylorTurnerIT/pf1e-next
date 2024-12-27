import { ActorPF } from "@actor/actor-pf.mjs";
import { getSourceInfo, getChangeFlat } from "@actor/utils/apply-changes.mjs";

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
    // Call hook
    const tempChanges = [];
    if (Hooks.events.pf1AddDefaultChanges?.length) {
      Hooks.callAll("pf1AddDefaultChanges", this, tempChanges);
    }
    changes.push(...tempChanges.filter((c) => c instanceof pf1.components.ItemChange));

    const allClasses = this.itemTypes.class.sort((a, b) => a.sort - b.sort);

    this._calculateMaxHealth(allClasses, changes);

    const system = this.system;

    // Add class data to saving throws
    const useFractional = game.settings.get("pf1", "useFractionalBaseBonuses") === true;
    for (const a of Object.keys(system.attributes.savingThrows)) {
      let hasGoodSave = false;
      system.attributes.savingThrows[a].total = system.attributes.savingThrows[a]?.base ?? 0;

      const total = allClasses.reduce((cur, cls) => {
        const base = cls.system.savingThrows[a].base;

        if (!useFractional) {
          // Add per class change
          changes.push(
            new pf1.components.ItemChange({
              formula: base,
              target: a,
              type: "untypedPerm",
              flavor: cls.name,
            })
          );
        } else {
          if (cls.system.savingThrows[a].good === true) hasGoodSave = true;
        }
        return cur + base;
      }, 0);

      if (useFractional) {
        // Add shared change with fractional
        changes.push(
          new pf1.components.ItemChange({
            formula: Math.floor(total),
            target: a,
            type: "untypedPerm",
            flavor: game.i18n.localize("PF1.Base"),
          })
        );
      }

      // Fractional bonus +2 when one class has good save
      if (useFractional && hasGoodSave) {
        const goodSaveFormula = pf1.config.classFractionalSavingThrowFormulas.goodSaveBonus;
        const total = RollPF.safeRollSync(goodSaveFormula).total;
        changes.push(
          new pf1.components.ItemChange({
            formula: total,
            target: a,
            type: "untypedPerm",
            flavor: game.i18n.localize("PF1.SavingThrowGoodFractionalBonus"),
          })
        );
      }
    }

    // Add Constitution to HP
    const hpAbility = system.attributes.hpAbility;
    if (hpAbility) {
      changes.push(
        new pf1.components.ItemChange({
          formula: "@attributes.hpAbility.mod * @attributes.hd.total",
          operator: "add",
          target: "mhp",
          type: "base",
          flavor: pf1.config.abilities[hpAbility],
        })
      );

      if (!system.attributes.wounds?.base) {
        // > a creature has a number of wound points equal to twice its Constitution score.
        changes.push(
          new pf1.components.ItemChange({
            formula: "@attributes.hpAbility.undrained * 2",
            operator: "add",
            target: "wounds",
            type: "base",
            flavor: pf1.config.abilities[hpAbility],
          })
        );
        // > It also has a wound threshold equal to its Constitution score.
        changes.push(
          new pf1.components.ItemChange({
            formula: "@attributes.hpAbility.undrained",
            operator: "add",
            target: "woundThreshold",
            type: "base",
            flavor: pf1.config.abilities[hpAbility],
          })
        );
        // https://www.aonprd.com/Rules.aspx?ID=1157
        // >  For each point of Constitution damage a creature takes, it loses 2 wound points
        changes.push(
          new pf1.components.ItemChange({
            formula: "-(@attributes.hpAbility.damage * 2)",
            operator: "add",
            target: "wounds",
            type: "untyped",
            flavor: game.i18n.localize("PF1.AbilityDamage"),
          })
        );
        // > When a creature takes a penalty to its Constitution score or its Constitution is drained,
        // > it loses 1 wound point per point of drain or per penalty
        changes.push(
          new pf1.components.ItemChange({
            formula: "@attributes.hpAbility.penalty", // no minus since penalty is negative inherently
            operator: "add",
            target: "wounds",
            type: "untyped",
            flavor: game.i18n.localize(`PF1.Ability${hpAbility.capitalize()}Pen`),
          })
        );
        changes.push(
          new pf1.components.ItemChange({
            formula: "-@attributes.hpAbility.drain",
            operator: "add",
            target: "wounds",
            type: "untyped",
            flavor: game.i18n.localize("PF1.AbilityDrain"),
          })
        );
      }
    }

    // Add movement speed(s)
    for (const [k, s] of Object.entries(system.attributes.speed)) {
      let base = s.base;
      if (!base) base = 0;
      changes.push(
        new pf1.components.ItemChange({
          formula: base,
          target: `${k}Speed`,
          type: "base",
          operator: "set",
          priority: 1001,
          flavor: game.i18n.localize("PF1.Base"),
        })
      );
    }

    // Add base attack modifiers shared by all attacks
    {
      // BAB to attack
      changes.push(
        new pf1.components.ItemChange({
          _id: "_bab", // HACK: Force ID to be special
          formula: "@attributes.bab.total",
          operator: "add",
          target: "~attackCore",
          type: "untypedPerm",
          flavor: game.i18n.localize("PF1.BAB"),
        })
      );
      // Negative levels to attack
      changes.push(
        new pf1.components.ItemChange({
          formula: "-@attributes.energyDrain",
          operator: "add",
          target: "~attackCore",
          type: "untypedPerm",
          flavor: game.i18n.localize("PF1.NegativeLevels"),
        })
      );
      // ACP to attack
      changes.push(
        new pf1.components.ItemChange({
          formula: "-@attributes.acp.attackPenalty",
          operator: "add",
          target: "~attackCore",
          type: "untyped",
          flavor: game.i18n.localize("PF1.ArmorCheckPenalty"),
        })
      );
    }

    // Add variables to CMD
    {
      // BAB to CMD
      changes.push(
        new pf1.components.ItemChange({
          formula: "@attributes.bab.total",
          operator: "add",
          target: "cmd",
          type: "untypedPerm",
          flavor: game.i18n.localize("PF1.BAB"),
        })
      );
      // Strength or substitute to CMD
      const strAbl = system.attributes.cmd.strAbility;
      if (strAbl in pf1.config.abilities) {
        changes.push(
          new pf1.components.ItemChange({
            formula: `@abilities.${strAbl}.mod`,
            target: "cmd",
            type: "untypedPerm",
            flavor: pf1.config.abilities[strAbl],
          })
        );
      }
      // Negative levels to CMD
      changes.push(
        new pf1.components.ItemChange({
          formula: "-@attributes.energyDrain",
          operator: "add",
          target: "cmd",
          type: "untypedPerm",
          flavor: game.i18n.localize("PF1.NegativeLevels"),
        })
      );
    }

    // Add Dexterity Modifier to Initiative
    {
      const abl = system.attributes.init.ability;
      if (abl) {
        changes.push(
          new pf1.components.ItemChange({
            formula: `@abilities.${abl}.mod`,
            operator: "add",
            target: "init",
            type: "untypedPerm",
            priority: -100,
            flavor: pf1.config.abilities[abl],
          })
        );
      }

      // Add ACP penalty
      if (["str", "dex"].includes(abl)) {
        changes.push(
          new pf1.components.ItemChange({
            formula: "-@attributes.acp.attackPenalty",
            operator: "add",
            target: "init",
            type: "untyped",
            priority: -100,
            flavor: game.i18n.localize("PF1.ArmorCheckPenalty"),
          })
        );
      }
    }

    // Add Ability modifiers and negative levels to saving throws
    {
      // Ability Mod to Fortitude
      let abl = system.attributes.savingThrows.fort.ability;
      if (abl) {
        changes.push(
          new pf1.components.ItemChange({
            formula: `@abilities.${abl}.mod`,
            operator: "add",
            target: "fort",
            type: "untypedPerm",
            flavor: pf1.config.abilities[abl],
          })
        );
      }
      // Ability Mod to Reflex
      abl = system.attributes.savingThrows.ref.ability;
      if (abl) {
        changes.push(
          new pf1.components.ItemChange({
            formula: `@abilities.${abl}.mod`,
            operator: "add",
            target: "ref",
            type: "untypedPerm",
            flavor: pf1.config.abilities[abl],
          })
        );
      }
      // Ability Mod to Will
      abl = system.attributes.savingThrows.will.ability;
      if (abl) {
        changes.push(
          new pf1.components.ItemChange({
            formula: `@abilities.${abl}.mod`,
            operator: "add",
            target: "will",
            type: "untypedPerm",
            flavor: pf1.config.abilities[abl],
          })
        );
      }
      // Negative level to saves
      changes.push(
        new pf1.components.ItemChange({
          formula: "-@attributes.energyDrain",
          operator: "add",
          target: "allSavingThrows",
          type: "untyped",
          flavor: game.i18n.localize("PF1.NegativeLevels"),
        })
      );
    }
    // Spell Resistance
    {
      const sr = system.attributes.sr.formula || 0;
      changes.push(
        new pf1.components.ItemChange({
          formula: sr,
          target: "spellResist",
          type: "untyped",
          priority: 1000,
          flavor: game.i18n.localize("PF1.CustomBonus"),
        })
      );
    }
    {
      // Carry capacity strength bonus
      const cStr = system.details.carryCapacity.bonus.user || 0;
      changes.push(
        new pf1.components.ItemChange({
          formula: cStr,
          target: "carryStr",
          type: "untyped",
          priority: 1000,
          flavor: game.i18n.localize("PF1.Custom"),
        })
      );
      // Carry capacity multiplier
      const cMultBase = system.details.carryCapacity.multiplier.base ?? 1;
      changes.push(
        new pf1.components.ItemChange({
          formula: cMultBase,
          target: "carryMult",
          type: "base",
          priority: 1000,
          flavor: game.i18n.localize("PF1.Base"),
        })
      );
      const cMult = system.details.carryCapacity.multiplier.user || 0;
      changes.push(
        new pf1.components.ItemChange({
          formula: cMult,
          target: "carryMult",
          type: "untyped",
          priority: 1000,
          flavor: game.i18n.localize("PF1.Custom"),
        })
      );
    }

    // NPC Lite Sheet Values for Init, CMD, BAB and AC
    {
      const liteValues = {
        init: null,
        cmd: null,
        bab: null,
        ac: (data) => data.normal,
      };

      for (const [key, valfn] of Object.entries(liteValues)) {
        let value = system.attributes[key];
        if (typeof valfn === "function") value = valfn(value);
        value = value.value;

        if (value !== undefined) {
          changes.push(
            new pf1.components.ItemChange({
              formula: value,
              trget: key,
              type: "base",
              flavor: game.i18n.localize("PF1.Custom"),
              operator: "set",
            })
          );
        }
      }
    }

    // Natural armor
    {
      const ac = system.attributes.naturalAC || 0;
      changes.push(
        new pf1.components.ItemChange({
          formula: ac,
          target: "nac",
          type: "untyped",
          flavor: game.i18n.format("PF1.CustomBonusType", { type: game.i18n.localize("PF1.NaturalArmor") }),
        })
      );
    }
    // Add armor bonuses from equipment
    this.itemTypes.equipment
      .filter((item) => item.system.equipped)
      .forEach((item) => {
        let armorTarget = "aac";
        if (item.system.subType === "shield") armorTarget = "sac";
        // Push base armor
        if (item.system.armor.value || item.system.armor.enh) {
          const baseAC = item.isBroken ? Math.floor(item.system.armor.value / 2) : item.system.armor.value;
          const enhAC = item.system.armor.enh;
          changes.push(
            new pf1.components.ItemChange(
              {
                formula: baseAC,
                target: armorTarget,
                type: "base",
              },
              { parent: item }
            )
          );
          changes.push(
            new pf1.components.ItemChange(
              {
                formula: enhAC,
                target: armorTarget,
                type: "enhancement",
              },
              { parent: item }
            )
          );
        }
      });

    // Add fly bonuses or penalties based on maneuverability
    {
      const flyKey = system.attributes.speed.fly.maneuverability;
      let flyValue = 0;
      if (flyKey != null) flyValue = pf1.config.flyManeuverabilityValues[flyKey];
      if (flyValue !== 0) {
        changes.push(
          new pf1.components.ItemChange({
            formula: flyValue,
            target: "skill.fly",
            type: "racial",
            flavor: game.i18n.localize("PF1.Movement.FlyManeuverability.Label"),
          })
        );
      }
    }
    // Add swim and climb skill bonuses based on having speeds for them
    {
      changes.push(
        new pf1.components.ItemChange({
          formula: "(min(1, @attributes.speed.climb.total) * 8)",
          operator: "add",
          target: "skill.clm",
          type: "racial",
          priority: -1,
          flavor: game.i18n.localize("PF1.Movement.Mode.climb"),
        })
      );

      changes.push(
        new pf1.components.ItemChange({
          formula: "(min(1, @attributes.speed.swim.total) * 8)",
          operator: "add",
          target: "skill.swm",
          type: "racial",
          priority: -1,
          flavor: game.i18n.localize("PF1.Movement.Mode.swim"),
        })
      );
    }

    // Negative level to skills
    {
      changes.push(
        new pf1.components.ItemChange({
          formula: "-@attributes.energyDrain",
          operator: "add",
          target: "skills",
          type: "untypedPerm",
          flavor: game.i18n.localize("PF1.NegativeLevels"),
        })
      );
    }

    // Add size bonuses to various attributes
    // AC
    changes.push(
      new pf1.components.ItemChange({
        formula: "lookup(@size + 1, 0, " + Object.values(pf1.config.sizeMods).join(", ") + ")",
        target: "ac",
        type: "size",
        flavor: game.i18n.localize("PF1.ModifierType.size"),
        priority: -1000,
      })
    );
    // Stealth skill
    changes.push(
      new pf1.components.ItemChange({
        formula: "lookup(@size + 1, 0, " + Object.values(pf1.config.sizeStealthMods).join(", ") + ")",
        target: "skill.ste",
        type: "size",
        flavor: game.i18n.localize("PF1.ModifierType.size"),
        priority: -1000,
      })
    );
    // Fly skill
    changes.push(
      new pf1.components.ItemChange({
        formula: "lookup(@size + 1, 0, " + Object.values(pf1.config.sizeFlyMods).join(", ") + ")",
        target: "skill.fly",
        type: "size",
        flavor: game.i18n.localize("PF1.ModifierType.size"),
        priority: -1000,
      })
    );
    // CMD
    changes.push(
      new pf1.components.ItemChange({
        formula: "lookup(@size + 1, 0, " + Object.values(pf1.config.sizeSpecialMods).join(", ") + ")",
        target: "cmd",
        type: "size",
        flavor: game.i18n.localize("PF1.ModifierType.size"),
        priority: -1000,
      })
    );

    // Add age modifiers to attributes
    const ageCategories = Object.values(pf1.config.ageCategories);
    for (const key of ["str", "dex", "con", "int", "wis", "cha"]) {
      const ageCategoryIdentifier = ["str", "dex", "con"].includes(key) ? "physical" : "mental";
      const lookupStatement =
        `lookup(@ageCategory.${ageCategoryIdentifier} + 1, 0, ` +
        ageCategories.map((c) => c.modifiers[key]).join(", ") +
        ")";
      changes.push(
        new pf1.components.ItemChange({
          formula: `ifelse(gt(@abilities.${key}.base + ${lookupStatement}, 0), ${lookupStatement}, -@abilities.${key}.base + 1)`,
          target: key,
          type: "untyped",
          flavor: game.i18n.localize("PF1.Age"),
          priority: -1000,
        })
      );
    }

    // Custom skill rank bonus from sheet
    if (system.details?.bonusSkillRankFormula) {
      changes.push(
        new pf1.components.ItemChange({
          formula: system.details.bonusSkillRankFormula,
          target: "bonusSkillRanks",
          type: "untyped",
          flavor: game.i18n.localize("PF1.SkillBonusRankFormula"),
        })
      );
    }

    // Add conditions
    for (const [con, v] of Object.entries(system.conditions)) {
      if (!v) continue;
      const condition = pf1.registry.conditions.get(con);
      const mechanics = condition?.mechanics;
      if (!mechanics) continue;

      // Add changes
      for (const change of mechanics.changes) {
        // Alter change data
        const changeData = { ...change, flavor: condition.name };

        // Create change object
        const changeObj = new pf1.components.ItemChange(changeData);
        changes.push(changeObj);
      }

      // Set flags
      for (const flag of mechanics.flags) {
        this.changeFlags[flag] = true;
      }
    }

    // Negative level to hit points and init
    if (system.attributes.energyDrain > 0) {
      changes.push(
        new pf1.components.ItemChange({
          formula: "-(@attributes.energyDrain * 5)",
          operator: "add",
          target: "mhp",
          type: "untyped",
          priority: -750,
          flavor: game.i18n.localize("PF1.NegativeLevels"),
        })
      );

      changes.push(
        new pf1.components.ItemChange({
          formula: "-(@attributes.energyDrain * 5)",
          operator: "add",
          target: "vigor",
          type: "untyped",
          priority: -750,
          flavor: game.i18n.localize("PF1.NegativeLevels"),
        })
      );
    }
  }

  /**
   * Calculate maximum health
   *
   * @internal
   * @param {ItemClassPF[]} allClasses - All classes, sorted in order to be applied
   * @param {ItemChange[]} changes - Changes to
   */
  _calculateMaxHealth(allClasses, changes) {
    // Categorize classes
    const pcClasses = [],
      npcClasses = [],
      racialHD = [];
    for (const cls of allClasses) {
      if (cls.subType === "racial") racialHD.push(cls);
      else if (cls.subType === "npc") npcClasses.push(cls);
      else pcClasses.push(cls);
    }

    const healthConfig = game.settings.get("pf1", "healthConfig");

    /**
     * @type {typeof Math.round}
     */
    const round = { up: Math.ceil, nearest: Math.round, down: Math.floor }[healthConfig.rounding];
    const { continuous } = healthConfig;

    /**
     * @param {number} value - Amount of health to add
     * @param {ItemPF} source - Source item
     */
    function pushHealth(value, source) {
      const fcb = pf1.config.favoredClassTypes.includes(source.subType) ? source.system.fc?.hp?.value || 0 : 0;

      changes.push(
        new pf1.components.ItemChange({
          formula: value,
          target: "mhp",
          type: "untypedPerm",
          flavor: source.name,
        }),
        new pf1.components.ItemChange({
          formula: value,
          target: "vigor",
          type: "untypedPerm",
          flavor: source.name,
        })
      );
      if (fcb != 0) {
        changes.push(
          new pf1.components.ItemChange({
            formula: fcb,
            target: "mhp",
            type: "untypedPerm",
            flavor: game.i18n.format("PF1.SourceInfoSkillRank_ClassFC", { className: source.name }),
          }),
          new pf1.components.ItemChange({
            formula: fcb,
            target: "vigor",
            type: "untypedPerm",
            flavor: game.i18n.format("PF1.SourceInfoSkillRank_ClassFC", { className: source.name }),
          })
        );
      }
    }

    /**
     * @param {ItemPF} source - Source item
     */
    function manualHealth(source) {
      let health = source.system.hp;
      if (!continuous) health = round(health);

      pushHealth(health, source);
    }

    /**
     * @param {ItemPF} source - Class granting health
     * @param {object} config - Class type configuration
     * @param {number} config.rate - Automatic HP rate
     * @param {boolean} config.maximized - Is this class allowed to grant maximized HP
     * @param {object} state - State tracking
     */
    function autoHealth(source, { rate, maximized } = {}, state) {
      const hpPerHD = source.system.hd ?? 0;
      if (hpPerHD === 0) return;

      let health = 0;

      // Mythic
      if (source.subType === "mythic") {
        const hpPerTier = hpPerHD ?? 0;
        if (hpPerTier === 0) return;
        const tiers = source.system.level ?? 0;
        if (tiers === 0) return;
        health = hpPerTier * tiers;
      }
      // Everything else
      else {
        let dieHealth = 1 + (hpPerHD - 1) * rate;
        if (!continuous) dieHealth = round(dieHealth);

        const hitDice = source.hitDice;

        let maxedHD = 0;
        if (maximized) {
          maxedHD = Math.min(hitDice, state.maximized.remaining);
          state.maximized.value += maxedHD;
        }
        const maxedHp = maxedHD * hpPerHD;
        const levelHp = Math.max(0, hitDice - maxedHD) * dieHealth;
        health = maxedHp + levelHp;
      }

      pushHealth(health, source);
    }

    /**
     * Compute and push health, tracking the remaining maximized levels.
     *
     * @param {ItemPF[]} sources - Health source classes
     * @param {object} config - Configuration for this class type
     * @param {boolean} config.auto - Automatic health enabled
     * @param {object} state - State tracker for auto health
     */
    function computeHealth(sources, config, state) {
      if (config.auto) {
        for (const cls of sources) autoHealth(cls, config, state);
      } else {
        for (const cls of sources) manualHealth(cls);
      }
    }

    // State tracking
    const state = {
      maximized: {
        value: 0,
        max: healthConfig.maximized,
        get remaining() {
          return this.max - this.value;
        },
      },
    };

    computeHealth(racialHD, healthConfig.hitdice.Racial, state);
    computeHealth(pcClasses, healthConfig.hitdice.PC, state);
    computeHealth(npcClasses, healthConfig.hitdice.NPC, state);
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
