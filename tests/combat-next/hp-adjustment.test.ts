import { describe, expect, it } from "vitest";
import {
  formatTrackedHpAuditCard,
  previewTrackedHpAdjustment,
  type HpAdjustmentActorSnapshot,
} from "../../module/combat-next/hp-adjustment";

describe("Tracked Manual Damage & Healing Engine (± HP Popover)", () => {
  const fighter: HpAdjustmentActorSnapshot = {
    actorId: "act-valeros",
    name: "Valeros",
    isNpc: false,
    hpCurrent: 30,
    hpMax: 40,
    hpTemp: 5,
    hpNonlethal: 8,
    isBleeding: true,
    bleedAmount: 3,
    dualHeal: true,
    defenses: {
      dr: [{ value: 5, bypassTraits: ["adamantine"], bypassLogic: "or" }],
      energyResistance: [{ energyType: "fire", value: 10 }],
    },
  };

  it("applies DR/ER defense pass and consumes Temp HP before lethal HP on manual damage", () => {
    const fireHit = previewTrackedHpAdjustment(fighter, {
      mode: "damage",
      amount: 20,
      damageType: "fire",
      resolveDefenses: true,
      reason: "Lava splash",
    });
    expect(fireHit.valid).toBe(true);
    // 20 fire - 10 fire ER = 10 effective; 5 temp HP consumed -> 5 HP lost (30 -> 25)
    expect(fireHit.effectiveAmount).toBe(10);
    expect(fireHit.defenseReduction).toBe(10);
    expect(fireHit.tempConsumed).toBe(5);
    expect(fireHit.after.temp).toBe(0);
    expect(fireHit.after.hp).toBe(25);

    const rawBypass = previewTrackedHpAdjustment(fighter, {
      mode: "damage",
      amount: 12,
      damageType: "slashing",
      resolveDefenses: false,
    });
    expect(rawBypass.effectiveAmount).toBe(12);
    expect(rawBypass.tempConsumed).toBe(5);
    expect(rawBypass.after.hp).toBe(23);
  });

  it("enforces dual-healing, max HP clamping, and magical healing bleed stop", () => {
    const heal = previewTrackedHpAdjustment(fighter, {
      mode: "heal",
      amount: 15,
      isMagicalHealing: true,
      dualHeal: true,
      reason: "Potion of Cure Moderate Wounds",
    });
    expect(heal.valid).toBe(true);
    expect(heal.after.hp).toBe(40); // clamped at max 40
    expect(heal.effectiveAmount).toBe(10);
    expect(heal.after.nonlethal).toBe(0); // dual-heal cleared 8 nonlethal
    expect(heal.bleedCleared).toBe(true);

    const mundaneHeal = previewTrackedHpAdjustment(fighter, {
      mode: "heal",
      amount: 4,
      isMagicalHealing: false,
      dualHeal: false,
    });
    expect(mundaneHeal.bleedCleared).toBe(false);
    expect(mundaneHeal.after.nonlethal).toBe(8);
  });

  it("enforces CRB p. 191 nonlethal thresholds (Staggered at == HP, Unconscious at > HP) and lethal overflow past max HP", () => {
    const base: HpAdjustmentActorSnapshot = {
      name: "Guard",
      hpCurrent: 20,
      hpMax: 20,
      hpTemp: 0,
      hpNonlethal: 0,
    };
    const exactStagger = previewTrackedHpAdjustment(base, { mode: "nonlethal", amount: 20 });
    expect(exactStagger.after.nonlethal).toBe(20);
    expect(exactStagger.after.hp).toBe(20);
    expect(exactStagger.nonlethalTransition.conditionToApply).toBe("staggered");

    const overflow = previewTrackedHpAdjustment(base, { mode: "nonlethal", amount: 25 });
    expect(overflow.after.nonlethal).toBe(20);
    expect(overflow.nonlethalOverflowLethal).toBe(5);
    expect(overflow.after.hp).toBe(15);
    expect(overflow.nonlethalTransition.conditionToApply).toBe("unconscious");
  });

  it("enforces PF1e CRB p. 190 non-stacking Temporary HP (keeps higher value, never sums)", () => {
    const lowerTemp = previewTrackedHpAdjustment(fighter, { mode: "temp-hp", amount: 4 });
    expect(lowerTemp.after.temp).toBe(5);
    expect(lowerTemp.tempHpReplaced).toBe(false);

    const higherTemp = previewTrackedHpAdjustment(fighter, { mode: "temp-hp", amount: 12, reason: "False Life" });
    expect(higherTemp.after.temp).toBe(12);
    expect(higherTemp.tempHpReplaced).toBe(true);
  });

  it("rejects non-positive amounts and formats privacy-safe HTML-escaped audit cards for NPCs", () => {
    expect(previewTrackedHpAdjustment(fighter, { mode: "damage", amount: 0 }).valid).toBe(false);
    expect(previewTrackedHpAdjustment(fighter, { mode: "damage", amount: -5 }).valid).toBe(false);

    const boss: HpAdjustmentActorSnapshot = {
      actorId: "npc-boss",
      name: "Runelord Karzoug",
      publicName: "Ancient Mage",
      isNpc: true,
      hpCurrent: 200,
      hpMax: 250,
      hpTemp: 0,
      hpNonlethal: 0,
    };
    const dmg = previewTrackedHpAdjustment(boss, {
      mode: "damage",
      amount: 15,
      damageType: "fire",
      reason: "<script>alert(1)</script>",
    });

    const gmCard = formatTrackedHpAuditCard(boss, dmg, { gmPrivacyMode: true, viewer: "gm" });
    expect(gmCard.whisperToGmOnly).toBe(true);
    expect(gmCard.html).toContain("200/250");
    expect(gmCard.html).not.toContain("<script>");
    expect(gmCard.html).toContain("&lt;script&gt;");

    const playerCard = formatTrackedHpAuditCard(boss, dmg, { gmPrivacyMode: true, viewer: "player" });
    expect(playerCard.html).toContain("Ancient Mage");
    expect(playerCard.html).not.toContain("Runelord Karzoug");
    expect(playerCard.html).not.toContain("200");
    expect(playerCard.html).not.toContain("250");
  });
});
