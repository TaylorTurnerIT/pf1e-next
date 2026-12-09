/**
 * Pathfinder 1e Alt Sheet Mixin for Foundry VTT v14 ApplicationV2 (`BaseCharacterSheetPF`).
 *
 * Original work: foundryvtt-pf1-alt-sheet/module/sheets.mjs & tooltips.mjs (GPL-3.0)
 * Copyright (C) 2021 Nico Weichbrodt, Tryss Farron (Fair Strides), and Zenvy
 *
 * Modified for PF1e-Next on 2026-12-07:
 *  - Ported from AppV1/jQuery/lib-wrapper to Foundry v14 ApplicationV2 (`PARTS`, `actions`)
 *  - Wired the PF1e-Next 5-stage ActorPreparationPipeline, Character-Scoped Stance Dock,
 *    Unified Strikes & Iterative Chips, Click-to-Inspect Modifier Popover, Buff Clock,
 *    Metamagic Drawer, Guided Character Builder, and Build Inspector directly into the Alt Sheet.
 */

import { SYSTEM_PATH } from "../../const.mjs";
import {
  ALT_SHEET_DEFAULT_THEME,
  ALT_SHEET_FLAG_KEY,
  ALT_SHEET_FLAG_SCOPE,
  blendColors,
  buildAltKnownSkills,
  buildAltSkillRows,
  computeAltNeededConcentration,
  normalizeAltSheetConfig,
} from "./alt-helpers.mjs";
import { AltNoteEditorPF } from "./alt-note-editor.mjs";
import { AltSettingsEditorPF } from "./alt-settings.mjs";
import { DEFAULT_ACTOR_PREPARATION_PIPELINE } from "../../rules/pipeline.ts";
import { evaluateCharacterBenchpressing } from "../../engine/benchpressing-advisor.ts";
import {
  MODIFIER_POPOVER_TEMPLATE,
  buildModifierBreakdownView,
} from "../../ux-next/components/modifier-popover.ts";
import {
  ROLL_OPTIONS_DOCK_TEMPLATE,
  buildRollOptionsDockViewModel,
} from "../../ux-next/sheets/roll-options-dock.ts";
import {
  STRIKES_NEXT_TEMPLATE,
  prepareStrikesContext,
  toggleInspectedStrike,
} from "../../ux-next/sheets/strikes-part.ts";
import {
  createMetamagicDrawerState,
  prepareMetamagicDrawerContext,
} from "../../ux-next/apps/metamagic-drawer.ts";
import {
  createCharacterBuilderState,
  prepareCharacterBuilderContext,
} from "../../ux-next/apps/character-builder.ts";

const ALT_TPL_BASE = `${SYSTEM_PATH}/templates/actors/alt`;

/**
 * Adapt a Foundry VTT v14 `ActorPF` document into a `pf1-next` 5-stage `ActorPipelineInput`.
 */
function buildPipelineInputFromActor(actor, activeStances) {
  const sys = actor.system ?? {};
  const items = Array.from(actor.items ?? []);
  const classes = {};
  const pipelineItems = [];
  const rules = [];
  const ownedStanceItems = [];
  const strikeItems = [];

  for (const item of items) {
    const tag = String(item.system?.tag || item.name || item.id).toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");
    if (item.type === "class") {
      classes[tag] = Number(item.system?.level ?? 1);
    }

    const itemRules = Array.isArray(item.flags?.["pf1-next"]?.rules) ? item.flags["pf1-next"].rules : [];
    const enabled
      = item.type === "buff"
        ? Boolean(item.system?.active)
        : (item.type === "weapon" || item.type === "equipment"
            ? Boolean(item.system?.equipped ?? true)
            : !item.system?.disabled);

    pipelineItems.push({
      id: String(item.id),
      name: String(item.name ?? tag),
      tag,
      type: String(item.type ?? "feat"),
      enabled,
      rules: itemRules,
    });
    if (enabled && itemRules.length > 0) {
      rules.push(...itemRules);
    }

    if (item.type === "feat" || item.type === "buff" || item.type === "class") {
      ownedStanceItems.push({
        id: String(item.id),
        name: String(item.name ?? tag),
        tag,
        type: String(item.type),
        enabled,
      });
    }

    if ((item.type === "weapon" || item.type === "attack") && (item.system?.equipped ?? true)) {
      strikeItems.push({
        id: String(item.id),
        name: String(item.name ?? "Strike"),
        img: item.img,
        type: item.type,
        subType: item.system?.subType ?? "weapon",
        weaponSubtype: item.system?.weaponSubtype ?? "1h",
        equipped: Boolean(item.system?.equipped ?? true),
        enhancement: Number(item.system?.enh ?? 0),
        damageDice: String(item.system?.damage?.parts?.[0]?.[0] ?? "1d8"),
        damageTypes: [String(item.system?.damage?.parts?.[0]?.[1] ?? "slashing")],
        critRange: Number(item.system?.critRange ?? 20),
        critMult: Number(item.system?.critMult ?? 2),
        reachFt: Number(sys.traits?.reach?.total?.melee ?? 5),
      });
    }
  }

  const rollOptionToggles = {};
  for (const key of activeStances) {
    rollOptionToggles[key] = true;
  }

  const pipelineInput = {
    actorId: String(actor.id ?? "actor"),
    rulesetVariant: "paizo_1pp",
    rules,
    baseRollContext: {
      options: new Set(activeStances),
    },
    items: pipelineItems,
    baseAbilities: {
      str: Number(sys.abilities?.str?.value ?? 10),
      dex: Number(sys.abilities?.dex?.value ?? 10),
      con: Number(sys.abilities?.con?.value ?? 10),
      int: Number(sys.abilities?.int?.value ?? 10),
      wis: Number(sys.abilities?.wis?.value ?? 10),
      cha: Number(sys.abilities?.cha?.value ?? 10),
    },
    level: Number(sys.details?.level?.value ?? 1),
    bab: Number(sys.attributes?.bab?.total ?? 0),
    baseSaves: {
      fort: Number(sys.attributes?.savingThrows?.fort?.base ?? 0),
      ref: Number(sys.attributes?.savingThrows?.ref?.base ?? 0),
      will: Number(sys.attributes?.savingThrows?.will?.base ?? 0),
    },
    classes,
    rollOptionToggles,
  };

  return { pipelineInput, ownedStanceItems, strikeItems };
}

/**
 * Mixin applying the ported Pathfinder 1e Alt Sheet layout and PF1e-Next features
 * onto `CharacterSheetPF` or `NPCSheetPF`.
 *
 * @param {typeof import("./abstract/base-character-sheet.mjs").BaseCharacterSheetPF} BaseClass
 */
export const AltSheetMixin = (BaseClass) =>
  class AltActorSheetBase extends BaseClass {
    #conditionsExposed = false;
    #inspectedStatKey = null;
    #inspectedStrikeId = null;
    #activeStances = new Set();

    static DEFAULT_OPTIONS = {
      classes: ["pf1alt", ALT_SHEET_DEFAULT_THEME],
      position: {
        width: 900,
        height: 840,
      },
      actions: {
        openAltSettings: AltActorSheetBase.#onOpenAltSettings,
        openAltNoteEditor: AltActorSheetBase.#onOpenAltNoteEditor,
        toggleHeaderSidebar: AltActorSheetBase.#onToggleHeaderSidebar,
        toggleConditions: AltActorSheetBase.#onToggleConditions,
        toggleAltConfig: AltActorSheetBase.#onToggleAltConfig,
        toggleClassFeatures: AltActorSheetBase.#onToggleClassFeatures,
        sortSectionItems: AltActorSheetBase.#onSortSectionItems,
        rollMasterSkill: AltActorSheetBase.#onRollMasterSkill,
        inspectStat: AltActorSheetBase.#onInspectStat,
        "inspect-strike": AltActorSheetBase.#onInspectStrike,
        "toggle-roll-option": AltActorSheetBase.#onToggleStance,
        toggleStance: AltActorSheetBase.#onToggleStance,
        advanceBuffClock: AltActorSheetBase.#onAdvanceBuffClock,
        openMetamagic: AltActorSheetBase.#onOpenMetamagic,
        openBuilder: AltActorSheetBase.#onOpenBuilder,
        openInspector: AltActorSheetBase.#onOpenInspector,
      },
    };

    static PARTS = {
      ...BaseClass.PARTS,
      main: {
        ...BaseClass.PARTS?.main,
        template: `${ALT_TPL_BASE}/alt-sheet.hbs`,
        templates: [
          ...(BaseClass.PARTS?.main?.templates ?? []),
          `${ALT_TPL_BASE}/parts/actor-header.hbs`,
          ROLL_OPTIONS_DOCK_TEMPLATE,
          STRIKES_NEXT_TEMPLATE,
          MODIFIER_POPOVER_TEMPLATE,
        ],
      },
      summary: {
        ...BaseClass.PARTS?.summary,
        template: `${ALT_TPL_BASE}/parts/actor-details.hbs`,
      },
      attributes: {
        ...BaseClass.PARTS?.attributes,
        template: `${ALT_TPL_BASE}/parts/actor-attributes.hbs`,
      },
      combat: {
        ...BaseClass.PARTS?.combat,
        template: `${ALT_TPL_BASE}/parts/actor-attacks.hbs`,
      },
      inventory: {
        ...BaseClass.PARTS?.inventory,
        template: `${ALT_TPL_BASE}/parts/actor-inventory.hbs`,
      },
      features: {
        ...BaseClass.PARTS?.features,
        template: `${ALT_TPL_BASE}/parts/actor-features.hbs`,
      },
      skills: {
        ...BaseClass.PARTS?.skills,
        template: `${ALT_TPL_BASE}/parts/actor-skills-front.hbs`,
        templates: [`${ALT_TPL_BASE}/parts/actor-skills.hbs`],
      },
      buffs: {
        ...BaseClass.PARTS?.buffs,
        template: `${ALT_TPL_BASE}/parts/actor-buffs.hbs`,
      },
      spells: {
        ...BaseClass.PARTS?.spells,
        template: `${ALT_TPL_BASE}/parts/actor-spellbook-front.hbs`,
        templates: [`${ALT_TPL_BASE}/parts/actor-spellbook.hbs`],
      },
      biography: {
        ...BaseClass.PARTS?.biography,
        template: `${ALT_TPL_BASE}/parts/actor-biography.hbs`,
      },
      notes: {
        ...BaseClass.PARTS?.notes,
        template: `${ALT_TPL_BASE}/parts/actor-notes.hbs`,
      },
    };

    getAltSheetConfig() {
      const raw
        = this.actor.getFlag?.(ALT_SHEET_FLAG_SCOPE, ALT_SHEET_FLAG_KEY)
          ?? this.actor.flags?.["pf1-alt-sheet"]?.config;
      return normalizeAltSheetConfig(raw);
    }

    async setAltSheetConfig(patch) {
      const merged = foundry.utils.mergeObject(this.getAltSheetConfig(), patch, { inplace: false });
      const normalized = normalizeAltSheetConfig(merged);
      await this.actor.setFlag(ALT_SHEET_FLAG_SCOPE, ALT_SHEET_FLAG_KEY, normalized);
      this.render({ force: false });
    }

    async resetAltSheetConfig() {
      await this.actor.unsetFlag?.(ALT_SHEET_FLAG_SCOPE, ALT_SHEET_FLAG_KEY);
      this.render({ force: false });
    }

    /**
     * Evaluate the PF1e-Next 5-stage pipeline and prepare Stance Dock, Unified Strikes,
     * Click-to-Inspect Modifier Popover, and Buff Clock view models directly inside the Alt Sheet.
     */
    #preparePF1NextContext(context) {
      const actor = this.actor;
      const items = Array.from(actor.items ?? []);
      const activeBuffCount = items.filter((i) => i.type === "buff" && i.system?.active).length;

      const { pipelineInput, ownedStanceItems, strikeItems } = buildPipelineInputFromActor(
        actor,
        this.#activeStances,
      );
      const preparedActor = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare(pipelineInput);

      const stanceDock = buildRollOptionsDockViewModel(preparedActor, ownedStanceItems, "paizo_1pp");

      const strikes = prepareStrikesContext({
        actorState: preparedActor,
        items: strikeItems,
        rollOptions: preparedActor.stage1.rollOptions,
        inspectedStrikeId: this.#inspectedStrikeId,
        editable: context.editable ?? true,
      });

      let modifierPopover = null;
      if (this.#inspectedStatKey) {
        const targetMap = {
          "ac.normal": { target: "ac", baseValue: 10, label: "Armor Class" },
          "ac.touch": { target: "ac:touch", baseValue: 10, label: "Touch AC" },
          "ac.flatFooted": { target: "ac:flat-footed", baseValue: 10, label: "Flat-Footed AC" },
          "save.fort": { target: "fort", label: "Fortitude" },
          "save.ref": { target: "ref", label: "Reflex" },
          "save.will": { target: "will", label: "Will" },
          init: { target: "initiative", label: "Initiative" },
          bab: { target: "bab", label: "Base Attack Bonus" },
        };
        const mapping = targetMap[this.#inspectedStatKey] ?? {
          target: this.#inspectedStatKey.replace(/^ability\./, ""),
          label: this.#inspectedStatKey,
        };
        modifierPopover = buildModifierBreakdownView(preparedActor.stage3.ledger, mapping.target, {
          targetLabel: mapping.label,
          baseValue: mapping.baseValue,
        });
      }

      return {
        stanceDock,
        strikes,
        activeBuffCount,
        inspectedStatKey: this.#inspectedStatKey,
        modifierPopover,
      };
    }

    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      const altSheet = this.getAltSheetConfig();
      this.#conditionsExposed = Boolean(
        this.actor.getFlag?.(ALT_SHEET_FLAG_SCOPE, "conditionsExposed") ?? this.#conditionsExposed,
      );

      const sys = this.actor.system ?? {};

      // Short ability labels (STR..CHA) for Alt-Sheet Summary column
      const shortAbilityKeys = {
        str: "PF1.AbilityScores.str.Short",
        dex: "PF1.AbilityScores.dex.Short",
        con: "PF1.AbilityScores.con.Short",
        int: "PF1.AbilityScores.int.Short",
        wis: "PF1.AbilityScores.wis.Short",
        cha: "PF1.AbilityScores.cha.Short",
      };
      const altAbilities = {};
      for (const [k, abl] of Object.entries(sys.abilities ?? {})) {
        altAbilities[k] = {
          ...abl,
          label: game?.i18n?.localize?.(pf1?.config?.abilities?.[k] ?? k.toUpperCase()) ?? k.toUpperCase(),
          labelShort: game?.i18n?.localize?.(shortAbilityKeys[k] ?? k.toUpperCase()) ?? k.toUpperCase(),
          totalLabel: abl?.total ?? abl?.value ?? 10,
        };
      }

      // Compact AC labels (AC / Touch / FF)
      const altAc = {
        normal: {
          ...(context.ac?.normal ?? sys.attributes?.ac?.normal ?? { total: 10 }),
          labelShort: game?.i18n?.localize?.("PF1AS.ACShort") ?? "AC",
        },
        touch: {
          ...(context.ac?.touch ?? sys.attributes?.ac?.touch ?? { total: 10 }),
          labelShort: game?.i18n?.localize?.("PF1AS.TouchShort") ?? "Touch",
        },
        flatFooted: {
          ...(context.ac?.flatFooted ?? sys.attributes?.ac?.flatFooted ?? { total: 10 }),
          labelShort: game?.i18n?.localize?.("PF1AS.FFShort") ?? "FF",
        },
      };

      // Movement rows for Attributes tab
      const movementModes = ["land", "climb", "swim", "burrow", "fly"];
      const altMovementModes = movementModes.map((key) => ({
        key,
        labelKey: `PF1.Movement.Mode.${key}`,
        total: sys.movement?.[key]?.total ?? 0,
        base: sys.movement?.[key]?.base ?? 0,
      }));

      // Encumbrance color-blended bars (steel-blue -> crimson)
      if (context.encumbrance?.pct) {
        context.encumbrance.colors = {
          light: blendColors("#2281cb", "#c0365a", context.encumbrance.pct.light),
          medium: blendColors("#2281cb", "#c0365a", context.encumbrance.pct.medium),
          heavy: blendColors("#2281cb", "#c0365a", context.encumbrance.pct.heavy),
        };
      }

      context.altSheet = altSheet;
      context.altAbilities = altAbilities;
      context.altAc = altAc;
      context.altMovementModes = altMovementModes;
      context.altConditionsExposed = this.#conditionsExposed;
      context.pf1Next = this.#preparePF1NextContext(context);

      return context;
    }

    async _preparePartContext(partId, context, options) {
      context = await super._preparePartContext(partId, context, options);

      if (partId === "summary" || partId === "skills") {
        const linkedSkills = context.rollData?._linked?.skills ?? null;
        const rawSets = context.skills?.sets ?? this.actor.getSkillTree?.({ sort: true, sets: true }) ?? {};
        const altSkillsSets = {};
        const allFlat = [];
        for (const [setKey, setVal] of Object.entries(rawSets)) {
          const entries = Array.isArray(setVal) ? setVal : (Array.isArray(setVal?.skills) ? setVal.skills : []);
          const rows = buildAltSkillRows(entries, context.altSheet, linkedSkills);
          altSkillsSets[setKey] = rows;
          allFlat.push(...rows);
        }
        context.altSkillsSets = altSkillsSets;
        context.altKnownSkills = buildAltKnownSkills(allFlat);
      }

      if (partId === "features") {
        const classItems = (context.classes?.[0]?.items ?? []).map((clazz) => ({
          ...clazz,
          hpMax: Number(clazz.system?.hd ?? 0) * Number(clazz.system?.level ?? 0),
          altAssociations: (clazz.system?.links?.classAssociations ?? []).map((assoc) => {
            const doc = typeof fromUuidSync === "function" ? fromUuidSync(assoc.uuid) : null;
            return {
              ...assoc,
              name: doc?.name ?? assoc.name ?? assoc.uuid,
              img: doc?.img ?? assoc.img ?? null,
            };
          }),
        }));
        const baseFeatures = Array.isArray(context.features) ? [...context.features] : [];
        baseFeatures.unshift({
          id: "class",
          label: game?.i18n?.localize?.("PF1.ClassPlural") ?? "Classes",
          path: "classes.class",
          create: { type: "class", system: { subType: "base" } },
          interface: { create: true, level: true, types: true },
          items: classItems,
          isClass: true,
          _hidden: false,
        });
        context.altFeatures = baseFeatures;
      }

      return context;
    }

    /**
     * Direct Foundry v14 tooltip override (replaces legacy libWrapper hook in foundryvtt-pf1-alt-sheet).
     */
    async _getTooltipContext(fullId, context) {
      const re = /^(?<id>[\w-]+)(?:\.(?<detail>.*))?$/.exec(String(fullId ?? ""));
      const { id, detail } = re?.groups ?? {};

      if (id === "spellcasting" && detail) {
        const [profileId, target, levelStr] = detail.split(".");
        if (target === "concentrationDCs") {
          const profile = this.actor.itemTypes?.spellcasting?.find(
            (p) => p.system?.identifier === profileId || p.id === profileId,
          );
          const bonus = Number(profile?.system?.concentration?.total ?? 0);
          const rows = computeAltNeededConcentration(bonus, Number(levelStr) || 0);
          context.header = game?.i18n?.localize?.("PF1AS.Spells.NeededConcentration") ?? "Needed concentration rolls";
          context.paths = rows.map((row) => ({
            path: row.label,
            value: row.alwaysSucceeds
              ? (game?.i18n?.localize?.("PF1AS.Spells.AlwaysSucceeds") ?? "Always succeeds")
              : String(row.dc),
          }));
          return;
        }
      }

      return super._getTooltipContext?.(fullId, context);
    }

    /* --- Action Handlers (Native AppV2, Zero jQuery) --- */

    static #onOpenAltSettings() {
      new AltSettingsEditorPF(this).render({ force: true });
    }

    static #onOpenAltNoteEditor(_event, target) {
      const fieldPath = target.dataset.for;
      const title = target.dataset.title || "Notes";
      new AltNoteEditorPF(this.actor, { fieldPath, window: { title } }).render({ force: true });
    }

    static async #onToggleHeaderSidebar() {
      const current = this.getAltSheetConfig().headerSidebar === "true";
      await this.setAltSheetConfig({ headerSidebar: current ? "false" : "true" });
    }

    static async #onToggleConditions() {
      this.#conditionsExposed = !this.#conditionsExposed;
      await this.actor.setFlag?.(ALT_SHEET_FLAG_SCOPE, "conditionsExposed", this.#conditionsExposed);
      this.render({ parts: ["buffs"] });
    }

    static async #onToggleAltConfig(_event, target) {
      const configPath = target.dataset.altsheetConfigPath;
      if (!configPath) return;
      const current = this.getAltSheetConfig();
      const val = Boolean(foundry.utils.getProperty(current, configPath));
      const patch = {};
      foundry.utils.setProperty(patch, configPath, !val);
      await this.setAltSheetConfig(patch);
    }

    static #onToggleClassFeatures(_event, target) {
      const itemId = target.dataset.itemId;
      if (!itemId) return;
      const panel = this.element?.querySelector(`[data-class-features="${itemId}"]`);
      panel?.classList.toggle("hidden");
    }

    static async #onSortSectionItems(_event, target) {
      const listEl = target.closest(".item-list[data-type]");
      if (!listEl) return;
      const itemType = listEl.dataset.type;
      const itemSubType = listEl.dataset.subtype;
      const items = (this.actor.itemTypes?.[itemType] ?? []).filter((item) =>
        itemType !== "weapon" && itemSubType ? item.system?.subType === itemSubType : true,
      );
      const updates = [...items]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((item, idx) => ({ _id: item.id, sort: (idx + 1) * (CONST.SORT_INTEGER_DENSITY ?? 100_000) }));
      if (updates.length > 0) {
        await this.actor.updateEmbeddedDocuments("Item", updates);
      }
    }

    static async #onRollMasterSkill(event, target) {
      const skillId = target.dataset.skill;
      if (!skillId || typeof this.actor.rollSkill !== "function") return;
      await this.actor.rollSkill(skillId, { event });
    }

    static #onInspectStat(_event, target) {
      const key = target.dataset.statKey || null;
      this.#inspectedStatKey = this.#inspectedStatKey === key ? null : key;
      this.render({ parts: ["summary"] });
    }

    static #onInspectStrike(_event, target) {
      const strikeId = target.dataset.strikeId || target.closest("[data-strike-id]")?.dataset.strikeId;
      this.#inspectedStrikeId = toggleInspectedStrike(this.#inspectedStrikeId, strikeId);
      this.render({ parts: ["summary", "combat"] });
    }

    static #onToggleStance(_event, target) {
      const toggleId = target.dataset.option || target.dataset.toggleId || target.dataset.stanceId;
      if (!toggleId) return;
      if (this.#activeStances.has(toggleId)) this.#activeStances.delete(toggleId);
      else this.#activeStances.add(toggleId);
      this.render({ parts: ["summary", "combat"] });
    }

    static async #onAdvanceBuffClock() {
      const buffs = (this.actor.itemTypes?.buff ?? []).filter((b) => b.system?.active);
      const updates = [];
      for (const buff of buffs) {
        const dur = Number(buff.system?.duration?.value ?? 0);
        if (dur > 1) {
          updates.push({ _id: buff.id, "system.duration.value": dur - 1 });
        }
        else if (dur === 1) {
          updates.push({ _id: buff.id, "system.duration.value": 0, "system.active": false });
        }
      }
      if (updates.length > 0) {
        await this.actor.updateEmbeddedDocuments("Item", updates);
      }
    }

    static #onOpenMetamagic(_event, target) {
      const itemId = target.dataset.itemId;
      const spell = itemId ? this.actor.items?.get(itemId) : null;
      const state = createMetamagicDrawerState({
        spells: spell
          ? [
              {
                id: String(spell.id),
                name: String(spell.name ?? "Spell"),
                baseLevel: Number(spell.system?.level ?? 1),
                school: String(spell.system?.school ?? "evocation"),
                castingTime: "standard",
              },
            ]
          : [],
        selectedSpellId: spell ? String(spell.id) : null,
        open: true,
      });
      const vm = prepareMetamagicDrawerContext(state);
      Hooks.callAll("pf1NextOpenMetamagic", this.actor, spell, vm);
    }

    static #onOpenBuilder() {
      const state = createCharacterBuilderState({
        characterName: String(this.actor.name ?? "Adventurer"),
        level: Number(this.actor.system?.details?.level?.value ?? 1),
      });
      const vm = prepareCharacterBuilderContext(state);
      Hooks.callAll("pf1NextOpenBuilder", this.actor, vm);
    }

    static #onOpenInspector() {
      const sys = this.actor.system ?? {};
      const audit = evaluateCharacterBenchpressing({
        level: Number(sys.details?.level?.value ?? 1),
        role: "frontliner",
        stats: {
          ac: Number(sys.attributes?.ac?.normal?.total ?? 10),
          fort: Number(sys.attributes?.savingThrows?.fort?.total ?? 0),
          ref: Number(sys.attributes?.savingThrows?.ref?.total ?? 0),
          will: Number(sys.attributes?.savingThrows?.will?.total ?? 0),
          primaryAttack:
            Number(sys.attributes?.bab?.total ?? 0) + Number(sys.abilities?.str?.mod ?? 0),
        },
      });
      Hooks.callAll("pf1NextOpenInspector", this.actor, audit);
    }
  };
