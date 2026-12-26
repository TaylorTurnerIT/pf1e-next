import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";
import {
  FORGE_QUALITY_STEPS,
  addSpecialAbility,
  buildForgeItemUpdate,
  createInitialForgeState,
  evaluateForgeState,
  filterSpecialAbilities,
  formatQualityLabel,
  getBaseEnhancementFromQuality,
  getGroupedMaterialsForForge,
  removeSpecialAbility,
  setAbilityChoice,
  setForgeMaterial,
  setForgeQuality,
  setPriceOverride,
} from "../../ux-next/item-authoring/magic-item-forge.ts";
import { SPECIAL_MATERIALS, normalizeMaterialId } from "../../rules/materials-and-enchantments.ts";

/**
 * Tab definition for the Magic Item Forge ("Enchantment & Material").
 */
export const FORGE_TAB_CONFIG = Object.freeze({
  id: "forge",
  label: "Enchantment & Material",
  identified: true,
});

/**
 * ApplicationV2 part definition for the Magic Item Forge template.
 */
export const FORGE_PART_CONFIG = Object.freeze({
  template: "systems/pf1-next/templates/items/parts/item-forge.hbs",
  scrollable: [""],
  identified: true,
});

const FORGE_COST_TIER_OPTIONS = Object.freeze([
  { value: "all", label: "All" },
  { value: "1", label: "+1" },
  { value: "2", label: "+2" },
  { value: "3+", label: "+3+" },
  { value: "flat", label: "Flat gp" },
]);

const DR_BYPASS_TRAIT_LABELS = Object.freeze({
  magic: "magic",
  coldIron: "cold iron",
  alchemicalSilver: "silver",
  adamantine: "adamantine",
  alignment: "alignment",
});

/**
 * Per-sheet transient UI state for the Magic Item Forge Hybrid Picker.
 *
 * @type {WeakMap<object, { popoverOpen: boolean, search: string, costTier: string, showIncompatible: boolean, error: string | null, restoreSearchFocus: boolean }>}
 */
const FORGE_UI_STATE = new WeakMap();

/**
 * Retrieve or initialize per-sheet Forge UI state.
 *
 * @param {object} sheet
 * @returns {{ popoverOpen: boolean, search: string, costTier: string, showIncompatible: boolean, error: string | null, restoreSearchFocus: boolean }}
 */
export function getForgeUiState(sheet) {
  let state = FORGE_UI_STATE.get(sheet);
  if (!state) {
    state = {
      popoverOpen: false,
      search: "",
      costTier: "all",
      showIncompatible: false,
      error: null,
      restoreSearchFocus: false,
    };
    FORGE_UI_STATE.set(sheet, state);
  }
  return state;
}

/**
 * Extract physical damage types from a Foundry weapon item (explicit array or default action damage parts).
 *
 * @param {object} item
 * @returns {string[] | undefined}
 */
function extractItemDamageTypes(item) {
  const sys = item?.system;
  if (Array.isArray(sys?.damageTypes) && sys.damageTypes.length > 0) {
    return [...sys.damageTypes];
  }
  const collected = new Set();
  const actions = item?.actions;
  if (actions && typeof actions[Symbol.iterator] === "function") {
    for (const action of actions) {
      const parts = action?.damage?.parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        const types = part?.types ?? part?.type?.values;
        if (!types || typeof types[Symbol.iterator] !== "function") continue;
        for (const t of types) {
          if (typeof t === "string" && t.trim()) collected.add(t.trim());
        }
      }
    }
  }
  return collected.size > 0 ? [...collected] : undefined;
}

/**
 * Convert a Foundry ItemPF document into a pure `ForgeItemSnapshot`.
 *
 * @param {object} item
 * @returns {object}
 */
export function buildForgeSnapshotFromItem(item) {
  const sys = item?.system ?? {};
  const rawPrice = sys.price;
  const price = typeof rawPrice === "number"
    ? { base: rawPrice, unit: "gp" }
    : {
        base: typeof rawPrice?.base === "number" ? rawPrice.base : 0,
        unit: typeof rawPrice?.unit === "string" ? rawPrice.unit : "gp",
      };

  const damageTypes = extractItemDamageTypes(item);

  return {
    id: item?.id,
    name: item?.name,
    type: item?.type === "weapon" ? "weapon" : "equipment",
    system: {
      subType: sys.subType,
      weaponSubtype: sys.weaponSubtype,
      equipmentSubtype: sys.equipmentSubtype,
      masterwork: Boolean(sys.masterwork),
      enh: sys.enh ?? null,
      cl: sys.cl ?? null,
      aura: sys.aura,
      price,
      weight: sys.weight,
      properties: sys.properties,
      ...(damageTypes ? { damageTypes } : {}),
      material: sys.material,
      armor: sys.armor,
      mods: sys.mods,
      rules: Array.isArray(sys.rules) ? sys.rules : [],
    },
    flags: item?.flags,
  };
}

/**
 * Format gp amounts cleanly for metric tiles.
 *
 * @param {number} value
 * @returns {string}
 */
function formatGpAmount(value) {
  const safe = Number.isFinite(value) ? value : 0;
  return `${Math.round(safe).toLocaleString("en-US")} gp`;
}

/**
 * Format CRB p. 468 enhancement + material DR bypass hint for weapons.
 *
 * @param {object} evaluation
 * @param {number} baseEnhancement
 * @returns {string | null}
 */
function formatDrBypassHint(evaluation, baseEnhancement) {
  const combined = evaluation.combinedDrBypass ?? [];
  if (combined.length === 0) return null;

  const hasMaterialAdamantine = (evaluation.materialDrBypass ?? []).includes("adamantine");
  const labels = combined.map((trait) => {
    if (trait === "adamantine" && !hasMaterialAdamantine && baseEnhancement >= 4) {
      return "adamantine (DR only)";
    }
    return DR_BYPASS_TRAIT_LABELS[trait] ?? trait;
  });

  return `Bypasses DR/${labels.join(", ")}`;
}

/**
 * Build the `context.forge` view model for `item-forge.hbs`.
 *
 * @param {object} sheet
 * @param {object} context
 * @returns {object}
 */
export function prepareForgePartContext(sheet, context) {
  const snapshot = buildForgeSnapshotFromItem(sheet.item);
  const state = createInitialForgeState(snapshot);
  const evaluation = evaluateForgeState(state);
  const uiState = getForgeUiState(sheet);
  const pickerResult = filterSpecialAbilities(state, {
    search: uiState.search,
    costTier: uiState.costTier,
    showIncompatible: uiState.showIncompatible,
  });

  const editable = Boolean(sheet.isSafeEditable);
  const baseEnhancement = getBaseEnhancementFromQuality(state.quality);
  const canonicalMat = state.materialId ? normalizeMaterialId(state.materialId) : null;
  const materialForcesMasterwork = Boolean(canonicalMat && SPECIAL_MATERIALS[canonicalMat]?.masterworkIncluded);

  const rawMaterialGroups = getGroupedMaterialsForForge(state.kind, state.materialId);
  const currentMaterialId = state.materialId ?? "";
  const materialGroups = rawMaterialGroups.map((group) => ({
    key: group.key,
    label: group.label,
    options: group.options.map((opt) => ({
      ...opt,
      selected: opt.id === currentMaterialId,
    })),
  }));

  const qualitySteps = FORGE_QUALITY_STEPS.map((step) => ({
    value: String(step),
    label: formatQualityLabel(step),
    active: state.quality === step,
    disabled: !editable || (step === "mundane" && materialForcesMasterwork),
  }));

  const selectedAbilities = evaluation.selectedAbilities.map((ab) => ({
    ...ab,
    choiceOptions: ab.choiceConfig
      ? ab.choiceConfig.options.map((opt) => ({
          ...opt,
          selected: opt.value === ab.selectedChoice,
        }))
      : [],
  }));

  const costTiers = FORGE_COST_TIER_OPTIONS.map((tier) => ({
    ...tier,
    active: uiState.costTier === tier.value,
  }));

  const errors = [...evaluation.budget.errors];
  if (uiState.error && !errors.includes(uiState.error)) {
    errors.push(uiState.error);
  }
  if (evaluation.doubleWeaponWarning) {
    errors.push(evaluation.doubleWeaponWarning);
  }

  const totalEffectiveBonus = evaluation.budget.totalEffectiveBonus;
  const meterPct = Math.min(100, Math.max(0, Math.round((totalEffectiveBonus / 10) * 100)));
  const isOverCap = totalEffectiveBonus > 10;

  const hasSearch = uiState.search.trim().length > 0;
  const drBypassHint = state.kind === "weapon" ? formatDrBypassHint(evaluation, baseEnhancement) : null;

  const clValue = evaluation.budget.casterLevel > 0 ? `CL ${evaluation.budget.casterLevel}` : "CL —";
  const auraSubLabel = evaluation.auraLabel === "None" ? "Nonmagical" : evaluation.auraLabel;

  const forgeContext = {
    editable,
    kind: state.kind,
    isWeapon: state.kind === "weapon",
    listboxId: `${sheet.id || "item"}-forge-abilities-listbox`,
    materialGroups,
    selectedMaterialId: currentMaterialId,
    materialImpactSummary: evaluation.materialImpactSummary,
    qualitySteps,
    baseEnhancement,
    drBypassHint,
    totalEffectiveBonus,
    effectiveBonusCap: evaluation.effectiveBonusCap,
    meterPct,
    isOverCap,
    marketPriceDisplay: formatGpAmount(evaluation.displayMarketPriceGp),
    autoMarketPriceDisplay: formatGpAmount(evaluation.budget.marketPriceGp),
    craftCostDisplay: formatGpAmount(evaluation.displayCraftCostGp),
    clValue,
    auraSubLabel,
    priceOverrideLocked: state.priceOverrideLocked,
    manualPriceGp: state.manualPriceGp ?? evaluation.budget.marketPriceGp,
    canAddSpecialAbilities: evaluation.canAddSpecialAbilities,
    selectedAbilities,
    hasSelectedAbilities: selectedAbilities.length > 0,
    showEnhancementPrereqHint: !evaluation.canAddSpecialAbilities && selectedAbilities.length === 0,
    errors,
    hasErrors: errors.length > 0,
    picker: {
      open: uiState.popoverOpen,
      search: uiState.search,
      hasSearch,
      costTier: uiState.costTier,
      costTiers,
      showIncompatible: uiState.showIncompatible,
      hiddenIncompatibleCount: pickerResult.hiddenIncompatibleCount,
      hasHiddenIncompatible: pickerResult.hiddenIncompatibleCount > 0,
      totalMatchingCount: pickerResult.totalMatchingCount,
      hasResults: pickerResult.totalMatchingCount > 0,
      items: pickerResult.items,
      groups: pickerResult.groups,
    },
  };

  context.forge = forgeContext;
  return forgeContext;
}

/**
 * Commit a pure Forge state transition via `buildForgeItemUpdate` and `item.update`.
 *
 * @param {object} sheet
 * @param {(state: object, snapshot: object) => { state: object, changed?: boolean, error?: string }} mutator
 * @returns {Promise<{ committed: boolean, updateData?: object, error?: string | null }>}
 */
export async function commitForgeMutation(sheet, mutator) {
  if (!sheet.isSafeEditable) {
    return { committed: false, error: null };
  }

  const snapshot = buildForgeSnapshotFromItem(sheet.item);
  const currentState = createInitialForgeState(snapshot);
  const uiState = getForgeUiState(sheet);

  const result = mutator(currentState, snapshot);
  if (!result || result.changed === false) {
    uiState.error = result?.error ?? null;
    if (typeof sheet.render === "function") {
      await sheet.render({ parts: ["forge"] });
    }
    return { committed: false, error: uiState.error };
  }

  uiState.error = null;
  const built = buildForgeItemUpdate(result.state, snapshot);
  await sheet.item.update(built.updateData);
  return { committed: true, updateData: built.updateData, error: null };
}

/**
 * Parse a `data-quality` string into a valid `ForgeQualityStep`.
 *
 * @param {string | undefined} raw
 * @returns {"mundane" | "masterwork" | number | null}
 */
function parseQualityStep(raw) {
  if (raw === "mundane" || raw === "masterwork") return raw;
  const num = Number(raw);
  if (Number.isInteger(num) && num >= 1 && num <= 5) return num;
  return null;
}

/**
 * Handle nameless `<input>` and `<select>` change events inside `.pf1n-forge`.
 *
 * @param {object} sheet
 * @param {Event} event
 * @param {HTMLElement} target
 * @returns {Promise<boolean>}
 */
export async function handleForgeNamelessChange(sheet, event, target) {
  const inputKind = target?.dataset?.forgeInput;
  if (!inputKind) return false;

  const uiState = getForgeUiState(sheet);

  switch (inputKind) {
    case "material": {
      if (!sheet.isSafeEditable) return true;
      const nextMat = typeof target.value === "string" && target.value.trim().length > 0
        ? target.value.trim()
        : null;
      await commitForgeMutation(sheet, (state) => ({
        state: setForgeMaterial(state, nextMat),
        changed: true,
      }));
      return true;
    }
    case "abilityChoice": {
      if (!sheet.isSafeEditable) return true;
      const abilityId = target.dataset.abilityId;
      if (!abilityId) return true;
      await commitForgeMutation(sheet, (state) => ({
        state: setAbilityChoice(state, abilityId, String(target.value ?? "")),
        changed: true,
      }));
      return true;
    }
    case "manualPrice": {
      if (!sheet.isSafeEditable) return true;
      const parsed = Number.parseFloat(String(target.value ?? ""));
      if (!Number.isFinite(parsed) || parsed < 0) return true;
      await commitForgeMutation(sheet, (state) => ({
        state: setPriceOverride(state, true, parsed),
        changed: true,
      }));
      return true;
    }
    case "showIncompatible":
      uiState.showIncompatible = Boolean(target.checked);
      uiState.popoverOpen = true;
      if (typeof sheet.render === "function") {
        await sheet.render({ parts: ["forge"] });
      }
      return true;
    case "abilitySearch":
      uiState.search = String(target.value ?? "");
      uiState.popoverOpen = true;
      uiState.restoreSearchFocus = true;
      if (typeof sheet.render === "function") {
        await sheet.render({ parts: ["forge"] });
      }
      return true;
    default:
      return false;
  }
}

/**
 * Bind DOM listeners for the Forge search input, Escape key, outside click, and meter fill.
 *
 * @param {object} sheet
 * @param {HTMLElement | null | undefined} root
 */
export function bindForgeDomListeners(sheet, root) {
  if (!root || typeof root.querySelector !== "function") return;
  const forgeEl = root.querySelector(".pf1n-forge");
  if (!forgeEl) return;

  const signal = sheet.abortSignal;
  const uiState = getForgeUiState(sheet);

  // Sync progress bar width dynamically without inline `style=` in templates
  const meterFill = forgeEl.querySelector(".pf1n-forge-meter-fill");
  const meter = forgeEl.querySelector(".pf1n-forge-meter");
  if (meterFill && meter) {
    const pct = Number.parseFloat(meter.dataset.meterPct ?? "0");
    if (Number.isFinite(pct)) {
      meterFill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
    }
  }

  const searchInput = forgeEl.querySelector("[data-forge-input='abilitySearch']");
  if (searchInput) {
    if (uiState.restoreSearchFocus && typeof searchInput.focus === "function") {
      uiState.restoreSearchFocus = false;
      searchInput.focus();
      if (typeof searchInput.setSelectionRange === "function") {
        const len = searchInput.value.length;
        searchInput.setSelectionRange(len, len);
      }
    }

    const openPopover = () => {
      if (uiState.popoverOpen) return;
      uiState.popoverOpen = true;
      uiState.restoreSearchFocus = true;
      sheet.render?.({ parts: ["forge"] });
    };

    searchInput.addEventListener("focus", openPopover, { signal });
    searchInput.addEventListener("input", (ev) => {
      uiState.search = String(ev.currentTarget.value ?? "");
      uiState.popoverOpen = true;
      uiState.restoreSearchFocus = true;
      sheet.render?.({ parts: ["forge"] });
    }, { signal });
    searchInput.addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape" || !uiState.popoverOpen) return;
      ev.preventDefault();
      ev.stopPropagation();
      uiState.popoverOpen = false;
      sheet.render?.({ parts: ["forge"] });
    }, { signal });
  }

  if (uiState.popoverOpen && typeof document !== "undefined") {
    document.addEventListener("pointerdown", (ev) => {
      if (!uiState.popoverOpen) return;
      const combo = forgeEl.querySelector(".pf1n-forge-combo");
      if (combo && ev.target && !combo.contains(ev.target)) {
        uiState.popoverOpen = false;
        sheet.render?.({ parts: ["forge"] });
      }
    }, { signal });
  }
}

/**
 * Shared action handlers mounted on both `WeaponSheetPF` and `EquipmentSheetPF`.
 */
export const FORGE_SHEET_ACTIONS = Object.freeze({
  async forgeSetQuality(_event, target) {
    const step = parseQualityStep(target?.dataset?.quality);
    if (step === null) return;
    await commitForgeMutation(this, (state) => ({
      state: setForgeQuality(state, step),
      changed: true,
    }));
  },

  async forgeTogglePriceOverride() {
    await commitForgeMutation(this, (state) => ({
      state: setPriceOverride(state, !state.priceOverrideLocked),
      changed: true,
    }));
  },

  async forgeTogglePicker() {
    const uiState = getForgeUiState(this);
    uiState.popoverOpen = !uiState.popoverOpen;
    if (uiState.popoverOpen) uiState.restoreSearchFocus = true;
    await this.render?.({ parts: ["forge"] });
  },

  async forgeClosePicker() {
    const uiState = getForgeUiState(this);
    if (!uiState.popoverOpen) return;
    uiState.popoverOpen = false;
    await this.render?.({ parts: ["forge"] });
  },

  async forgeSetCostTier(_event, target) {
    const tier = target?.dataset?.costTier;
    if (!tier || !FORGE_COST_TIER_OPTIONS.some((opt) => opt.value === tier)) return;
    const uiState = getForgeUiState(this);
    uiState.costTier = tier;
    uiState.popoverOpen = true;
    await this.render?.({ parts: ["forge"] });
  },

  async forgeAddAbility(_event, target) {
    const abilityId = target?.dataset?.abilityId;
    if (!abilityId) return;
    const uiState = getForgeUiState(this);
    // Keep popover open for multi-add ergonomics
    uiState.popoverOpen = true;
    await commitForgeMutation(this, (state) => addSpecialAbility(state, abilityId));
  },

  async forgeRemoveAbility(_event, target) {
    const abilityId = target?.dataset?.abilityId;
    if (!abilityId) return;
    await commitForgeMutation(this, (state) => removeSpecialAbility(state, abilityId));
  },
});

/**
 * Insert the Forge tab into primary tabs right after Details (if identified).
 *
 * @param {object} sheet
 * @param {object} config
 * @returns {object}
 */
export function attachForgeTabToConfig(sheet, config) {
  if (sheet.showIdentified === false) return config;
  if (!config.tabs.some((t) => t.id === FORGE_TAB_CONFIG.id)) {
    const detailsIdx = config.tabs.findIndex((t) => t.id === "details");
    const insertIdx = detailsIdx === -1 ? config.tabs.length : detailsIdx + 1;
    config.tabs.splice(insertIdx, 0, { ...FORGE_TAB_CONFIG });
  }
  if (sheet.options?.initialTab && config.tabs.some((t) => t.id === sheet.options.initialTab)) {
    config.initial = sheet.options.initialTab;
  }
  return config;
}

/**
 * Sheet for `weapon` type items.
 *
 * @hideconstructor
 */
export class WeaponSheetPF extends PhysicalItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["weapon"],
    makeDefault: true,
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "pf-icon pf-gavel",
    },
    actions: {
      createLinkedAttack: this._onCreateLinkedAttack,
      ...FORGE_SHEET_ACTIONS,
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [...super.PARTS.header.templates, "systems/pf1-next/templates/items/headers/weapon-header.hbs"],
    },
    sidebar: {
      template: "systems/pf1-next/templates/items/sidebar/weapon-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates],
    },
    description: {
      ...super.PARTS.description,
      templates: [...super.PARTS.description.templates, "systems/pf1-next/templates/items/description/attack-header.hbs"],
    },
    details: {
      template: "systems/pf1-next/templates/items/tabs/weapon-details.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-actions.hbs",
        "systems/pf1-next/templates/items/parts/item-action-summary.hbs",
        "systems/pf1-next/templates/items/parts/item-notes.hbs",
        "systems/pf1-next/templates/items/parts/item-size.hbs",
        "systems/pf1-next/templates/items/parts/item-ammo.hbs",
        "systems/pf1-next/templates/items/parts/item-base-types.hbs",
        "systems/pf1-next/templates/items/parts/item-weapon-groups.hbs",
        "systems/pf1-next/templates/items/parts/item-materials.hbs",
        "systems/pf1-next/templates/items/parts/item-aura.hbs",
        "systems/pf1-next/templates/items/parts/item-alignments.hbs",
        "systems/pf1-next/templates/items/parts/item-tags.hbs",
        "systems/pf1-next/templates/items/parts/item-tag.hbs",
      ],
      scrollable: [""],
    },
    forge: { ...FORGE_PART_CONFIG },
  };

  /**
   * @override
   * @hidden
   */
  _getTabsConfig(group) {
    const config = super._getTabsConfig(group);
    if (group === "primary") {
      attachForgeTabToConfig(this, config);
    }
    return config;
  }

  /**
   * @override
   * @hidden
   * @param {object} options
   * @returns {object}
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isWeapon = true;

    const item = this.item;
    const system = item.system;

    context.alignments = this._prepareAlignments();

    context.weaponProperties = [...system.properties].map((key) => ({
      id: key,
      label: pf1.config.weaponProperties[key] || key,
    }));

    return context;
  }

  /**
   * @override
   * @hidden
   * @protected
   * @param {string} partId
   * @param {object} context
   * @param {object} options
   * @returns {Promise<object>}
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if (partId === "forge") {
      prepareForgePartContext(this, context);
    }
    return context;
  }

  /**
   * @override
   * @hidden
   */
  async _onRender(context, options) {
    await super._onRender(context, options);
    bindForgeDomListeners(this, this.window?.content ?? this.element);
  }

  /**
   * @override
   * @hidden
   */
  async _onChange(event, target) {
    if (await handleForgeNamelessChange(this, event, target)) {
      return true;
    }
    return super._onChange(event, target);
  }

  /**
   * Create Linked Attack
   *
   * @private
   * @this {WeaponSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateLinkedAttack(event, target) {
    if (!this.actor) throw new Error(_loc("PF1.Error.ItemNoOwner"));

    const item = this.item;

    if (item.type !== "weapon") throw new Error("Only weapons can be created linked attacks from!");

    const attackItem = pf1.models.item.AttackModel.fromItem(item);

    // Show in quickbar only if if the original item is there
    attackItem.system.showInQuickbar = item.system.showInQuickbar;

    // Create attack
    const newAttack = await Item.implementation.create(attackItem, { parent: this.actor });
    if (!newAttack) throw new Error("Failed to create attack from weapon");

    // Disable quick use of original weapon
    await item.update({ "system.showInQuickbar": false });

    // Create link
    await item.createItemLink("children", newAttack, undefined, { interactive: true });

    // Notify user
    ui.notifications.success("PF1.Notifications.CreatedAttack", { format: { item: item.name } });
  }
}
