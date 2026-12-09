/**
 * Pathfinder 1e Alt Sheet Mixin for Foundry VTT v14 ApplicationV2 (`BaseCharacterSheetPF`).
 *
 * Original work: foundryvtt-pf1-alt-sheet/module/sheets.mjs & tooltips.mjs (GPL-3.0)
 * Copyright (C) 2021 Nico Weichbrodt, Tryss Farron (Fair Strides), and Zenvy
 *
 * Modified for PF1e-Next on 2026-12-08:
 *  - Ported from AppV1/jQuery/lib-wrapper to Foundry v14 ApplicationV2 (`PARTS`, `actions`)
 *  - Wired the PF1e-Next 5-stage ActorPreparationPipeline, Character-Scoped Stance Dock,
 *    Unified Strikes & Iterative Chips, Attack Dialog with Auto-Flanking + Manual Override,
 *    Click-to-Inspect Modifier Popover, Buff Clock, Metamagic Drawer, Guided Character Builder,
 *    and Build Inspector directly into the Alt Sheet.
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
import { AltAttackDialogPF } from "./alt-attack-dialog.mjs";
import { AltBuilderAppPF, AltInspectorAppPF, AltMetamagicAppPF } from "./alt-next-apps.mjs";
import { AltNoteEditorPF } from "./alt-note-editor.mjs";
import { AltSettingsEditorPF } from "./alt-settings.mjs";
import {
  ACTIVE_STANCES_FLAG_KEY,
  STRIKE_GRIP_FLAG_KEY,
  buildPipelineBundleFromActor,
  evaluateLiveTacticalSituation,
  executeStrikeAttackRoll,
  executeStrikeDamageRoll,
} from "./alt-tactical-bridge.mjs";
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
    #gripOverrides = {};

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
        closeModifierPopover: AltActorSheetBase.#onCloseModifierPopover,
        "inspect-strike": AltActorSheetBase.#onInspectStrike,
        "roll-strike-attack": AltActorSheetBase.#onRollStrikeAttack,
        "roll-strike-full": AltActorSheetBase.#onRollStrikeFull,
        "roll-strike-damage": AltActorSheetBase.#onRollStrikeDamage,
        "roll-maneuver": AltActorSheetBase.#onRollManeuver,
        "set-strike-grip": AltActorSheetBase.#onSetStrikeGrip,
        "reload-strike-ammo": AltActorSheetBase.#onReloadStrikeAmmo,
        toggleRollOption: AltActorSheetBase.#onToggleStance,
        selectRollSuboption: AltActorSheetBase.#onSelectRollSuboption,
        "toggle-roll-option": AltActorSheetBase.#onToggleStance,
        toggleStance: AltActorSheetBase.#onToggleStance,
        advanceBuffClock: AltActorSheetBase.#onAdvanceBuffClock,
        openMetamagic: AltActorSheetBase.#onOpenMetamagic,
        openBuilder: AltActorSheetBase.#onOpenBuilder,
        openInspector: AltActorSheetBase.#onOpenInspector,
        editImage: AltActorSheetBase.#onEditImage,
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

    #syncStancesFromActor() {
      const stored = this.actor?.getFlag?.(ALT_SHEET_FLAG_SCOPE, ACTIVE_STANCES_FLAG_KEY);
      if (Array.isArray(stored)) {
        this.#activeStances = new Set(stored.map(String));
      }
    }

    #buildBundle() {
      this.#syncStancesFromActor();
      return buildPipelineBundleFromActor(this.actor, this.#activeStances, this.#gripOverrides);
    }

    /**
     * Evaluate the PF1e-Next 5-stage pipeline and prepare Stance Dock, Unified Strikes,
     * Click-to-Inspect Modifier Popover, and Buff Clock view models directly inside the Alt Sheet.
     */
    #preparePF1NextContext(context) {
      const actor = this.actor;
      const items = Array.from(actor.items ?? []);
      const activeBuffCount = items.filter((i) => i.type === "buff" && i.system?.active).length;

      const { preparedActor, ownedStanceItems, strikeItems, unifiedStrikes } = this.#buildBundle();

      const rawStanceDock = buildRollOptionsDockViewModel(preparedActor, ownedStanceItems, "paizo_1pp");
      // Situational combat controls now live cleanly inside AltAttackDialogPF instead of a cramped sheet popdown
      const stanceDock = {
        ...rawStanceDock,
        hideSituationalMenu: true,
      };
      const showStanceDock = Boolean(stanceDock.hasTopBarToggles);

      const strikes = prepareStrikesContext({
        actorState: preparedActor,
        items: strikeItems,
        strikes: unifiedStrikes,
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
        showStanceDock,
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

      // Safe Max Dex display label
      const maxDexRaw = sys.attributes?.maxDexBonus;
      const altMaxDexLabel = maxDexRaw !== null && maxDexRaw !== undefined ? String(maxDexRaw) : "∞";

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
      context.altMaxDexLabel = altMaxDexLabel;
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

    _onRender(context, options) {
      super._onRender?.(context, options);
      const root = this.element;
      if (!root) return;

      for (const selectEl of root.querySelectorAll('select[data-action="selectRollSuboption"]')) {
        selectEl.addEventListener("change", (ev) => {
          AltActorSheetBase.#onSelectRollSuboption.call(this, ev, ev.currentTarget);
        });
      }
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

    /* --- Action Handlers (Native AppV2, Zero jQuery, Zero Silent Clicks) --- */

    static #onOpenAltSettings() {
      new AltSettingsEditorPF(this).render({ force: true });
    }

    static #onOpenAltNoteEditor(_event, target) {
      const fieldPath = target.dataset.for;
      const title = target.dataset.title || "Notes";
      new AltNoteEditorPF(this.actor, { fieldPath, window: { title } }).render({ force: true });
    }

    static async #onEditImage(_event, target) {
      const attr = target?.dataset?.edit || "img";
      const current = foundry.utils.getProperty(this.actor, attr);
      const FilePickerImpl = foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
      if (typeof FilePickerImpl !== "function") return;
      const fp = new FilePickerImpl({
        type: "image",
        current,
        callback: async (path) => {
          await this.actor.update({ [attr]: path });
        },
      });
      await fp.browse();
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
        ui.notifications?.info?.(`Sorted ${updates.length} items alphabetically.`);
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
      this.render({ parts: ["summary", "combat"] });
    }

    static #onCloseModifierPopover() {
      this.#inspectedStatKey = null;
      this.render({ parts: ["summary", "combat"] });
    }

    static #onInspectStrike(_event, target) {
      const strikeId = target.dataset.strikeId || target.closest("[data-strike-id]")?.dataset.strikeId;
      this.#inspectedStrikeId = toggleInspectedStrike(this.#inspectedStrikeId, strikeId);
      this.render({ parts: ["summary", "combat"] });
    }

    static async #onRollStrikeAttack(event, target) {
      const strikeId = target.dataset.strikeId || target.closest("[data-strike-id]")?.dataset.strikeId;
      if (!strikeId) return;
      const attackIndex = Math.max(0, Number.parseInt(target.dataset.attackIndex ?? "0", 10) || 0);

      const bundle = this.#buildBundle();
      const strike = bundle.unifiedStrikes.find((s) => s.id === strikeId) ?? bundle.unifiedStrikes[0];
      if (!strike) {
        ui.notifications?.warn?.("Strike could not be found on this actor.");
        return;
      }

      if (event?.shiftKey) {
        const tactical = evaluateLiveTacticalSituation({ actor: this.actor, strike });
        const gmSetting = game?.settings?.get?.("pf1", "showNpcDcAndAc");
        const gmPrivacyMode = !game?.user?.isGM && gmSetting !== "always";
        await executeStrikeAttackRoll({
          actor: this.actor,
          strike,
          mode: "single",
          attackIndex,
          tactical,
          formState: { flanking: tactical.autoFlanking, targetProne: tactical.targetProneAuto },
          isGM: Boolean(game?.user?.isGM),
          gmPrivacyMode,
        });
        return;
      }

      new AltAttackDialogPF({
        actor: this.actor,
        strikeId: strike.id,
        mode: "single",
        attackIndex,
        activeStances: this.#activeStances,
        gripOverrides: this.#gripOverrides,
        sheet: this,
      }).render({ force: true });
    }

    static async #onRollStrikeFull(event, target) {
      const strikeId = target.dataset.strikeId || target.closest("[data-strike-id]")?.dataset.strikeId;
      if (!strikeId) return;

      const bundle = this.#buildBundle();
      const strike = bundle.unifiedStrikes.find((s) => s.id === strikeId) ?? bundle.unifiedStrikes[0];
      if (!strike) {
        ui.notifications?.warn?.("Strike could not be found on this actor.");
        return;
      }

      if (event?.shiftKey) {
        const tactical = evaluateLiveTacticalSituation({ actor: this.actor, strike });
        const gmSetting = game?.settings?.get?.("pf1", "showNpcDcAndAc");
        const gmPrivacyMode = !game?.user?.isGM && gmSetting !== "always";
        await executeStrikeAttackRoll({
          actor: this.actor,
          strike,
          mode: "full",
          attackIndex: 0,
          tactical,
          formState: { flanking: tactical.autoFlanking, targetProne: tactical.targetProneAuto },
          isGM: Boolean(game?.user?.isGM),
          gmPrivacyMode,
        });
        return;
      }

      new AltAttackDialogPF({
        actor: this.actor,
        strikeId: strike.id,
        mode: "full",
        attackIndex: 0,
        activeStances: this.#activeStances,
        gripOverrides: this.#gripOverrides,
        sheet: this,
      }).render({ force: true });
    }

    static async #onRollStrikeDamage(_event, target) {
      const strikeId = target.dataset.strikeId || target.closest("[data-strike-id]")?.dataset.strikeId;
      if (!strikeId) return;

      const bundle = this.#buildBundle();
      const strike = bundle.unifiedStrikes.find((s) => s.id === strikeId) ?? bundle.unifiedStrikes[0];
      if (!strike) {
        ui.notifications?.warn?.("Strike could not be found on this actor.");
        return;
      }

      const tactical = evaluateLiveTacticalSituation({ actor: this.actor, strike });
      await executeStrikeDamageRoll({ actor: this.actor, strike, tactical });
    }

    static async #onRollManeuver(event, target) {
      const strikeId = target.dataset.strikeId;
      if (!strikeId) return;

      const bundle = this.#buildBundle();
      const strike = bundle.unifiedStrikes.find((s) => s.id === strikeId);
      if (!strike) {
        ui.notifications?.warn?.("Combat maneuver could not be resolved.");
        return;
      }

      if (event?.shiftKey) {
        const tactical = evaluateLiveTacticalSituation({ actor: this.actor, strike });
        const gmSetting = game?.settings?.get?.("pf1", "showNpcDcAndAc");
        const gmPrivacyMode = !game?.user?.isGM && gmSetting !== "always";
        await executeStrikeAttackRoll({
          actor: this.actor,
          strike,
          mode: "maneuver",
          attackIndex: 0,
          tactical,
          formState: { flanking: tactical.autoFlanking, targetProne: tactical.targetProneAuto },
          isGM: Boolean(game?.user?.isGM),
          gmPrivacyMode,
        });
        return;
      }

      new AltAttackDialogPF({
        actor: this.actor,
        strikeId: strike.id,
        mode: "maneuver",
        attackIndex: 0,
        activeStances: this.#activeStances,
        gripOverrides: this.#gripOverrides,
        sheet: this,
      }).render({ force: true });
    }

    static async #onSetStrikeGrip(_event, target) {
      const itemId = target.dataset.itemId || target.closest("[data-item-id]")?.dataset.itemId;
      const grip = target.dataset.grip;
      if (!itemId || !grip) return;

      this.#gripOverrides[itemId] = grip;
      const item = this.actor.items?.get?.(itemId);
      if (item) {
        const pf1Held = grip === "offhand" ? "oh" : grip;
        await item.setFlag?.(ALT_SHEET_FLAG_SCOPE, STRIKE_GRIP_FLAG_KEY, grip);
        if (item.type === "weapon" && typeof item.update === "function" && ["1h", "2h", "oh"].includes(pf1Held)) {
          await item.update({ "system.held": pf1Held });
        }
        const gripLabels = { "2h": "Two-Handed", offhand: "Off-Hand", "1h": "One-Handed" };
        const gripLabel = gripLabels[grip] ?? grip;
        ui.notifications?.info?.(`${item.name}: switched grip to ${gripLabel}.`);
      }
      this.render({ parts: ["summary", "combat"] });
    }

    static async #onReloadStrikeAmmo(_event, target) {
      const itemId = target.dataset.itemId || target.closest("[data-item-id]")?.dataset.itemId;
      const item = itemId ? this.actor.items?.get?.(itemId) : null;
      if (!item) return;

      const cap = Number(item.system?.ammo?.capacity ?? 0);
      if (cap > 0 && typeof item.update === "function") {
        await item.update({ "system.ammo.quantity": cap });
        ui.notifications?.info?.(`Reloaded ${item.name} (${cap}/${cap}).`);
      }
      else {
        ui.notifications?.info?.(`${item.name}: checked ammunition.`);
      }
      this.render({ parts: ["summary", "combat"] });
    }

    static async #onToggleStance(_event, target) {
      const toggleId = target.dataset.option || target.dataset.toggleId || target.dataset.stanceId;
      if (!toggleId) return;
      this.#syncStancesFromActor();
      const enabling = !this.#activeStances.has(toggleId);
      if (enabling) this.#activeStances.add(toggleId);
      else this.#activeStances.delete(toggleId);

      if (typeof this.actor.setFlag === "function") {
        await this.actor.setFlag(ALT_SHEET_FLAG_SCOPE, ACTIVE_STANCES_FLAG_KEY, Array.from(this.#activeStances));
      }

      const label = target.textContent?.trim() || toggleId;
      ui.notifications?.info?.(`${label}: ${enabling ? "ON" : "OFF"}`);
      this.render({ parts: ["summary", "combat"] });
    }

    static async #onSelectRollSuboption(_event, target) {
      const option = target.dataset?.option;
      const value = target.value;
      if (!option || !value) return;
      const current = { ...this.actor.getFlag?.(ALT_SHEET_FLAG_SCOPE, "stanceSuboptions") };
      current[option] = value;
      await this.actor.setFlag?.(ALT_SHEET_FLAG_SCOPE, "stanceSuboptions", current);
      this.render({ parts: ["summary", "combat"] });
    }

    static async #onAdvanceBuffClock() {
      const buffs = (this.actor.itemTypes?.buff ?? []).filter((b) => b.system?.active);
      const updates = [];
      const expired = [];
      for (const buff of buffs) {
        const dur = Number(buff.system?.duration?.value ?? 0);
        if (dur > 1) {
          updates.push({ _id: buff.id, "system.duration.value": dur - 1 });
        }
        else if (dur === 1) {
          updates.push({ _id: buff.id, "system.duration.value": 0, "system.active": false });
          expired.push(buff.name);
        }
      }
      if (updates.length > 0) {
        await this.actor.updateEmbeddedDocuments("Item", updates);
        const expiredNote = expired.length > 0 ? ` Expired: ${expired.join(", ")}.` : "";
        ui.notifications?.info?.(`Advanced ${updates.length} active buff${updates.length === 1 ? "" : "s"} by 1 round.${expiredNote}`);
      }
      else {
        ui.notifications?.info?.("No active round-based buffs to advance.");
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
      new AltMetamagicAppPF(this.actor, spell).render({ force: true });
    }

    static #onOpenBuilder() {
      const state = createCharacterBuilderState({
        characterName: String(this.actor.name ?? "Adventurer"),
        level: Number(this.actor.system?.details?.level?.value ?? 1),
      });
      const vm = prepareCharacterBuilderContext(state);
      Hooks.callAll("pf1NextOpenBuilder", this.actor, vm);
      new AltBuilderAppPF(this.actor).render({ force: true });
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
      new AltInspectorAppPF(this.actor).render({ force: true });
    }
  };
