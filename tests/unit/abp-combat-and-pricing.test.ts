import { describe, expect, it } from "vitest";
import {
  DEFAULT_ACTOR_PREPARATION_PIPELINE,
  evaluateAbpProfile,
  normalizeAbpConfig,
  type AbpPipelineSummary,
  type AbpRulesConfig,
  type ActorAbpSelections,
} from "../../module/rules/index";
import {
  computeAbpWblGp,
  computeHybridItemAbpDiscountGp,
  computeWeaponSpecialAbilityEquivalent,
  evaluateEnchantmentBudget,
} from "../../module/rules/materials-and-enchantments";
import {
  buildUnifiedStrikes,
  type StrikeActorState,
  type StrikeItemInput,
} from "../../module/combat-next/strike-factory";
import {
  evaluateWarpriestSacredWeapon,
  evaluateWeaponEnhancementBudget,
} from "../../module/combat-next/class-actions-engine";

/* -------------------------------------------------------------------------- */
/*  Test Helpers                                                              */
/* -------------------------------------------------------------------------- */

function makeAbpSummary(
  level: number,
  configInput: Parameters<typeof normalizeAbpConfig>[0],
  selections?: ActorAbpSelections,
): AbpPipelineSummary {
  const config = normalizeAbpConfig(configInput);
  const profile = evaluateAbpProfile(level, config, selections);
  return {
    enabled: profile.enabled,
    mode: profile.mode,
    scope: profile.scope,
    preset: profile.preset,
    effectiveLevel: profile.effectiveLevel,
    profile,
    armorResolution: null,
    shieldResolution: null,
    clothingResolution: null,
    suppressedBigSixItems: [],
    suppressedSpecialAbilityItemIds: [],
    original_book_verified: false,
  };
}

function makeFighter(overrides: Partial<StrikeActorState> = {}): StrikeActorState {
  return {
    actorId: "actor-fighter",
    bab: 9,
    level: 9,
    size: "med",
    abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 1, cha: 0 },
    classes: { fighter: 9 },
    ...overrides,
  };
}

function makeLongsword(overrides: Partial<StrikeItemInput> = {}): StrikeItemInput {
  return {
    id: "wep-longsword",
    name: "Longsword",
    type: "weapon",
    equipped: true,
    weaponSubtype: "1h",
    held: "1h",
    damageDice: "1d8",
    damageTypes: ["slashing"],
    critRange: 19,
    critMultiplier: 2,
    baseTypes: ["longsword"],
    weaponGroups: ["heavy blades"],
    enh: 0,
    masterwork: true,
    proficient: true,
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/*  1. Strike Factory: ABP Isolation & Weapon Attunement Scopes               */
/* -------------------------------------------------------------------------- */

describe("Phase 2 — ABP Strike Attunement & DR Bypass", () => {
  it("preserves strictly zero behavior change when ABP is disabled or absent", () => {
    const sword = makeLongsword({ id: "wep-sword", enh: 1, specialQualities: ["flaming"] });
    const actorAbsent = makeFighter();
    const actorDisabled = makeFighter({
      abpSummary: makeAbpSummary(9, { mode: "disabled" }),
    });

    const strikesAbsent = buildUnifiedStrikes(actorAbsent, [sword], { includeUnarmed: false });
    const strikesDisabled = buildUnifiedStrikes(actorDisabled, [sword], { includeUnarmed: false });

    expect(strikesDisabled).toEqual(strikesAbsent);
    expect(strikesDisabled[0]!.breakdown.attackTotal).toBe(9 + 4 + 1);
    expect(strikesDisabled[0]!.breakdown.damageTotal).toBe(4 + 1);
    expect(strikesDisabled[0]!.damageParts.some((p) => p.label === "Flaming")).toBe(true);
  });

  it("reads ABP state automatically from preparedState.stage4.abpSummary (and direct PreparedActorState)", () => {
    const abpConfig = normalizeAbpConfig({ mode: "standard", preset: "raw_unchained" });
    const prepared = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
      actorId: "pc-abp-pipeline",
      rulesetVariant: "paizo_1pp",
      level: 9,
      bab: 9,
      baseSize: "med",
      baseAbilities: { str: 18, dex: 14, con: 14, int: 10, wis: 12, cha: 10 },
      baseSaves: { fort: 6, ref: 3, will: 3 },
      rules: [],
      baseRollContext: { options: new Set(), values: new Map() },
      abp: {
        config: abpConfig,
        actorKind: "pc",
        selections: {
          weaponAttunement: { mode: "single", primaryItemId: "wep-longsword", secondaryItemId: null, naturalTypes: [] },
        },
      },
    });

    expect(prepared.stage4.abpSummary?.enabled).toBe(true);

    const sword = makeLongsword();
    const viaPreparedDirect = buildUnifiedStrikes(prepared, [sword], { includeUnarmed: false });
    const viaStrikeActor = buildUnifiedStrikes(
      makeFighter({ preparedState: prepared }),
      [sword],
      { includeUnarmed: false },
    );

    // L9 single attunement = +2 enhancement to attack & damage
    expect(viaPreparedDirect[0]!.breakdown.attackTotal).toBe(9 + 4 + 2);
    expect(viaPreparedDirect[0]!.breakdown.damageTotal).toBe(4 + 2);
    expect(viaStrikeActor[0]!.breakdown.attackTotal).toBe(9 + 4 + 2);
    expect(viaStrikeActor[0]!.breakdown.damageTotal).toBe(4 + 2);
    expect(
      viaStrikeActor[0]!.breakdown.attackModifiers.some((m) => m.sourceLabel === "ABP Weapon Attunement (+2)"),
    ).toBe(true);
  });

  it("handles raw single/split, twf_full_parity, weapon_type_group (thrown/double/shield bash), all_wielded_unified, and no_weapon_armor_abp", () => {
    const mainSword = makeLongsword({ id: "wep-main", name: "Main Longsword", held: "1h" });
    const offShort = makeLongsword({
      id: "wep-off",
      name: "Shortsword",
      weaponSubtype: "light",
      held: "offhand",
      damageDice: "1d6",
      damageTypes: ["piercing"],
      baseTypes: ["shortsword"],
      weaponGroups: ["light blades"],
    });

    // 1. raw_single_or_split (single): primary +2, offhand +0 (masterwork +1 atk / +0 dmg)
    const singleSummary = makeAbpSummary(
      9,
      { mode: "standard", preset: "raw_unchained" },
      { weaponAttunement: { mode: "single", primaryItemId: "wep-main", secondaryItemId: null, naturalTypes: [] } },
    );
    const singleStrikes = buildUnifiedStrikes(
      makeFighter({ abpSummary: singleSummary }),
      [mainSword, offShort],
      { includeUnarmed: false, twoWeaponFighting: true },
    );
    expect(singleStrikes[0]!.breakdown.damageTotal).toBe(4 + 2);
    expect(singleStrikes[1]!.breakdown.damageTotal).toBe(2 + 0); // 0.5x Str (+2), no attunement

    // 2. raw_single_or_split (split at L9): +1 / +1
    const splitSummary = makeAbpSummary(
      9,
      { mode: "standard", preset: "raw_unchained" },
      { weaponAttunement: { mode: "split", primaryItemId: "wep-main", secondaryItemId: "wep-off", naturalTypes: [] } },
    );
    const splitStrikes = buildUnifiedStrikes(
      makeFighter({ abpSummary: splitSummary }),
      [mainSword, offShort],
      { includeUnarmed: false, twoWeaponFighting: true },
    );
    expect(splitStrikes[0]!.breakdown.damageTotal).toBe(4 + 1);
    expect(splitStrikes[1]!.breakdown.damageTotal).toBe(2 + 1);

    // 3. twf_full_parity at L9: full +2 / +2 parity on both hands
    const paritySummary = makeAbpSummary(
      9,
      { mode: "standard", preset: "custom", tweaks: { weaponAttunementScope: "twf_full_parity" } },
      { weaponAttunement: { mode: "split", primaryItemId: "wep-main", secondaryItemId: "wep-off", naturalTypes: [] } },
    );
    const parityStrikes = buildUnifiedStrikes(
      makeFighter({ abpSummary: paritySummary }),
      [mainSword, offShort],
      { includeUnarmed: false, twoWeaponFighting: true },
    );
    expect(parityStrikes[0]!.breakdown.damageTotal).toBe(4 + 2);
    expect(parityStrikes[1]!.breakdown.damageTotal).toBe(2 + 2);

    // 4a. weapon_type_group: Thrown weapons (multiple daggers match; longsword does not)
    const dagger1 = makeLongsword({
      id: "wep-dag-1",
      name: "Dagger #1",
      weaponSubtype: "light",
      held: "thrown",
      damageDice: "1d4",
      damageTypes: ["piercing", "slashing"],
      baseTypes: ["dagger"],
      weaponGroups: ["light blades", "thrown"],
      properties: ["fin", "thr"],
    });
    const dagger2 = { ...dagger1, id: "wep-dag-2", name: "Dagger #2" };
    const groupDaggerSummary = makeAbpSummary(
      9,
      { mode: "standard", preset: "custom", tweaks: { weaponAttunementScope: "weapon_type_group" } },
      { weaponAttunement: { mode: "single", primaryItemId: "wep-dag-1", weaponTypeGroup: "dagger", naturalTypes: [] } },
    );
    const thrownStrikes = buildUnifiedStrikes(
      makeFighter({ abpSummary: groupDaggerSummary }),
      [dagger1, dagger2, mainSword],
      { includeUnarmed: false },
    );
    expect(thrownStrikes.find((s) => s.sourceItemId === "wep-dag-1")!.breakdown.damageTotal).toBe(4 + 2);
    expect(thrownStrikes.find((s) => s.sourceItemId === "wep-dag-2")!.breakdown.damageTotal).toBe(4 + 2);
    expect(thrownStrikes.find((s) => s.sourceItemId === "wep-main")!.breakdown.damageTotal).toBe(4 + 0);

    // 4b. weapon_type_group: Double weapon (both main and synthesized :offhand end attuned)
    const quarterstaff = makeLongsword({
      id: "wep-staff",
      name: "Quarterstaff",
      weaponSubtype: "2h",
      held: "1h",
      damageDice: "1d6",
      damageTypes: ["bludgeoning"],
      baseTypes: ["quarterstaff"],
      weaponGroups: ["double", "monk"],
      properties: ["dbl"],
    });
    const groupDoubleSummary = makeAbpSummary(
      9,
      { mode: "standard", preset: "custom", tweaks: { weaponAttunementScope: "weapon_type_group" } },
      { weaponAttunement: { mode: "single", primaryItemId: "wep-staff", weaponTypeGroup: "quarterstaff", naturalTypes: [] } },
    );
    const doubleStrikes = buildUnifiedStrikes(
      makeFighter({ abpSummary: groupDoubleSummary }),
      [quarterstaff],
      { includeUnarmed: false, twoWeaponFighting: true },
    );
    expect(doubleStrikes).toHaveLength(2);
    expect(doubleStrikes[0]!.breakdown.damageTotal).toBe(4 + 2);
    expect(doubleStrikes[1]!.breakdown.damageTotal).toBe(2 + 2); // 0.5x Str (+2) + ABP (+2)

    // 4c. weapon_type_group: Shield bash attuned via "close" / "shield-bash"
    const shieldBash = makeLongsword({
      id: "wep-shield-bash",
      name: "Heavy Steel Shield Bash",
      weaponSubtype: "1h",
      held: "offhand",
      damageDice: "1d4",
      damageTypes: ["bludgeoning"],
      baseTypes: ["heavy shield"],
      weaponGroups: ["close"],
    });
    const groupShieldSummary = makeAbpSummary(
      9,
      { mode: "standard", preset: "custom", tweaks: { weaponAttunementScope: "weapon_type_group" } },
      { weaponAttunement: { mode: "single", primaryItemId: null, weaponTypeGroup: "shield-bash", naturalTypes: [] } },
    );
    const shieldStrikes = buildUnifiedStrikes(
      makeFighter({ abpSummary: groupShieldSummary }),
      [mainSword, shieldBash],
      { includeUnarmed: false, twoWeaponFighting: true },
    );
    expect(shieldStrikes.find((s) => s.sourceItemId === "wep-shield-bash")!.breakdown.damageTotal).toBe(2 + 2);

    // 5. all_wielded_unified: every wielded weapon gets full +2
    const unifiedSummary = makeAbpSummary(
      9,
      { mode: "standard", preset: "custom", tweaks: { weaponAttunementScope: "all_wielded_unified" } },
    );
    const unifiedStrikes = buildUnifiedStrikes(
      makeFighter({ abpSummary: unifiedSummary }),
      [mainSword, offShort, dagger1],
      { includeUnarmed: false, twoWeaponFighting: true },
    );
    expect(unifiedStrikes.find((s) => s.sourceItemId === "wep-main")!.breakdown.damageTotal).toBe(4 + 2);
    expect(unifiedStrikes.find((s) => s.sourceItemId === "wep-off")!.breakdown.damageTotal).toBe(2 + 2);
    expect(unifiedStrikes.find((s) => s.sourceItemId === "wep-dag-1")!.breakdown.damageTotal).toBe(4 + 2);

    // 6. no_weapon_armor_abp (big_four_only): zero weapon attunement applied
    const bigFourSummary = makeAbpSummary(
      9,
      { mode: "standard", preset: "big_four_only" },
      { weaponAttunement: { mode: "single", primaryItemId: "wep-main", naturalTypes: [] } },
    );
    const bigFourStrikes = buildUnifiedStrikes(
      makeFighter({ abpSummary: bigFourSummary }),
      [mainSword],
      { includeUnarmed: false },
    );
    expect(bigFourStrikes[0]!.breakdown.damageTotal).toBe(4);
    expect(bigFourStrikes[0]!.drBypassTraits).not.toContain("magic");
  });

  it("resolves naturalAttackAttunement (raw_none, mark_seifter_split, all_wielded_and_natural) and Monk unarmed strikes", () => {
    const claws: StrikeItemInput = {
      id: "nat-claws",
      name: "2 Claws",
      type: "attack",
      subType: "natural",
      equipped: true,
      damageDice: "1d6",
      damageTypes: ["slashing"],
      naturalPrimary: true,
      naturalCount: 2,
    };
    const bite: StrikeItemInput = {
      id: "nat-bite",
      name: "Bite",
      type: "attack",
      subType: "natural",
      equipped: true,
      damageDice: "1d8",
      damageTypes: ["piercing", "slashing", "bludgeoning"],
      naturalPrimary: true,
      naturalCount: 1,
    };
    const wings: StrikeItemInput = {
      id: "nat-wings",
      name: "2 Wings",
      type: "attack",
      subType: "natural",
      equipped: true,
      damageDice: "1d4",
      damageTypes: ["bludgeoning"],
      naturalPrimary: false,
      naturalCount: 2,
    };

    // 1. raw_none: natural attacks get +0; Monk unarmed gets attunement when explicitly attuned via primaryItemId
    const rawNoneSummary = makeAbpSummary(
      14,
      { mode: "standard", preset: "raw_unchained" },
      { weaponAttunement: { mode: "single", primaryItemId: "unarmed-strike", naturalTypes: [] } },
    );
    const rawNoneStrikes = buildUnifiedStrikes(
      makeFighter({ bab: 14, level: 14, classes: { monk: 14 }, improvedUnarmedStrike: true, abpSummary: rawNoneSummary }),
      [claws, bite],
      { includeUnarmed: true },
    );
    const rawClaw = rawNoneStrikes.find((s) => s.sourceItemId === "nat-claws")!;
    const rawUnarmed = rawNoneStrikes.find((s) => s.category === "unarmed")!;
    expect(rawClaw.breakdown.damageTotal).toBe(4); // no attunement
    expect(rawClaw.drBypassTraits).not.toContain("magic");
    expect(rawUnarmed.breakdown.damageTotal).toBe(4 + 3); // L14 single = +3
    expect(rawUnarmed.drBypassTraits).toEqual(expect.arrayContaining(["magic", "coldIron", "alchemicalSilver"]));

    // 2. mark_seifter_split: Claws + Bite attuned at L14 split (+2), Wings unattuned (+0)
    const seifterSummary = makeAbpSummary(
      14,
      { mode: "standard", preset: "custom", tweaks: { naturalAttackAttunement: "mark_seifter_split" } },
      { weaponAttunement: { mode: "split", naturalTypes: ["claw", "bite"] } },
    );
    const seifterStrikes = buildUnifiedStrikes(
      makeFighter({ bab: 14, level: 14, abpSummary: seifterSummary }),
      [claws, bite, wings],
      { includeUnarmed: false },
    );
    expect(seifterStrikes.find((s) => s.sourceItemId === "nat-claws")!.breakdown.damageTotal).toBe(4 + 2);
    expect(seifterStrikes.find((s) => s.sourceItemId === "nat-bite")!.breakdown.damageTotal).toBe(4 + 2);
    expect(seifterStrikes.find((s) => s.sourceItemId === "nat-wings")!.breakdown.damageTotal).toBe(2 + 0);

    // 3. all_wielded_and_natural (community_recommended): all natural attacks & Monk unarmed get full +4 at L15
    const allNatSummary = makeAbpSummary(15, { mode: "standard", preset: "community_recommended" });
    const allNatStrikes = buildUnifiedStrikes(
      makeFighter({ bab: 15, level: 15, classes: { unchained_monk: 15 }, improvedUnarmedStrike: true, abpSummary: allNatSummary }),
      [claws, bite, wings],
      { includeUnarmed: true },
    );
    expect(allNatStrikes.find((s) => s.sourceItemId === "nat-claws")!.breakdown.damageTotal).toBe(4 + 4);
    expect(allNatStrikes.find((s) => s.sourceItemId === "nat-bite")!.breakdown.damageTotal).toBe(4 + 4);
    expect(allNatStrikes.find((s) => s.sourceItemId === "nat-wings")!.breakdown.damageTotal).toBe(2 + 4);
    expect(allNatStrikes.find((s) => s.category === "unarmed")!.breakdown.damageTotal).toBe(4 + 4);
    expect(allNatStrikes.find((s) => s.sourceItemId === "nat-claws")!.drBypassTraits).toEqual(
      expect.arrayContaining(["magic", "coldIron", "alchemicalSilver", "adamantine"]),
    );
  });

  it("enforces raw_subtract special-ability tax & suppression vs separate_budget and auto-derives specialAbilityEquiv", () => {
    expect(computeWeaponSpecialAbilityEquivalent(["Flaming", "keen", "bane:undead", "adaptive"])).toBe(3);
    expect(computeWeaponSpecialAbilityEquivalent(["flamingBurst", "holy"])).toBe(4);

    // L9 (+2 attunement) with Flaming (+1 equiv) under raw_subtract -> +1 enh, Flaming active
    const rawL9 = makeAbpSummary(
      9,
      { mode: "standard", preset: "raw_unchained" },
      { weaponAttunement: { mode: "single", primaryItemId: "wep-flaming", naturalTypes: [] } },
    );
    const flamingSword = makeLongsword({
      id: "wep-flaming",
      name: "Flaming Longsword",
      specialQualities: ["flaming"],
    });
    const s1 = buildUnifiedStrikes(makeFighter({ abpSummary: rawL9 }), [flamingSword], { includeUnarmed: false })[0]!;
    expect(s1.breakdown.attackTotal).toBe(9 + 4 + 1);
    expect(s1.breakdown.damageTotal).toBe(4 + 1);
    expect(s1.damageParts.some((p) => p.label === "Flaming")).toBe(true);
    expect(s1.drBypassTraits).toContain("magic");

    // L4 (+1 attunement) with Holy (+2 equiv) & Flaming (+1 equiv) under raw_subtract -> specialEquiv (3) > attunement (1):
    // flat enhancement drops to 0 (masterwork +1 atk / +0 dmg), special damage dice AND Holy alignment DR bypass suppressed!
    const rawL4 = makeAbpSummary(
      4,
      { mode: "standard", preset: "raw_unchained" },
      { weaponAttunement: { mode: "single", primaryItemId: "wep-holy", naturalTypes: [] } },
    );
    const holyColdIron = makeLongsword({
      id: "wep-holy",
      name: "Holy Flaming Cold Iron Longsword",
      material: "coldIron",
      specialQualities: ["holy", "flaming"],
      keen: true,
    });
    const sSuppressed = buildUnifiedStrikes(
      makeFighter({ bab: 4, level: 4, abpSummary: rawL4 }),
      [holyColdIron],
      { includeUnarmed: false, options: ["target:alignment:evil"] },
    )[0]!;
    expect(sSuppressed.breakdown.attackTotal).toBe(4 + 4 + 1); // masterwork +1 only
    expect(sSuppressed.breakdown.damageTotal).toBe(4 + 0);
    expect(sSuppressed.damageParts.some((p) => p.label === "Holy")).toBe(false);
    expect(sSuppressed.damageParts.some((p) => p.label === "Flaming")).toBe(false);
    expect(sSuppressed.critThreatMin).toBe(19); // Keen suppressed
    expect(sSuppressed.drBypassTraits).toContain("coldIron"); // physical material preserved!
    expect(sSuppressed.drBypassTraits).not.toContain("good"); // Holy alignment DR bypass suppressed!
    expect(sSuppressed.drBypassTraits).not.toContain("magic");

    // Same weapon at L4 under separate_budget -> full +1 attunement AND Holy + Flaming + Keen active!
    const sepL4 = makeAbpSummary(
      4,
      { mode: "standard", preset: "custom", tweaks: { specialAbilityTaxMode: "separate_budget" } },
      { weaponAttunement: { mode: "single", primaryItemId: "wep-holy", naturalTypes: [] } },
    );
    const sSeparate = buildUnifiedStrikes(
      makeFighter({ bab: 4, level: 4, abpSummary: sepL4 }),
      [holyColdIron],
      { includeUnarmed: false, options: ["target:alignment:evil"] },
    )[0]!;
    expect(sSeparate.breakdown.attackTotal).toBe(4 + 4 + 1);
    expect(sSeparate.breakdown.damageTotal).toBe(4 + 1);
    expect(sSeparate.damageParts.some((p) => p.label === "Holy")).toBe(true);
    expect(sSeparate.damageParts.some((p) => p.label === "Flaming")).toBe(true);
    expect(sSeparate.critThreatMin).toBe(17); // Keen active (19-20 -> 17-20)
    expect(sSeparate.drBypassTraits).toEqual(expect.arrayContaining(["magic", "coldIron", "good"]));

    // Explicit specialAbilityEquiv override on StrikeItemInput
    const explicitEquivSword = makeLongsword({
      id: "wep-holy",
      specialQualities: ["flaming"],
      specialAbilityEquiv: 3, // exceeds L9 +2 attunement under raw_subtract
    });
    const rawL9Explicit = makeAbpSummary(
      9,
      { mode: "standard", preset: "raw_unchained" },
      { weaponAttunement: { mode: "single", primaryItemId: "wep-holy", naturalTypes: [] } },
    );
    const sExplicit = buildUnifiedStrikes(
      makeFighter({ abpSummary: rawL9Explicit }),
      [explicitEquivSword],
      { includeUnarmed: false },
    )[0]!;
    expect(sExplicit.breakdown.damageTotal).toBe(4);
    expect(sExplicit.damageParts.some((p) => p.label === "Flaming")).toBe(false);
  });

  it("respects bigSixItemPolicy (suppress_big_six_bonuses) while preserving Bane +2, Furious +2, and Greater Magic Weapon", () => {
    const suppressSummary = makeAbpSummary(
      9,
      {
        mode: "standard",
        preset: "custom",
        tweaks: {
          specialAbilityTaxMode: "separate_budget",
          bigSixItemPolicy: "suppress_big_six_bonuses",
        },
      },
      { weaponAttunement: { mode: "single", primaryItemId: "wep-legacy", naturalTypes: [] } },
    );

    // Legacy +3 Furious Bane (Undead) Longsword: flat item +3 suppressed -> ABP +2 base,
    // + Bane +2 (vs undead) + Furious +2 (raging) = +6 effective enhancement!
    const legacyWeapon = makeLongsword({
      id: "wep-legacy",
      enh: 3,
      specialQualities: ["furious", "bane:undead"],
    });

    // Without situational triggers: ABP +2 drives enhancement (item +3 suppressed)
    const baseStrike = buildUnifiedStrikes(
      makeFighter({ abpSummary: suppressSummary }),
      [legacyWeapon],
      { includeUnarmed: false },
    )[0]!;
    expect(baseStrike.breakdown.attackTotal).toBe(9 + 4 + 2);
    expect(baseStrike.breakdown.damageTotal).toBe(4 + 2);

    // Unattuned backup +2 weapon: suppressed to +0 under suppress_big_six_bonuses vs kept (+2) under stacking_only
    const backupSword = makeLongsword({ id: "wep-backup", enh: 2 });
    const suppressedBackup = buildUnifiedStrikes(
      makeFighter({ abpSummary: suppressSummary }),
      [backupSword],
      { includeUnarmed: false },
    )[0]!;
    expect(suppressedBackup.breakdown.damageTotal).toBe(4); // flat +2 suppressed
    const stackingOnlySummary = makeAbpSummary(
      9,
      { mode: "standard", preset: "raw_unchained" },
      { weaponAttunement: { mode: "single", primaryItemId: "wep-legacy", naturalTypes: [] } },
    );
    const stackedBackup = buildUnifiedStrikes(
      makeFighter({ abpSummary: stackingOnlySummary }),
      [backupSword],
      { includeUnarmed: false },
    )[0]!;
    expect(stackedBackup.breakdown.damageTotal).toBe(4 + 2);

    // With Bane matched + Raging (Furious): ABP +2 + Bane +2 + Furious +2 = +6!
    const situationalStrike = buildUnifiedStrikes(
      makeFighter({ abpSummary: suppressSummary }),
      [legacyWeapon],
      { includeUnarmed: false, raging: true, options: ["target:type:undead"] },
    )[0]!;
    expect(situationalStrike.breakdown.attackTotal).toBe(9 + 4 + 6);
    expect(situationalStrike.breakdown.damageTotal).toBe(4 + 6);
    expect(situationalStrike.damageParts.some((p) => p.label === "Bane")).toBe(true);
    expect(situationalStrike.drBypassTraits).toEqual(
      expect.arrayContaining(["magic", "coldIron", "alchemicalSilver", "adamantine", "good", "evil", "lawful", "chaotic"]),
    );

    // External Greater Magic Weapon (+4 enhancement) overrides ABP +2 via non-stacking BonusLedger
    const gmwStrike = buildUnifiedStrikes(
      makeFighter({
        abpSummary: suppressSummary,
        bonusEntries: [
          {
            target: "melee",
            value: 4,
            bonusType: "enhancement",
            sourceTag: "spell:greater-magic-weapon",
            sourceLabel: "Greater Magic Weapon (+4)",
          },
          {
            target: "damage",
            value: 4,
            bonusType: "enhancement",
            sourceTag: "spell:greater-magic-weapon",
            sourceLabel: "Greater Magic Weapon (+4)",
          },
        ],
      }),
      [legacyWeapon],
      { includeUnarmed: false },
    )[0]!;
    expect(gmwStrike.breakdown.attackTotal).toBe(9 + 4 + 4);
    expect(gmwStrike.breakdown.damageTotal).toBe(4 + 4);
    expect(gmwStrike.breakdown.shadowed.some((s) => s.sourceTag === "weapon:enh:wep-legacy")).toBe(true);
    // Per CRB p. 309, GMW does not grant +4 adamantine DR bypass (ABP +2 only grants magic)
    expect(gmwStrike.drBypassTraits).toContain("magic");
    expect(gmwStrike.drBypassTraits).not.toContain("adamantine");
  });

  it("feeds ABP effectiveEnh into collectDrBypassTraits for +1/+3/+4/+5 DR bypass thresholds", () => {
    const testTier = (level: number) => {
      const summary = makeAbpSummary(
        level,
        { mode: "standard", preset: "community_recommended" },
      );
      return buildUnifiedStrikes(
        makeFighter({ bab: level, level, abpSummary: summary }),
        [makeLongsword()],
        { includeUnarmed: true },
      );
    };

    // L4 -> +1 (magic only)
    const [w4, u4] = testTier(4);
    expect(w4!.drBypassTraits).toContain("magic");
    expect(w4!.drBypassTraits).not.toContain("coldIron");
    expect(u4!.drBypassTraits).toContain("magic");

    // L14 -> +3 (magic, coldIron, alchemicalSilver)
    const [w14, u14] = testTier(14);
    expect(w14!.drBypassTraits).toEqual(expect.arrayContaining(["magic", "coldIron", "alchemicalSilver"]));
    expect(w14!.drBypassTraits).not.toContain("adamantine");
    expect(u14!.drBypassTraits).toEqual(expect.arrayContaining(["magic", "coldIron", "alchemicalSilver"]));

    // L15 -> +4 (+ adamantine DR bypass, while physical hardness ignore stays false)
    const [w15, u15] = testTier(15);
    expect(w15!.drBypassTraits).toEqual(expect.arrayContaining(["magic", "coldIron", "alchemicalSilver", "adamantine"]));
    expect(w15!.isActualAdamantine).toBe(false);
    expect(w15!.drBypassTraits).not.toContain("good");
    expect(u15!.drBypassTraits).toContain("adamantine");

    // L17 -> +5 (+ alignment DR bypass: good/evil/lawful/chaotic)
    const [w17, u17] = testTier(17);
    expect(w17!.drBypassTraits).toEqual(
      expect.arrayContaining(["magic", "coldIron", "alchemicalSilver", "adamantine", "good", "evil", "lawful", "chaotic"]),
    );
    expect(u17!.drBypassTraits).toEqual(
      expect.arrayContaining(["magic", "coldIron", "alchemicalSilver", "adamantine", "good", "evil", "lawful", "chaotic"]),
    );

    // no_magic_items shifts effective level by +2 (L15 -> eff L17 -> +5 alignment DR bypass)
    const noMagicL15 = makeAbpSummary(15, { mode: "no_magic_items", preset: "community_recommended" });
    const [wNoMagic] = buildUnifiedStrikes(
      makeFighter({ bab: 15, level: 15, abpSummary: noMagicL15 }),
      [makeLongsword()],
      { includeUnarmed: false },
    );
    expect(wNoMagic!.breakdown.damageTotal).toBe(4 + 5);
    expect(wNoMagic!.drBypassTraits).toEqual(
      expect.arrayContaining(["magic", "coldIron", "alchemicalSilver", "adamantine", "good", "evil", "lawful", "chaotic"]),
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  2. Enchantment Pricing, WBL & Hybrid Item Discounts                       */
/* -------------------------------------------------------------------------- */

describe("Phase 2 — ABP Enchantment Pricing, WBL & Hybrid Discounts", () => {
  it("preserves standard 1PP pricing when abpMode is omitted or disabled", () => {
    const failed1pp = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 0,
      specialAbilityIds: ["flaming"],
      basePriceGp: 15,
    });
    expect(failed1pp.legal).toBe(false);
    expect(failed1pp.errors.some((e) => e.includes("minimum +1 enhancement bonus"))).toBe(true);

    const disabledExplicit = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 1,
      specialAbilityIds: ["flaming"],
      basePriceGp: 15,
      abpMode: "disabled",
    });
    expect(disabledExplicit.legal).toBe(true);
    expect(disabledExplicit.enhancementCostGp).toBe(8_000); // (1+1)^2 * 2000
    expect(disabledExplicit.totalPriceGp).toBe(15 + 300 + 8_000);
  });

  it("waives +1 minimum under ABP, prices special-ability-only items by spec^2 * mult, and rejects flat baseEnhancement > 0", () => {
    // Flaming (+1) Cold Iron Longsword under ABP standard: 1^2 * 2000 + 30 base + 300 mwk + 2000 cold iron surcharge
    const flamingColdIron = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 0,
      specialAbilityIds: ["flaming"],
      basePriceGp: 30,
      materialId: "coldIron",
      abpMode: "standard",
      specialAbilityTaxMode: "raw_subtract",
    });
    expect(flamingColdIron.legal).toBe(true);
    expect(flamingColdIron.specialBonusEquivalent).toBe(1);
    expect(flamingColdIron.masterworkCostGp).toBe(300);
    expect(flamingColdIron.enhancementCostGp).toBe(2_000);
    expect(flamingColdIron.materialSurchargeGp).toBe(2_000);
    expect(flamingColdIron.totalPriceGp).toBe(4_330);

    // Flaming (+1) + Keen (+1) Mithral Scimitar under ABP separate_budget: 2^2 * 2000 + 0 mwk (mithral includes mwk)
    const flamingKeen = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 0,
      specialAbilityIds: ["flaming", "keen"],
      damageTypes: ["slashing"],
      basePriceGp: 515,
      materialId: "mithral",
      abpMode: "standard",
      specialAbilityTaxMode: "separate_budget",
    });
    expect(flamingKeen.legal).toBe(true);
    expect(flamingKeen.specialBonusEquivalent).toBe(2);
    expect(flamingKeen.masterworkCostGp).toBe(0);
    expect(flamingKeen.enhancementCostGp).toBe(8_000);
    expect(flamingKeen.totalPriceGp).toBe(8_515);

    // Armor special-ability-only (Fortification Light = +1 -> 1^2 * 1000 = 1000 gp + 150 mwk + 200 base)
    const fortArmor = evaluateEnchantmentBudget({
      kind: "armor",
      baseEnhancement: 0,
      specialAbilityIds: ["fortificationLight"],
      basePriceGp: 200,
      abpMode: "standard",
    });
    expect(fortArmor.legal).toBe(true);
    expect(fortArmor.enhancementCostGp).toBe(1_000);
    expect(fortArmor.masterworkCostGp).toBe(150);
    expect(fortArmor.totalPriceGp).toBe(1_350);

    // Shield special-ability-only (Bashing = +1 -> 1^2 * 1000 = 1000 gp + 150 mwk + 20 base)
    const bashingShield = evaluateEnchantmentBudget({
      kind: "shield",
      baseEnhancement: 0,
      specialAbilityIds: ["bashing"],
      basePriceGp: 20,
      abpMode: "standard",
    });
    expect(bashingShield.legal).toBe(true);
    expect(bashingShield.enhancementCostGp).toBe(1_000);
    expect(bashingShield.masterworkCostGp).toBe(150);
    expect(bashingShield.totalPriceGp).toBe(1_170);

    // Flat-gp-only armor special ability (Glamered = 2700 gp flat, 0 equiv)
    const glameredArmor = evaluateEnchantmentBudget({
      kind: "armor",
      baseEnhancement: 0,
      specialAbilityIds: ["glamered"],
      basePriceGp: 100,
      abpMode: "standard",
    });
    expect(glameredArmor.legal).toBe(true);
    expect(glameredArmor.enhancementCostGp).toBe(0);
    expect(glameredArmor.flatAbilityCostGp).toBe(2_700);
    expect(glameredArmor.totalPriceGp).toBe(100 + 150 + 2_700);

    // Flat baseEnhancement > 0 purchase is REJECTED under ABP
    const flatRejected = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 2,
      specialAbilityIds: ["flaming"],
      basePriceGp: 15,
      abpMode: "standard",
      specialAbilityTaxMode: "separate_budget",
    });
    expect(flatRejected.legal).toBe(false);
    expect(flatRejected.errors.some((e) => e.includes("no_weapon_armor_abp"))).toBe(true);

    // Under no_weapon_armor_abp (Big Four Only), flat enhancement + standard 1PP rules are restored!
    const bigFourWeapon = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 2,
      specialAbilityIds: ["flaming"],
      basePriceGp: 15,
      abpMode: "standard",
      specialAbilityTaxMode: "no_weapon_armor_abp",
    });
    expect(bigFourWeapon.legal).toBe(true);
    expect(bigFourWeapon.enhancementCostGp).toBe(18_000); // (2+1)^2 * 2000
    expect(bigFourWeapon.totalPriceGp).toBe(15 + 300 + 18_000);
  });

  it("re-exports computeAbpWblGp and computeHybridItemAbpDiscountGp from materials-and-enchantments.ts", () => {
    const disabledCfg = normalizeAbpConfig({ mode: "disabled" });
    const standardCfg = normalizeAbpConfig({ mode: "standard", preset: "raw_unchained" });
    const bigFourCfg = normalizeAbpConfig({ mode: "standard", preset: "big_four_only" });
    const noMagicCfg = normalizeAbpConfig({ mode: "no_magic_items", preset: "raw_unchained" });

    // Level 10 CRB WBL = 62,000 gp
    expect(computeAbpWblGp(10, disabledCfg)).toBe(62_000);
    expect(computeAbpWblGp(10, standardCfg)).toBe(31_000); // 50%
    expect(computeAbpWblGp(10, bigFourCfg)).toBe(46_500); // 75%
    expect(computeAbpWblGp(10, noMagicCfg)).toBe(0);      // 0%

    // Belt of Dwarvenkind (14,900 gp, includes +2 Con = 4,000 gp component)
    const beltDiscount = computeHybridItemAbpDiscountGp({
      basePriceGp: 14_900,
      config: standardCfg,
      abilityEnhancementBonuses: { con: 2 },
    });
    expect(beltDiscount.discountGp).toBe(4_000);
    expect(beltDiscount.discountedPriceGp).toBe(10_900);
    expect(beltDiscount.strippedComponents).toContain("con enhancement +2");
  });
});

/* -------------------------------------------------------------------------- */
/*  3. Class-Feature Compensation (Arcane Pool, Divine Bond, Sacred, Legacy)  */
/* -------------------------------------------------------------------------- */

describe("Phase 2 — ABP Class-Feature Compensation in WeaponEnhancementBudget", () => {
  const rawAbpConfig: AbpRulesConfig = normalizeAbpConfig({
    mode: "standard",
    preset: "raw_unchained",
  });
  const compAbpConfig: AbpRulesConfig = normalizeAbpConfig({
    mode: "standard",
    preset: "community_recommended", // classFeatureCompensation: "convert_to_special_abilities"
  });
  const bigFourAbpConfig: AbpRulesConfig = normalizeAbpConfig({
    mode: "standard",
    preset: "big_four_only",
  });

  it("converts overlapping Magus Arcane Pool points 1-for-1 into special abilities under convert_to_special_abilities", () => {
    // L9 Magus (+3 Arcane Pool) on mundane Scimitar with ABP +2 Weapon Attunement, requesting Flaming + Frost + Keen (3 pts)
    const rawRes = evaluateWeaponEnhancementBudget({
      baseNumericEnh: 0,
      pointBudget: 3,
      classLevel: 9,
      selectedProperties: ["flaming", "frost", "keen"],
      abpConfig: rawAbpConfig,
      abpWeaponAttunement: 2,
    });
    expect(rawRes.valid).toBe(false);
    expect(rawRes.abpCompensationApplied).toBe(false);
    expect(rawRes.convertedSpecialAbilityPoints).toBe(0);

    const compRes = evaluateWeaponEnhancementBudget({
      baseNumericEnh: 0,
      pointBudget: 3,
      classLevel: 9,
      selectedProperties: ["flaming", "frost", "keen"],
      abpConfig: compAbpConfig,
      abpWeaponAttunement: 2,
    });
    expect(compRes.valid).toBe(true);
    expect(compRes.abpCompensationApplied).toBe(true);
    expect(compRes.finalNumericEnh).toBe(2);
    expect(compRes.addedNumericEnh).toBe(0);
    expect(compRes.spentPoints).toBe(3);
    expect(compRes.convertedSpecialAbilityPoints).toBe(2);
    expect(compRes.totalEquivalentBonus).toBe(5);
    expect(compRes.appliedProperties.map((p) => p.key)).toEqual(["flaming", "frost", "keen"]);
  });

  it("enforces +5 flat / +10 total caps and converts overflowing numeric allocations cleanly", () => {
    // L17 Magus (+5 pool) on ABP +5 weapon: all 5 pts convert into Vorpal (+5) -> +5 flat / +10 total!
    const exactCap = evaluateWeaponEnhancementBudget({
      baseNumericEnh: 0,
      pointBudget: 5,
      classLevel: 17,
      selectedProperties: ["vorpal"],
      abpConfig: compAbpConfig,
      abpWeaponAttunement: 5,
    });
    expect(exactCap.valid).toBe(true);
    expect(exactCap.finalNumericEnh).toBe(5);
    expect(exactCap.totalEquivalentBonus).toBe(10);
    expect(exactCap.convertedSpecialAbilityPoints).toBe(5);

    // Adding Vorpal (+5) on a weapon that ALREADY has +2 base special abilities exceeds +10 total cap!
    const overCap = evaluateWeaponEnhancementBudget({
      baseNumericEnh: 0,
      baseSpecialEquivalent: 2,
      pointBudget: 5,
      classLevel: 17,
      selectedProperties: ["vorpal"],
      abpConfig: compAbpConfig,
      abpWeaponAttunement: 5,
    });
    expect(overCap.valid).toBe(false);
    expect(overCap.totalEquivalentBonus).toBe(12);
    expect(overCap.errors.some((e) => e.includes("exceeds PF1e maximum of +10"))).toBe(true);

    // Explicit allocatedNumericEnh: 2 on ABP +4 weapon (budget 3) caps flat at +5 (+1 added) and converts 1 pt into Flaming+Frost (2 pts)
    const overflowConvert = evaluateWeaponEnhancementBudget({
      baseNumericEnh: 0,
      pointBudget: 3,
      classLevel: 14,
      allocatedNumericEnh: 2,
      selectedProperties: ["flaming", "frost"],
      abpConfig: compAbpConfig,
      abpWeaponAttunement: 4,
    });
    expect(overflowConvert.valid).toBe(true);
    expect(overflowConvert.addedNumericEnh).toBe(1);
    expect(overflowConvert.finalNumericEnh).toBe(5);
    expect(overflowConvert.spentPoints).toBe(3);
    expect(overflowConvert.totalEquivalentBonus).toBe(7);
    expect(overflowConvert.convertedSpecialAbilityPoints).toBe(2);
  });

  it("supports Paladin Divine Bond, Warpriest Sacred Weapon, and Occultist Legacy Weapon under ABP compensation", () => {
    // Paladin L11 Divine Bond (+3 budget) on ABP +2 weapon -> Holy (+2) + Merciful (+1)
    const paladinBond = evaluateWeaponEnhancementBudget({
      baseNumericEnh: 0,
      pointBudget: 3,
      classLevel: 11,
      selectedProperties: ["holy", "merciful"],
      abpConfig: compAbpConfig,
      abpWeaponAttunement: 2,
    });
    expect(paladinBond.valid).toBe(true);
    expect(paladinBond.finalNumericEnh).toBe(2);
    expect(paladinBond.totalEquivalentBonus).toBe(5);
    expect(paladinBond.appliedProperties.map((p) => p.key)).toEqual(["holy", "merciful"]);

    // Warpriest L4 Sacred Weapon (+1 budget) on ABP +1 weapon -> converts to Flaming (+1)
    const wp4 = evaluateWarpriestSacredWeapon({
      warpriestLevel: 4,
      baseWeaponEnh: 0,
      selectedProperties: ["flaming"],
      abpConfig: compAbpConfig,
      abpWeaponAttunement: 1,
    });
    expect(wp4.budgetResolution.valid).toBe(true);
    expect(wp4.budgetResolution.finalNumericEnh).toBe(1);
    expect(wp4.budgetResolution.totalEquivalentBonus).toBe(2);
    expect(wp4.budgetResolution.convertedSpecialAbilityPoints).toBe(1);

    // Occultist L4 Legacy Weapon (+1 budget) on ABP +1 weapon -> converts to Bane (+1)
    const occultistLegacy = evaluateWeaponEnhancementBudget({
      baseNumericEnh: 0,
      pointBudget: 1,
      classLevel: 4,
      selectedProperties: ["bane"],
      abpConfig: compAbpConfig,
      abpWeaponAttunement: 1,
    });
    expect(occultistLegacy.valid).toBe(true);
    expect(occultistLegacy.finalNumericEnh).toBe(1);
    expect(occultistLegacy.totalEquivalentBonus).toBe(2);
    expect(occultistLegacy.appliedProperties.map((p) => p.key)).toEqual(["bane"]);

    // Big Four Only (no_weapon_armor_abp) disables ABP class-feature compensation
    const bigFourCheck = evaluateWeaponEnhancementBudget({
      baseNumericEnh: 0,
      pointBudget: 3,
      classLevel: 11,
      selectedProperties: ["holy", "merciful"],
      abpConfig: bigFourAbpConfig,
      abpWeaponAttunement: 2,
    });
    expect(bigFourCheck.valid).toBe(false);
    expect(bigFourCheck.abpCompensationApplied).toBeUndefined();

    // Before Weapon Attunement unlocks (abpWeaponAttunement: 0), compensation does not waive +1 numeric requirement
    const zeroAttune = evaluateWeaponEnhancementBudget({
      baseNumericEnh: 0,
      pointBudget: 1,
      classLevel: 5,
      allocatedNumericEnh: 0,
      selectedProperties: ["flaming"],
      abpConfig: compAbpConfig,
      abpWeaponAttunement: 0,
    });
    expect(zeroAttune.valid).toBe(false);
    expect(zeroAttune.abpCompensationApplied).toBe(false);
    expect(zeroAttune.convertedSpecialAbilityPoints).toBe(0);
  });
});
