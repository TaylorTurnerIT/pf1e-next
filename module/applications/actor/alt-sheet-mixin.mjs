/**
 * Pathfinder 1e Alt Sheet Mixin for Foundry VTT v14 ApplicationV2 (`BaseCharacterSheetPF`).
 *
 * Original work: foundryvtt-pf1-alt-sheet/module/sheets.mjs & tooltips.mjs (GPL-3.0)
 * Copyright (C) 2021 Nico Weichbrodt, Tryss Farron (Fair Strides), and Zenvy
 *
 * Modified for PF1e-Next on 2026-12-08:
 *  - Ported from AppV1/jQuery/lib-wrapper to Foundry v14 ApplicationV2 (`PARTS`, `actions`)
 *  - Wired the PF1e-Next 5-stage ActorPreparationPipeline, reconciled BonusLedger Modifier
 *    Popover (Summary/Combat/Attributes), Character-Scoped Stance Dock with abortable
 *    suboption listeners, Unified Strikes, AltAttackDialogPF with live auto-flanking +
 *    tri-state manual override, World-Time Buff Clock, Familiar Master-Rank skill rolls,
 *    and interactive Build Inspector, Character Builder, and Metamagic Drawer windows.
 */

import { SYSTEM_ID, SYSTEM_PATH } from "../../const.mjs";
import {
  ALT_SHEET_DEFAULT_THEME,
  ALT_SHEET_FLAG_KEY,
  ALT_SHEET_FLAG_SCOPE,
  blendColors,
  buildAltKnownSkills,
  buildAltSkillRows,
  computeAltNeededConcentration,
  defaultAltSheetConfig,
  normalizeAltSheetConfig,
} from "./alt-helpers.mjs";
import { AltAttackDialogPF } from "./alt-attack-dialog.mjs";
import { AltBuilderAppPF, AltHpAdjustPopoverPF, AltInspectorAppPF, AltMetamagicAppPF } from "./alt-next-apps.mjs";
import { AltNoteEditorPF } from "./alt-note-editor.mjs";
import { evaluateRageDropHazard } from "../../ux-next/apps/turn-start-strip.ts";
import { findMatchingSpellRecallItem } from "../../ux-next/sheets/friction-helpers.ts";
import { getActorLockKey, withActorLock } from "../../ux-next/actor-lock.ts";
import { AltSettingsEditorPF } from "./alt-settings.mjs";
import { executeSpellCast } from "./alt-spell-bridge.mjs";
import { computeBuffDurationBadge } from "../../combat-next/foundry-clock-bridge.mjs";
import {
  ACTIVE_STANCES_FLAG_KEY,
  LOADED_AMMO_FLAG_KEY,
  LOADED_AMMO_META_FLAG_KEY,
  STANCE_SUBOPTIONS_FLAG_KEY,
  STRIKE_GRIP_FLAG_KEY,
  buildDefaultAttackFormState,
  buildPipelineBundleFromActor,
  evaluateLiveTacticalSituation,
  executeStrikeAttackRoll,
  executeStrikeDamageRoll,
  extractAmmoStackMeta,
  findActorCompatibleAmmo,
  getTrackedLoadedAmmo,
  getTrackedLoadedAmmoMeta,
  hasTrackedMagazine,
  mergeDrawnAmmoMetas,
  toggleStanceWithExclusivity,
} from "./alt-tactical-bridge.mjs";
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

const ALT_TPL_BASE = `${SYSTEM_PATH}/templates/actors/alt`;

function shouldSkipStrikeRollDialog(event) {
  const reverse = Boolean(event?.shiftKey);
  const getter = globalThis.pf1?.utils?.internal?.getSkipDialog;
  if (typeof getter === "function") {
    return Boolean(getter("skipRollDialogs", reverse));
  }
  return reverse;
}

function sanitizeWindowKey(actor) {
  return String(actor?.uuid ?? actor?.id ?? "actor").replaceAll(/[^a-zA-Z0-9_-]/g, "_");
}

async function openSingletonWindow(id, factory, { replace = false } = {}) {
  const existing = foundry?.applications?.instances?.get?.(id);
  if (existing) {
    if (replace) {
      await existing.close?.();
    }
    else {
      if (typeof existing.bringToFront === "function") existing.bringToFront();
      else existing.render?.({ force: true });
      return existing;
    }
  }
  const app = factory();
  app.render({ force: true });
  return app;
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
    #stanceSuboptions = {};
    #gripOverrides = {};
    #expandedClassFeatures = new Set();
    #renderAbort = null;
    #rolling = false;
    #reloading = false;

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
        "toggle-roll-option": AltActorSheetBase.#onToggleStance,
        toggleStance: AltActorSheetBase.#onToggleStance,
        advanceBuffClock: AltActorSheetBase.#onAdvanceBuffClock,
        openMetamagic: AltActorSheetBase.#onOpenMetamagic,
        useItem: AltActorSheetBase.#onUseAltItem,
        openBuilder: AltActorSheetBase.#onOpenBuilder,
        openInspector: AltActorSheetBase.#onOpenInspector,
        openHpAdjust: AltActorSheetBase.#onOpenHpAdjust,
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
      const stored = this.actor.getFlag?.(ALT_SHEET_FLAG_SCOPE, ALT_SHEET_FLAG_KEY);
      const raw = stored === undefined ? this.actor.flags?.["pf1-alt-sheet"]?.config : stored;
      return normalizeAltSheetConfig(raw);
    }

    async setAltSheetConfig(patch) {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can change sheet settings.");
        return;
      }
      const merged = foundry.utils.mergeObject(this.getAltSheetConfig(), patch, { inplace: false });
      const normalized = normalizeAltSheetConfig(merged);
      await this.actor.setFlag(ALT_SHEET_FLAG_SCOPE, ALT_SHEET_FLAG_KEY, normalized);
    }

    async resetAltSheetConfig() {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can reset sheet settings.");
        return;
      }
      // Write explicit defaults instead of unsetFlag so legacy flags["pf1-alt-sheet"] never resurrects
      await this.actor.setFlag(ALT_SHEET_FLAG_SCOPE, ALT_SHEET_FLAG_KEY, defaultAltSheetConfig());
    }

    #syncStancesFromActor() {
      const stored = this.actor?.getFlag?.(ALT_SHEET_FLAG_SCOPE, ACTIVE_STANCES_FLAG_KEY);
      if (Array.isArray(stored)) {
        this.#activeStances = new Set(stored.map(String));
      }
      const storedSubs = this.actor?.getFlag?.(ALT_SHEET_FLAG_SCOPE, STANCE_SUBOPTIONS_FLAG_KEY);
      if (storedSubs && typeof storedSubs === "object") {
        this.#stanceSuboptions = { ...storedSubs };
      }
      const storedGrips = this.actor?.getFlag?.(ALT_SHEET_FLAG_SCOPE, STRIKE_GRIP_FLAG_KEY);
      if (storedGrips && typeof storedGrips === "object") {
        this.#gripOverrides = { ...storedGrips };
      }
    }

    #buildBundle() {
      this.#syncStancesFromActor();
      return buildPipelineBundleFromActor(this.actor, this.#activeStances, { ...this.#gripOverrides }, this.#stanceSuboptions);
    }

    /**
     * Evaluate the PF1e-Next 5-stage pipeline and prepare Stance Dock, Unified Strikes,
     * reconciled Modifier Popover, and Buff Clock view models directly inside the Alt Sheet.
     */
    #preparePF1NextContext(context) {
      const actor = this.actor;
      const items = Array.from(actor.items ?? []);
      const activeBuffCount = items.filter((i) => i.type === "buff" && i.system?.active).length;
      const canEdit = Boolean(actor?.isOwner !== false && (context.editable ?? context.play ?? true));
      const noManeuvers = Boolean(actor?.system?.config?.noManeuvers);

      const { rulesetVariant, preparedActor, bonusLedger, ownedStanceItems, strikeItems, unifiedStrikes } = this.#buildBundle();

      const rawStanceDock = buildRollOptionsDockViewModel(preparedActor, ownedStanceItems, rulesetVariant, {
        activeToggles: Object.fromEntries(
          Array.from(this.#activeStances, (opt) => [opt, this.#stanceSuboptions[opt] ?? true]),
        ),
      });
      const stanceDock = {
        ...rawStanceDock,
        hideSituationalMenu: true,
        editable: canEdit,
        readOnly: !canEdit,
      };
      const showStanceDock = Boolean(stanceDock.hasTopBarToggles);

      const rawStrikes = prepareStrikesContext({
        actorState: preparedActor,
        items: strikeItems,
        strikes: unifiedStrikes,
        rollOptions: preparedActor.stage1.rollOptions,
        inspectedStrikeId: this.#inspectedStrikeId,
        editable: canEdit,
      });
      const strikes = {
        ...rawStrikes,
        editable: canEdit,
        noManeuvers,
      };

      let modifierPopover = null;
      if (this.#inspectedStatKey) {
        const targetMap = {
          "ac.normal": { target: "ac", baseValue: 10, label: "Armor Class" },
          "ac.touch": { target: "ac:touch", baseValue: 10, label: "Touch AC" },
          "ac.flatFooted": { target: "ac:flat-footed", baseValue: 10, label: "Flat-Footed AC" },
          "save.fort": { target: "fort", label: "Fortitude" },
          "save.ref": { target: "ref", label: "Reflex" },
          "save.will": { target: "will", label: "Will" },
          init: { target: "init", label: "Initiative" },
          bab: { target: "bab", label: "Base Attack Bonus" },
        };
        const mapping = targetMap[this.#inspectedStatKey] ?? {
          target: this.#inspectedStatKey.replace(/^ability\./, ""),
          label: this.#inspectedStatKey.replace(/^ability\./, "").toUpperCase(),
        };
        modifierPopover = buildModifierBreakdownView(bonusLedger, mapping.target, {
          targetLabel: mapping.label,
          baseValue: mapping.baseValue,
        });
      }

      return {
        rulesetVariant,
        stanceDock,
        showStanceDock,
        strikes,
        activeBuffCount,
        isGM: Boolean(typeof game !== "undefined" && game.user?.isGM),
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
          label: game?.i18n?.localize?.(globalThis.pf1?.config?.abilities?.[k] ?? k.toUpperCase()) ?? k.toUpperCase(),
          labelShort: game?.i18n?.localize?.(shortAbilityKeys[k] ?? k.toUpperCase()) ?? k.toUpperCase(),
          totalLabel: abl?.total ?? abl?.value ?? 10,
        };
      }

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

      const movementModes = ["land", "climb", "swim", "burrow", "fly"];
      const altMovementModes = movementModes.map((key) => ({
        key,
        labelKey: `PF1.Movement.Mode.${key}`,
        total: sys.movement?.[key]?.total ?? 0,
        base: sys.movement?.[key]?.base ?? 0,
      }));

      const maxDexRaw = sys.attributes?.maxDexBonus;
      const altMaxDexLabel = maxDexRaw !== null && maxDexRaw !== undefined ? String(maxDexRaw) : "∞";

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

      if (Array.isArray(context.buffs)) {
        const worldTimeSeconds = Number(typeof game === "undefined" ? 0 : game.time?.worldTime ?? 0);
        const currentRound = typeof game !== "undefined" && game.combat?.started ? game.combat.round : null;
        for (const section of context.buffs) {
          if (!Array.isArray(section?.items)) continue;
          for (const itemRow of section.items) {
            const doc = itemRow?.document ?? this.actor?.items?.get?.(itemRow?.id) ?? itemRow;
            itemRow.pf1NextDurationBadge = computeBuffDurationBadge(doc, worldTimeSeconds, currentRound);
          }
        }
      }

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
          altFeaturesExpanded: this.#expandedClassFeatures.has(clazz.id),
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
      this.#renderAbort?.abort();
      this.#renderAbort = new AbortController();
      const { signal } = this.#renderAbort;

      const root = this.element;
      if (!root) return;

      // Single delegated change handler for stance suboption <select>s (never triggered on click!)
      root.addEventListener("change", (ev) => {
        const selectEl = ev.target?.closest?.("select[data-stance-suboption]");
        if (selectEl) {
          ev.stopPropagation();
          void AltActorSheetBase.#onSelectRollSuboption.call(this, ev, selectEl);
        }
      }, { signal });

      // Sync roving tabindex across every tablist on render (`0` for active tab, `-1` for inactive siblings)
      if (typeof root.querySelectorAll === "function") {
        const tabsByGroup = new Map();
        for (const el of root.querySelectorAll('[role="tab"][data-tab]')) {
          const grp = el.dataset?.group || "__default";
          if (!tabsByGroup.has(grp)) tabsByGroup.set(grp, []);
          tabsByGroup.get(grp).push(el);
        }
        for (const groupTabs of tabsByGroup.values()) {
          const activeTab = groupTabs.find((t) => t.getAttribute?.("aria-selected") === "true") ?? groupTabs[0];
          for (const t of groupTabs) {
            t.setAttribute?.("tabindex", t === activeTab ? "0" : "-1");
          }
        }
      }

      // Keyboard navigation for role="tab" (ArrowLeft/ArrowRight/Home/End + roving focus) and Enter/Space activation
      root.addEventListener("keydown", (ev) => {
        const tabEl = ev.target?.closest?.('[role="tab"][data-tab]');
        if (tabEl && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) {
          const group = tabEl.dataset?.group;
          const allTabs = Array.from(root.querySelectorAll?.('[role="tab"][data-tab]') ?? [])
            .filter((el) => (!group || !el.dataset?.group || el.dataset.group === group));
          if (allTabs.length > 1) {
            const idx = allTabs.indexOf(tabEl);
            if (idx !== -1) {
              let nextIdx = idx;
              switch (ev.key) {
                case "ArrowRight":
                  nextIdx = (idx + 1) % allTabs.length;
                  break;
                case "ArrowLeft":
                  nextIdx = (idx - 1 + allTabs.length) % allTabs.length;
                  break;
                case "Home":
                  nextIdx = 0;
                  break;
                case "End":
                  nextIdx = allTabs.length - 1;
                  break;
              }
              const nextTab = allTabs[nextIdx];
              ev.preventDefault();
              for (const t of allTabs) {
                t.setAttribute?.("tabindex", t === nextTab ? "0" : "-1");
              }
              nextTab.focus?.();
              if (nextTab.dataset?.tab && typeof this.changeTab === "function") {
                this.changeTab(nextTab.dataset.tab, nextTab.dataset.group);
              }
              else {
                nextTab.click?.();
              }
              return;
            }
          }
        }

        if (ev.key !== "Enter" && ev.key !== " ") return;
        const btnEl = ev.target?.closest?.('[role="button"][data-action]')
          ?? ev.target?.closest?.('[role="tab"][data-action]');
        if (!btnEl || btnEl.getAttribute?.("aria-disabled") === "true") return;
        ev.preventDefault();
        const action = btnEl.dataset?.action;
        const mixinHandler = action ? AltActorSheetBase.DEFAULT_OPTIONS?.actions?.[action] : null;
        if (typeof mixinHandler === "function") {
          void mixinHandler.call(this, ev, btnEl);
        }
        else {
          btnEl.click();
        }
      }, { signal });
    }

    _onClose(options) {
      this.#renderAbort?.abort();
      this.#renderAbort = null;
      return super._onClose?.(options);
    }

    changeTab(tab, group, options) {
      const res = super.changeTab?.(tab, group, options);
      const root = this.element;
      if (root && typeof root.querySelectorAll === "function") {
        for (const el of root.querySelectorAll('[role="tab"][data-tab]')) {
          if (group && el.dataset?.group && el.dataset.group !== group) continue;
          const isSelected = el.dataset?.tab === tab;
          el.setAttribute?.("aria-selected", isSelected ? "true" : "false");
          el.setAttribute?.("tabindex", isSelected ? "0" : "-1");
        }
      }
      return res;
    }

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

    /* --- Action Handlers (Native AppV2, Permission-Guarded, Zero Silent Failures) --- */

    static async #onOpenAltSettings() {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can edit sheet settings.");
        return;
      }
      const id = `pf1alt-settings-editor-${sanitizeWindowKey(this.actor)}`;
      await openSingletonWindow(id, () => new AltSettingsEditorPF(this, { id }));
    }

    static async #onOpenAltNoteEditor(_event, target) {
      const fieldPath = target.dataset.for;
      const title = target.dataset.title || "Notes";
      const fieldSlug = String(fieldPath ?? "notes").replaceAll(/[^a-z0-9]+/gi, "-");
      const id = `pf1alt-note-editor-${sanitizeWindowKey(this.actor)}-${fieldSlug}`;
      await openSingletonWindow(id, () => new AltNoteEditorPF(this.actor, { id, fieldPath, window: { title } }));
    }

    static async #onEditImage(_event, target) {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can change this portrait.");
        return;
      }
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
      if (this.actor?.isOwner !== false) {
        await this.actor.setFlag?.(ALT_SHEET_FLAG_SCOPE, "conditionsExposed", this.#conditionsExposed);
      }
      this.render({ parts: ["buffs"] });
    }

    static async #onToggleAltConfig(event, target) {
      event?.stopPropagation?.();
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
      if (this.#expandedClassFeatures.has(itemId)) this.#expandedClassFeatures.delete(itemId);
      else this.#expandedClassFeatures.add(itemId);
      const isExpanded = this.#expandedClassFeatures.has(itemId);
      const panel = this.element?.querySelector(`[data-class-features="${itemId}"]`);
      panel?.classList.toggle("hidden", !isExpanded);
      target.setAttribute?.("aria-expanded", String(isExpanded));
      const icon = target.querySelector?.("i");
      if (icon?.classList) {
        icon.classList.toggle("fa-angles-up", isExpanded);
        icon.classList.toggle("fa-angles-down", !isExpanded);
      }
    }

    static async #onSortSectionItems(_event, target) {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can sort items.");
        return;
      }
      const listEl = target.closest(".item-list[data-type]");
      if (!listEl) return;
      const itemType = listEl.dataset.type;
      const itemSubType = listEl.dataset.subtype;
      const itemLevel = listEl.dataset.level;
      const profileId = listEl.closest("[data-profile-id]")?.dataset.profileId;

      // Scope sort strictly to the clicked section (exact subtype, spell level, and live v12 `profile` / legacy `spellbook`!)
      const items = (this.actor.itemTypes?.[itemType] ?? []).filter((item) => {
        if (itemType === "spell") {
          if (itemLevel !== undefined && String(item.system?.level ?? "") !== String(itemLevel)) return false;
          const spellProfile = item.system?.profile ?? item.system?.spellbook;
          if (profileId && spellProfile && String(spellProfile) !== String(profileId)) return false;
          return true;
        }
        return itemType !== "weapon" && itemSubType ? item.system?.subType === itemSubType : true;
      });

      if (items.length < 2) {
        ui.notifications?.info?.("Section already sorted.");
        return;
      }

      const density = globalThis.CONST?.SORT_INTEGER_DENSITY ?? 100_000;
      const updates = [...items]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((item, idx) => ({ _id: item.id, sort: (idx + 1) * density }));
      await this.actor.updateEmbeddedDocuments("Item", updates);
      ui.notifications?.info?.(`Sorted ${updates.length} items alphabetically.`);
    }

    static async #onRollMasterSkill(event, target) {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can roll skills for this actor.");
        return;
      }
      const skillId = target.dataset.skill;
      if (!skillId || typeof this.actor.rollSkill !== "function") return;

      // Compute exact Familiar master-rank delta so roll matches displayed `masterMod`!
      const rollData = this.actor.getRollData?.() ?? {};
      const linkedSkills = rollData?._linked?.skills ?? null;
      const rawSets = this.actor.getSkillTree?.({ sort: true, sets: true }) ?? {};
      const altConfig = this.getAltSheetConfig();
      let masterDelta = 0;
      for (const setVal of Object.values(rawSets)) {
        const entries = Array.isArray(setVal) ? setVal : (Array.isArray(setVal?.skills) ? setVal.skills : []);
        const rows = buildAltSkillRows(entries, altConfig, linkedSkills);
        const match = rows.find((r) => r.fullIdentifier === skillId);
        if (match?.hasMasterRank) {
          masterDelta = match.masterMod - match.mod;
          break;
        }
      }

      const rollOptions = { event };
      if (masterDelta !== 0) {
        rollOptions.bonus = `${masterDelta >= 0 ? "+" : ""}${masterDelta}[Master's Ranks]`;
      }
      await this.actor.rollSkill(skillId, rollOptions);
    }

    static #onInspectStat(_event, target) {
      const key = target.dataset.statKey || null;
      this.#inspectedStatKey = this.#inspectedStatKey === key ? null : key;
      this.render({ parts: ["summary", "combat", "attributes"] });
    }

    static #onCloseModifierPopover() {
      this.#inspectedStatKey = null;
      this.render({ parts: ["summary", "combat", "attributes"] });
    }

    static #onInspectStrike(_event, target) {
      const strikeId = target.dataset.strikeId || target.closest("[data-strike-id]")?.dataset.strikeId;
      this.#inspectedStrikeId = toggleInspectedStrike(this.#inspectedStrikeId, strikeId);
      this.render({ parts: ["summary", "combat"] });
    }

    static async #onRollStrikeAttack(event, target) {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can roll attacks for this actor.");
        return;
      }
      const strikeId = target.dataset.strikeId || target.closest("[data-strike-id]")?.dataset.strikeId;
      if (!strikeId) return;
      const attackIndex = Math.max(0, Number.parseInt(target.dataset.attackIndex ?? "0", 10) || 0);

      const bundle = this.#buildBundle();
      const strike = bundle.unifiedStrikes.find((s) => s.id === strikeId);
      if (!strike) {
        ui.notifications?.warn?.("That weapon or strike is no longer available. Refresh the sheet.");
        return;
      }

      if (shouldSkipStrikeRollDialog(event)) {
        if (this.#rolling) return;
        this.#rolling = true;
        if (target && "disabled" in target) target.disabled = true;
        target?.classList?.toggle?.("is-busy", true);
        try {
          const tactical = evaluateLiveTacticalSituation({
            actor: this.actor,
            strike,
            activeStances: this.#activeStances,
          });
          const gmSetting = game?.settings?.get?.(SYSTEM_ID, "showNpcDcAndAc");
          const gmPrivacyMode = gmSetting !== "always";
          const formState = buildDefaultAttackFormState(tactical, strike, this.actor, this.#activeStances);
          await executeStrikeAttackRoll({
            actor: this.actor,
            strike,
            mode: "single",
            attackIndex,
            tactical,
            formState,
            activeStances: this.#activeStances,
            isGM: Boolean(game?.user?.isGM),
            gmPrivacyMode,
          });
        }
        catch (err) {
          console.error("pf1-next | Shift+Click strike roll failed:", err);
          ui.notifications?.warn?.(`Attack roll failed: ${err?.message ?? "unexpected error"}`);
        }
        finally {
          this.#rolling = false;
          if (target && "disabled" in target) target.disabled = false;
          target?.classList?.toggle?.("is-busy", false);
        }
        return;
      }

      const dialogId = `pf1alt-attack-dialog-${sanitizeWindowKey(this.actor)}`;
      await openSingletonWindow(
        dialogId,
        () => new AltAttackDialogPF({
          actor: this.actor,
          strikeId: strike.id,
          mode: "single",
          attackIndex,
          activeStances: this.#activeStances,
          gripOverrides: { ...this.#gripOverrides },
          sheet: this,
        }, { id: dialogId }),
        { replace: true },
      );
    }

    static async #onRollStrikeFull(event, target) {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can roll attacks for this actor.");
        return;
      }
      const strikeId = target.dataset.strikeId || target.closest("[data-strike-id]")?.dataset.strikeId;
      if (!strikeId) return;

      const bundle = this.#buildBundle();
      const strike = bundle.unifiedStrikes.find((s) => s.id === strikeId);
      if (!strike) {
        ui.notifications?.warn?.("That weapon or strike is no longer available. Refresh the sheet.");
        return;
      }

      if (shouldSkipStrikeRollDialog(event)) {
        if (this.#rolling) return;
        this.#rolling = true;
        if (target && "disabled" in target) target.disabled = true;
        target?.classList?.toggle?.("is-busy", true);
        try {
          const tactical = evaluateLiveTacticalSituation({
            actor: this.actor,
            strike,
            activeStances: this.#activeStances,
          });
          const gmSetting = game?.settings?.get?.(SYSTEM_ID, "showNpcDcAndAc");
          const gmPrivacyMode = gmSetting !== "always";
          const formState = buildDefaultAttackFormState(tactical, strike, this.actor, this.#activeStances);
          await executeStrikeAttackRoll({
            actor: this.actor,
            strike,
            mode: "full",
            attackIndex: 0,
            tactical,
            formState,
            activeStances: this.#activeStances,
            isGM: Boolean(game?.user?.isGM),
            gmPrivacyMode,
          });
        }
        catch (err) {
          console.error("pf1-next | Shift+Click full attack failed:", err);
          ui.notifications?.warn?.(`Full attack failed: ${err?.message ?? "unexpected error"}`);
        }
        finally {
          this.#rolling = false;
          if (target && "disabled" in target) target.disabled = false;
          target?.classList?.toggle?.("is-busy", false);
        }
        return;
      }

      const dialogId = `pf1alt-attack-dialog-${sanitizeWindowKey(this.actor)}`;
      await openSingletonWindow(
        dialogId,
        () => new AltAttackDialogPF({
          actor: this.actor,
          strikeId: strike.id,
          mode: "full",
          attackIndex: 0,
          activeStances: this.#activeStances,
          gripOverrides: { ...this.#gripOverrides },
          sheet: this,
        }, { id: dialogId }),
        { replace: true },
      );
    }

    static async #onRollStrikeDamage(_event, target) {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can roll damage for this actor.");
        return;
      }
      const strikeId = target.dataset.strikeId || target.closest("[data-strike-id]")?.dataset.strikeId;
      if (!strikeId) return;

      const bundle = this.#buildBundle();
      const strike = bundle.unifiedStrikes.find((s) => s.id === strikeId);
      if (!strike) {
        ui.notifications?.warn?.("That weapon or strike is no longer available. Refresh the sheet.");
        return;
      }

      if (this.#rolling) return;
      this.#rolling = true;
      if (target && "disabled" in target) target.disabled = true;
      target?.classList?.toggle?.("is-busy", true);
      try {
        const tactical = evaluateLiveTacticalSituation({
          actor: this.actor,
          strike,
          activeStances: this.#activeStances,
        });
        await executeStrikeDamageRoll({ actor: this.actor, strike, tactical });
      }
      catch (err) {
        console.error("pf1-next | Strike damage roll failed:", err);
        ui.notifications?.warn?.(`Damage roll failed: ${err?.message ?? "unexpected error"}`);
      }
      finally {
        this.#rolling = false;
        if (target && "disabled" in target) target.disabled = false;
        target?.classList?.toggle?.("is-busy", false);
      }
    }

    static async #onRollManeuver(event, target) {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can roll combat maneuvers for this actor.");
        return;
      }
      if (this.actor?.system?.config?.noManeuvers) {
        ui.notifications?.warn?.("Combat maneuvers are disabled in this sheet's settings.");
        return;
      }
      const strikeId = target.dataset.strikeId;
      if (!strikeId) return;

      const bundle = this.#buildBundle();
      const strike = bundle.unifiedStrikes.find((s) => s.id === strikeId);
      if (!strike) {
        ui.notifications?.warn?.("Combat maneuver is no longer available.");
        return;
      }

      if (shouldSkipStrikeRollDialog(event)) {
        if (this.#rolling) return;
        this.#rolling = true;
        if (target && "disabled" in target) target.disabled = true;
        target?.classList?.toggle?.("is-busy", true);
        try {
          const tactical = evaluateLiveTacticalSituation({
            actor: this.actor,
            strike,
            activeStances: this.#activeStances,
          });
          const gmSetting = game?.settings?.get?.(SYSTEM_ID, "showNpcDcAndAc");
          const gmPrivacyMode = gmSetting !== "always";
          const formState = buildDefaultAttackFormState(tactical, strike, this.actor, this.#activeStances);
          await executeStrikeAttackRoll({
            actor: this.actor,
            strike,
            mode: "maneuver",
            attackIndex: 0,
            tactical,
            formState,
            activeStances: this.#activeStances,
            isGM: Boolean(game?.user?.isGM),
            gmPrivacyMode,
          });
        }
        catch (err) {
          console.error("pf1-next | Shift+Click combat maneuver failed:", err);
          ui.notifications?.warn?.(`Combat maneuver failed: ${err?.message ?? "unexpected error"}`);
        }
        finally {
          this.#rolling = false;
          if (target && "disabled" in target) target.disabled = false;
          target?.classList?.toggle?.("is-busy", false);
        }
        return;
      }

      const dialogId = `pf1alt-attack-dialog-${sanitizeWindowKey(this.actor)}`;
      await openSingletonWindow(
        dialogId,
        () => new AltAttackDialogPF({
          actor: this.actor,
          strikeId: strike.id,
          mode: "maneuver",
          attackIndex: 0,
          activeStances: this.#activeStances,
          gripOverrides: { ...this.#gripOverrides },
          sheet: this,
        }, { id: dialogId }),
        { replace: true },
      );
    }

    static async #onSetStrikeGrip(_event, target) {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can switch weapon grip.");
        return;
      }
      const itemId = target.dataset.itemId || target.closest("[data-item-id]")?.dataset.itemId;
      const grip = target.dataset.grip;
      if (!itemId || !grip) return;

      const gripLabels = { "2h": "Two-Handed", offhand: "Off-Hand", "1h": "One-Handed", thrown: "Thrown" };
      if (!Object.prototype.hasOwnProperty.call(gripLabels, grip)) {
        ui.notifications?.warn?.(`Unsupported weapon grip "${grip}".`);
        return;
      }
      const gripLabel = gripLabels[grip];
      this.#syncStancesFromActor();

      try {
        if (itemId === "unarmed-strike") {
          const nextOverrides = { ...this.#gripOverrides };
          if (grip === "1h") delete nextOverrides["unarmed-strike"];
          else nextOverrides["unarmed-strike"] = grip;
          if (typeof this.actor.setFlag === "function") {
            await this.actor.setFlag(ALT_SHEET_FLAG_SCOPE, STRIKE_GRIP_FLAG_KEY, nextOverrides);
          }
          this.#gripOverrides = nextOverrides;
          ui.notifications?.info?.(`Unarmed Strike: switched grip to ${gripLabel}.`);
          this.render({ parts: ["summary", "combat"] });
          return;
        }

        const item = this.actor.items?.get?.(itemId);
        if (!item) {
          ui.notifications?.warn?.("Weapon item could not be found.");
          return;
        }

        const pf1Held = grip === "offhand" ? "oh" : grip;
        if (item.type === "weapon" && typeof item.update === "function" && ["1h", "2h", "oh"].includes(pf1Held)) {
          const hadOverride = Object.prototype.hasOwnProperty.call(this.#gripOverrides, itemId);
          const prevOverrides = hadOverride ? { ...this.#gripOverrides } : null;
          if (hadOverride) {
            const nextOverrides = { ...this.#gripOverrides };
            delete nextOverrides[itemId];
            if (typeof this.actor.setFlag === "function") {
              await this.actor.setFlag(ALT_SHEET_FLAG_SCOPE, STRIKE_GRIP_FLAG_KEY, nextOverrides);
            }
            this.#gripOverrides = nextOverrides;
          }
          try {
            await item.update({ "system.held": pf1Held });
          }
          catch (updateErr) {
            if (hadOverride && prevOverrides) {
              try {
                if (typeof this.actor.setFlag === "function") {
                  await this.actor.setFlag(ALT_SHEET_FLAG_SCOPE, STRIKE_GRIP_FLAG_KEY, prevOverrides);
                }
                this.#gripOverrides = prevOverrides;
              }
              catch {
                // Best-effort flag rollback
              }
            }
            throw updateErr;
          }
          ui.notifications?.info?.(`${item.name}: switched grip to ${gripLabel}.`);
          this.render({ parts: ["summary", "combat"] });
          return;
        }

        if (grip === "thrown" || item.type === "attack") {
          const nextOverrides = { ...this.#gripOverrides, [itemId]: grip };
          if (typeof this.actor.setFlag === "function") {
            await this.actor.setFlag(ALT_SHEET_FLAG_SCOPE, STRIKE_GRIP_FLAG_KEY, nextOverrides);
          }
          this.#gripOverrides = nextOverrides;
          ui.notifications?.info?.(`${item.name}: switched grip to ${gripLabel}.`);
          this.render({ parts: ["summary", "combat"] });
          return;
        }

        ui.notifications?.warn?.(`${item.name}: switching grip to ${gripLabel} is not supported for this item.`);
      }
      catch (err) {
        console.error("pf1-next | Failed to switch weapon grip:", err);
        ui.notifications?.warn?.(`Could not switch grip to ${gripLabel}: ${err?.message ?? "unexpected error"}`);
      }
    }

    static async #onReloadStrikeAmmo(_event, target) {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can reload ammunition.");
        return;
      }
      if (this.#reloading) return;
      const itemId = target.dataset.itemId || target.closest("[data-item-id]")?.dataset.itemId;
      const item = itemId ? this.actor.items?.get?.(itemId) : null;
      if (!item) {
        ui.notifications?.warn?.("Weapon could not be found to reload.");
        return;
      }

      this.#reloading = true;
      if (target && "disabled" in target) target.disabled = true;
      target?.classList?.toggle?.("is-busy", true);
      try {
        // Check explicitly zeroed tracked magazines first so the zero-capacity notice is reachable.
        const rawCap = item.system?.ammo?.capacity;
        const hasExplicitMagField = item.flags?.["pf1-next"]?.[LOADED_AMMO_FLAG_KEY] !== undefined
          || item.getFlag?.("pf1-next", LOADED_AMMO_FLAG_KEY) !== undefined
          || typeof item.system?.ammo?.quantity === "number";
        if (typeof rawCap === "number" && rawCap <= 0 && hasExplicitMagField) {
          ui.notifications?.info?.(`${item.name}: weapon has no reloadable magazine capacity.`);
          return;
        }

        // Check already-loaded tracked magazines BEFORE checking empty inventory stock so a full chamber
        // with 0 spare ammo reports "already loaded (X/cap)" rather than "no compatible ammunition"!
        if (hasTrackedMagazine(item)) {
          const cap = Number(item.system?.ammo?.capacity ?? 0);
          const cur = getTrackedLoadedAmmo(item);
          if (cap > 0 && cur >= cap) {
            ui.notifications?.info?.(`${item.name}: already loaded (${cur}/${cap}).`);
            return;
          }
        }

        const { stacks: matchingAmmo, totalStock, hasAbundant } = findActorCompatibleAmmo(this.actor, item);

        if (totalStock <= 0 && !hasAbundant) {
          ui.notifications?.warn?.(`${item.name}: no compatible ammunition remaining in inventory.`);
          return;
        }

        // Only reload tracked magazines (`flags["pf1-next"].loadedAmmo` or legacy numeric `system.ammo.quantity`).
        // Live PF1 capacity weapons without a tracked magazine consume directly from inventory stacks so bolts are never destroyed!
        if (hasTrackedMagazine(item)) {
          const cap = Number(item.system?.ammo?.capacity ?? 0);
          const cur = getTrackedLoadedAmmo(item);
          if (cap > 0 && cur < cap) {
            const needed = cap - cur;
            const draw = hasAbundant ? needed : Math.min(needed, totalStock);
            const existingMeta = getTrackedLoadedAmmoMeta(item);
            const drawnMetas = [];
            if (cur > 0) {
              drawnMetas.push(existingMeta ?? { material: null, traits: [], enh: 0, isActualAdamantine: false });
            }
            const updates = [];
            if (hasAbundant) {
              const abundantStack = matchingAmmo.find((s) => Boolean(s.system?.abundant)) ?? matchingAmmo[0] ?? null;
              if (abundantStack) drawnMetas.push(extractAmmoStackMeta(abundantStack));
            }
            else {
              let remainingDraw = draw;
              for (const stack of matchingAmmo) {
                if (remainingDraw <= 0) break;
                if (stack.system?.abundant) continue;
                const qty = Number(stack.system?.quantity ?? 0);
                const take = Math.min(qty, remainingDraw);
                if (take > 0) {
                  updates.push({ _id: stack.id, "system.quantity": qty - take });
                  drawnMetas.push(extractAmmoStackMeta(stack));
                  remainingDraw -= take;
                }
              }
            }
            const loadedMeta = mergeDrawnAmmoMetas(drawnMetas);
            const nextLoaded = cur + draw;
            const buildChamberPatch = (qtyVal, metaVal) => {
              const p = {};
              if (typeof item.system?.ammo?.quantity === "number") {
                p["system.ammo.quantity"] = qtyVal;
              }
              p[`flags.pf1-next.${LOADED_AMMO_FLAG_KEY}`] = qtyVal;
              p[`flags.pf1-next.${LOADED_AMMO_META_FLAG_KEY}`] = metaVal;
              return p;
            };
            const applyChamberState = async (qtyVal, metaVal) => {
              if (typeof item.update === "function") {
                await item.update(buildChamberPatch(qtyVal, metaVal));
              }
              else if (typeof item.setFlag === "function") {
                await item.setFlag("pf1-next", LOADED_AMMO_FLAG_KEY, qtyVal);
                await item.setFlag("pf1-next", LOADED_AMMO_META_FLAG_KEY, metaVal);
              }
            };

            // Write chamber state FIRST so an item.update failure never orphans debited inventory ammo;
            // roll back chamber state cleanly if inventory debit rejects.
            await applyChamberState(nextLoaded, loadedMeta);
            if (updates.length > 0) {
              try {
                await this.actor.updateEmbeddedDocuments("Item", updates);
              }
              catch (err) {
                try {
                  await applyChamberState(cur, existingMeta);
                }
                catch {
                  // Rollback best-effort
                }
                throw err;
              }
            }
            const leftNote = hasAbundant ? "abundant supply" : `${totalStock - draw} left in inventory`;
            ui.notifications?.info?.(`Reloaded ${item.name} (+${draw}, now ${nextLoaded}/${cap}; ${leftNote}).`);
            return;
          }
          return;
        }

        if (hasAbundant) {
          ui.notifications?.info?.(`${item.name}: abundant ammunition active (unlimited shots).`);
        }
        else {
          ui.notifications?.info?.(`${item.name}: ${totalStock} compatible ammunition in inventory (consumed directly on attack).`);
        }
      }
      catch (err) {
        console.error("pf1-next | Ammo reload failed:", err);
        ui.notifications?.warn?.(`Could not reload ${item.name}: ${err?.message ?? "unexpected error"}`);
      }
      finally {
        this.#reloading = false;
        if (target && "disabled" in target) target.disabled = false;
        target?.classList?.toggle?.("is-busy", false);
      }
    }

    static async #onToggleStance(_event, target) {
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can toggle combat stances.");
        return;
      }
      const toggleId = target.dataset.option || target.dataset.toggleId || target.dataset.stanceId;
      if (!toggleId) return;
      this.#syncStancesFromActor();
      const { nextStances, enabling, disabledConflicts } = toggleStanceWithExclusivity(this.#activeStances, toggleId);
      const label = target.textContent?.trim() || toggleId;

      // Core Barbarian Rage-Drop Guard (Phase A3): warn before ending Rage when HP would drop to <= 0
      if (!enabling && toggleId === "self:mode:rage") {
        const classes = Array.from(this.actor?.itemTypes?.class ?? []);
        let barbLvl = 0;
        let totalClassLevels = 0;
        let isUnchained = false;
        for (const cls of classes) {
          const lvl = Number(cls?.system?.level ?? 0) || 0;
          totalClassLevels += lvl;
          const nm = String(cls?.name ?? "").toLowerCase();
          if (nm.includes("barbarian")) {
            barbLvl += lvl;
            if (nm.includes("unchained")) isUnchained = true;
          }
        }
        const totalHd = Number(this.actor?.system?.attributes?.hd?.total ?? totalClassLevels) || totalClassLevels;
        const curHp = Number(this.actor?.system?.attributes?.hp?.value ?? 1);
        const hazard = evaluateRageDropHazard({
          currentHp: curHp,
          barbarianLevel: barbLvl,
          totalHitDice: totalHd,
          isUnchainedBarbarian: isUnchained,
        });
        if (hazard.hazardous && hazard.warningText) {
          const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
          if (typeof DialogV2?.confirm === "function") {
            const confirmed = await DialogV2.confirm({
              window: { title: "Core Rage Drop Warning" },
              content: `<p>${hazard.warningText}</p>`,
              yes: { label: "End Rage" },
              no: { label: "Keep Raging" },
            });
            if (!confirmed) return;
          }
        }
      }
      try {
        if (typeof this.actor.setFlag === "function") {
          await this.actor.setFlag(ALT_SHEET_FLAG_SCOPE, ACTIVE_STANCES_FLAG_KEY, Array.from(nextStances));
          this.#activeStances = nextStances;
        }
        else {
          this.#activeStances = nextStances;
          this.render({ parts: ["summary", "combat"] });
        }
        const conflictNote = disabledConflicts.length > 0 ? " (disabled conflicting stance)" : "";
        ui.notifications?.info?.(`${label}: ${enabling ? "ON" : "OFF"}${conflictNote}`);
      }
      catch (err) {
        console.error("pf1-next | Failed to persist combat stance:", err);
        ui.notifications?.warn?.(`Could not toggle ${label}: ${err?.message ?? "unexpected error"}`);
      }
    }

    static async #onSelectRollSuboption(_event, target) {
      const option = target.dataset?.stanceSuboption || target.dataset?.option;
      const fallbackOptionValue = () => {
        const opts = Array.from(target?.options ?? []);
        const def = opts.find((o) => o?.defaultSelected);
        return String(def?.value ?? opts[0]?.value ?? "");
      };
      if (this.actor?.isOwner === false) {
        ui.notifications?.warn?.("Only the GM or owner can change combat stance options.");
        this.#syncStancesFromActor();
        if (option && target && "value" in target) {
          target.value = String(this.#stanceSuboptions[option] ?? "") || fallbackOptionValue();
        }
        return;
      }
      const value = target.value;
      if (!option || !value) return;
      this.#syncStancesFromActor();
      const prevSuboptions = { ...this.#stanceSuboptions };
      const prevValue = String(prevSuboptions[option] ?? "");
      const nextSuboptions = { ...prevSuboptions, [option]: value };
      try {
        if (typeof this.actor.setFlag === "function") {
          await this.actor.setFlag(ALT_SHEET_FLAG_SCOPE, STANCE_SUBOPTIONS_FLAG_KEY, nextSuboptions);
          this.#stanceSuboptions = nextSuboptions;
        }
        else {
          this.#stanceSuboptions = nextSuboptions;
          this.render({ parts: ["summary", "combat"] });
        }
      }
      catch (err) {
        console.error("pf1-next | Failed to persist combat stance option:", err);
        this.#stanceSuboptions = prevSuboptions;
        if (target && "value" in target) {
          target.value = prevValue || fallbackOptionValue();
        }
        ui.notifications?.warn?.(`Could not update combat stance option: ${err?.message ?? "unexpected error"}`);
      }
    }

    static async #onAdvanceBuffClock() {
      const isGM = Boolean(typeof game !== "undefined" && game.user?.isGM);
      if (!isGM) {
        ui.notifications?.warn?.("Only the GM can advance round time for buff durations.");
        return;
      }

      const roundTime = Number(typeof CONFIG === "undefined" ? 6 : CONFIG.time?.roundTime) || 6;
      if (typeof game !== "undefined" && typeof game.time?.advance === "function") {
        await game.time.advance(roundTime);
        const inActiveCombat = Boolean(
          game.combat?.started
          && Array.from(game.combat.combatants ?? []).some(
            (c) => c?.actorId === this.actor?.id || c?.actor?.id === this.actor?.id,
          ),
        );
        if (inActiveCombat) {
          ui.notifications?.info?.(
            `Advanced world time by 1 round (${roundTime}s). While in active combat, combatant buff expirations advance on combat turns.`,
          );
        }
        else {
          ui.notifications?.info?.(`Advanced world time by 1 round (${roundTime}s). Active buff expirations updated.`);
        }
        return;
      }

      // Headless fallback: inspect ONLY explicit round-unit buffs without mutating formula definitions
      const activeBuffs = (this.actor.itemTypes?.buff ?? []).filter((b) => b.system?.active);
      const roundBuffs = activeBuffs.filter((b) => b.system?.duration?.units === "round");
      const otherCount = activeBuffs.length - roundBuffs.length;
      if (roundBuffs.length === 0) {
        ui.notifications?.info?.(
          otherCount > 0
            ? `No round-based buffs active (${otherCount} longer/permanent buff(s) unchanged).`
            : "No active buffs to advance.",
        );
      }
      else {
        ui.notifications?.info?.(`Checked ${roundBuffs.length} round-based buff(s).`);
      }
    }

    static async #onUseAltItem(event, target) {
      const itemId = target?.dataset?.itemId || target?.closest?.("[data-item-id]")?.dataset?.itemId;
      const item = itemId ? this.actor?.items?.get?.(itemId) : null;
      if (item?.type === "spell" && !event?.altKey) {
        if (this.actor?.isOwner === false) {
          ui.notifications?.warn?.("Only the GM or owner can cast spells for this actor.");
          return;
        }
        if (this.#rolling) return;
        // Spent spell: resolve live spellcasting profile (item-backed OR legacy spellbook), distinguish prepared (Pearl of Power)
        // vs spontaneous (Runestone of Power), require max > 0, and re-read + compensate cleanly under actor lock!
        const resolveRecallSlotInfo = (targetActor, targetSpell) => {
          const lvl = Math.max(0, Math.min(9, Math.floor(Number(targetSpell?.system?.level ?? 0) || 0)));
          const bookId = String(targetSpell?.system?.profile || targetSpell?.system?.spellbook || "primary");
          const books = targetActor?.system?.attributes?.spells?.spellbooks ?? {};
          const resolvedBookKey = Object.prototype.hasOwnProperty.call(books, bookId)
            ? bookId
            : (Object.prototype.hasOwnProperty.call(books, "primary") ? "primary" : bookId);
          const legacyBook = books[resolvedBookKey] ?? null;
          // Reuse canonical `spell.system.getProfile()` first (matches `system.identifier` in Foundry v14 PF1),
          // then fall back to matching `system.identifier`, `id`, `tag`, `bookId`, or `name`.
          const profileItem = (typeof targetSpell?.system?.getProfile === "function"
            ? targetSpell.system.getProfile()
            : null)
          ?? Array.from(targetActor?.items ?? []).find((i) => {
            if (i?.type !== "spellcasting" && i?.type !== "spellbook") return false;
            const identifier = String(i.system?.identifier ?? "");
            const pid = String(i.id ?? i.system?.tag ?? i.system?.bookId ?? "");
            return (
              (identifier.length > 0 && identifier === bookId)
              || pid === bookId
              || String(i.name ?? "").toLowerCase() === bookId.toLowerCase()
            );
          })
          ?? null;
          const isSpontaneous = Boolean(
            profileItem?.system?.spontaneous
            ?? legacyBook?.spontaneous
            ?? (String(profileItem?.system?.type ?? profileItem?.system?.spellPreparationMode ?? legacyBook?.spellPreparationMode ?? "").toLowerCase() === "spontaneous"),
          );
          if (!isSpontaneous) {
            return {
              spellLvl: lvl,
              isSpontaneous: false,
              prepMode: "prepared",
              sourceType: "spell",
              doc: targetSpell,
              path: "system.preparation.value",
              val: Number(targetSpell?.system?.preparation?.value ?? 0),
              max: Number(targetSpell?.system?.preparation?.max ?? targetSpell?.system?.preparation?.preparedAmount ?? 0),
            };
          }
          const itemLevelEntry = profileItem?.system?.levels?.[String(lvl)] ?? profileItem?.system?.levels?.[lvl];
          if (itemLevelEntry && typeof itemLevelEntry === "object") {
            return {
              spellLvl: lvl,
              isSpontaneous: true,
              prepMode: "spontaneous",
              sourceType: "item",
              doc: profileItem,
              path: `system.levels.${lvl}.value`,
              val: Number(itemLevelEntry.value ?? 0),
              max: Number(itemLevelEntry.max ?? itemLevelEntry.total ?? 0),
            };
          }
          const spellsObj = legacyBook?.spells;
          const slotKey = spellsObj?.[`spell${lvl}`] ? `spell${lvl}` : (spellsObj?.[String(lvl)] ? String(lvl) : `spell${lvl}`);
          const legacyEntry = spellsObj?.[slotKey];
          return {
            spellLvl: lvl,
            isSpontaneous: true,
            prepMode: "spontaneous",
            sourceType: "actor",
            doc: null,
            path: `system.attributes.spells.spellbooks.${resolvedBookKey}.spells.${slotKey}.value`,
            val: Number(legacyEntry?.value ?? 0),
            max: Number(legacyEntry?.max ?? legacyEntry?.total ?? 0),
          };
        };

        const initialSlot = resolveRecallSlotInfo(this.actor, item);
        if (initialSlot.spellLvl > 0 && initialSlot.val <= 0 && initialSlot.max > 0) {
          const ownedRecallCandidates = Array.from(this.actor?.items ?? [], (i) => ({
            id: String(i.id ?? ""),
            name: String(i.name ?? ""),
            charges: Number(i.system?.uses?.value ?? 0),
          }));
          const recallMatch = findMatchingSpellRecallItem({
            spellLevel: initialSlot.spellLvl,
            preparedValue: initialSlot.val,
            preparedMax: initialSlot.max,
            preparationMode: initialSlot.prepMode,
            ownedItems: ownedRecallCandidates,
          });
          if (recallMatch && typeof foundry?.applications?.api?.DialogV2?.confirm === "function") {
            const actionVerb = initialSlot.isSpontaneous ? "restore 1 daily slot for" : "recall";
            const recallOk = await foundry.applications.api.DialogV2.confirm({
              window: { title: `Recall ${item.name}?` },
              content: `<p><strong>${item.name}</strong> has 0 casts left. Spend 1 charge of <strong>${recallMatch.itemName}</strong> (${recallMatch.chargesRemaining} left) to ${actionVerb} it?</p>`,
            });
            if (recallOk) {
              await withActorLock(getActorLockKey(this.actor), async () => {
                // Re-read live spell, slot pool, and recall item charges INSIDE actor lock!
                const liveSpell = this.actor.items?.get?.(item.id);
                const liveRecall = this.actor.items?.get?.(recallMatch.itemId);
                const liveCharges = Number(liveRecall?.system?.uses?.value ?? 0);
                if (!liveSpell || !liveRecall || liveCharges <= 0) {
                  ui.notifications?.warn?.(`${recallMatch.itemName} no longer has charges available.`);
                  return;
                }
                const liveSlot = resolveRecallSlotInfo(this.actor, liveSpell);
                if (liveSlot.max <= 0 || liveSlot.val > 0) {
                  ui.notifications?.info?.(
                    liveSlot.isSpontaneous
                      ? `Level ${liveSlot.spellLvl} spontaneous slots are already available.`
                      : `${liveSpell.name} is already prepared.`,
                  );
                  return;
                }
                if (liveSlot.isSpontaneous) {
                  const nextSlotVal = Math.min(liveSlot.max, liveSlot.val + 1);
                  if (liveSlot.sourceType === "item" && liveSlot.doc?.id) {
                    // Single atomic embedded-item update for item-backed spellcasting profile + Runestone charge!
                    await this.actor.updateEmbeddedDocuments("Item", [
                      { _id: liveSlot.doc.id, [liveSlot.path]: nextSlotVal },
                      { _id: liveRecall.id, "system.uses.value": Math.max(0, liveCharges - 1) },
                    ]);
                  }
                  else {
                    // Two-document write: debit charge and compensate cleanly if actor slot restoration throws!
                    await this.actor.updateEmbeddedDocuments("Item", [
                      { _id: liveRecall.id, "system.uses.value": Math.max(0, liveCharges - 1) },
                    ]);
                    try {
                      await this.actor.update?.({ [liveSlot.path]: nextSlotVal });
                    }
                    catch (slotErr) {
                      try {
                        await this.actor.updateEmbeddedDocuments("Item", [
                          { _id: liveRecall.id, "system.uses.value": liveCharges },
                        ]);
                      }
                      catch {
                        // Compensation best-effort; rethrow original slot error
                      }
                      throw slotErr;
                    }
                  }
                  ui.notifications?.info?.(`Restored 1 level-${liveSlot.spellLvl} spell slot with ${liveRecall.name}.`);
                }
                else {
                  await this.actor.updateEmbeddedDocuments("Item", [
                    { _id: liveSpell.id, "system.preparation.value": Math.min(liveSlot.max, liveSlot.val + 1) },
                    { _id: liveRecall.id, "system.uses.value": Math.max(0, liveCharges - 1) },
                  ]);
                  ui.notifications?.info?.(`Recalled ${liveSpell.name} with ${liveRecall.name}.`);
                }
              });
              return;
            }
          }
        }
        this.#rolling = true;
        target?.classList?.toggle?.("is-busy", true);
        try {
          await executeSpellCast({ actor: this.actor, spell: item });
        }
        catch (err) {
          console.error("pf1-next | Spell cast failed:", err);
          ui.notifications?.warn?.(`Spell cast failed: ${err?.message ?? "unexpected error"}`);
        }
        finally {
          this.#rolling = false;
          target?.classList?.toggle?.("is-busy", false);
        }
        return;
      }

      const baseHandler = BaseClass.DEFAULT_OPTIONS?.actions?.useItem ?? BaseClass.prototype?._onUseItem;
      if (typeof baseHandler === "function") {
        return baseHandler.call(this, event, target);
      }
    }

    static async #onOpenMetamagic(_event, target) {
      const itemId = target.dataset.itemId;
      const spell = itemId ? this.actor.items?.get(itemId) : null;
      Hooks.callAll("pf1NextOpenMetamagic", this.actor, spell);
      const id = `pf1alt-metamagic-drawer-${sanitizeWindowKey(this.actor)}`;
      await openSingletonWindow(id, () => new AltMetamagicAppPF(this.actor, spell, { id }), { replace: true });
    }

    static async #onOpenBuilder() {
      Hooks.callAll("pf1NextOpenBuilder", this.actor);
      const id = `pf1alt-character-builder-${sanitizeWindowKey(this.actor)}`;
      await openSingletonWindow(id, () => new AltBuilderAppPF(this.actor, { id }));
    }

    static async #onOpenInspector() {
      Hooks.callAll("pf1NextOpenInspector", this.actor);
      const id = `pf1alt-build-inspector-${sanitizeWindowKey(this.actor)}`;
      await openSingletonWindow(id, () => new AltInspectorAppPF(this.actor, { id }));
    }

    static async #onOpenHpAdjust() {
      if (!this.actor?.isOwner && !globalThis.game?.user?.isGM) {
        ui.notifications?.warn?.("Only the GM or owner can adjust HP for this actor.");
        return;
      }
      const id = `pf1alt-hp-adjust-${sanitizeWindowKey(this.actor)}`;
      await openSingletonWindow(id, () => new AltHpAdjustPopoverPF(this.actor, { id }));
    }
  };
