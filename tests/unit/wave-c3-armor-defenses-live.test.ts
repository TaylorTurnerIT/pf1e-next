import { describe, expect, it } from "vitest";
import { createSequenceRng, resolveAction } from "../../module/combat-next/action-resolver";
import { resolveDamagePipeline } from "../../module/combat-next/damage-pipeline";
import {
  buildSpellTargetInputFromToken,
  buildTargetCombatProfileFromToken,
  computeEffectiveTouchAc,
  extractActorDefenses,
} from "../../module/combat-next/target-defense-adapter";
import {
  extractArmorEnchantmentsAndMaterial,
  extractPipelineItemMetadata,
  normalizeArmorMaterialId,
} from "../../module/rules/pipeline-item-metadata";

function makeToken(actor: Record<string, unknown>, id = "tok-defender") {
  return {
    id,
    name: String(actor.name ?? "Defender"),
    document: { id, uuid: `Scene.s1.Token.${id}`, actor },
    actor,
  };
}

describe("Content Wave C3 (Part 4) — Live Armor & Shield Defenses and Equipment Metadata", () => {
  describe("Fortification (25% / 50% / 75%) and strict max-wins non-stacking", () => {
    it("enforces Light (25%), Moderate (50%), and Heavy (75%) fortification boundaries in live resolveAction", () => {
      const tiers = [
        { name: "+1 Light Fortification Chain Shirt", expected: 25, negateRoll: 25, bypassRoll: 26 },
        { name: "+1 Breastplate of Fortification (Moderate)", expected: 50, negateRoll: 50, bypassRoll: 51 },
        { name: "+1 Heavy Fortification Full Plate", expected: 75, negateRoll: 75, bypassRoll: 76 },
      ] as const;

      for (const tier of tiers) {
        const actor = {
          id: `a-fort-${tier.expected}`,
          name: "Defender",
          system: {
            attributes: {
              ac: { normal: { total: 18 }, touch: { total: 12 }, flatFooted: { total: 16 } },
              cmd: { total: 20, flatFootedTotal: 18 },
            },
          },
          items: [
            {
              id: `arm-${tier.expected}`,
              name: tier.name,
              type: "equipment",
              system: { subType: "armor", equipped: true, armor: { value: 6, enh: 1 } },
            },
          ],
        };

        const profile = buildTargetCombatProfileFromToken(makeToken(actor))!;
        expect(profile.fortificationPercent).toBe(tier.expected);

        const negatedRes = resolveAction({
          actionName: "Sneak Attack Rapier",
          attackKind: "melee",
          baseAttackBonus: 10,
          critThreatMin: 18,
          critMultiplier: 2,
          damageInstances: [
            { fixedAmount: 10, damageType: "piercing", category: "weapon-base", multiplyOnCrit: true },
            { fixedAmount: 14, damageType: "piercing", category: "precision" },
          ],
          target: profile,
          rng: createSequenceRng([20, 15, tier.negateRoll]),
        });
        expect(negatedRes.attacks[0]?.hitStatus).toBe("hit");
        expect(negatedRes.attacks[0]?.critConfirm?.blockedReason).toBe("fortification");
        expect(negatedRes.attacks[0]?.fortification).toEqual({
          fortificationPercent: tier.expected,
          roll: tier.negateRoll,
          negated: true,
        });
        expect(negatedRes.totalFinalHpDamage).toBe(10); // crit & precision negated

        const bypassedRes = resolveAction({
          actionName: "Sneak Attack Rapier",
          attackKind: "melee",
          baseAttackBonus: 10,
          critThreatMin: 18,
          critMultiplier: 2,
          damageInstances: [
            { fixedAmount: 10, damageType: "piercing", category: "weapon-base", multiplyOnCrit: true },
            { fixedAmount: 14, damageType: "piercing", category: "precision" },
          ],
          target: profile,
          rng: createSequenceRng([20, 15, tier.bypassRoll]),
        });
        expect(bypassedRes.attacks[0]?.hitStatus).toBe("critical-hit");
        expect(bypassedRes.attacks[0]?.fortification).toEqual({
          fortificationPercent: tier.expected,
          roll: tier.bypassRoll,
          negated: false,
        });
        expect(bypassedRes.totalFinalHpDamage).toBe(34); // 10*2 crit + 14 precision
      }
    });

    it("takes max (50%) when wearing Moderate Fortification armor (50%) + Light Fortification shield (25%), never 75%", () => {
      const actor = {
        id: "a-fort-stack",
        name: "Tank",
        system: {
          attributes: {
            ac: { normal: { total: 24 }, touch: { total: 11 }, flatFooted: { total: 23 } },
          },
        },
        items: [
          {
            id: "arm-mod",
            name: "+1 Full Plate",
            type: "equipment",
            flags: { "pf1-next": { enchantments: ["fortificationModerate"] } },
            system: { subType: "armor", equipped: true, armor: { value: 9, enh: 1 } },
          },
          {
            id: "shd-light",
            name: "+1 Light Fortification Heavy Steel Shield",
            type: "equipment",
            system: { subType: "shield", equipped: true, armor: { value: 2, enh: 1 } },
          },
        ],
      };

      const extracted = extractActorDefenses(actor);
      expect(extracted.fortificationPercent).toBe(50);

      const profile = buildTargetCombatProfileFromToken(makeToken(actor))!;
      expect(profile.fortificationPercent).toBe(50);

      // Roll 60 MUST bypass (would be negated if erroneously summed to 75%!).
      const res = resolveAction({
        actionName: "Backstab",
        attackKind: "melee",
        baseAttackBonus: 15,
        damageInstances: [
          { fixedAmount: 10, damageType: "piercing", category: "weapon-base" },
          { fixedAmount: 10, damageType: "piercing", category: "precision" },
        ],
        target: profile,
        rng: createSequenceRng([18, 60]),
      });
      expect(res.attacks[0]?.fortification?.negated).toBe(false);
      expect(res.totalFinalHpDamage).toBe(20);
    });
  });

  describe("Adamantine Armor DR (1/2/3/—), Shield 0 DR (CRB p. 154), and Invulnerability (DR 5/magic)", () => {
    it("grants DR 3/- (heavy), DR 2/- (medium), DR 1/- (light) on Adamantine armor and 0 DR on Adamantine shield", () => {
      const cases = [
        { name: "Adamantine Full Plate", subType: "armor", eqSub: "heavyArmor", expectedDr: 3 },
        { name: "Adamantine Breastplate", subType: "armor", eqSub: "mediumArmor", expectedDr: 2 },
        { name: "Adamantine Chain Shirt", subType: "armor", eqSub: "lightArmor", expectedDr: 1 },
        { name: "Adamantine Heavy Steel Shield", subType: "shield", eqSub: "heavyShield", expectedDr: 0 },
      ] as const;

      for (const c of cases) {
        const actor = {
          id: `a-${c.eqSub}`,
          name: "Wearer",
          items: [
            {
              id: `it-${c.eqSub}`,
              name: c.name,
              type: "equipment",
              system: {
                subType: c.subType,
                equipmentSubtype: c.eqSub,
                equipped: true,
                armor: { material: { base: { value: "steel" }, normal: { value: "adamantine" } } },
              },
            },
          ],
        };

        const defs = extractActorDefenses(actor);
        if (c.expectedDr === 0) {
          expect(defs.dr).toHaveLength(0);
        } else {
          expect(defs.dr).toEqual([
            expect.objectContaining({
              value: c.expectedDr,
              bypassLogic: "none",
              bypassTraits: [],
            }),
          ]);
        }

        // Verify DR/— still mitigates even a +5 magic hit live in resolveDamagePipeline.
        const dmg = resolveDamagePipeline({
          instances: [{ fixedAmount: 10, damageType: "slashing", category: "weapon-base" }],
          targetDefense: { dr: defs.dr },
          enhancementBonus: 5,
          isMagical: true,
        });
        expect(dmg.finalHpDamage).toBe(10 - c.expectedDr);
        expect(dmg.defenseAudit.drApplied).toBe(c.expectedDr);
      }
    });

    it("applies Invulnerability DR 5/magic vs mundane hits, bypasses vs +1 magic, and keeps DR 3/- distinct", () => {
      const actor = {
        id: "a-invuln",
        name: "Juggernaut",
        items: [
          {
            id: "arm-inv",
            name: "+1 Adamantine Full Plate of Invulnerability",
            type: "equipment",
            system: {
              subType: "armor",
              equipmentSubtype: "heavyArmor",
              equipped: true,
              armor: { value: 9, enh: 1, material: { normal: { value: "adamantine" } } },
            },
          },
          {
            id: "shd-inv-dup",
            name: "+1 Shield",
            type: "equipment",
            flags: { "pf1-next": { enchantments: ["invulnerability"] } },
            system: { subType: "shield", equipped: true, armor: { value: 2, enh: 1 } },
          },
        ],
      };

      const defs = extractActorDefenses(actor);
      // Duplicate DR 5/magic collapses to 1 entry (max = 5), while DR 3/— stays distinct.
      expect(defs.dr).toHaveLength(2);
      expect(defs.dr).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ value: 3, bypassLogic: "none", bypassTraits: [] }),
          expect.objectContaining({ value: 5, bypassLogic: "or", bypassTraits: ["magic"] }),
        ]),
      );

      // Mundane hit: DR 5/magic wins over DR 3/— (max = 5, NOT 8!).
      const mundaneHit = resolveDamagePipeline({
        instances: [{ fixedAmount: 12, damageType: "slashing", category: "weapon-base" }],
        targetDefense: { dr: defs.dr },
        isMagical: false,
      });
      expect(mundaneHit.defenseAudit.drApplied).toBe(5);
      expect(mundaneHit.finalHpDamage).toBe(7);

      // +1 magic hit: bypasses DR 5/magic, DR 3/— still reduces damage by 3!
      const magicHit = resolveDamagePipeline({
        instances: [{ fixedAmount: 12, damageType: "slashing", category: "weapon-base" }],
        targetDefense: { dr: defs.dr },
        enhancementBonus: 1,
        isMagical: true,
      });
      expect(magicHit.defenseAudit.drApplied).toBe(3);
      expect(magicHit.finalHpDamage).toBe(9);
    });

    it("does not stack armor Invulnerability DR 5/magic with existing actor DR 10/magic", () => {
      const actor = {
        id: "a-dr-max",
        name: "Fey Knight",
        system: {
          traits: {
            dr: [{ amount: 10, types: new Set(["magic"]), operator: true }],
          },
        },
        items: [
          {
            id: "arm-inv",
            name: "+1 Leather of Invulnerability",
            type: "equipment",
            system: { subType: "armor", equipped: true, armor: { value: 2, enh: 1 } },
          },
        ],
      };
      const defs = extractActorDefenses(actor);
      expect(defs.dr).toHaveLength(1);
      expect(defs.dr[0]?.value).toBe(10);
    });
  });

  describe("Armor/Shield Energy Resistance and Spell Resistance (max-wins non-stacking)", () => {
    it("applies Improved Fire Resistance (20) live and takes max across duplicate sources", () => {
      const actor = {
        id: "a-er-sr",
        name: "Warden",
        system: {
          attributes: { sr: { total: 13 } },
          traits: { eres: [{ amount: 10, types: new Set(["fire"]) }] },
        },
        items: [
          {
            id: "arm-er",
            name: "+1 Breastplate of Improved Fire Resistance",
            type: "equipment",
            flags: { "pf1-next": { enchantments: ["spellResistance15", "energyResistance:sonic:30"] } },
            system: {
              subType: "armor",
              equipped: true,
              armor: { value: 6, enh: 1 },
              specialAbilities: ["improved energy resistance (cold)"],
            },
          },
          {
            id: "shd-er",
            name: "+1 Heavy Shield of Minor Fire Resistance and Spell Resistance (13)",
            type: "equipment",
            system: { subType: "shield", equipped: true, armor: { value: 2, enh: 1 } },
          },
        ],
      };

      const defs = extractActorDefenses(actor);
      expect(defs.energyResistance).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ energyType: "fire", value: 20 }), // max(10, 20, 10) = 20, never 40!
          expect.objectContaining({ energyType: "cold", value: 20 }),
          expect.objectContaining({ energyType: "sonic", value: 30 }),
        ]),
      );
      expect(defs.energyResistance).toHaveLength(3);

      // SR: max(13 existing, 15 armor, 13 shield) = 15, NEVER 28 or 41!
      expect(defs.sr).toBe(15);

      const spellTarget = buildSpellTargetInputFromToken(makeToken(actor))!;
      expect(spellTarget.sr).toBe(15);

      const fireDmg = resolveDamagePipeline({
        instances: [{ fixedAmount: 27, damageType: "fire", category: "energy" }],
        targetDefense: { energyResistance: defs.energyResistance },
      });
      expect(fireDmg.defenseAudit.energyResistedTotal).toBe(20);
      expect(fireDmg.finalHpDamage).toBe(7);
    });

    it("parses multiple energy resistances cleanly without spilling past parentheses", () => {
      const meta = extractArmorEnchantmentsAndMaterial({
        id: "arm-multi-er",
        name: "+1 Chain Shirt of Energy Resistance (Fire) and Greater Acid Resistance",
        type: "equipment",
        system: { subType: "armor", equipped: true, armor: { value: 4, enh: 1 } },
      });
      expect(meta.energyResistance).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ energyType: "fire", value: 10 }), // must NOT grab "Greater" from Acid!
          expect.objectContaining({ energyType: "acid", value: 30 }),
        ]),
      );
    });
  });

  describe("Ghost Touch armor & shield vs incorporeal touch attacks (CRB p. 463)", () => {
    it("counts Ghost Touch armor + shield AC against incorporeal touch attacks, not normal touch", () => {
      const ghostActor = {
        id: "a-gt",
        name: "Spirit Guardian",
        system: {
          attributes: {
            ac: { normal: { total: 25 }, touch: { total: 12 }, flatFooted: { total: 23 } },
          },
        },
        items: [
          {
            id: "arm-gt-best",
            name: "+1 Ghost Touch Full Plate",
            type: "equipment",
            system: { subType: "armor", equipped: true, armor: { value: 9, enh: 1 } },
          },
          {
            id: "arm-gt-worse",
            name: "Ghost Touch Chain Shirt",
            type: "equipment",
            system: { subType: "armor", equipped: true, armor: { value: 4, enh: 0 } },
          },
          {
            id: "shd-gt",
            name: "+1 Heavy Steel Shield",
            type: "equipment",
            flags: { "pf1-next": { enchantments: ["ghostTouch"] } },
            system: { subType: "shield", equipped: true, armor: { value: 2, enh: 1 } },
          },
        ],
      };

      const profile = buildTargetCombatProfileFromToken(makeToken(ghostActor))!;
      // Max armor slot (10) + max shield slot (3) = 13 (second armor ignored!).
      expect(profile.ghostTouchArmorBonus).toBe(13);
      expect(profile.touchAc).toBe(12);
      expect(profile.incorporealTouchAc).toBe(25);
      expect(computeEffectiveTouchAc(profile, { isIncorporealAttack: false })).toBe(12);
      expect(computeEffectiveTouchAc(profile, { isIncorporealAttack: true })).toBe(25);

      // Non-Ghost-Touch armor + shield MUST be ignored by incorporeal touch attacks.
      const normalActor = {
        id: "a-no-gt",
        name: "Mundane Knight",
        system: {
          attributes: {
            ac: { normal: { total: 25 }, touch: { total: 12 }, flatFooted: { total: 23 } },
          },
        },
        items: [
          {
            id: "arm-norm",
            name: "+1 Full Plate",
            type: "equipment",
            system: { subType: "armor", equipped: true, armor: { value: 9, enh: 1 } },
          },
          {
            id: "shd-norm",
            name: "+1 Heavy Steel Shield",
            type: "equipment",
            system: { subType: "shield", equipped: true, armor: { value: 2, enh: 1 } },
          },
        ],
      };
      const normalProfile = buildTargetCombatProfileFromToken(makeToken(normalActor))!;
      expect(normalProfile.ghostTouchArmorBonus).toBe(0);
      expect(normalProfile.incorporealTouchAc).toBe(12);

      // Live resolveAction: attack total 18 misses Ghost Touch incorporeal touch AC (25), hits mundane (12).
      const missVsGhostTouch = resolveAction({
        actionName: "Wraith Incorporeal Touch",
        attackKind: "melee-touch",
        baseAttackBonus: 8,
        damageInstances: [{ fixedAmount: 6, damageType: "negative", category: "weapon-base" }],
        target: {
          ...profile,
          touchAc: computeEffectiveTouchAc(profile, { isIncorporealAttack: true }),
        },
        rng: createSequenceRng([10]), // total 18 < 25
      });
      expect(missVsGhostTouch.attacks[0]?.hitStatus).toBe("miss");

      const hitVsNormal = resolveAction({
        actionName: "Wraith Incorporeal Touch",
        attackKind: "melee-touch",
        baseAttackBonus: 8,
        damageInstances: [{ fixedAmount: 6, damageType: "negative", category: "weapon-base" }],
        target: {
          ...normalProfile,
          touchAc: computeEffectiveTouchAc(normalProfile, { isIncorporealAttack: true }),
        },
        rng: createSequenceRng([10]), // total 18 >= 12
      });
      expect(hitVsNormal.attacks[0]?.hitStatus).toBe("hit");
    });
  });

  describe("Unequipped, broken, and disabled armor safety + zero prose scraping", () => {
    it("grants 0 for unequipped/disabled gear while broken equipped armor halves Ghost Touch AC and retains DR/Fort/ER/SR (CRB p. 566)", () => {
      const actor = {
        id: "a-unsafe",
        name: "Pack Mule",
        items: [
          {
            id: "arm-unequipped",
            name: "+1 Adamantine Heavy Fortification Ghost Touch Full Plate of Invulnerability, Improved Fire Resistance, Spell Resistance 19",
            type: "equipment",
            system: {
              subType: "armor",
              equipmentSubtype: "heavyArmor",
              equipped: false,
              armor: { value: 9, enh: 1, material: { normal: { value: "adamantine" } } },
            },
          },
          {
            id: "arm-disabled",
            name: "+1 Heavy Fortification Breastplate of Spell Resistance 15",
            type: "equipment",
            system: {
              subType: "armor",
              equipmentSubtype: "mediumArmor",
              equipped: true,
              disabled: true,
              armor: { value: 6, enh: 1 },
            },
          },
          {
            id: "arm-omitted-equipped",
            name: "+1 Heavy Fortification Chain Shirt",
            type: "equipment",
            system: { subType: "armor", armor: { value: 4, enh: 1 } },
          },
        ],
      };

      const defs = extractActorDefenses(actor);
      expect(defs.dr).toHaveLength(0);
      expect(defs.fortificationPercent).toBe(0);
      expect(defs.energyResistance).toHaveLength(0);
      expect(defs.sr).toBe(0);
      expect(defs.ghostTouchArmorBonus).toBe(0);

      const profile = buildTargetCombatProfileFromToken(makeToken(actor))!;
      expect(profile.fortificationPercent).toBeUndefined();
      expect(profile.ghostTouchArmorBonus).toBe(0);
      expect(profile.sr).toBe(0);

      // CRB p. 566: Broken equipped armor halves AC (including Ghost Touch AC: floor(10/2)=5)
      // while retaining Adamantine DR, Fortification, ER, and SR!
      const brokenActor = {
        id: "a-broken-raw",
        name: "Battered Knight",
        items: [
          {
            id: "arm-broken",
            name: "+1 Adamantine Heavy Fortification Ghost Touch Full Plate of Invulnerability, Greater Cold Resistance, Spell Resistance 17",
            type: "equipment",
            system: {
              subType: "armor",
              equipmentSubtype: "heavyArmor",
              equipped: true,
              broken: true,
              armor: { value: 9, enh: 1, material: { normal: { value: "adamantine" } } },
            },
          },
        ],
      };
      const brokenDefs = extractActorDefenses(brokenActor);
      expect(brokenDefs.dr.some((d) => d.value === 3 && d.bypassLogic === "none")).toBe(true);
      expect(brokenDefs.fortificationPercent).toBe(75);
      expect(brokenDefs.energyResistance).toContainEqual(expect.objectContaining({ energyType: "cold", value: 30 }));
      expect(brokenDefs.sr).toBe(17);
      expect(brokenDefs.ghostTouchArmorBonus).toBe(5);
    });

    it("ignores free-form prose in description and respects explicit flag/material overrides", () => {
      const proseOnly = extractArmorEnchantmentsAndMaterial({
        id: "arm-prose",
        name: "+1 Steel Full Plate",
        type: "equipment",
        system: {
          subType: "armor",
          equipped: true,
          armor: { value: 9, enh: 1, material: { base: { value: "steel" } } },
          description: {
            value: "Grants heavy fortification, invulnerability, adamantine DR, ghost touch, spell resistance 19, and improved fire resistance.",
          } as never,
        } as never,
      });
      expect(proseOnly.dr).toHaveLength(0);
      expect(proseOnly.fortificationPercent).toBe(0);
      expect(proseOnly.hasGhostTouch).toBe(false);
      expect(proseOnly.sr).toBe(0);
      expect(proseOnly.energyResistance).toHaveLength(0);

      // Explicit normal.value = "steel" overrides "Adamantine" in item name.
      const overrideMat = extractArmorEnchantmentsAndMaterial({
        id: "arm-override-mat",
        name: "Adamantine Full Plate",
        type: "equipment",
        system: {
          subType: "armor",
          equipmentSubtype: "heavyArmor",
          equipped: true,
          armor: { material: { base: { value: "steel" }, normal: { value: "steel" } } },
        },
      });
      expect(overrideMat.materialId).toBe("steel");
      expect(overrideMat.dr).toHaveLength(0);

      // Explicit flags["pf1-next"] false / 0 override name keywords.
      const overrideFlags = extractArmorEnchantmentsAndMaterial({
        id: "arm-override-flags",
        name: "Ghost Touch Heavy Fortification Full Plate",
        type: "equipment",
        flags: { "pf1-next": { hasGhostTouch: false, fortificationPercent: 0 } },
        system: { subType: "armor", equipped: true, armor: { value: 9, enh: 1 } },
      });
      expect(overrideFlags.hasGhostTouch).toBe(false);
      expect(overrideFlags.fortificationPercent).toBe(0);
    });
  });

  describe("Pipeline Item Metadata — Mithral proficiency invariance & Dragonhide/non-metal classification", () => {
    it("steps Mithral armor effectiveArmorCategory down while preserving requiredProficiencyCategory (FeatSchedule.lean:240)", () => {
      const mithralFullPlate = extractPipelineItemMetadata({
        id: "arm-mith-fp",
        name: "+1 Mithral Full Plate",
        type: "equipment",
        system: {
          subType: "armor",
          equipmentSubtype: "heavyArmor",
          equipped: true,
          armor: { value: 9, enh: 1, dex: 3, material: { base: { value: "steel" }, normal: { value: "mithral" } } },
        },
      });
      expect(mithralFullPlate.materialId).toBe("mithral");
      expect(mithralFullPlate.isNonMetal).toBe(false);
      expect(mithralFullPlate.effectiveArmorCategory).toBe("medium");
      expect(mithralFullPlate.requiredProficiencyCategory).toBe("heavy");

      const mithralBreastplate = extractPipelineItemMetadata({
        id: "arm-mith-bp",
        name: "Mithral Breastplate",
        type: "equipment",
        system: {
          subType: "armor",
          equipmentSubtype: "mediumArmor",
          equipped: true,
          armor: { value: 6, enh: 0, dex: 5, material: { normal: { value: "mithral" } } },
        },
      });
      expect(mithralBreastplate.effectiveArmorCategory).toBe("light");
      expect(mithralBreastplate.requiredProficiencyCategory).toBe("medium");
      expect(mithralBreastplate.isNonMetal).toBe(false);

      // Verify saveFeatures.armorCategory receives Mithral step-down in extractActorDefenses.
      const defs = extractActorDefenses({
        id: "a-mith-evasion",
        items: [
          {
            id: "arm-mith-bp",
            name: "Mithral Breastplate",
            type: "equipment",
            system: {
              subType: "armor",
              equipmentSubtype: "mediumArmor",
              equipped: true,
              armor: { material: { normal: { value: "mithral" } } },
            },
          },
        ],
      });
      expect(defs.saveFeatures.armorCategory).toBe("light");
    });

    it("classifies Dragonhide, Darkwood, leather, wood, hide, padded, leaf as non-metal and Studded Leather/metals as metal", () => {
      const dragonhideBp = extractPipelineItemMetadata({
        id: "arm-dh-bp",
        name: "Dragonhide Breastplate",
        type: "equipment",
        system: {
          subType: "armor",
          equipmentSubtype: "mediumArmor",
          equipped: true,
          armor: { value: 6, enh: 0, material: { normal: { value: "dragonhide" } } },
        },
      });
      expect(dragonhideBp.materialId).toBe("dragonhide");
      expect(dragonhideBp.isNonMetal).toBe(true);
      expect(dragonhideBp.effectiveArmorCategory).toBe("medium");
      expect(dragonhideBp.requiredProficiencyCategory).toBe("medium");

      const darkwoodShield = extractPipelineItemMetadata({
        id: "shd-dw",
        name: "Darkwood Heavy Wooden Shield",
        type: "equipment",
        system: {
          subType: "shield",
          equipmentSubtype: "heavyShield",
          equipped: true,
          armor: { value: 2, enh: 0, material: { base: { value: "wood" }, normal: { value: "darkwood" } } },
        },
      });
      expect(darkwoodShield.materialId).toBe("darkwood");
      expect(darkwoodShield.isNonMetal).toBe(true);

      const studdedLeather = extractPipelineItemMetadata({
        id: "arm-stud",
        name: "Studded Leather Armor",
        type: "equipment",
        system: {
          subType: "armor",
          equipmentSubtype: "lightArmor",
          equipped: true,
          armor: { value: 3, enh: 0, material: { base: { value: "leather" } } },
        },
      });
      expect(studdedLeather.materialId).toBe("leather");
      expect(studdedLeather.isNonMetal).toBe(false); // metal studs!

      const dragonhideStudded = extractPipelineItemMetadata({
        id: "arm-dh-stud",
        name: "Dragonhide Studded Leather",
        type: "equipment",
        system: {
          subType: "armor",
          equipmentSubtype: "lightArmor",
          equipped: true,
          armor: { value: 3, enh: 0, material: { base: { value: "leather" }, normal: { value: "dragonhide" } } },
        },
      });
      expect(dragonhideStudded.isNonMetal).toBe(true);

      for (const mat of ["leather", "wood", "hide", "padded", "leaf", "dragonhide", "darkwood"]) {
        const res = extractPipelineItemMetadata({
          id: `arm-${mat}`,
          name: "Custom Armor",
          type: "equipment",
          system: {
            subType: "armor",
            equipped: true,
            armor: { material: { base: { value: mat } } },
          },
        });
        expect(res.materialId).toBe(mat);
        expect(res.isNonMetal).toBe(true);
      }

      for (const mat of ["mithral", "adamantine", "cold-iron", "cold_iron", "cold iron", "steel"]) {
        const res = extractPipelineItemMetadata({
          id: `arm-${mat}`,
          name: "Custom Metal Armor",
          type: "equipment",
          system: {
            subType: "armor",
            equipped: true,
            armor: { material: { base: { value: mat } } },
          },
        });
        expect(res.isNonMetal).toBe(false);
      }

      // Normalizer fails closed on unknown strings.
      expect(normalizeArmorMaterialId("cold-iron")).toBe("coldIron");
      expect(normalizeArmorMaterialId("cold iron")).toBe("coldIron");
      expect(normalizeArmorMaterialId("cold_iron")).toBe("coldIron");
      expect(normalizeArmorMaterialId("coldIron")).toBe("coldIron");
      expect(normalizeArmorMaterialId("unobtanium")).toBeNull();
      expect(normalizeArmorMaterialId("")).toBeNull();
    });

    it("surfaces hasWildEnchant, hasGhostTouch, fortificationPercent, and enchantments array on extractPipelineItemMetadata", () => {
      const meta = extractPipelineItemMetadata({
        id: "arm-combo",
        name: "+1 Wild Ghost Touch Moderate Fortification Breastplate",
        type: "equipment",
        system: {
          subType: "armor",
          equipmentSubtype: "mediumArmor",
          equipped: true,
          armor: { value: 6, enh: 1, dex: 3 },
          specialAbilities: ["invulnerability"],
        },
      });
      expect(meta.hasWildEnchant).toBe(true);
      expect(meta.hasGhostTouch).toBe(true);
      expect(meta.fortificationPercent).toBe(50);
      expect(meta.enchantments).toEqual(
        expect.arrayContaining(["wild", "ghostTouch", "fortificationModerate", "invulnerability"]),
      );
    });
  });

  describe("Round-1 forensic audit regressions (AD-01..AD-04)", () => {
    it("AD-01: keeps comma-separated ER tiers isolated and parses camelCase/parenthesized prefix tiers", () => {
      const commaSplit = extractArmorEnchantmentsAndMaterial({
        id: "arm-ad01-comma",
        name: "+1 Full Plate of Acid Resistance, Greater Cold Resistance",
        type: "equipment",
        system: { subType: "armor", equipped: true },
      });
      expect(commaSplit.energyResistance).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ energyType: "acid", value: 10 }), // must NOT steal "Greater" from Cold!
          expect.objectContaining({ energyType: "cold", value: 30 }),
        ]),
      );

      const erColonComma = extractArmorEnchantmentsAndMaterial({
        id: "arm-ad01-colon",
        name: "+1 Full Plate of Energy Resistance: Fire, Greater Cold Resistance",
        type: "equipment",
        system: { subType: "armor", equipped: true },
      });
      expect(erColonComma.energyResistance).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ energyType: "fire", value: 10 }),
          expect.objectContaining({ energyType: "cold", value: 30 }),
        ]),
      );

      const camelFlags = extractArmorEnchantmentsAndMaterial({
        id: "arm-ad01-camel",
        name: "+1 Breastplate",
        type: "equipment",
        flags: { "pf1-next": { enchantments: ["improvedEnergyResistanceFire", "greaterEnergyResistanceCold"] } },
        system: { subType: "armor", equipped: true },
      });
      expect(camelFlags.energyResistance).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ energyType: "fire", value: 20 }),
          expect.objectContaining({ energyType: "cold", value: 30 }),
        ]),
      );

      const parenPrefix = extractArmorEnchantmentsAndMaterial({
        id: "arm-ad01-paren-prefix",
        name: "+1 Full Plate of Energy Resistance (Improved Fire)",
        type: "equipment",
        system: { subType: "armor", equipped: true },
      });
      expect(parenPrefix.energyResistance).toEqual([
        expect.objectContaining({ energyType: "fire", value: 20 }),
      ]);

      const parenSuffix = extractArmorEnchantmentsAndMaterial({
        id: "arm-ad01-paren-suffix",
        name: "+1 Full Plate of Energy Resistance (Fire) (Greater)",
        type: "equipment",
        system: { subType: "armor", equipped: true },
      });
      expect(parenSuffix.energyResistance).toEqual([
        expect.objectContaining({ energyType: "fire", value: 30 }),
      ]);
    });

    it("AD-02: never misclassifies wondrous items (Amulet, Bracers, Ring, Cloak, Belt) as armor/shields", () => {
      const wondrousItems = [
        { id: "w-1", name: "Amulet of Natural Armor +2", type: "equipment", system: { equipped: true, slot: "neck" } },
        { id: "w-2", name: "Bracers of Armor +4", type: "equipment", system: { equipped: true, slot: "wrists" } },
        { id: "w-3", name: "Ring of Force Shield", type: "equipment", system: { equipped: true, slot: "ring" } },
        { id: "w-4", name: "Hide Cloak", type: "equipment", system: { equipped: true } },
        { id: "w-5", name: "Leather Belt", type: "equipment", system: { equipped: true } },
        { id: "w-6", name: "Bracers of Armor +4", type: "equipment", system: { subType: "equipment", equipped: true } },
      ];
      for (const item of wondrousItems) {
        expect(extractArmorEnchantmentsAndMaterial(item).isArmorOrShield).toBe(false);
      }

      const defs = extractActorDefenses({ id: "a-monk", items: wondrousItems });
      expect(defs.saveFeatures.armorCategory).toBe("none"); // Evasion stays intact!

      // Positive check: actual legacy armor mock with omitted subType still parses as armor.
      const legacyArmor = extractArmorEnchantmentsAndMaterial({
        id: "arm-legacy",
        name: "Moderate Fortification Armor",
        type: "equipment",
        system: { equipped: true },
      });
      expect(legacyArmor.isArmorOrShield).toBe(true);
      expect(legacyArmor.kind).toBe("armor");
      expect(legacyArmor.fortificationPercent).toBe(50);
    });

    it("AD-03: detects Wild enchantment from flags['pf1-next'].enchantments while honoring explicit overrides", () => {
      const wildFlag = extractPipelineItemMetadata({
        id: "arm-wild-flag",
        name: "+1 Dragonhide Breastplate",
        type: "equipment",
        flags: { "pf1-next": { enchantments: ["wild"] } },
        system: { subType: "armor", equipmentSubtype: "mediumArmor", equipped: true, armor: { value: 6, enh: 1 } },
      });
      expect(wildFlag.hasWildEnchant).toBe(true);
      expect(wildFlag.enchantments).toContain("wild");

      const wildDisabled = extractPipelineItemMetadata({
        id: "arm-wild-off",
        name: "+1 Wild Dragonhide Breastplate",
        type: "equipment",
        flags: { "pf1-next": { enchantments: ["wild"], hasWildEnchant: false } },
        system: { subType: "armor", equipmentSubtype: "mediumArmor", equipped: true, armor: { value: 6, enh: 1 } },
      });
      expect(wildDisabled.hasWildEnchant).toBe(false);
      expect(wildDisabled.enchantments).not.toContain("wild");
    });

    it("AD-04: broken equipped armor still restricts Evasion/Stalwart, handles top-level broken flags, and parses parenthesized/comma bare SR", () => {
      const defs = extractActorDefenses({
        id: "a-broken-fp",
        items: [
          {
            id: "arm-top-broken",
            name: "+1 Adamantine Heavy Fortification Ghost Touch Full Plate of Improved Fire Resistance (SR 17)",
            type: "equipment",
            broken: true,
            system: {
              subType: "armor",
              equipmentSubtype: "heavyArmor",
              equipped: true,
              armor: { value: 9, enh: 1, material: { normal: { value: "adamantine" } } },
            },
          },
        ],
      });
      // CRB p. 566: Broken equipped heavy armor restricts Evasion/Stalwart, halves Ghost Touch AC (10 -> 5),
      // and retains Adamantine DR 3/—, Heavy Fortification 75%, Improved Fire ER 20, and SR 17!
      expect(defs.saveFeatures.armorCategory).toBe("heavy");
      expect(defs.dr).toHaveLength(1);
      expect(defs.dr[0]?.value).toBe(3);
      expect(defs.fortificationPercent).toBe(75);
      expect(defs.energyResistance).toContainEqual(expect.objectContaining({ energyType: "fire", value: 20 }));
      expect(defs.sr).toBe(17);
      expect(defs.ghostTouchArmorBonus).toBe(5);

      // Bare SR in parenthesized and comma-delimited forms + max across multiple SR tokens.
      const srParen = extractArmorEnchantmentsAndMaterial({
        id: "arm-sr-paren",
        name: "+1 Full Plate (SR 17)",
        type: "equipment",
        system: { subType: "armor", equipped: true },
      });
      expect(srParen.sr).toBe(17);

      const srComma = extractArmorEnchantmentsAndMaterial({
        id: "arm-sr-comma",
        name: "+1 Full Plate of SR 15, Fire Resistance",
        type: "equipment",
        system: { subType: "armor", equipped: true },
      });
      expect(srComma.sr).toBe(15);
      expect(srComma.energyResistance).toEqual([
        expect.objectContaining({ energyType: "fire", value: 10 }),
      ]);

      const srMulti = extractArmorEnchantmentsAndMaterial({
        id: "arm-sr-multi",
        name: "+1 Full Plate (SR 15, SR 19)",
        type: "equipment",
        system: { subType: "armor", equipped: true },
      });
      expect(srMulti.sr).toBe(19);
    });
  });
});
