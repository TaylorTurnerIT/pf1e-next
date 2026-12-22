/**
 * Wave C3 Stage-2 Integration Tests.
 *
 * Verifies:
 * 1. `loadCompiledRuleIndex()` loads real `compiled_equipment_catalog.json` +
 *    `curated_consumables.json` + `manifest.json` with exact O(1) lookups
 *    (`Longsword`, `Full Plate`, `Antitoxin`, `bane`, `fortificationHeavy`)
 *    and zero regressions on partial test bundles.
 * 2. Clean barrel exports from `module/rules/index.ts` and `module/combat-next/index.ts`.
 * 3. End-to-end `buildUnifiedStrikes()` -> `strikeDamagePartsToInstances()` ->
 *    `resolveAction()` -> `resolveDamagePipeline()` for:
 *    - `Flaming Burst` on a ×5 weapon capped at `3d10` on confirmed crit (`0` on normal hit).
 *    - `Merciful` nonlethal flag propagated cleanly into audit lines & `nonlethalDamage`.
 *    - `Vicious` self-backlash metadata & rolled `selfBacklashDamage` on hit (`0` on miss).
 *    - `Ghost Touch` armor/shield defending against incorporeal touch attacks
 *      (while normal armor does NOT).
 *    - `Brilliant Energy` harmless against Construct/Undead (0 damage even on nat 20)
 *      while ignoring armor/shield AC against living foes.
 *
 * Provenance: original_book_verified: false.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  ARMOR_SHIELD_ENCHANTMENTS,
  COMPILED_PACK_FILENAMES,
  SPECIAL_MATERIALS,
  WEAPON_ENCHANTMENTS,
  createCompiledRuleIndex,
  evaluateAcceleratedDrinker,
  evaluateAlchemicalAllocation,
  evaluateArmorMaterialProfile,
  evaluateBrewPotionLegality,
  evaluateBurstCritBonusDice,
  evaluateEnchantmentBudget,
  evaluateMetamagicRodUse,
  evaluateSpellItemActivation,
  evaluateWeaponBlanch,
  evaluateWeaponMaterialProfile,
  loadCompiledRuleIndex,
  validateRuleElement,
  type CompiledOverridesManifest,
} from "../../module/rules/index";
import {
  buildTargetCombatProfileFromToken,
  buildUnifiedStrikes,
  computeEffectiveTouchAc,
  createSequenceRng,
  extractActorDefenses,
  resolveAction,
  resolveDamagePipeline,
  resolveSingleAttack,
  strikeDamagePartsToInstances,
  type StrikeActorState,
  type StrikeItemInput,
} from "../../module/combat-next/index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const OVERRIDES_DIR = path.join(REPO_ROOT, "packs", "next-overrides");

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

function makeFighter(overrides: Partial<StrikeActorState> = {}): StrikeActorState {
  return {
    actorId: "actor-c3-s2",
    bab: 11,
    level: 11,
    size: "med",
    abilityMods: {
      str: 4,
      dex: 2,
      con: 2,
      int: 0,
      wis: 1,
      cha: 0,
    },
    ...overrides,
  };
}

function makeWeapon(overrides: Partial<StrikeItemInput> & { id: string; name: string }): StrikeItemInput {
  return {
    type: "weapon",
    equipped: true,
    carried: true,
    enabled: true,
    weaponSubtype: "1h",
    held: "1h",
    enh: 1,
    damageDice: "1d8",
    damageTypes: ["slashing"],
    critRange: 20,
    critMultiplier: 2,
    ...overrides,
  };
}

describe("Wave C3 Stage-2 Integration", () => {
  describe("1. CompiledRuleIndex loads real equipment catalog + consumables + manifest", () => {
    it("serves O(1) lookups for Longsword, Full Plate, Antitoxin, bane, and fortificationHeavy", async () => {
      const index = await loadCompiledRuleIndex((filename) =>
        readJson(path.join(OVERRIDES_DIR, filename)),
      );
      const manifest = readJson<CompiledOverridesManifest>(
        path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.manifest),
      );
      const stats = index.getStats();

      expect(index.original_book_verified).toBe(false);
      expect(manifest.original_book_verified).toBe(false);
      expect(manifest.files[COMPILED_PACK_FILENAMES.equipmentCatalog]?.bytes).toBeGreaterThan(0);
      expect(manifest.files[COMPILED_PACK_FILENAMES.curatedConsumables]?.bytes).toBeGreaterThan(0);
      expect(stats.equipmentCatalogCount).toBe(manifest.counts.equipmentCatalogEntries);
      expect(stats.equipmentCatalogCount).toBeGreaterThan(2000);
      expect(stats.curatedConsumableCount).toBe(manifest.counts.curatedConsumables);
      expect(stats.curatedConsumableCount).toBe(index.getAllCuratedConsumables().length);
      expect(stats.curatedConsumableCount).toBeGreaterThanOrEqual(50);

      const longsword = index.getCompiledEquipmentEntry("Longsword");
      expect(longsword).toBeDefined();
      expect(longsword?.name).toBe("Longsword");
      expect(longsword?.uuid).toMatch(/^Compendium\.pf1-next\.weapons-and-ammo\.Item\./);
      expect(longsword?.original_book_verified).toBe(false);

      const fullPlate = index.getCompiledEquipmentEntry("Full Plate");
      expect(fullPlate).toBeDefined();
      expect(fullPlate?.name).toBe("Full Plate");
      expect(fullPlate?.armorAc).toBe(9);
      expect(fullPlate?.uuid).toMatch(/^Compendium\.pf1-next\.armors-and-shields\.Item\./);
      expect(fullPlate?.original_book_verified).toBe(false);

      const antitoxin = index.getCuratedConsumable("Antitoxin");
      expect(antitoxin).toBeDefined();
      expect(antitoxin?.name).toBe("Antitoxin");
      expect(antitoxin?.uuid).toMatch(/^Compendium\.pf1-next\.items\./);
      expect(antitoxin?.original_book_verified).toBe(false);
      expect(antitoxin?.rules.length).toBeGreaterThan(0);
      for (const rule of antitoxin!.rules) {
        expect(validateRuleElement(rule).valid).toBe(true);
      }

      const bane = index.getCuratedEquipmentOverlay("bane");
      expect(bane).toBeDefined();
      expect(bane?.id).toBe("bane");
      expect(bane?.original_book_verified).toBe(false);
      expect(bane?.rules.length).toBeGreaterThan(0);
      for (const rule of bane!.rules) {
        expect(validateRuleElement(rule).valid).toBe(true);
      }

      const fortHeavy = index.getCuratedEquipmentOverlay("fortificationHeavy");
      expect(fortHeavy).toBeDefined();
      expect(fortHeavy?.id).toBe("fortificationHeavy");
      expect(fortHeavy?.original_book_verified).toBe(false);
      expect(fortHeavy?.rules.length).toBeGreaterThan(0);
      for (const rule of fortHeavy!.rules) {
        expect(validateRuleElement(rule).valid).toBe(true);
      }

      // Cross-check manifest counts match Stage 2G totals
      expect(manifest.counts.curatedEquipmentOverlayRules).toBe(65);
      expect(manifest.counts.curatedConsumableRules).toBe(106);
      expect(manifest.counts.invalidRuleElements).toBe(0);
      expect(manifest.counts.danglingLegacyPf1Uuids).toBe(0);
    });

    it("keeps partial test bundles and empty indexes safe with zero regressions", () => {
      const empty = createCompiledRuleIndex({});
      expect(empty.getStats().equipmentCatalogCount).toBe(0);
      expect(empty.getStats().curatedConsumableCount).toBe(0);
      expect(empty.getCompiledEquipmentEntry("Longsword")).toBeUndefined();
      expect(empty.getCuratedEquipmentOverlay("bane")).toBeUndefined();
      expect(empty.getCuratedConsumable("Antitoxin")).toBeUndefined();
      expect(empty.getAllCuratedConsumables()).toEqual([]);

      const partial = createCompiledRuleIndex({
        manifest: {
          schemaVersion: "1.0.0",
          compiler: "test",
          irVersion: "3.4.0",
          irTotalRecords: 0,
          original_book_verified: false,
          counts: {},
          files: {},
        },
      });
      expect(partial.getStats().equipmentCatalogCount).toBe(0);
      expect(partial.getStats().curatedConsumableCount).toBe(0);
    });
  });

  describe("2. Barrel exports from module/rules/index.ts and module/combat-next/index.ts", () => {
    it("exports materials, enchantments, and consumables engines from module/rules/index.ts", () => {
      expect(SPECIAL_MATERIALS.adamantine).toBeDefined();
      expect(WEAPON_ENCHANTMENTS.flamingBurst).toBeDefined();
      expect(ARMOR_SHIELD_ENCHANTMENTS.fortificationHeavy).toBeDefined();
      expect(typeof evaluateArmorMaterialProfile).toBe("function");
      expect(typeof evaluateWeaponMaterialProfile).toBe("function");
      expect(typeof evaluateEnchantmentBudget).toBe("function");
      expect(evaluateBurstCritBonusDice(2)).toBe("1d10");
      expect(evaluateBurstCritBonusDice(3)).toBe("2d10");
      expect(evaluateBurstCritBonusDice(4)).toBe("3d10");
      expect(evaluateBurstCritBonusDice(5)).toBe("3d10");
      expect(typeof evaluateBrewPotionLegality).toBe("function");
      expect(typeof evaluateAlchemicalAllocation).toBe("function");
      expect(typeof evaluateAcceleratedDrinker).toBe("function");
      expect(typeof evaluateSpellItemActivation).toBe("function");
      expect(typeof evaluateMetamagicRodUse).toBe("function");
      expect(typeof evaluateWeaponBlanch).toBe("function");
    });

    it("exports computeEffectiveTouchAc and combat pipeline helpers from module/combat-next/index.ts", () => {
      expect(typeof computeEffectiveTouchAc).toBe("function");
      expect(typeof buildTargetCombatProfileFromToken).toBe("function");
      expect(typeof extractActorDefenses).toBe("function");
      expect(typeof strikeDamagePartsToInstances).toBe("function");
      expect(typeof buildUnifiedStrikes).toBe("function");
      expect(typeof resolveAction).toBe("function");
      expect(typeof resolveSingleAttack).toBe("function");
      expect(typeof resolveDamagePipeline).toBe("function");
    });
  });

  describe("3. End-to-end live combat wiring", () => {
    it("caps Flaming Burst crit-burst bonus dice at 3d10 on a x5 weapon (0 burst on normal hit)", () => {
      const actor = makeFighter();
      const weapon = makeWeapon({
        id: "w-x5-burst",
        name: "+1 Flaming Burst Heavy Pick (x5)",
        specialQualities: ["flamingBurst"],
        critRange: 20,
        critMultiplier: 5,
        damageDice: "1d6",
        damageTypes: ["piercing"],
      });
      const [strike] = buildUnifiedStrikes(actor, [weapon], { includeUnarmed: false, includeManeuvers: false });
      expect(strike).toBeDefined();
      const instances = strikeDamagePartsToInstances(strike!.damageParts);

      // Normal hit: no crit-burst audit line at all
      const normalHit = resolveSingleAttack({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: strike!.iterativeBonuses[0]!,
        critThreatMin: 20,
        critMultiplier: 5,
        damageInstances: instances,
        target: { tokenId: "t-dummy", name: "Dummy", ac: 10, touchAc: 10, flatFootedAc: 10 },
        // d20=12 (hit), weapon 1d6=4, flaming 1d6=3
        rng: createSequenceRng([12, 4, 3]),
      });
      expect(normalHit.attacks[0]!.hitStatus).toBe("hit");
      const normalBurstLines = normalHit.attacks[0]!.damage!.auditLines.filter((l) => l.category === "crit-burst");
      expect(normalBurstLines).toHaveLength(0);

      // Confirmed crit on x5 weapon: crit-burst MUST be capped at 3d10 (NEVER 4d10!)
      const critHit = resolveSingleAttack({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: strike!.iterativeBonuses[0]!,
        critThreatMin: 20,
        critMultiplier: 5,
        damageInstances: instances,
        target: { tokenId: "t-dummy", name: "Dummy", ac: 10, touchAc: 10, flatFootedAc: 10 },
        // d20=20 (threat), confirm=15 (confirm), weapon 1d6=3, 4x crit weapon 1d6=[2,2,2,2],
        // flaming 1d6=4, flaming burst 3d10=[7,8,9] (total 24; a 4th d10 would throw RNG exhaustion!)
        rng: createSequenceRng([20, 15, 3, 2, 2, 2, 2, 4, 7, 8, 9]),
      });
      expect(critHit.attacks[0]!.hitStatus).toBe("critical-hit");
      const critBurstLine = critHit.attacks[0]!.damage!.auditLines.find((l) => l.category === "crit-burst");
      expect(critBurstLine).toBeDefined();
      expect(critBurstLine?.formula).toBe("3×(1d10)");
      expect(critBurstLine?.rolls).toEqual([7, 8, 9]);
      expect(critBurstLine?.rawAmount).toBe(24);
    });

    it("propagates Merciful nonlethal flag cleanly into damage-pipeline auditLines and nonlethalDamage", () => {
      const actor = makeFighter();
      const weapon = makeWeapon({
        id: "w-merciful",
        name: "+1 Merciful Longsword",
        specialQualities: ["merciful"],
        mercifulActive: true,
      });
      const [strike] = buildUnifiedStrikes(actor, [weapon], { includeUnarmed: false, includeManeuvers: false });
      expect(strike?.nonlethal).toBe(true);
      const instances = strikeDamagePartsToInstances(strike!.damageParts);

      const res = resolveSingleAttack({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: strike!.iterativeBonuses[0]!,
        damageInstances: instances,
        target: { tokenId: "t-bandit", name: "Bandit", ac: 10, touchAc: 10, flatFootedAc: 10 },
        // d20=12 (hit), weapon 1d8=5, merciful 1d6=4
        rng: createSequenceRng([12, 5, 4]),
      });
      expect(res.attacks[0]!.hitStatus).toBe("hit");
      const dmg = res.attacks[0]!.damage!;
      expect(dmg.auditLines.every((l) => l.nonlethal === true)).toBe(true);
      expect(dmg.nonlethalDamage).toBe(dmg.finalHpDamage);
      expect(dmg.nonlethalDamage).toBeGreaterThan(0);
    });

    it("forwards Vicious selfBacklashFormula and rolls 1d6 backlash on hit (0 on miss)", () => {
      const actor = makeFighter();
      const weapon = makeWeapon({
        id: "w-vicious",
        name: "+1 Vicious Longsword",
        specialQualities: ["vicious"],
      });
      const [strike] = buildUnifiedStrikes(actor, [weapon], { includeUnarmed: false, includeManeuvers: false });
      expect(strike?.selfBacklashFormula).toBe("1d6");
      const instances = strikeDamagePartsToInstances(strike!.damageParts);

      // On hit: rolls 1d6 backlash
      const hitRes = resolveSingleAttack({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: strike!.iterativeBonuses[0]!,
        selfBacklashFormula: strike!.selfBacklashFormula,
        damageInstances: instances,
        target: { tokenId: "t-orc", name: "Orc", ac: 12, touchAc: 10, flatFootedAc: 10 },
        // d20=14 (hit), weapon 1d8=5, vicious 2d6=[4,3], backlash 1d6=6
        rng: createSequenceRng([14, 5, 4, 3, 6]),
      });
      expect(hitRes.attacks[0]!.hitStatus).toBe("hit");
      expect(hitRes.attacks[0]!.selfBacklashFormula).toBe("1d6");
      expect(hitRes.attacks[0]!.selfBacklashDamage).toBe(6);

      // On miss: backlash MUST be 0 and consume no backlash die
      const missRes = resolveSingleAttack({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: strike!.iterativeBonuses[0]!,
        selfBacklashFormula: strike!.selfBacklashFormula,
        damageInstances: instances,
        target: { tokenId: "t-orc", name: "Orc", ac: 35, touchAc: 10, flatFootedAc: 35 },
        rng: createSequenceRng([5]),
      });
      expect(missRes.attacks[0]!.hitStatus).toBe("miss");
      expect(missRes.attacks[0]!.selfBacklashFormula).toBe("1d6");
      expect(missRes.attacks[0]!.selfBacklashDamage).toBe(0);
    });

    it("applies Ghost Touch armor/shield AC against incorporeal touch attacks (normal armor does not)", () => {
      const ghostTouchToken = {
        id: "tok-gt",
        name: "Paladin (Ghost Touch)",
        actor: {
          system: {
            attributes: {
              ac: {
                normal: { total: 22 },
                touch: { total: 11 },
                flatFooted: { total: 21 },
              },
            },
          },
          items: [
            {
              name: "+1 Ghost Touch Full Plate",
              type: "equipment",
              system: {
                subType: "armor",
                equipped: true,
                armor: { value: 9, enh: 1 },
                specialQualities: ["ghostTouch"],
              },
            },
          ],
        },
      };
      const gtTarget = buildTargetCombatProfileFromToken(ghostTouchToken)!;
      expect(gtTarget).not.toBeNull();
      expect(gtTarget.touchAc).toBe(11);
      expect(gtTarget.ghostTouchArmorBonus).toBe(10);
      expect(computeEffectiveTouchAc(gtTarget, { isIncorporealAttack: false })).toBe(11);
      expect(computeEffectiveTouchAc(gtTarget, { isIncorporealAttack: true })).toBe(21);

      // Incorporeal touch attack rolling 15 total misses Ghost Touch touch AC 21
      const vsGhostTouch = resolveSingleAttack({
        actionName: "Incorporeal Touch",
        attackKind: "melee-touch",
        isIncorporealAttack: true,
        baseAttackBonus: 5,
        damageInstances: [{ label: "Corrupting Touch", damageType: "negative", category: "energy", fixedAmount: 10 }],
        target: gtTarget,
        rng: createSequenceRng([10]), // 10 + 5 = 15 < 21
      });
      expect(vsGhostTouch.attacks[0]!.targetDefenseValue).toBe(21);
      expect(vsGhostTouch.attacks[0]!.hitStatus).toBe("miss");

      // Normal touch attack ignores Ghost Touch armor -> 15 >= 11 hits
      const normalTouchVsGt = resolveSingleAttack({
        actionName: "Scorching Ray",
        attackKind: "ranged-touch",
        baseAttackBonus: 5,
        damageInstances: [{ label: "Ray", damageType: "fire", category: "energy", fixedAmount: 10 }],
        target: gtTarget,
        rng: createSequenceRng([10]), // 10 + 5 = 15 >= 11
      });
      expect(normalTouchVsGt.attacks[0]!.targetDefenseValue).toBe(11);
      expect(normalTouchVsGt.attacks[0]!.hitStatus).toBe("hit");

      // Normal (non-Ghost Touch) armor does NOT protect against incorporeal touch attacks
      const normalArmorTarget = buildTargetCombatProfileFromToken({
        id: "tok-norm",
        name: "Fighter (Normal Plate)",
        actor: {
          system: {
            attributes: {
              ac: {
                normal: { total: 22 },
                touch: { total: 11 },
                flatFooted: { total: 21 },
              },
            },
          },
          items: [
            {
              name: "+1 Full Plate",
              type: "equipment",
              system: {
                subType: "armor",
                equipped: true,
                armor: { value: 9, enh: 1 },
              },
            },
          ],
        },
      })!;
      expect(normalArmorTarget).not.toBeNull();
      expect(normalArmorTarget.ghostTouchArmorBonus).toBe(0);
      const vsNormalArmor = resolveSingleAttack({
        actionName: "Incorporeal Touch",
        attackKind: "melee-touch",
        isIncorporealAttack: true,
        baseAttackBonus: 5,
        damageInstances: [{ label: "Corrupting Touch", damageType: "negative", category: "energy", fixedAmount: 10 }],
        target: normalArmorTarget,
        rng: createSequenceRng([10]), // 10 + 5 = 15 >= 11
      });
      expect(vsNormalArmor.attacks[0]!.targetDefenseValue).toBe(11);
      expect(vsNormalArmor.attacks[0]!.hitStatus).toBe("hit");
    });

    it("passes Brilliant Energy harmlessly through Construct/Undead while ignoring armor/shield AC vs living foes", () => {
      const actor = makeFighter();
      const weapon = makeWeapon({
        id: "w-brilliant",
        name: "+1 Brilliant Energy Longsword",
        specialQualities: ["brilliantEnergy"],
      });
      const [strike] = buildUnifiedStrikes(actor, [weapon], { includeUnarmed: false, includeManeuvers: false });
      expect(strike?.ignoresArmorAndShieldAC).toBe(true);
      expect(strike?.cannotHarmConstructsOrUndead).toBe(true);
      const instances = strikeDamagePartsToInstances(strike!.damageParts);

      // Undead target: passes harmlessly even on Natural 20
      const vsUndead = resolveAction({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: 15,
        fullAttack: false,
        ignoresArmorAndShieldAC: strike!.ignoresArmorAndShieldAC,
        cannotHarmConstructsOrUndead: strike!.cannotHarmConstructsOrUndead,
        damageInstances: instances,
        target: {
          tokenId: "t-skeleton",
          name: "Skeleton",
          ac: 14,
          touchAc: 12,
          flatFootedAc: 12,
          creatureTypes: ["undead"],
          armorAcBonus: 2,
        },
        rng: createSequenceRng([20]),
      });
      expect(vsUndead.attacks[0]!.hitStatus).toBe("miss");
      expect(vsUndead.attacks[0]!.brilliantEnergyImmune).toBe(true);
      expect(vsUndead.totalFinalHpDamage).toBe(0);

      // Construct target: passes harmlessly even on Natural 20
      const vsConstruct = resolveAction({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: 15,
        fullAttack: false,
        ignoresArmorAndShieldAC: strike!.ignoresArmorAndShieldAC,
        cannotHarmConstructsOrUndead: strike!.cannotHarmConstructsOrUndead,
        damageInstances: instances,
        target: {
          tokenId: "t-golem",
          name: "Iron Golem",
          ac: 28,
          touchAc: 10,
          flatFootedAc: 28,
          isConstruct: true,
        },
        rng: createSequenceRng([20]),
      });
      expect(vsConstruct.attacks[0]!.hitStatus).toBe("miss");
      expect(vsConstruct.attacks[0]!.brilliantEnergyImmune).toBe(true);
      expect(vsConstruct.totalFinalHpDamage).toBe(0);

      // Living armored foe: ignores armor (+9) and shield (+2) = 11 AC!
      // AC 24 -> effective AC 13; roll 10 + BAB 5 = 15 >= 13 -> HIT!
      const vsLiving = resolveAction({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: 5,
        fullAttack: false,
        ignoresArmorAndShieldAC: strike!.ignoresArmorAndShieldAC,
        cannotHarmConstructsOrUndead: strike!.cannotHarmConstructsOrUndead,
        damageInstances: instances,
        target: {
          tokenId: "t-knight",
          name: "Living Knight",
          ac: 24,
          touchAc: 13,
          flatFootedAc: 22,
          armorAcBonus: 9,
          shieldAcBonus: 2,
          creatureTypes: ["humanoid"],
        },
        rng: createSequenceRng([10, 6]),
      });
      expect(vsLiving.attacks[0]!.brilliantEnergyImmune).toBeUndefined();
      expect(vsLiving.attacks[0]!.brilliantEnergyIgnoredAc).toBe(11);
      expect(vsLiving.attacks[0]!.targetDefenseValue).toBe(13);
      expect(vsLiving.attacks[0]!.hitStatus).toBe("hit");
      expect(vsLiving.totalFinalHpDamage).toBeGreaterThan(0);
    });
  });

  describe("4. Round-1 audit remediation regressions (S2-01..S2-04)", () => {
    it("S2-01: propagates nonlethal onto flat/precision damageModifiers and honors nonlethal immunity on weapon-base", () => {
      const actor = makeFighter();
      const weapon = makeWeapon({
        id: "w-merciful-mod",
        name: "+1 Merciful Longsword",
        specialQualities: ["merciful"],
        mercifulActive: true,
      });
      const [strike] = buildUnifiedStrikes(actor, [weapon], { includeUnarmed: false, includeManeuvers: false });
      const instances = strikeDamagePartsToInstances(strike!.damageParts);

      // Living foe: Power Attack, Inspire Courage, and Precision modifiers all become nonlethal
      const vsLiving = resolveSingleAttack({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: strike!.iterativeBonuses[0]!,
        damageInstances: instances,
        damageModifiers: [
          {
            target: "damage",
            bonusType: "untyped",
            value: 6,
            sourceTag: "feat:power-attack",
            sourceLabel: "Power Attack",
            multiplyOnCrit: true,
          },
          {
            target: "damage",
            bonusType: "competence",
            value: 2,
            sourceTag: "bard:inspire-courage",
            sourceLabel: "Inspire Courage",
            multiplyOnCrit: true,
          },
          {
            target: "damage",
            bonusType: "untyped",
            value: 3,
            sourceTag: "class:precise-strike",
            sourceLabel: "Precise Strike",
            isPrecision: true,
            multiplyOnCrit: false,
          },
        ],
        target: { tokenId: "t-living", name: "Bandit", ac: 10, touchAc: 10, flatFootedAc: 10 },
        rng: createSequenceRng([12, 5, 4]),
      });
      const livingDmg = vsLiving.attacks[0]!.damage!;
      expect(livingDmg.auditLines.length).toBeGreaterThanOrEqual(4);
      expect(livingDmg.auditLines.every((l) => l.nonlethal === true)).toBe(true);
      expect(livingDmg.nonlethalDamage).toBe(livingDmg.finalHpDamage);

      // Nonlethal-immune Construct/Undead: weapon-base AND modifiers AND merciful 1d6 are all zeroed (0 HP damage)
      const vsImmune = resolveSingleAttack({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: strike!.iterativeBonuses[0]!,
        damageInstances: instances,
        damageModifiers: [
          {
            target: "damage",
            bonusType: "untyped",
            value: 6,
            sourceTag: "feat:power-attack",
            sourceLabel: "Power Attack",
            multiplyOnCrit: true,
          },
        ],
        target: {
          tokenId: "t-undead",
          name: "Skeleton",
          ac: 10,
          touchAc: 10,
          flatFootedAc: 10,
          defense: { energyImmunity: ["nonlethal"] },
        },
        rng: createSequenceRng([12, 5, 4]),
      });
      const immuneDmg = vsImmune.attacks[0]!.damage!;
      expect(immuneDmg.finalHpDamage).toBe(0);
      expect(immuneDmg.nonlethalDamage).toBe(0);
      expect(immuneDmg.totalRawDamage).toBeGreaterThan(0);
      expect(immuneDmg.auditLines.some((l) => l.adjustments.includes("immune to nonlethal"))).toBe(true);
    });

    it("S2-02: records and replays Vicious selfBacklashDice deterministically via recordedAttacks", () => {
      const actor = makeFighter();
      const weapon = makeWeapon({
        id: "w-vicious-replay",
        name: "+1 Vicious Longsword",
        specialQualities: ["vicious"],
      });
      const [strike] = buildUnifiedStrikes(actor, [weapon], { includeUnarmed: false, includeManeuvers: false });
      const instances = strikeDamagePartsToInstances(strike!.damageParts);
      const target = { tokenId: "t-orc", name: "Orc", ac: 12, touchAc: 10, flatFootedAc: 10 };

      const first = resolveSingleAttack({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: strike!.iterativeBonuses[0]!,
        selfBacklashFormula: strike!.selfBacklashFormula,
        damageInstances: instances,
        target,
        // d20=14, weapon 1d8=5, vicious 2d6=[4,3], backlash 1d6=6
        rng: createSequenceRng([14, 5, 4, 3, 6]),
      });
      expect(first.recordedAttacks?.[0]?.selfBacklashDice).toEqual([6]);
      expect(first.attacks[0]!.selfBacklashDamage).toBe(6);

      // Replay with an empty RNG (throws if any live roll leaks past recordedAttacks!)
      const replayed = resolveSingleAttack({
        actionName: strike!.label,
        attackKind: "melee",
        baseAttackBonus: strike!.iterativeBonuses[0]!,
        selfBacklashFormula: strike!.selfBacklashFormula,
        damageInstances: instances,
        target,
        recordedAttacks: first.recordedAttacks,
        rng: createSequenceRng([]),
      });
      expect(replayed.attacks[0]!.hitStatus).toBe("hit");
      expect(replayed.attacks[0]!.selfBacklashFormula).toBe("1d6");
      expect(replayed.attacks[0]!.selfBacklashDamage).toBe(6);
      expect(replayed.totalFinalHpDamage).toBe(first.totalFinalHpDamage);
    });

    it("S2-03: treats defense.isObject and rollOptions undead/construct as Brilliant Energy immune without ignored AC", () => {
      const actor = makeFighter();
      const weapon = makeWeapon({
        id: "w-brilliant-s203",
        name: "+1 Brilliant Energy Longsword",
        specialQualities: ["brilliantEnergy"],
      });
      const [strike] = buildUnifiedStrikes(actor, [weapon], { includeUnarmed: false, includeManeuvers: false });
      const instances = strikeDamagePartsToInstances(strike!.damageParts);

      const immuneTargets = [
        {
          tokenId: "t-door",
          name: "Iron Door",
          ac: 14,
          touchAc: 10,
          flatFootedAc: 14,
          armorAcBonus: 4,
          defense: { isObject: true },
        },
        {
          tokenId: "t-lich",
          name: "Lich",
          ac: 20,
          touchAc: 12,
          flatFootedAc: 18,
          armorAcBonus: 6,
          rollOptions: ["target:type:undead"],
        },
        {
          tokenId: "t-clockwork",
          name: "Clockwork Soldier",
          ac: 22,
          touchAc: 11,
          flatFootedAc: 21,
          shieldAcBonus: 2,
          rollOptions: ["target:creature-type:construct"],
        },
      ];

      for (const target of immuneTargets) {
        const res = resolveSingleAttack({
          actionName: strike!.label,
          attackKind: "melee",
          baseAttackBonus: 15,
          ignoresArmorAndShieldAC: strike!.ignoresArmorAndShieldAC,
          cannotHarmConstructsOrUndead: strike!.cannotHarmConstructsOrUndead,
          damageInstances: instances,
          target,
          rng: createSequenceRng([20]),
        });
        expect(res.attacks[0]!.hitStatus).toBe("miss");
        expect(res.attacks[0]!.brilliantEnergyImmune).toBe(true);
        expect(res.attacks[0]!.brilliantEnergyIgnoredAc).toBeUndefined();
        expect(res.totalFinalHpDamage).toBe(0);
      }
    });

    it("S2-04: resolves cross-pack 3-segment and 4-segment UUIDs between equipment catalog and curated consumables", async () => {
      const index = await loadCompiledRuleIndex((filename) =>
        readJson(path.join(OVERRIDES_DIR, filename)),
      );
      const eqAntitoxin = index.getCompiledEquipmentEntry("Antitoxin");
      const consAntitoxin = index.getCuratedConsumable("Antitoxin");
      expect(eqAntitoxin).toBeDefined();
      expect(consAntitoxin).toBeDefined();
      expect(eqAntitoxin!.uuid).toContain(".items.Item.");
      expect(consAntitoxin!.uuid).not.toContain(".items.Item.");

      // Cross-pack UUID resolution in both directions + legacy Compendium.pf1.* prefix
      expect(index.getCuratedConsumable(eqAntitoxin!.uuid)?.id).toBe(consAntitoxin!.id);
      expect(index.getCompiledEquipmentEntry(consAntitoxin!.uuid)?.id).toBe(eqAntitoxin!.id);
      expect(
        index.getCuratedConsumable(eqAntitoxin!.uuid.replace("Compendium.pf1-next.", "Compendium.pf1."))?.id,
      ).toBe(consAntitoxin!.id);
      expect(
        index.getCompiledEquipmentEntry(consAntitoxin!.uuid.replace("Compendium.pf1-next.", "Compendium.pf1."))?.id,
      ).toBe(eqAntitoxin!.id);
    });
  });
});
