import { Registry, RegistryEntry } from "./base-registry.mjs";

import { Change } from "@root/models/components/change.mjs";

const omitFields = (obj, keys) => {
  for (const key of keys) delete obj[key];
  return obj;
};

/**
 * Condition's status HUD behaviour configuration.
 *
 * @group Conditions
 */
export class StatusHudModel extends foundry.abstract.DataModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      show: new fields.BooleanField({ required: false, initial: true, label: "Show in token status HUD" }),
      include: new fields.SetField(
        new fields.StringField({ choices: () => Object.keys(game.model.Actor), required: true }),
        {
          initial: [],
          required: false,
          label: "Required actor types.",
        },
      ),
      exclude: new fields.SetField(
        new fields.StringField({ choices: () => Object.keys(game.model.Actor), required: true }),
        {
          initial: [],
          required: false,
          label: "Excluded actor types. Has no effect if include list is populated.",
        },
      ),
    };
  }

  /**
   * Allowed actor types.
   *
   * @remarks
   * - Undefined if no limitations are present.
   *
   * @type {Array<string>|undefined}
   */
  get actorTypes() {
    if (this.include.size > 0) return [...this.include];
    if (this.exclude.size > 0) return Object.keys(game.model.Actor).filter((type) => !this.exclude.has(type));
  }
}

/**
 * A single condition entry in the {@link Condition} registry.
 *
 * @group Conditions
 */
export class Condition extends RegistryEntry {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      aliases: new fields.SetField(new fields.StringField({ blank: false, nullable: false, required: true })),
      texture: new fields.StringField({ required: true }),
      track: new fields.StringField({
        required: false,
        blank: false,
        nullable: true,
        initial: null,
        choices: () => Conditions.TRACKS,
      }),
      mechanics: new fields.SchemaField({
        changes: new fields.ArrayField(
          new fields.SchemaField({ ...omitFields(Change.defineSchema(), ["_id", "value", "flavor"]) }),
        ),
        flags: new fields.SetField(new fields.StringField({ blank: false, required: true })),
        contexts: new fields.SetField(new fields.StringField({ blank: false, required: true })),
      }),
      journal: new fields.StringField({ nullable: true, blank: false, required: false }),
      showInDefense: new fields.BooleanField({ required: false, initial: true }),
      showInAction: new fields.BooleanField({ required: false, initial: true }),
      showInBuffsTab: new fields.BooleanField({ required: false, initial: true }),
      hud: new fields.EmbeddedDataField(StatusHudModel),
      order: new fields.NumberField({ initial: 0, integer: true }),
      statuses: new fields.SetField(new fields.StringField({ required: true })), // Secondary statuses
    };
  }

  /**
   * Convert condition to format expected by `CONFIG.statusEffects`.
   *
   * Notably used by {@link pf1.canvas.TokenHUDPF#_getStatusEffectChoices}
   *
   * @returns {object} - Base object
   */
  toStatusEffect() {
    return {
      id: this.id,
      name: this.name,
      img: this.texture,
      hud: this.hud.show ? this.hud : false,
      order: this.order ?? 0,
    };
  }
}

/**
 * The singleton registry of condition types.
 * At runtime this registry is accessible as `pf1.registry.conditions`.
 *
 * @see {@link Registry}
 * @see {@link Condition}
 * @group Conditions
 */
export class Conditions extends Registry {
  /** @inheritDoc */
  static model = Condition;

  /**
   * An array of allowed tracks of condition advancement.
   */
  static TRACKS = /** @type {const} */ (["dying", "fear", "grapple", "lethargy", "movement"]);

  /**
   * @internal
   */
  static SET_TO_ZERO = /** @type {const} */ ({
    formula: 0,
    type: "untypedPerm",
    operator: "set",
    priority: 1_001,
    continuous: true,
  });

  /**
   * @internal
   */
  static HUD_EXCLUDE_INANIMATE = /** @type {const} */ ({
    exclude: ["haunt", "trap", "vehicle", "party"],
  });

  /**
   * @inheritDoc
   * @hidden
   */
  static _defaultData = /** @type {const} */ ({
    bleed: {
      aliases: ["bleeding"],
      name: "PF1.Condition.bleed",
      texture: "systems/pf1-next/icons/conditions/bleed.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.L6DTocj1PbOtuspU",
      showInAction: false,
      showInDefense: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    blind: {
      aliases: ["blinded", "blinding"],
      name: "PF1.Condition.blind",
      texture: "icons/svg/blind.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.A9KUpd2bsdZZsQqj",
      mechanics: {
        changes: [
          {
            formula: -2,
            target: "ac",
            type: "untyped",
          },
        ],
        flags: ["loseDexToAC"],
        // Perception checks, and spellcraft checks for non-verbal components
        contexts: ["skill.perception", "skill.spellcraft"],
      },
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    burning: {
      aliases: ["burn", "burned"],
      name: "PF1.Condition.burning",
      texture: "systems/pf1-next/icons/conditions/burning.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.z8Dd3sCQEXas82Vz",
      showInAction: false,
      showInDefense: false,
    },
    confused: {
      aliases: ["confuse", "confusing"],
      name: "PF1.Condition.confused",
      texture: "systems/pf1-next/icons/conditions/confused.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.J2yma0xciBKRUh9t",
      showInDefense: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    cowering: {
      aliases: ["cower"],
      name: "PF1.Condition.cowering",
      texture: "systems/pf1-next/icons/conditions/cowering.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.eNW5geiJqrnAjjNu",
      mechanics: {
        changes: [
          {
            formula: -2,
            target: "ac",
            type: "untyped",
          },
        ],
        flags: ["loseDexToAC"],
      },
      showInAction: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    dazed: {
      aliases: ["daze", "dazing"],
      name: "PF1.Condition.dazed",
      texture: "systems/pf1-next/icons/conditions/dazed.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.2A6Gk60pLDKR2zT0",
      showInAction: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    dazzled: {
      aliases: ["dazzle", "dazzling"],
      name: "PF1.Condition.dazzled",
      texture: "systems/pf1-next/icons/conditions/dazzled.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.xHUnCadQ2qYsfvV0",
      mechanics: {
        changes: [
          {
            formula: -1,
            target: "attack",
            type: "untyped",
          },
        ],
        contexts: ["skill.perception"],
      },
      showInDefense: false,
      showInAction: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    dead: {
      name: "PF1.Condition.dead",
      texture: "icons/svg/skull.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.YvycF7bsU1hPm4pX",
      track: "dying",
      showInBuffsTab: false,
      order: -1_000, // Place first
    },
    deaf: {
      aliases: ["deafen", "deafened", "deafening"],
      name: "PF1.Condition.deaf",
      texture: "icons/svg/deaf.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.3uIamlB0L1UZUwoF",
      mechanics: {
        changes: [
          {
            formula: -4,
            target: "init",
            type: "untyped",
          },
        ],
        // Any skills that take perception modifiers (perception itself and spellcraft when identifying spellcasting with verbal components)
        // Language dependant saves
        contexts: ["savingThrow.will", "skill.perception", "skill.spellcraft"],
      },
      showInAction: false, // TODO: Add configuration that this is to be true for spells only
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    disabled: {
      aliases: ["disable", "disabling"],
      statuses: ["staggered"],
      name: "PF1.Condition.disabled",
      texture: "systems/pf1-next/icons/conditions/disabled.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.dtHHibCiKZzdjyvp",
      track: "dying",
      // TODO: Add card tag whenever any "strenuous" activity performed
      showInDefense: false,
    },
    dying: {
      name: "PF1.Condition.dying",
      texture: "systems/pf1-next/icons/conditions/dying.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.zG6xEGMIerpbnND0",
      mechanics: {
        changes: [
          {
            ...this.SET_TO_ZERO,
            target: "dex",
          },
        ],
        flags: ["loseDexToAC"],
      },
      track: "dying",
      showInDefense: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    entangled: {
      aliases: ["entangle", "entangling"],
      name: "PF1.Condition.entangled",
      texture: "icons/svg/net.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.oxmugd8SoxVjvRRl",
      mechanics: {
        changes: [
          {
            formula: -4,
            target: "dexPen",
            type: "untyped",
          },
          {
            formula: -2,
            target: "attack",
            type: "untyped",
          },
        ],
        // TODO: Tag any spellcasting to hint at potential need to roll concentration
      },
    },
    exhausted: {
      aliases: ["exhaust", "exhausting"],
      name: "PF1.Condition.exhausted",
      texture: "systems/pf1-next/icons/conditions/exhausted.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.ITxxh53qgl74wWcE",
      mechanics: {
        changes: [
          {
            formula: -6,
            target: "strPen",
            type: "untyped",
          },
          {
            formula: -6,
            target: "dexPen",
            type: "untyped",
          },
        ],
      },
      track: "lethargy",
      showInDefense: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    fascinated: {
      aliases: ["fascinate", "fascinating"],
      name: "PF1.Condition.fascinated",
      texture: "icons/svg/daze.svg",
      mechanics: {
        changes: [
          {
            formula: -4,
            target: "skill.per",
            type: "untyped",
          },
        ],
        contexts: ["skill.perception"],
      },
      showInAction: false,
      showInDefense: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    fatigued: {
      aliases: ["fatigue", "fatiguing"],
      name: "PF1.Condition.fatigued",
      texture: "icons/svg/unconscious.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.AVaxTNildXRzYnQm",
      mechanics: {
        changes: [
          {
            formula: -2,
            target: "strPen",
            type: "untyped",
          },
          {
            formula: -2,
            target: "dexPen",
            type: "untyped",
          },
        ],
      },
      track: "lethargy",
      showInDefense: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    flatFooted: {
      aliases: ["flatfooted", "flat-footed", "flat_footed"],
      name: "PF1.Condition.flatFooted",
      texture: "systems/pf1-next/icons/conditions/flat-footed.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.eSvkrrl3US7RJTai",
      mechanics: {
        flags: ["loseDexToAC"],
      },
      showInAction: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    frightened: {
      aliases: ["frighten", "frightening"],
      name: "PF1.Condition.frightened",
      texture: "systems/pf1-next/icons/conditions/frightened.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.uqpJ7ZMnWF5qjOTl",
      mechanics: {
        changes: [
          {
            formula: -2,
            target: "attack",
            type: "untyped",
          },
          {
            formula: -2,
            target: "allSavingThrows",
            type: "untyped",
          },
          {
            formula: -2,
            target: "skills",
            type: "untyped",
          },
          {
            formula: -2,
            target: "allChecks",
            type: "untyped",
          },
        ],
        // TODO: Include in any card
      },
      track: "fear",
      showInAction: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    grappled: {
      aliases: ["grapple", "grappling"],
      name: "PF1.Condition.grappled",
      texture: "systems/pf1-next/icons/conditions/grappled.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.i4gHNAVajJWs4cFI",
      mechanics: {
        changes: [
          {
            formula: -4,
            target: "dexPen",
            type: "untyped",
          },
          {
            formula: -2,
            target: "attack",
            type: "untyped",
          },
          // Grapple penalty is not applied on grapple maneuver actions
          {
            formula: 2,
            target: "cmb.grapple",
            type: "untyped",
          },
        ],
        // TODO: Display on spellcasting
        // TODO: Display on using two-handed actions
      },
      track: "grapple",
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    helpless: {
      name: "PF1.Condition.helpless",
      texture: "systems/pf1-next/icons/conditions/helpless.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.6dtCytJsNkO8Hwq4",
      mechanics: {
        changes: [
          {
            ...this.SET_TO_ZERO,
            target: "dex",
          },
        ],
        flags: ["loseDexToAC"],
      },
      showInAction: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    incorporeal: {
      name: "PF1.Condition.incorporeal",
      texture: "systems/pf1-next/icons/conditions/incorporeal.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.acqGBiMxTbXZ47zU",
      mechanics: {
        changes: [
          {
            formula: 0,
            target: "nac",
            type: "base",
            operator: "set",
            priority: -10,
          },
          {
            formula: "max(1, @abilities.cha.mod)",
            operator: "add",
            target: "ac",
            type: "deflection",
          },
        ],
      },
      showInAction: false,
      showInDefense: false,
    },
    invisible: {
      name: "PF1.Condition.invisible",
      texture: "icons/svg/invisible.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.Wr2ZWUZcyVWQ4GtX",
      // TODO: Display in attack card for potential contextual +2 that was missed
      showInDefense: false,
    },
    nauseated: {
      aliases: ["nausea", "nauseating"],
      name: "PF1.Condition.nauseated",
      texture: "systems/pf1-next/icons/conditions/nauseated.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.ySiyyK1BMAyKPY4I",
      // TODO: Display on any more strenuous action than move action
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    panicked: {
      aliases: ["panic", "panicking"],
      name: "PF1.Condition.panicked",
      texture: "icons/svg/terror.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.nGTsTfpWcJTTU3rk",
      mechanics: {
        changes: [
          {
            formula: -2,
            target: "attack",
            type: "untyped",
          },
          {
            formula: -2,
            target: "allSavingThrows",
            type: "untyped",
          },
          {
            formula: -2,
            target: "skills",
            type: "untyped",
          },
          {
            formula: -2,
            target: "allChecks",
            type: "untyped",
          },
        ],
      },
      track: "fear",
      // TODO: Display in any attack card as the condition denies attacking but we don't enforce that
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    paralyzed: {
      aliases: ["paralyze", "paralyzing"],
      statuses: ["helpless"], // Secondary statuses
      name: "PF1.Condition.paralyzed",
      texture: "systems/pf1-next/icons/conditions/paralyzed.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.24p2Koq4FFCLDKnj",
      mechanics: {
        changes: [
          {
            ...this.SET_TO_ZERO,
            target: "dex",
          },
          {
            ...this.SET_TO_ZERO,
            target: "str",
          },
        ],
        flags: ["loseDexToAC"],
      },
      showInAction: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    petrified: {
      aliases: ["petrify", "petrifying"],
      statuses: ["helpless", "unconscious"], // Secondary statuses
      name: "PF1.Condition.petrified",
      texture: "systems/pf1-next/icons/conditions/petrified.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.ayGQWwbrhAc99pkH",
      mechanics: {
        changes: [
          {
            ...this.SET_TO_ZERO,
            target: "dex",
          },
        ],
        flags: ["loseDexToAC"],
      },
      showInAction: false,
      showInDefense: false,
    },
    pinned: {
      aliases: ["pin", "pinning"],
      name: "PF1.Condition.pinned",
      texture: "systems/pf1-next/icons/conditions/pinned.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.poCq8gXdDi5leaMT",
      mechanics: {
        // PF1e CRB p. 568: Pinned denies Dex bonus to AC/CMD and imposes -4 AC/CMD WITHOUT
        // zeroing global Dexterity modifier (preserving Reflex saves, Initiative, Escape Artist).
        // AC penalty propagates once to CMD and flat-footed CMD via RE-006 (CRB p. 199); do not emit duplicate cmd change.
        changes: [
          {
            formula: -4,
            target: "ac",
            type: "untyped",
          },
        ],
        flags: ["loseDexToAC"],
      },
      // TODO: Display in spellcasting actions
      track: "grapple",
      showInAction: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    prone: {
      name: "PF1.Condition.prone",
      texture: "icons/svg/falling.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.VbagnIPQS523dwxa",
      mechanics: {
        changes: [
          {
            formula: -4,
            target: "mattack",
            type: "untyped",
          },
        ],
      },
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    shaken: {
      aliases: ["shaking"],
      name: "PF1.Condition.shaken",
      texture: "systems/pf1-next/icons/conditions/shaken.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.XxLUswkCuXnXmA5T",
      mechanics: {
        changes: [
          {
            formula: -2,
            target: "attack",
            type: "untyped",
          },
          {
            formula: -2,
            target: "allSavingThrows",
            type: "untyped",
          },
          {
            formula: -2,
            target: "skills",
            type: "untyped",
          },
          {
            formula: -2,
            target: "allChecks",
            type: "untyped",
          },
        ],
      },
      track: "fear",
      showInAction: false,
      showInDefense: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    sickened: {
      aliases: ["sick", "sickening"],
      name: "PF1.Condition.sickened",
      texture: "systems/pf1-next/icons/conditions/sickened.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.7LwCMwrX3tchvrjW",
      mechanics: {
        changes: [
          {
            formula: -2,
            target: "attack",
            type: "untyped",
          },
          {
            formula: -2,
            target: "wdamage",
            type: "untyped",
          },
          {
            formula: -2,
            target: "allSavingThrows",
            type: "untyped",
          },
          {
            formula: -2,
            target: "skills",
            type: "untyped",
          },
          {
            formula: -2,
            target: "allChecks",
            type: "untyped",
          },
        ],
      },
      showInAction: false,
      showInDefense: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    sleep: {
      aliases: ["sleeping", "asleep"],
      statuses: ["helpless", "unconscious"], // Secondary statuses
      name: "PF1.Condition.sleep",
      texture: "icons/svg/sleep.svg",
      mechanics: {
        changes: [
          {
            ...this.SET_TO_ZERO,
            target: "dex",
          },
        ],
        flags: ["loseDexToAC"],
      },
      showInAction: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.8WJ7eUHgBhiOZLIg",
    },
    squeezing: {
      aliases: ["squeeze"],
      name: "PF1.Condition.squeezing",
      texture: "systems/pf1-next/icons/conditions/squeezing.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.jzeZ0Uf31CAMZra9",
      mechanics: {
        changes: [
          {
            formula: -4,
            target: "ac",
            type: "untyped",
          },
          {
            formula: -4,
            target: "attack",
            type: "untyped",
          },
        ],
      },
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    stable: {
      aliases: ["stabilize", "stabilized"],
      name: "PF1.Condition.stable",
      texture: "systems/pf1-next/icons/conditions/stable.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.krgVb43Vd62dqpYr",
      mechanics: {
        changes: [
          {
            ...this.SET_TO_ZERO,
            target: "dex",
          },
        ],
        flags: ["loseDexToAC"],
      },
      track: "dying",
      showInAction: false,
      showInDefense: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    staggered: {
      aliases: ["stagger", "staggering"],
      name: "PF1.Condition.staggered",
      texture: "systems/pf1-next/icons/conditions/staggered.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.TTp8q9Vb2PNAujWu",
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    stunned: {
      aliases: ["stun", "stunning"],
      name: "PF1.Condition.stunned",
      texture: "icons/svg/stoned.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.ZgsBPY0uVCVl6SGh",
      mechanics: {
        changes: [
          {
            formula: -2,
            target: "ac",
            type: "untyped",
          },
        ],
        flags: ["loseDexToAC"],
      },
      showInAction: false,
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    unconscious: {
      name: "PF1.Condition.unconscious",
      statuses: ["helpless"], // Secondary statuses
      texture: "systems/pf1-next/icons/conditions/unconscious.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.kHwbZ38VHCa1wkUF",
      mechanics: {
        // TODO: Cause helpless secondary condition instead
        changes: [
          {
            ...this.SET_TO_ZERO,
            target: "dex",
          },
        ],
        flags: ["loseDexToAC"],
      },
      hud: {
        ...foundry.utils.deepClone(this.HUD_EXCLUDE_INANIMATE),
      },
    },
    burrow: {
      aliases: ["burrowing", "burrowed"],
      name: "EFFECT.StatusBurrow",
      texture: "icons/svg/mole.svg",
      track: "movement",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.DpysdR3S7YQD8Lzy",
    },
    fly: {
      aliases: ["flying"],
      name: "EFFECT.StatusFlying",
      texture: "icons/svg/wing.svg",
      track: "movement",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.np5y7oZK1ojqmHwc",
    },
    hover: {
      aliases: ["hovering"],
      name: "EFFECT.StatusHover",
      texture: "icons/svg/wingfoot.svg",
      track: "movement",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.BSbKuJXRppWCAFTb",
    },
    swim: {
      aliases: ["swimming"],
      name: "EFFECT.StatusSwim",
      texture: "systems/pf1-next/icons/actions/swim.svg",
      track: "movement",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.NHbjE1V0EOtLMPmc",
    },
    climb: {
      aliases: ["climbing"],
      name: "EFFECT.StatusClimb",
      texture: "systems/pf1-next/icons/conditions/climbing.svg",
      track: "movement",
      journal: "Compendium.pf1-next.rules.JournalEntry.NSqfXaj4MevUR2uJ.JournalEntryPage.vqjnSkwkwgMSfbwB",
    },
  });

  /**
   * Get condition by ID, including any that have it as alias.
   *
   * @experimental
   * @param {string} id
   * @returns {Condition | void}
   */
  getAliased(id) {
    const direct = this.get(id);
    if (direct) return direct;
    const norm = String(id ?? "").trim().toLowerCase();
    if (!norm) return;
    return this.get(norm)
      ?? this.find((entry) =>
        entry.id.toLowerCase() === norm
        || entry.aliases.has(id)
        || entry.aliases.has(norm)
        || Array.from(entry.aliases).some((a) => String(a).toLowerCase() === norm));
  }

  /**
   * Get all conditions that have belong to a given track
   *
   * @param {string} track - The given track to check for
   * @returns {string[]} - An array of all conditions in the given track
   */
  conditionsInTrack(track) {
    return this.contents.filter((condition) => condition.track === track).map((condition) => condition.id);
  }

  /**
   * Get all tracks and their conditions
   *
   * @returns {string[][]} - Condition tracks
   */
  trackedConditions() {
    return this.tracks.map((track) => this.conditionsInTrack(track));
  }

  /**
   * The allowed tracks.
   *
   * @see {@link Conditions.TRACKS}
   *
   * @type {string[]}
   */
  get tracks() {
    return this.constructor.TRACKS;
  }
}

/**
 * {@inheritDoc Conditions}
 *
 * @group Conditions
 * @type {Conditions}
 */
export let conditions;
