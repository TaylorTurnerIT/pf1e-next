import { ActorPF } from "@actor/actor-pf.mjs";
import { getSourceInfo, getChangeFlat } from "@actor/utils/apply-changes.mjs";
import { RollPF } from "@dice/roll.mjs";

/**
 * Shared functionality for {@link pf1.documents.actor.ActorCharacterPF | PCs} and {@link pf1.documents.actor.ActorNPCPF | NPCs}.
 *
 * @todo Move PC/NPC functionality from ActorPF here.
 *
 * @abstract
 */
export class BaseCharacterPF extends ActorPF {
  /**
   * @internal
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);
    if (!changed.system) return; // No system updates.
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff

    if (changed.system.attributes?.quadruped !== undefined) {
      const quad = changed.system.attributes.quadruped;
      const quadRace = this.race?.system.quadruped ?? false;
      // Null if setting quadruped to same as race (no override)
      if (quad === quadRace) changed.system.attributes.quadruped = null;
    }

    // Make certain variables absolute
    const abilities = changed.system.abilities;
    if (abilities) {
      const absoluteKeys = ["userPenalty", "damage", "drain"];
      const keys = Object.keys(abilities);
      for (const abl of keys) {
        const ablData = abilities[abl];
        if (!ablData) continue; // e.g. if null from being deleted for homebrew
        for (const absKey of absoluteKeys) {
          if (ablData[absKey] !== undefined) {
            ablData[absKey] = Math.abs(ablData[absKey]);
          }
        }
      }
    }

    const energyDrain = changed.system.attributes?.energyDrain;
    if (energyDrain !== undefined) {
      changed.system.attributes.energyDrain = Math.abs(energyDrain);
    }

    // Adjust spellbook data
    const books = changed.system.spells;
    if (books) {
      const oldBooks = this.system.spells;
      for (const [bookId, bookData] of Object.entries(books)) {
        if (bookId.startsWith("-=") || bookId.startsWith("==")) continue;
        const oldBook = oldBooks[bookId];
        if (!oldBook) continue;

        const prepMode = bookData.mode;
        // Mode swap
        if (prepMode !== oldBook.mode) {
          const prog = bookData.casterType || oldBook.casterType;
          const progs = pf1.config.casterProgression.castsPerDay[prepMode] ?? {};
          // Reset invalid progression to first choice
          if (!progs[prog]) bookData.casterType = Object.keys(progs)[0];
        }
      }
    }
  }

  /**
   * @internal
   * @override
   * @param {Item|Actor} parent - Parent document
   * @param {"items"|"effects"} collection - Collection name
   * @param {Item[]|ActiveEffect[]} documents - Created documents
   * @param {object[]} result - Creation data for the documents
   * @param {object} context - Create context options
   * @param {string} userId - Triggering user's ID
   */
  _onCreateDescendantDocuments(parent, collection, documents, result, context, userId) {
    super._onCreateDescendantDocuments(...arguments);

    if (userId !== game.user.id) return;

    if (collection === "items") {
      // Apply race size to actor
      const race = documents.find((d) => d.type === "race");
      if (race?.system.size) {
        if (this.system.traits.size?.base !== race.system.size) this.update({ "system.traits.size": race.system.size });
      }
    }
  }

  /** @override */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    this._onDeltaUpdates(context.pf1?.deltas);
  }

  /**
   * Handle Deltas in update context
   *
   * Produces scrolling text for health changes.
   *
   * @param {Promise<object>} deltas
   */
  async _onDeltaUpdates(deltas) {
    if (!deltas) return;

    // TODO: Maybe allow if the token has visible HP bar regardless?
    if (!game.user.isGM && !this.testUserPermission(game.user, game.settings.get("pf1", "healthPermission"))) return;

    // TODO: Support multiple tokens?
    let token = this.token ?? this.getActiveTokens(true, true)[0];

    if (!game.user.isGM && !token.object.isVisible) token = null;

    if (!token) return;

    const deltaLabels = {
      hp: {
        offset: {
          label: "PF1.ActiveFeedback.Deltas.Health",
          color: pf1.config.feedback.deltas.hp,
        },
        temp: {
          label: "PF1.ActiveFeedback.Deltas.TempHP",
          color: pf1.config.feedback.deltas.temp,
        },
        nonlethal: {
          label: "PF1.ActiveFeedback.Deltas.Nonlethal",
          color: pf1.config.feedback.deltas.nonlethal,
        },
      },
      wounds: {
        offset: {
          label: "PF1.ActiveFeedback.Deltas.Wounds",
          color: pf1.config.feedback.deltas.wounds,
        },
      },
      vigor: {
        offset: {
          label: "PF1.ActiveFeedback.Deltas.Vigor",
          color: pf1.config.feedback.deltas.vigor,
        },
        temp: {
          label: "PF1.ActiveFeedback.Deltas.TempVigor",
          color: pf1.config.feedback.deltas.temp,
        },
      },
      energyDrain: {
        label: "PF1.ActiveFeedback.Deltas.NegativeLevel",
        color: pf1.config.feedback.deltas.energyDrain,
      },
      ability: {
        damage: {
          label: "PF1.ActiveFeedback.Deltas.AbilityDamage",
          color: pf1.config.feedback.deltas.abilityScore,
        },
        drain: {
          label: "PF1.ActiveFeedback.Deltas.AbilityDrain",
          color: pf1.config.feedback.deltas.abilityScore,
        },
        userPenalty: {
          label: "PF1.ActiveFeedback.Deltas.AbilityPenalty",
          color: pf1.config.feedback.deltas.abilityScore,
        },
      },
    };

    const formatter = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format;

    for (const key of Object.keys(deltas)) {
      const labels = [];
      switch (key) {
        case "hp":
        case "wounds":
        case "vigor":
          for (const [hpKey, value] of Object.entries(deltas[key])) {
            const conf = deltaLabels[key][hpKey];
            if (conf) {
              const positive = value > 0;
              const color = positive ? conf.color.positive : conf.color.negative;
              labels.push({
                label: game.i18n.format(conf.label, { value: formatter(value) }),
                positive,
                color,
                value,
                key: `${key}.${hpKey}`,
              });
            } else console.debug("Unrecognized delta:", key, hpKey, value);
          }
          break;
        case "energyDrain": {
          const diff = deltas[key];
          const conf = deltaLabels.energyDrain;
          const positive = diff < 0;
          const color = positive ? conf.color.positive : conf.color.negative;
          labels.push({
            label: game.i18n.format(conf.label, { value: formatter(diff) }),
            positive,
            color,
            value: diff,
            key,
          });
          break;
        }
        default:
          if (key in pf1.config.abilities) {
            for (const [dmgKey, diff] of Object.entries(deltas[key])) {
              const ablName = pf1.config.abilities[key];
              const conf = deltaLabels.ability[dmgKey];
              if (ablName && conf) {
                const positive = diff < 0;
                const color = positive ? conf.color.positive : conf.color.negative;
                labels.push({
                  label: game.i18n.format(conf.label, { value: formatter(diff), ability: ablName }),
                  positive,
                  color,
                  value: diff,
                  key: `${key}.${dmgKey}`,
                });
              } else {
                console.debug("Unrecognized ability score delta:", key, dmgKey, deltas[key]?.[dmgKey]);
              }
            }
          } else {
            console.warn("Unrecognized delta:", key, deltas[key]);
          }
          break;
      }

      // Print the actual message.
      let t0 = 0;
      for (const options of labels) {
        const { positive, color } = options;

        // Roughly scale based on canvas resolution with some lower end clamping
        // TODO: Adjust size based on how "large" the change was
        const fontSize = Math.max(canvas.grid.size / 3, 24);

        const textData = {
          anchor: CONST.TEXT_ANCHOR_POINTS.CENTER,
          direction: positive ? CONST.TEXT_ANCHOR_POINTS.TOP : CONST.TEXT_ANCHOR_POINTS.BOTTOM,
          // duration: 2_000,
          fontSize,
          fill: color,
          stroke: 0x000000,
          strokeThickness: 2.5,
          jitter: 0.5,
        };

        if (Hooks.call("pf1HealthDeltaRender", this, options, textData) === false) continue;

        const t1 = performance.now();

        // Prevent scrolling text from overlapping too much
        const sinceLast = t1 - t0;
        if (sinceLast < 200) {
          await new Promise((resolve) => setTimeout(() => resolve(), Math.max(10, 200 - sinceLast)));
        }
        t0 = t1;

        console.debug("PF1 |", options.label, "|", this.uuid);
        canvas.interface.createScrollingText(token.object.center, options.label, textData);
      }
    }
  }

  /**
   * @protected
   * @override
   */
  prepareBaseData() {
    super.prepareBaseData();

    const system = this.system;

    // Reset equipment info
    const equipment = Object.create(null);
    equipment.armor = Object.create(null);
    equipment.armor.type = pf1.config.armorTypes.none;
    equipment.armor.id = undefined;
    equipment.shield = Object.create(null);
    equipment.shield.type = pf1.config.shieldTypes.none;
    equipment.shield.id = undefined;

    Object.defineProperties(this, {
      equipment: {
        value: equipment,
        enumerable: false,
        writable: false,
        configurable: true,
      },
      classes: {
        value: Object.create(null),
        enumerable: false,
        writable: true,
        configurable: true,
      },
    });

    system.traits ??= {};

    // Prepare size data
    const baseSize = system.traits.size || "med";
    const sizeValue = pf1.utils.Size.getIndex(baseSize);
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

    // Update total level and mythic tier
    const classes = this.itemTypes.class;

    const levels = { hd: 0, mythic: 0, level: 0 };
    // TODO: Move this into prepareDerivedData
    for (const cls of classes) {
      cls.reset(); // HACK: Out of order preparation for later.
      levels.hd += cls.system.hitDice;
      if (!pf1.config.xpUnboundClasses.has(cls.subType)) {
        levels.level += cls.system.level;
      }
      levels.mythic += cls.system.mythicTier;
    }

    this.system.details ??= {};
    this.system.details.level ??= {};
    this.system.details.level.value = levels.level;
    this.system.details.mythicTier = levels.mythic;

    // Refresh ability scores
    for (const ability of Object.values(this.system.abilities)) {
      const value = ability.value;
      if (value === null) {
        ability.total = null;
        ability.base = null;
        ability.undrained = null;
      } else {
        ability.undrained = value;
        ability.total = value;
        ability.penalty = (ability.penalty || 0) - Math.abs(ability.userPenalty || 0);
        ability.base = ability.total;
      }
    }

    this.refreshAbilityModifiers();

    // Prepare skills
    const skills = system.skills;
    for (const skill of Object.values(skills)) {
      if (!skill) continue; // Shouldn't happen

      skill.rank ||= 0;
      skill.mod = 0;

      for (const subSkill of Object.values(skill.subSkills || {})) {
        if (!subSkill) continue; // Shouldn't happen
        subSkill.rank ||= 0;
        subSkill.mod = 0;
      }
    }

    // Reset BAB
    {
      const babPath = "system.attributes.bab.total";
      let babTotal = 0;
      // TODO: Move this into prepareDerivedData
      for (const cls of classes) {
        // HACK: Depends on earlier out of order preparation
        const bab = cls.system.babBase || 0;
        if (bab > 0) {
          getSourceInfo(this.sourceInfo, babPath).positive.push(
            new pf1.components.SourceInfo(pf1.utils.fractionalToString(bab), null, { name: cls.name })
          );
        }
        babTotal += bab;
      }
      this.system.attributes.bab.total = Math.floor(babTotal);

      // Add .value for NPC lite sheet
      if (this.system.attributes.bab.value) this.system.attributes.bab.total += this.system.attributes.bab.value ?? 0;
    }

    // Set quadruped state
    if (this.system.attributes) {
      this.system.attributes.quadruped ??= this.race?.system.quadruped ?? false;
    }

    // Reset HD
    foundry.utils.setProperty(this.system, "attributes.hd.total", levels.hd);
  }

  /**
   * @internal
   */
  refreshAbilityModifiers() {
    for (const abl of Object.values(this.system.abilities)) {
      const penalty = Math.abs(abl.penalty || 0);
      const damage = abl.damage || 0;
      const newMod = pf1.utils.getAbilityModifier(abl.total, { penalty, damage });
      abl.mod = newMod;
    }
  }

  static BASE_10_VALUES = new Set(
    /** @type {const} */ ([
      "system.attributes.ac.normal.total",
      "system.attributes.ac.touch.total",
      "system.attributes.ac.flatFooted.total",
      "system.attributes.cmd.total",
      "system.attributes.cmd.flatFootedTotal",
    ])
  );

  /** @inheritDoc */
  getSourceDetails(path) {
    const sources = super.getSourceDetails(path);

    const baseLabel = game.i18n.localize("PF1.Base");

    // Add base values to certain bonuses
    if (this.constructor.BASE_10_VALUES.has(path)) {
      sources.push({ name: baseLabel, value: 10, enabled: true });
    }

    const ablRE = /^system\.abilities\.(?<key>\w+)\.(?<detail>\w+)$/.exec(path);
    if (ablRE) {
      const { key, detail } = ablRE.groups;
      const abl = this.system.abilities[key];
      switch (detail) {
        case "total":
          sources.push({ name: baseLabel, value: abl.value });
          break;
        case "mod":
          if (abl.damage > 0) {
            sources.push({
              name: game.i18n.localize("PF1.AbilityDamage"),
              value: -Math.floor(Math.abs(abl.damage) / 2),
            });
          }
          if (abl.userPenalty > 0) {
            sources.push({
              name: game.i18n.localize("PF1.AbilityPenalty"),
              value: -Math.floor(Math.abs(abl.userPenalty) / 2),
            });
          }
          break;
      }
    }

    // Add wound threshold data
    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpConfig = game.settings.get("pf1", "healthConfig");
    const actorHpConfig = hpConfig.getActorConfig(this);

    if (actorHpConfig.rules.useWoundThresholds != 0) {
      const wtData = this.getWoundThresholdData({ healthConfig: actorHpConfig });
      if (wtData.valid) {
        const penalty = -wtData.penalty;
        for (const fk of pf1.config.woundThresholdChangeTargets) {
          const paths = getChangeFlat(this, fk, "untyped", penalty);
          if (paths.includes(path)) {
            sources.push({
              name: pf1.config.woundThresholdConditions[wtData.level],
              value: penalty,
              id: "woundThreshold",
            });
          }
        }
      }
    }

    return sources;
  }

  /** @inheritDoc */
  _finalizeProtectionsAndWeaknesses() {
    const traits = this.system.traits;

    const traitsList = ["dr", "eres"];

    const validItems = this.items.filter((i) => i.isActive);

    const rollData = this.getRollData();
    for (const traitKey of traitsList) {
      /** @type {Array<ParsedResistanceEntry>} */
      const trait = traits[traitKey];
      if (!trait) {
        console.error(this.name, "actor trait", traitKey, "is missing");
        continue;
      }

      /** @type {Array<ParsedResistanceEntry>} */
      const entries = trait.map((e) => {
        if (!e.formula?.length) {
          e.amount = 0;
          return e;
        }

        const roll = RollPF.safeRollSync(
          e.formula,
          rollData,
          { formula: e.formula, actor: this, entry: e },
          { suppressError: !this.isOwner }
        );
        e.amount = roll.total;

        return e;
      });
      const sourceInfo = [];

      /**
       * Checks for an existing resistance entry by matching types
       *
       * @param {ParsedResistanceEntry} entry         - Entry to check for
       * @returns {ParsedResistanceEntry | undefined} - Returns the existing entry if found, otherwise undefined
       */
      const existsInGroup = (entry) => {
        return entries.find((e) => {
          e.types ??= [];
          entry.types ??= [];
          if (e.types.length !== entry.types.length) return false;
          return e.types.every((t) => entry.types.includes(t));
        });
      };

      /**
       * Handles an existing resistance entry by removing it from the sourceInfo and processed entries.
       *
       * @param {ParsedResistanceEntry} existingEntry           - Existing resistance entry to handle
       */
      const handleExistingEntry = (existingEntry) => {
        // Find and remove from the sourceInfo, if it exists
        const existingSource = sourceInfo.find((o) => o.value.includes(existingEntry.label))?.value;
        existingSource?.splice(existingSource.indexOf(existingEntry.label), 1);

        // Remove from our processed and original entries, which should be in sync.
        const existingIndex = entries.indexOf(existingEntry);
        entries.splice(existingIndex, 1);
      };

      /**
       * Processes a resistance entry and updates the processed and raw arrays.
       *
       * @param {ParsedResistanceEntry} entry             - Resistance entry to process
       * @param {object} sInfo                            - Source information object
       */
      const processEntry = (entry, sInfo) => {
        /** @type {ParsedResistanceEntry} */
        const existingEntry = existsInGroup(entry);

        // If we have an existing entry and it's weaker, we need to remove it before we add our new one
        if (!existingEntry || entry.amount > existingEntry.amount) {
          if (existingEntry) {
            handleExistingEntry(existingEntry);
          }

          // Add our new entry
          entries.push(entry);

          // Generate a label for source-tracking
          // TODO: move label transformation to display
          const label = pf1.utils.internal.parseAndFormatResistanceEntry(entry, traitKey);

          // Add localized source info if item's info does not have this resistance/reduction already
          if (!sInfo.value.includes(label)) sInfo.value.push(label);
        }
      };

      // Iterate over all items to gather and process all resistances and weaknesses
      for (const item of validItems) {
        const itemTrait = item.system[traitKey];
        // Check only items able to grant protections or weaknesses
        if (!itemTrait || !itemTrait.length) continue;

        // Get existing sourceInfo for item with this name, create sourceInfo if none is found
        // Remember whether sourceInfo can be modified or has to be pushed at the end
        let sInfo = getSourceInfo(this.sourceInfo, `system.traits.${traitKey}`).positive.find(
          (o) => o.name === item.name
        );
        const hasInfo = !!sInfo;
        if (!sInfo) sInfo = new pf1.components.SourceInfo([], null, { name: item.name });
        else if (typeof sInfo.value === "string") sInfo.value = sInfo.value.split(", "); // BUG: this is not i18n friendly

        // Now we need to process entry in the itemTrait objec to see if it's different from
        // or a stronger resistance than the actor already has.
        for (const traitEntry of itemTrait) {
          processEntry(traitEntry, sInfo);
        }

        if (sInfo.value.length > 0) {
          // Dedupe if adding to existing sourceInfo
          if (hasInfo) sInfo.value = [...new Set(sInfo.value)];
          // Transform arrays into presentable strings
          sInfo.value = pf1.utils.i18n.join(sInfo.value);
          // Update our source info collection
          sourceInfo.push(sInfo);
        }
      }

      // Assign processed entries to the trait
      this.system.traits[traitKey] = entries;
      getSourceInfo(this.sourceInfo, `system.traits.${traitKey}`).positive = sourceInfo.filter((o) => o.value.length);
    }
  }

  static migrateData(source) {
    pf1.migrations._preMigrateActorData(source);

    return super.migrateData(source);
  }
}
