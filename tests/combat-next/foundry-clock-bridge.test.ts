import { describe, expect, it, vi } from "vitest";
import {
  collectAllWorldAndSceneActors,
  computeBuffDurationBadge,
  evaluateNextEffectTurnExpiry,
  expireAllActorEffects,
  expireCasterAnchoredEffects,
  expireSpellRegions,
  processActorCombatTurnStart,
} from "../../module/combat-next/foundry-clock-bridge.mjs";

function makeMockActor(id: string, opts: Record<string, any> = {}) {
  const actor: Record<string, any> = {
    id,
    uuid: opts.uuid ?? `Actor.${id}`,
    name: opts.name ?? id,
    statuses: new Set(opts.statuses ?? []),
    system: {
      attributes: {
        hp: { value: opts.hp ?? 30, max: opts.maxHp ?? 60 },
      },
      abilities: {
        con: { total: opts.con ?? 14, mod: opts.conMod ?? 2 },
      },
      traits: {
        regen: opts.regen ?? "",
        fastHealing: opts.fastHealing ?? "",
      },
    },
    flags: structuredClone(opts.flags ?? {}),
    effects: opts.effects ?? [],
    items: opts.items ?? [],
    temporaryEffects: opts.temporaryEffects ?? [],
    update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
      if ("system.attributes.hp.value" in patch) {
        this.system.attributes.hp.value = patch["system.attributes.hp.value"];
      }
      if ("flags.pf1-next.-=regenSuppressed" in patch) {
        if (this.flags?.["pf1-next"]) delete this.flags["pf1-next"].regenSuppressed;
      }
      if ("flags.pf1-next.regenSuppressed" in patch) {
        this.flags["pf1-next"] ??= {};
        this.flags["pf1-next"].regenSuppressed = patch["flags.pf1-next.regenSuppressed"];
      }
      return this;
    }),
    applyDamage: vi.fn(async function (this: any, dmg: number) {
      this.system.attributes.hp.value -= dmg;
      return this;
    }),
    expireActiveEffects: vi.fn(async () => undefined),
    deleteEmbeddedDocuments: vi.fn(async () => []),
    setCondition: vi.fn(async () => ({})),
  };
  return actor;
}

describe("Foundry Clock Bridge — RE-020 Off-Scene Expiry, Caster-Turn Timing & Turn-Start Ticks", () => {
  it("RE-020: collects and expires effects on off-scene actors across game.actors and all scenes", async () => {
    const onSceneActor = makeMockActor("hero-on-scene");
    const offSceneActor = makeMockActor("hero-off-scene");
    const unlinkedNpc = makeMockActor("goblin-unlinked", { uuid: "Scene.sc2.Token.t1.Actor.g1" });

    const game = {
      user: { isActiveGM: true },
      actors: [onSceneActor, offSceneActor],
      scenes: [
        { tokens: [{ actor: onSceneActor }] },
        { tokens: [{ actor: unlinkedNpc }] },
      ],
    };

    const all = collectAllWorldAndSceneActors({ gameObj: game, canvasObj: null });
    expect(all.map((a: any) => a.id)).toEqual(["hero-on-scene", "hero-off-scene", "goblin-unlinked"]);

    const res = await expireAllActorEffects({ combat: null, worldTime: 600, gameObj: game, canvasObj: null });
    expect(res.checked).toBe(3);
    expect(onSceneActor.expireActiveEffects).toHaveBeenCalledTimes(1);
    expect(offSceneActor.expireActiveEffects).toHaveBeenCalledTimes(1);
    expect(unlinkedNpc.expireActiveEffects).toHaveBeenCalledTimes(1);
  });

  it("evaluates caster-turn-start expiry across Delay/Ready shifts without expiring prematurely on target turn end", () => {
    const hasteEffect = {
      flags: {
        "pf1-next": {
          expiryTiming: "caster-turn-start",
          casterActorUuid: "Actor.cleric",
          expiresOnRound: 5,
        },
      },
      parent: { uuid: "Actor.fighter" },
    };

    // Fighter's turn ends in Round 5 -> must NOT expire!
    expect(
      evaluateNextEffectTurnExpiry(hasteEffect, {
        combat: { round: 5 },
        activeActorUuid: "Actor.fighter",
        event: "turnEnd",
      }),
    ).toBe(false);

    // Cleric's turn starts in Round 4 -> still active!
    expect(
      evaluateNextEffectTurnExpiry(hasteEffect, {
        combat: { round: 4 },
        activeActorUuid: "Actor.cleric",
        event: "turnStart",
      }),
    ).toBe(false);

    // Cleric's turn starts in Round 5 (even after Cleric delayed earlier!) -> expires!
    expect(
      evaluateNextEffectTurnExpiry(hasteEffect, {
        combat: { round: 5 },
        activeActorUuid: "Actor.cleric",
        event: "turnStart",
      }),
    ).toBe(true);
  });

  it("expires caster-anchored effects on other actors at the caster's turn start", async () => {
    const expiredAe = {
      id: "ae-haste",
      isExpired: false,
      flags: {
        "pf1-next": {
          expiryTiming: "caster-turn-start",
          casterActorUuid: "Actor.cleric",
          expiresOnRound: 5,
        },
      },
      delete: vi.fn(async () => true),
    };
    const fighter = makeMockActor("fighter", {
      effects: [expiredAe],
      temporaryEffects: [expiredAe],
    });
    const cleric = makeMockActor("cleric");

    const expiredCount = await expireCasterAnchoredEffects("Actor.cleric", {
      combat: { round: 5 },
      gameObj: { user: { isActiveGM: true }, actors: [cleric, fighter], scenes: [] },
      canvasObj: null,
    });
    expect(expiredCount).toBe(1);
    expect(fighter.deleteEmbeddedDocuments).toHaveBeenCalledWith("ActiveEffect", ["ae-haste"]);
  });

  it("expires duration spell Regions across scenes when worldTime passes expiresAtWorldTime", async () => {
    const deleteExpired = vi.fn(async () => true);
    const deleteActive = vi.fn(async () => true);
    const game = {
      user: { isActiveGM: true },
      time: { worldTime: 7000 },
      scenes: [
        {
          id: "sc-1",
          regions: [
            {
              id: "reg-web",
              flags: { "pf1-next": { spellRegion: true, spellName: "Web", expiresAtWorldTime: 6500 } },
              delete: deleteExpired,
            },
            {
              id: "reg-fog",
              flags: { "pf1-next": { spellRegion: true, spellName: "Fog Cloud", expiresAtWorldTime: 9000 } },
              delete: deleteActive,
            },
          ],
        },
      ],
    };

    const deleted = await expireSpellRegions({ worldTime: 7000, gameObj: game, canvasObj: null });
    expect(deleted).toBe(1);
    expect(deleteExpired).toHaveBeenCalledTimes(1);
    expect(deleteActive).not.toHaveBeenCalled();
  });

  it("runs Troll Regeneration suppression for 1 turn after fire damage, then resumes +5 HP on the next turn", async () => {
    const messages: any[] = [];
    const ChatMessage = { create: vi.fn(async (d: any) => { messages.push(d); return d; }) };
    const troll = makeMockActor("troll-1", {
      name: "Cave Troll",
      hp: 30,
      maxHp: 63,
      regen: "5 (acid or fire)",
      flags: {
        "pf1-next": {
          regenSuppressed: { suppressedBy: "fire", turnsRemaining: 1 },
        },
      },
    });
    const gameObj = { user: { isActiveGM: true }, actors: [troll], scenes: [], time: { worldTime: 12 } };

    // Turn 1 after fire damage: regeneration suppressed -> HP stays 30, suppression clears!
    const turn1 = await processActorCombatTurnStart(troll, { combat: { round: 2 }, ChatMessageClass: ChatMessage, gameObj, canvasObj: null });
    expect(troll.system.attributes.hp.value).toBe(30);
    expect(troll.flags["pf1-next"].regenSuppressed).toBeUndefined();
    expect(turn1.events.some((e: any) => e.kind === "regeneration-suppressed")).toBe(true);

    // Turn 2: regeneration resumes -> heals +5 HP to 35!
    const turn2 = await processActorCombatTurnStart(troll, { combat: { round: 3 }, ChatMessageClass: ChatMessage, gameObj, canvasObj: null });
    expect(troll.system.attributes.hp.value).toBe(35);
    expect(turn2.events.some((e: any) => e.kind === "regeneration-tick" && e.amountHealed === 5)).toBe(true);
  });

  it("ticks Fast Healing, Bleed (with Stop Bleed button), Burning, Dying stabilization, and Confused behavior", async () => {
    const messages: any[] = [];
    const ChatMessage = { create: vi.fn(async (d: any) => { messages.push(d); return d; }) };
    const actor = makeMockActor("valeros", {
      name: "Valeros",
      hp: 40,
      maxHp: 60,
      fastHealing: "2",
      statuses: ["bleed", "burning", "confused"],
      flags: {
        "pf1-next": {
          bleedAmount: 4,
        },
      },
    });
    const gameObj = { user: { isActiveGM: true }, actors: [actor], scenes: [], time: { worldTime: 12 } };

    const res = await processActorCombatTurnStart(actor, {
      combat: { round: 2 },
      ChatMessageClass: ChatMessage,
      gameObj,
      canvasObj: null,
    });

    expect(res.events.some((e: any) => e.kind === "fast-healing-tick" && e.amountHealed === 2)).toBe(true);
    expect(res.events.some((e: any) => e.kind === "bleed-tick" && e.damage === 4)).toBe(true);
    expect(res.events.some((e: any) => e.kind === "burning-tick")).toBe(true);
    expect(res.events.some((e: any) => e.kind === "confused-prompt")).toBe(true);
    const bleedCard = messages.find((m) => String(m.content).includes("pf1-next-stop-bleed"));
    expect(bleedCard).toBeDefined();

    // Dying actor at -3 HP -> emits DC 13 Constitution stabilization prompt
    const dyingActor = makeMockActor("dying-hero", {
      name: "Merisiel",
      hp: -3,
      maxHp: 40,
      con: 14,
      conMod: 2,
      statuses: ["unconscious"],
    });
    const dyingRes = await processActorCombatTurnStart(dyingActor, {
      combat: { round: 3 },
      ChatMessageClass: ChatMessage,
      gameObj: { ...gameObj, actors: [dyingActor] },
      canvasObj: null,
    });
    expect(dyingRes.events.some((e: any) => e.kind === "dying-stabilize-prompt" && e.dc === 13)).toBe(true);
  });

  it("formats zero-clutter buff duration badges (4r, 8m, 3h, C, ∞) and flags expiring buffs", () => {
    expect(computeBuffDurationBadge({ id: "b1", name: "Haste", system: { active: true, duration: { units: "round", value: "4", total: 4, start: 0 } } }, 0, 1)?.shortLabel).toBe("4r");
    expect(computeBuffDurationBadge({ id: "b2", name: "Haste (1r left)", system: { active: true, duration: { units: "round", value: "1", total: 1, start: 0 } } }, 0, 1)?.isExpiringSoon).toBe(true);
    expect(computeBuffDurationBadge({ id: "b3", name: "Bless", system: { active: true, duration: { units: "minute", value: "8", total: 8, start: 0 } } }, 0, null)?.shortLabel).toBe("8m");
    expect(computeBuffDurationBadge({ id: "b4", name: "Mage Armor", system: { active: true, duration: { units: "hour", value: "3", total: 3, start: 0 } } }, 0, null)?.shortLabel).toBe("3h");
    expect(computeBuffDurationBadge({ id: "b5", name: "Silent Image", system: { active: true, duration: { units: "concentration" } } }, 0, null)?.shortLabel).toBe("C");
    expect(computeBuffDurationBadge({ id: "b6", name: "See Invisibility", system: { active: true, duration: { units: "perm" } } }, 0, null)?.shortLabel).toBe("∞");
  });
});
