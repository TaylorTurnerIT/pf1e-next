import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeAnimalCompanionProfile,
  evaluateEidolonProfile,
  evaluateSynthesistFusedState,
  resolveCompanionAbp,
} from "../../module/rules/multibody-companion-engine";
import {
  ABP_FINALIZE_ATTUNEMENT_LABEL,
  buildAbpAttunementRestPatch,
  buildSmartRestSummary,
  computeRawRestRecoveryPlan,
  type ActorSnapshotLike,
} from "../../module/ux-next/apps/smart-rest-helpers";
import * as TacticalBridgeModule from "../../module/applications/actor/alt-tactical-bridge.mjs";
import type { AbpActorKind, AbpPipelineSummary, AbpRulesConfig } from "../../module/rules/abp-engine";
import {
  buildActorAbpRestorePatch,
  handleUndoSmartRestAction,
  snapshotActorAbpFlag,
  type FoundryRuntimeAdapter,
  type SmartRestUndoSnapshot,
} from "../../module/ux-next/foundry-bindings";
import type { MessageLikeRecord } from "../../module/ux-next/public-privacy-serializer";

interface AbpExtendedPipelineBundle {
  readonly abpConfig: AbpRulesConfig;
  readonly abpActorKind: AbpActorKind;
  readonly abpSummary: AbpPipelineSummary | null;
  readonly preparedActor: {
    readonly stage2: { readonly abilityTotals: Record<string, number> };
    readonly stage4: {
      readonly abpSummary?: AbpPipelineSummary | null;
      readonly derived: {
        readonly saves: { readonly fort: number; readonly ref: number; readonly will: number };
        readonly ac: { readonly normal: number };
      };
    };
  };
}

const TacticalBridge = TacticalBridgeModule as unknown as {
  resolveActiveAbpConfig: () => AbpRulesConfig;
  resolveAbpActorKind: (actor: Record<string, unknown>) => AbpActorKind;
  buildPipelineBundleFromActor: (actor: Record<string, unknown>) => AbpExtendedPipelineBundle;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

/* -------------------------------------------------------------------------- */
/*  1. Multi-Body Companions: Animal Companion & Eidolon ABP Scaling          */
/* -------------------------------------------------------------------------- */

describe("multibody-companion-engine: Animal Companion ABP resolution", () => {
  it("returns null abpProfile when ABP is omitted, disabled, or companionAbpMode is none", () => {
    const omitted = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "druid", level: 10 }],
      totalCharacterLevel: 10,
    });
    expect(omitted.hasCompanion).toBe(true);
    expect(omitted.abpProfile).toBeNull();
    expect(omitted.companionBigSixItemsExempt).toBe(false);
    expect(omitted.companionAbp.applied).toBe(false);
    expect(omitted.original_book_verified).toBe(false);

    const disabled = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "druid", level: 10 }],
      totalCharacterLevel: 10,
      abpConfig: {
        mode: "disabled",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
    });
    expect(disabled.abpProfile).toBeNull();
    expect(disabled.companionBigSixItemsExempt).toBe(false);

    const modeNone = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "druid", level: 10 }],
      totalCharacterLevel: 10,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "none" },
      },
    });
    expect(modeNone.abpProfile).toBeNull();
    expect(modeNone.companionAbp.mode).toBe("none");
    expect(modeNone.companionBigSixItemsExempt).toBe(false);
  });

  it("evaluates edl_minus_4 at Math.max(0, edl - 4) and respects abpScope and no_magic_items", () => {
    const druid10 = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "druid", level: 10 }],
      totalCharacterLevel: 10,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
      companionAbpSelections: {
        mentalProwess: ["wis"],
      },
    });
    expect(druid10.abpProfile).not.toBeNull();
    expect(druid10.abpProfile?.effectiveLevel).toBe(6);
    expect(druid10.abpProfile?.resistance).toBe(1);
    expect(druid10.abpProfile?.deflection).toBe(1);
    expect(druid10.abpProfile?.prowessBonuses.wis).toBe(2);
    expect(druid10.companionBigSixItemsExempt).toBe(false);

    // EDL 4 -> 4 - 4 = 0 effective ABP level (no bonuses yet)
    const druid4 = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "druid", level: 4 }],
      totalCharacterLevel: 4,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
    });
    expect(druid4.abpProfile?.effectiveLevel).toBe(0);
    expect(druid4.abpProfile?.resistance).toBe(0);
    expect(druid4.companionAbp.applied).toBe(false);

    // Ranger 8 + Boon Companion = EDL 8 -> 8 - 4 = 4
    const ranger8Boon = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "ranger", level: 8 }],
      totalCharacterLevel: 8,
      hasBoonCompanion: true,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
    });
    expect(ranger8Boon.effectiveDruidLevel).toBe(8);
    expect(ranger8Boon.abpProfile?.effectiveLevel).toBe(4);
    expect(ranger8Boon.abpProfile?.resistance).toBe(1);
    expect(ranger8Boon.abpProfile?.weaponAttunement.singleBonus).toBe(1);

    // no_magic_items adds +2 when baseLevel > 0 (EDL 10 -> 6 + 2 = 8)
    const noMagic = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "druid", level: 10 }],
      totalCharacterLevel: 10,
      abpConfig: {
        mode: "no_magic_items",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
    });
    expect(noMagic.abpProfile?.effectiveLevel).toBe(8);
    expect(noMagic.abpProfile?.resistance).toBe(2);
    expect(noMagic.abpProfile?.toughening).toBe(1);

    // Explicit scope: "pc" blocks companion ABP
    const pcOnlyScope = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "druid", level: 10 }],
      totalCharacterLevel: 10,
      abpConfig: {
        mode: "standard",
        scope: "pc",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
    });
    expect(pcOnlyScope.abpProfile).toBeNull();
  });

  it("handles shared_master_attunement and companion_items_allowed modes accurately", () => {
    const shared = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "druid", level: 14 }],
      totalCharacterLevel: 14,
      masterAbpLevel: 14,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "shared_master_attunement" },
      },
    });
    expect(shared.abpProfile?.sharedMasterAttunement).toBe(true);
    expect(shared.abpProfile?.resistance).toBe(0);
    expect(shared.abpProfile?.deflection).toBe(0);
    expect(shared.abpProfile?.toughening).toBe(0);
    expect(shared.companionAbp.sharedMasterAttunement).toEqual({
      active: true,
      masterLevel: 14,
      masterEffectiveAbpLevel: 14,
      sharedWeaponSplitBonus: 2,
      sharedArmorSplitBonus: 2,
      weaponAttunementEnabled: true,
      armorAttunementEnabled: true,
    });
    expect(shared.companionBigSixItemsExempt).toBe(false);

    const itemsAllowed = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "druid", level: 14 }],
      totalCharacterLevel: 14,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "companion_items_allowed" },
      },
    });
    expect(itemsAllowed.abpProfile).toBeNull();
    expect(itemsAllowed.companionAbp.sharedMasterAttunement).toBeNull();
    expect(itemsAllowed.companionBigSixItemsExempt).toBe(true);
    expect(itemsAllowed.companionAbp.original_book_verified).toBe(false);
  });
});

describe("multibody-companion-engine: Eidolon & Synthesist ABP resolution", () => {
  it("resolves Eidolon ABP across edl_minus_4, shared_master_attunement, companion_items_allowed, and none", () => {
    const eidEdl = evaluateEidolonProfile({
      summonerLevel: 12,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
      companionAbpSelections: {
        physicalProwess: ["str"],
      },
    });
    expect(eidEdl.abpProfile?.effectiveLevel).toBe(8);
    expect(eidEdl.abpProfile?.resistance).toBe(2);
    expect(eidEdl.abpProfile?.toughening).toBe(1);
    expect(eidEdl.abpProfile?.prowessBonuses.str).toBe(2);
    expect(eidEdl.companionBigSixItemsExempt).toBe(false);

    // Master Summoner (effectiveEidolonLevel = floor(10/2) = 5 -> 5 - 4 = 1)
    const masterSummonerEid = evaluateEidolonProfile({
      summonerLevel: 10,
      isMasterSummoner: true,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
    });
    expect(masterSummonerEid.abpProfile?.effectiveLevel).toBe(1);

    // Shared master attunement uses master's ABP tier (L15 -> split +3)
    const eidShared = evaluateEidolonProfile({
      summonerLevel: 15,
      masterAbpLevel: 15,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "shared_master_attunement" },
      },
    });
    expect(eidShared.companionAbp.sharedMasterAttunement?.sharedWeaponSplitBonus).toBe(3);
    expect(eidShared.companionAbp.sharedMasterAttunement?.sharedArmorSplitBonus).toBe(3);
    expect(eidShared.abpProfile?.resistance).toBe(0);

    const eidItems = evaluateEidolonProfile({
      summonerLevel: 12,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "companion_items_allowed" },
      },
    });
    expect(eidItems.abpProfile).toBeNull();
    expect(eidItems.companionBigSixItemsExempt).toBe(true);

    // No companion -> null ABP even when configured
    const noCompanion = resolveCompanionAbp({
      hasCompanion: false,
      companionEdlOrHd: 10,
      masterLevel: 10,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
    });
    expect(noCompanion.abpProfile).toBeNull();
    expect(noCompanion.companionBigSixItemsExempt).toBe(false);
  });

  it("enforces Synthesist non-double-dipping across master & eidolon ABP and separates physical vs mental stats (UM p. 80)", () => {
    const pcStats = { str: 7, dex: 8, con: 8, int: 14, wis: 12, cha: 18 };
    const eidStats = { str: 20, dex: 14, con: 16, int: 7, wis: 10, cha: 11 };

    // Disabled -> fusedAbp is null
    const disabled = evaluateSynthesistFusedState({
      summonerAbilities: pcStats,
      eidolonAbilities: eidStats,
      summonerMaxHp: 60,
      eidolonMaxHp: 55,
      wearsPhysicalArmorWhileFused: false,
      abpConfig: { mode: "disabled" },
      masterAbpLevel: 12,
    });
    expect(disabled.fusedAbp).toBeNull();

    // Active L12 master + L12 eidolon (edl_minus_4 -> eff L8):
    // Master L12: Res +3, Def +2, Tough +1, Weapon +2, Str Prowess +4, Cha Prowess +4
    // Eidolon eff L8: Res +2, Def +1, Tough +1, Weapon +1, Str Prowess +2, Int Prowess +2
    const fused = evaluateSynthesistFusedState({
      summonerAbilities: pcStats,
      eidolonAbilities: eidStats,
      summonerMaxHp: 60,
      eidolonMaxHp: 55,
      summonerBaseSaves: { fort: 4, ref: 4, will: 8 },
      wearsPhysicalArmorWhileFused: false,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
      masterAbpLevel: 12,
      masterAbpSelections: {
        physicalProwess: ["str", "str"],
        mentalProwess: ["cha", "cha"],
      },
      companionAbpSelections: {
        physicalProwess: ["str"],
        mentalProwess: ["int"], // Must NOT bleed into master's mental scores!
      },
    });

    expect(fused.legal).toBe(true);
    expect(fused.fusedAbp).not.toBeNull();
    const abp = fused.fusedAbp!;
    expect(abp.enabled).toBe(true);
    expect(abp.original_book_verified).toBe(false);

    // Strict non-stacking maxima (never summed!)
    expect(abp.resistance).toBe(3); // max(3, 2), NOT 5
    expect(abp.deflection).toBe(2); // max(2, 1), NOT 3
    expect(abp.toughening).toBe(1); // max(1, 1), NOT 2
    expect(abp.weaponAttunementPrimary).toBe(2); // max(2, 1), NOT 3
    expect(abp.prowessBonuses.str).toBe(4); // max(4, 2), NOT 6
    expect(abp.prowessBonuses.cha).toBe(4); // Master mental only
    expect(abp.prowessBonuses.int).toBe(0); // Eidolon Int prowess excluded from master mental stats!

    // Eidolon physical base (20/14/16) + physical ABP; Master mental base (14/12/18) + master mental ABP
    expect(abp.fusedAbilitiesWithAbp).toEqual({
      str: 24,
      dex: 14,
      con: 16,
      int: 14,
      wis: 12,
      cha: 22,
    });
    // Saves: Fort 4 + 3 (Con 16) + 3 (Res) = 10; Ref 4 + 2 (Dex 14) + 3 = 9; Will 8 + 1 (Wis 12) + 3 = 12
    expect(abp.fusedSavesWithAbp).toEqual({ fort: 10, ref: 9, will: 12 });
    expect(abp.doubleDipPrevented).toBe(true);
    expect(abp.shadowedBonuses.length).toBeGreaterThan(0);

    // Wearing physical armor while fused zeroes armor attunement and fails legality
    const armoredFused = evaluateSynthesistFusedState({
      summonerAbilities: pcStats,
      eidolonAbilities: eidStats,
      summonerMaxHp: 60,
      eidolonMaxHp: 55,
      wearsPhysicalArmorWhileFused: true,
      claimedArmorAcBonus: 6,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
      masterAbpLevel: 12,
    });
    expect(armoredFused.legal).toBe(false);
    expect(armoredFused.effectiveArmorAcBonus).toBe(0);
    expect(armoredFused.fusedAbp?.armorAttunementPrimary).toBe(0);

    // Inside Antimagic Field: Eidolon winks out, stats revert to Summoner, master innate ABP remains
    const amfFused = evaluateSynthesistFusedState({
      summonerAbilities: pcStats,
      eidolonAbilities: eidStats,
      summonerMaxHp: 60,
      eidolonMaxHp: 55,
      wearsPhysicalArmorWhileFused: false,
      inAntimagicField: true,
      abpConfig: {
        mode: "standard",
        scope: "pc_and_companions",
        tweaks: { companionAbpMode: "edl_minus_4" },
      },
      masterAbpLevel: 12,
      masterAbpSelections: {
        physicalProwess: ["str", "str"],
        mentalProwess: ["cha", "cha"],
      },
      companionAbpSelections: {
        physicalProwess: ["con"],
      },
    });
    expect(amfFused.fusedActive).toBe(false);
    expect(amfFused.fusedAbp?.eidolonAbpProfile).toBeNull();
    expect(amfFused.fusedAbp?.fusedAbilitiesWithAbp).toEqual({
      str: 11, // Summoner Str 7 + Master Str prowess +4
      dex: 8,
      con: 8, // Eidolon Con prowess does NOT apply while AMF suppresses Eidolon
      int: 14,
      wis: 12,
      cha: 22,
    });
  });
});

/* -------------------------------------------------------------------------- */
/*  2. Smart Rest Re-Attunement Planning (`smart-rest-helpers.ts`)            */
/* -------------------------------------------------------------------------- */

describe("smart-rest-helpers: ABP pending attunement finalization", () => {
  const actorWithPending: ActorSnapshotLike = {
    id: "pc-abp",
    name: "Valeros",
    system: {
      attributes: { hp: { value: 45, max: 60, nonlethal: 0 }, hd: { total: 10 } },
    },
    flags: {
      "pf1-next": {
        abp: {
          armorAttunement: {
            mode: "single",
            primaryItemId: "breastplate-1",
            secondaryItemId: null,
            attuneClothing: false,
          },
          weaponAttunement: {
            mode: "single",
            primaryItemId: "longsword-1",
            secondaryItemId: null,
            naturalTypes: [],
          },
          pendingAttunement: {
            weaponAttunement: {
              mode: "split",
              primaryItemId: "cold-iron-sword",
              secondaryItemId: "silver-dagger",
            },
            armorAttunement: {
              mode: "single",
              primaryItemId: "mithral-plate",
            },
            queuedAt: 1700000000000,
          },
        },
      },
    },
  };

  it("emits zero UI noise when ABP is disabled, omitted, instant/10min, or no swap is pending", () => {
    const omitted = buildSmartRestSummary(actorWithPending, { hours: 8 });
    expect(omitted.abpAttunementReset.hasPendingAttunement).toBe(false);
    expect(omitted.abpAttunementReset.label).toBeNull();
    expect(omitted.abpAttunementReset.flagPatch).toEqual({});

    const disabled = computeRawRestRecoveryPlan(actorWithPending, {
      hours: 8,
      restoreHealth: true,
      restoreDailyUses: true,
      abpConfig: { mode: "disabled" },
    });
    expect(disabled.abpAttunementReset.hasPendingAttunement).toBe(false);
    expect(disabled.abpAttunementReset.flagPatch).toEqual({});

    for (const fastMode of ["short_10min", "instant_equipped"] as const) {
      const fastPlan = buildAbpAttunementRestPatch(actorWithPending, {
        hours: 8,
        abpConfig: {
          mode: "standard",
          tweaks: { reattunementTime: fastMode },
        },
      });
      expect(fastPlan.hasPendingAttunement).toBe(false);
      expect(fastPlan.label).toBeNull();
      expect(fastPlan.flagPatch).toEqual({});
    }

    const noPendingActor: ActorSnapshotLike = {
      id: "pc-clean",
      flags: {
        "pf1-next": {
          abp: {
            weaponAttunement: { mode: "single", primaryItemId: "longsword-1", secondaryItemId: null, naturalTypes: [] },
            pendingAttunement: null,
          },
        },
      },
    };
    const noPending = buildSmartRestSummary(noPendingActor, {
      hours: 8,
      abpConfig: { mode: "standard", tweaks: { reattunementTime: "raw_24h" } },
    });
    expect(noPending.abpAttunementReset.hasPendingAttunement).toBe(false);
    expect(noPending.abpAttunementReset.flagPatch).toEqual({});
  });

  it("surfaces concise finalize plan and exact flagPatch for raw_24h and rest_8h on full rest", () => {
    for (const mode of ["raw_24h", "rest_8h"] as const) {
      const abpConfig = {
        mode: "standard" as const,
        tweaks: { reattunementTime: mode },
      };

      const summary = buildSmartRestSummary(actorWithPending, { hours: 8, abpConfig });
      expect(summary.abpAttunementReset.hasPendingAttunement).toBe(true);
      expect(summary.abpAttunementReset.appliesOnThisRest).toBe(true);
      expect(summary.abpAttunementReset.label).toBe(ABP_FINALIZE_ATTUNEMENT_LABEL);
      expect(summary.abpAttunementReset.label).toBe("Finalize pending ABP attunement");
      expect(summary.abpAttunementReset.flagPatch).toEqual({
        "flags.pf1-next.abp.armorAttunement": {
          mode: "single",
          primaryItemId: "mithral-plate",
          secondaryItemId: null,
          attuneClothing: false,
        },
        "flags.pf1-next.abp.weaponAttunement": {
          mode: "split",
          primaryItemId: "cold-iron-sword",
          secondaryItemId: "silver-dagger",
          naturalTypes: [],
        },
        "flags.pf1-next.abp.pendingAttunement": null,
      });

      const recoveryPlan = computeRawRestRecoveryPlan(actorWithPending, {
        hours: 8,
        restoreHealth: true,
        restoreDailyUses: true,
        abpConfig,
      });
      expect(recoveryPlan.abpAttunementReset.hasPendingAttunement).toBe(true);
      expect(recoveryPlan.abpAttunementReset.appliesOnThisRest).toBe(true);
      expect(recoveryPlan.abpAttunementReset.flagPatch["flags.pf1-next.abp.pendingAttunement"]).toBeNull();
    }
  });

  it("does not apply attunement patch on short rest (<8h) or when finalizeAbpAttunement is false", () => {
    const abpConfig = {
      mode: "standard" as const,
      tweaks: { reattunementTime: "rest_8h" as const },
    };

    const shortPlan = computeRawRestRecoveryPlan(actorWithPending, {
      hours: 2,
      restoreHealth: true,
      restoreDailyUses: true,
      abpConfig,
    });
    expect(shortPlan.abpAttunementReset.hasPendingAttunement).toBe(true);
    expect(shortPlan.abpAttunementReset.appliesOnThisRest).toBe(false);
    expect(shortPlan.abpAttunementReset.flagPatch).toEqual({});

    const optedOut = computeRawRestRecoveryPlan(actorWithPending, {
      hours: 8,
      restoreHealth: true,
      restoreDailyUses: true,
      abpConfig,
      finalizeAbpAttunement: false,
    });
    expect(optedOut.abpAttunementReset.hasPendingAttunement).toBe(true);
    expect(optedOut.abpAttunementReset.appliesOnThisRest).toBe(false);
    expect(optedOut.abpAttunementReset.flagPatch).toEqual({});
  });
});

/* -------------------------------------------------------------------------- */
/*  3. Foundry Live Runtime Bridge (`alt-tactical-bridge.mjs` & bindings)     */
/* -------------------------------------------------------------------------- */

function makeTestActor(overrides: Record<string, unknown> = {}) {
  return {
    id: "actor-1",
    uuid: "Actor.actor-1",
    name: "Seelah",
    type: "character",
    isOwner: true,
    items: [
      { id: "cls-1", name: "Paladin", type: "class", system: { tag: "paladin", level: 10 } },
    ],
    system: {
      abilities: {
        str: { value: 16, total: 16, mod: 3 },
        dex: { value: 12, total: 12, mod: 1 },
        con: { value: 14, total: 14, mod: 2 },
        int: { value: 10, total: 10, mod: 0 },
        wis: { value: 12, total: 12, mod: 1 },
        cha: { value: 14, total: 14, mod: 2 },
      },
      attributes: {
        bab: { total: 10 },
        hp: { value: 80, max: 80, temp: 0, nonlethal: 0 },
        ac: { normal: { total: 11 } },
        savingThrows: {
          fort: { base: 7, total: 9 },
          ref: { base: 3, total: 4 },
          will: { base: 7, total: 8 },
        },
      },
      details: { level: { value: 10 } },
      traits: { size: "med" },
    },
    flags: {},
    ...overrides,
  };
}

describe("alt-tactical-bridge: resolveActiveAbpConfig, actorKind & pipeline wiring", () => {
  it("defaults safely to disabled when game.settings is absent in headless tests", () => {
    const cfg = TacticalBridge.resolveActiveAbpConfig();
    expect(cfg.mode).toBe("disabled");
    expect(cfg.scope).toBe("pc");
    expect(cfg.preset).toBe("raw_unchained");

    const pcBundle = TacticalBridge.buildPipelineBundleFromActor(makeTestActor());
    expect(pcBundle.abpConfig.mode).toBe("disabled");
    expect(pcBundle.abpSummary).toBeNull();
    expect(pcBundle.preparedActor.stage4.abpSummary).toBeNull();
  });

  it("reads abpMode, abpScope, and AbpConfigModel-shaped abpConfig from game.settings", () => {
    const settingsStore = new Map<string, unknown>([
      ["pf1-next.abpMode", "standard"],
      ["pf1-next.abpScope", "pc_and_companions"],
      [
        "pf1-next.abpConfig",
        {
          preset: "community_recommended",
          specialAbilityTaxMode: "separate_budget",
          companionAbpMode: "edl_minus_4",
          toObject() {
            return {
              preset: "community_recommended",
              specialAbilityTaxMode: "separate_budget",
              companionAbpMode: "edl_minus_4",
            };
          },
        },
      ],
    ]);

    vi.stubGlobal("game", {
      settings: {
        get: (ns: string, key: string) => {
          const full = `${ns}.${key}`;
          if (!settingsStore.has(full)) throw new Error(`Missing setting ${full}`);
          return settingsStore.get(full);
        },
      },
    });

    const resolved = TacticalBridge.resolveActiveAbpConfig();
    expect(resolved.mode).toBe("standard");
    expect(resolved.scope).toBe("pc_and_companions");
    expect(resolved.preset).toBe("community_recommended");
    expect(resolved.tweaks.specialAbilityTaxMode).toBe("separate_budget");
    expect(resolved.tweaks.companionAbpMode).toBe("edl_minus_4");
  });

  it("classifies actorKind (pc, companion, npc) and passes ABP into pipeline preparation", () => {
    expect(TacticalBridge.resolveAbpActorKind({ type: "character" })).toBe("pc");
    expect(TacticalBridge.resolveAbpActorKind({ type: "npc" })).toBe("npc");
    expect(
      TacticalBridge.resolveAbpActorKind({
        type: "npc",
        flags: { "pf1-next": { isCompanion: true } },
      }),
    ).toBe("companion");
    expect(
      TacticalBridge.resolveAbpActorKind({
        type: "npc",
        system: { details: { subType: "eidolon" } },
      }),
    ).toBe("companion");

    const settings = new Map<string, unknown>([
      ["pf1-next.abpMode", "standard"],
      ["pf1-next.abpScope", "pc"],
      ["pf1-next.abpConfig", { preset: "raw_unchained" }],
    ]);
    vi.stubGlobal("game", {
      settings: {
        get: (ns: string, key: string) => settings.get(`${ns}.${key}`),
      },
    });

    const pc = makeTestActor({
      flags: {
        "pf1-next": {
          abp: {
            mentalProwess: ["wis"],
            physicalProwess: ["str"],
          },
        },
      },
    });
    const pcBundle = TacticalBridge.buildPipelineBundleFromActor(pc);
    expect(pcBundle.abpActorKind).toBe("pc");
    expect(pcBundle.abpSummary?.enabled).toBe(true);
    expect(pcBundle.abpSummary?.effectiveLevel).toBe(10);
    expect(pcBundle.preparedActor.stage2.abilityTotals.str).toBe(18); // 16 + 2 Prowess
    expect(pcBundle.preparedActor.stage2.abilityTotals.wis).toBe(14); // 12 + 2 Prowess
    expect(pcBundle.preparedActor.stage4.derived.saves.fort).toBe(12); // 7 base + 2 Con + 3 Resistance
    expect(pcBundle.preparedActor.stage4.derived.ac.normal).toBe(14); // 10 + 1 Dex + 2 Deflection + 1 Toughening

    // Printed NPC statblock protected when abpScope === "pc"
    const npc = makeTestActor({ id: "npc-1", type: "npc" });
    const npcBundle = TacticalBridge.buildPipelineBundleFromActor(npc);
    expect(npcBundle.abpActorKind).toBe("npc");
    expect(npcBundle.abpSummary).toBeNull();
    expect(npcBundle.preparedActor.stage4.derived.saves.fort).toBe(9); // 7 base + 2 Con, zero ABP

    // Companion with companionAbpMode === "none" stays null even under pc_and_companions
    settings.set("pf1-next.abpScope", "pc_and_companions");
    const wolf = makeTestActor({
      id: "wolf-1",
      type: "npc",
      flags: { "pf1-next": { isCompanion: true, masterLevel: 10 } },
    });
    const wolfNoneBundle = TacticalBridge.buildPipelineBundleFromActor(wolf);
    expect(wolfNoneBundle.abpActorKind).toBe("companion");
    expect(wolfNoneBundle.abpSummary).toBeNull();

    // Companion with companionAbpMode === "edl_minus_4" evaluates at level 6
    settings.set("pf1-next.abpConfig", {
      preset: "custom",
      tweaks: { companionAbpMode: "edl_minus_4" },
    });
    const wolfEdlBundle = TacticalBridge.buildPipelineBundleFromActor(wolf);
    expect(wolfEdlBundle.abpSummary?.enabled).toBe(true);
    expect(wolfEdlBundle.abpSummary?.effectiveLevel).toBe(6);
    expect(wolfEdlBundle.abpSummary?.profile.resistance).toBe(1);
  });
});

describe("foundry-bindings: ABP flag snapshot & Smart Rest undo restoration", () => {
  it("snapshots and restores flags['pf1-next'].abp cleanly while ignoring legacy pf1 flags", () => {
    const actor = {
      flags: {
        pf1: {
          abp: { mentalProwess: ["cha"] }, // Legacy namespace must NEVER be read
        },
        "pf1-next": {
          abp: {
            mentalProwess: ["wis"],
            weaponAttunement: { mode: "single", primaryItemId: "sword-1", secondaryItemId: null, naturalTypes: [] },
            pendingAttunement: { weaponAttunement: { primaryItemId: "sword-2" } },
          },
        },
      },
    };

    const snap = snapshotActorAbpFlag(actor);
    expect(snap).toEqual({
      mentalProwess: ["wis"],
      weaponAttunement: { mode: "single", primaryItemId: "sword-1", secondaryItemId: null, naturalTypes: [] },
      pendingAttunement: { weaponAttunement: { primaryItemId: "sword-2" } },
    });

    // Mutating original actor does not mutate snapshot
    (actor.flags["pf1-next"].abp.mentalProwess as string[]).push("int");
    expect((snap as { mentalProwess: string[] }).mentalProwess).toEqual(["wis"]);

    // Legacy-only actor returns null (Option A namespace freeze)
    expect(snapshotActorAbpFlag({ flags: { pf1: { abp: { mentalProwess: ["cha"] } } } })).toBeNull();

    expect(buildActorAbpRestorePatch(undefined)).toEqual({});
    expect(buildActorAbpRestorePatch(null)).toEqual({ "flags.pf1-next.abp": null });
    expect(buildActorAbpRestorePatch(snap)).toEqual({ "flags.pf1-next.abp": snap });
  });

  it("restores flags['pf1-next'].abp during handleUndoSmartRestAction and enforces GM/owner auth", async () => {
    const appliedPatches: Record<string, unknown>[] = [];
    const mockActor = {
      id: "pc-undo",
      uuid: "Actor.pc-undo",
      name: "Seelah",
      isOwner: true,
      items: [],
      update: vi.fn(async (patch: Record<string, unknown>) => {
        appliedPatches.push(patch);
      }),
    };

    const preRestAbp = {
      weaponAttunement: { mode: "single" as const, primaryItemId: "longsword-1", secondaryItemId: null, naturalTypes: [] },
      pendingAttunement: {
        weaponAttunement: { mode: "single" as const, primaryItemId: "silver-sword" },
      },
    };

    const snapshot: SmartRestUndoSnapshot = {
      actorUuid: "Actor.pc-undo",
      undone: false,
      hp: { value: 42, temp: 0, nonlethal: 4 },
      abp: preRestAbp,
    };

    const message: MessageLikeRecord = {
      id: "msg-rest-1",
      flags: {
        "pf1-next": {
          smartRestUndoSnapshot: snapshot,
        },
      },
      update: vi.fn(async () => ({})),
    };

    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: {
        user: { isGM: false },
        actors: { get: (id: string) => (id === "pc-undo" ? mockActor : undefined) },
      } as unknown as FoundryRuntimeAdapter["game"],
      ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
    };

    const res = await handleUndoSmartRestAction(message, runtime);
    expect(res.undone).toBe(true);
    expect(appliedPatches).toHaveLength(1);
    expect(appliedPatches[0]?.["flags.pf1-next.abp"]).toEqual(preRestAbp);

    // Non-owner non-GM cannot undo another actor's rest (Zero-Wire / ownership guard)
    const unauthorizedActor = { ...mockActor, isOwner: false };
    const unauthMsg: MessageLikeRecord = {
      id: "msg-rest-2",
      flags: {
        "pf1-next": {
          smartRestUndoSnapshot: { ...snapshot, undone: false },
        },
      },
    };
    const unauthRuntime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      game: {
        user: { isGM: false },
        actors: { get: () => unauthorizedActor },
      } as unknown as FoundryRuntimeAdapter["game"],
      ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
    };
    const unauthRes = await handleUndoSmartRestAction(unauthMsg, unauthRuntime);
    expect(unauthRes).toEqual({ undone: false, reason: "unauthorized" });
  });
});
