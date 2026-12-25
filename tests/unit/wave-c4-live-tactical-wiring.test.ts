import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildTargetCombatProfileFromToken } from "../../module/combat-next/target-defense-adapter";
import { resolveAction } from "../../module/combat-next/action-resolver";
import {
  buildPipelineBundleFromActor,
  executeStrikeAttackRoll,
} from "../../module/applications/actor/alt-tactical-bridge.mjs";
import {
  captureGmAttackSnapshotOnCreate,
  findPersistedGmSnapshot,
} from "../../module/ux-next/public-privacy-serializer";
import type { LiveTacticalSituation } from "../../module/applications/actor/alt-tactical-bridge.mjs";
import type { FullAttackResolutionResult } from "../../module/combat-next/action-resolver";
import type { UnifiedStrikeViewModel } from "../../module/combat-next/strike-factory";

function makeToken(actor: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  const id = String(overrides.id ?? `tok-${String(actor.id ?? "t")}`);
  return {
    id,
    name: String(overrides.name ?? actor.name ?? "Target"),
    hidden: Boolean(overrides.hidden ?? false),
    disposition: overrides.disposition ?? -1,
    document: {
      id,
      uuid: String(overrides.uuid ?? `Scene.s1.Token.${id}`),
      name: String(overrides.name ?? actor.name ?? "Target"),
      hidden: Boolean(overrides.hidden ?? false),
      disposition: overrides.disposition ?? -1,
      displayName: overrides.displayName ?? 40,
      actor,
    },
    actor,
  };
}

function makeFighterActor(items: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return {
    id: String(extra.id ?? "hero-1"),
    uuid: String(extra.uuid ?? "Actor.hero-1"),
    name: String(extra.name ?? "Valeros"),
    img: "icons/svg/sword.svg",
    type: "character",
    statuses: extra.statuses instanceof Set ? extra.statuses : new Set<string>(),
    items,
    system: {
      abilities: {
        str: { value: 18, total: 18, mod: 4 },
        dex: { value: 14, total: 14, mod: 2 },
        con: { value: 14, total: 14, mod: 2 },
        int: { value: 10, total: 10, mod: 0 },
        wis: { value: 12, total: 12, mod: 1 },
        cha: { value: 10, total: 10, mod: 0 },
      },
      attributes: {
        bab: { total: 6 },
        ac: { normal: { total: 18 }, touch: { total: 12 }, flatFooted: { total: 16 } },
        cmd: { total: 22, flatFootedTotal: 20 },
        conditions: {},
        ...(extra.attributes as Record<string, unknown> | undefined),
      },
      details: {
        level: { value: 6 },
        alignment: "ng",
        ...(extra.details as Record<string, unknown> | undefined),
      },
      traits: {
        size: "med",
        ...(extra.traits as Record<string, unknown> | undefined),
      },
    },
  };
}

function makeWeaponItem(id: string, name: string, overrides: Record<string, unknown> = {}) {
  const sysOverrides = (overrides.system ?? {}) as Record<string, unknown>;
  return {
    id,
    name,
    type: "weapon",
    img: "icons/svg/sword.svg",
    system: {
      equipped: true,
      carried: true,
      subType: "martial",
      weaponSubtype: "1h",
      held: "1h",
      enh: 1,
      masterwork: true,
      isProficient: true,
      properties: {},
      actions: [
        {
          id: "act-1",
          actionType: "mwak",
          damage: {
            parts: [{ formula: "1d8", types: ["slashing"] }],
          },
          ability: {
            critRange: 19,
            critMult: 2,
          },
        },
      ],
      ...sysOverrides,
    },
  };
}

function makeTacticalStub(targetToken: ReturnType<typeof makeToken>): LiveTacticalSituation {
  return {
    hasAttackerToken: true,
    hasTargetToken: true,
    autoTargeted: false,
    autoTargetTiedCount: 0,
    noMeleeEnemyInReach: false,
    attackerToken: null,
    targetToken,
    targetTokenId: targetToken.id,
    targetTokenUuid: targetToken.document.uuid,
    targetName: targetToken.name,
    targetIsEvil: null,
    multiTargetNote: null,
    inRange: true,
    rangeStatus: "in-reach",
    rangeSeverity: "info",
    distanceFt: 5,
    effectiveReachFt: 5,
    rangeIncrementFt: null,
    rangePenalty: 0,
    rangeMessage: "",
    autoFlanking: false,
    flankingBonus: 2,
    flankingAllies: [],
    autoFlankingReason: "",
    targetProneAuto: false,
    autoConcealmentPercent: 0,
  };
}

interface MockChatMessage {
  id: string;
  author: string;
  flags: {
    "pf1-next": {
      rawDamageInstancesByAttack: Record<string, Array<{ nonlethal?: boolean }>>;
      gmReplay?: { actionInput: { rollOptions: string[] } };
      [key: string]: unknown;
    };
  };
  [key: string]: unknown;
}

function getRes(result: { resolution: FullAttackResolutionResult | null }): FullAttackResolutionResult {
  expect(result.resolution).toBeTruthy();
  return result.resolution!;
}

function getMsg(result: { chatMessage: unknown }): MockChatMessage {
  expect(result.chatMessage).toBeTruthy();
  return result.chatMessage as MockChatMessage;
}

describe("Wave C4 — Live Tactical Bridge Wiring", () => {
  const origRandomUniform = (globalThis as { CONFIG?: { Dice?: { randomUniform?: () => number } } }).CONFIG?.Dice?.randomUniform;
  const origChatMessage = (globalThis as Record<string, unknown>).ChatMessage;
  const origRenderTemplate = (globalThis as Record<string, unknown>).renderTemplate;
  const origCONST = (globalThis as Record<string, unknown>).CONST;
  const origGame = (globalThis as Record<string, unknown>).game;

  let createdMessages: Array<Record<string, unknown>> = [];

  beforeEach(() => {
    createdMessages = [];
    (globalThis as Record<string, unknown>).CONST = {
      TOKEN_DISPOSITIONS: { HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1, SECRET: -2 },
      TOKEN_DISPLAY_MODES: { NONE: 0, CONTROL: 10, OWNER_HOVER: 20, HOVER: 30, OWNER: 40, ALWAYS: 50 },
    };
    (globalThis as Record<string, unknown>).renderTemplate = vi.fn(async () => "<div>card</div>");
    (globalThis as Record<string, unknown>).ChatMessage = {
      getSpeaker: ({ actor }: { actor?: { name?: string } }) => ({ alias: actor?.name ?? "Actor" }),
      create: vi.fn(async (data: Record<string, unknown>) => {
        const msg = {
          id: `msg-${createdMessages.length + 1}`,
          author: "user-player-1",
          ...data,
          update: vi.fn(async () => undefined),
          setFlag: vi.fn(async () => undefined),
        };
        createdMessages.push(msg);
        return msg;
      }),
    };
    (globalThis as Record<string, unknown>).game = {
      user: { id: "user-player-1", isGM: false },
      settings: { get: () => "paizo_1pp" },
    };
  });

  afterEach(() => {
    const cfg = (globalThis as { CONFIG?: { Dice?: { randomUniform?: () => number } } }).CONFIG;
    if (cfg?.Dice) {
      cfg.Dice.randomUniform = origRandomUniform;
    }
    (globalThis as Record<string, unknown>).ChatMessage = origChatMessage;
    (globalThis as Record<string, unknown>).renderTemplate = origRenderTemplate;
    (globalThis as Record<string, unknown>).CONST = origCONST;
    (globalThis as Record<string, unknown>).game = origGame;
    vi.restoreAllMocks();
  });

  function stubDiceSequence(values: number[]) {
    let idx = 0;
    const g = globalThis as { CONFIG?: { Dice?: { randomUniform?: () => number } } };
    g.CONFIG = {
      ...(g.CONFIG ?? {}),
      Dice: {
        ...(g.CONFIG?.Dice ?? {}),
        randomUniform: () => {
          const v = values[idx] ?? 0.5;
          idx += 1;
          return v;
        },
      },
    };
  }

  describe("buildTargetCombatProfileFromToken — buffs, Mirror Image, AC breakdown, creature types", () => {
    it("detects Blur (20%), Displacement (50%), Blink (50%), and Invisibility / Greater Invisibility (50%)", () => {
      const blurProf = buildTargetCombatProfileFromToken(
        makeToken({ id: "t1", items: [{ id: "b1", type: "buff", name: "Blur", system: { active: true } }] }),
      )!;
      expect(blurProf.concealmentPercent).toBe(20);
      expect(blurProf.invisible).toBe(false);

      const dispProf = buildTargetCombatProfileFromToken(
        makeToken({ id: "t2", items: [{ id: "b2", type: "buff", name: "Displacement", system: { active: true } }] }),
      )!;
      expect(dispProf.concealmentPercent).toBe(50);
      expect(dispProf.invisible).toBe(false);

      const blinkProf = buildTargetCombatProfileFromToken(
        makeToken({ id: "t3", items: [{ id: "b3", type: "buff", name: "Blink", system: { active: true } }] }),
      )!;
      expect(blinkProf.concealmentPercent).toBe(50);
      expect(blinkProf.invisible).toBe(false);

      const invisProf = buildTargetCombatProfileFromToken(
        makeToken({ id: "t4", items: [{ id: "b4", type: "buff", name: "Invisibility", system: { active: true } }] }),
      )!;
      expect(invisProf.concealmentPercent).toBe(50);
      expect(invisProf.invisible).toBe(true);

      const gInvisProf = buildTargetCombatProfileFromToken(
        makeToken({ id: "t5", items: [{ id: "b5", type: "buff", name: "Greater Invisibility", system: { active: true } }] }),
      )!;
      expect(gInvisProf.concealmentPercent).toBe(50);
      expect(gInvisProf.invisible).toBe(true);
    });

    it("enforces max-wins non-stacking for Blur + Displacement (50%, never 70%) and honors concealmentOverride", () => {
      const tok = makeToken({
        id: "t-stack",
        items: [
          { id: "b1", type: "buff", name: "Blur", system: { active: true } },
          { id: "b2", type: "buff", name: "Displacement", system: { active: true } },
        ],
      });
      const prof = buildTargetCombatProfileFromToken(tok)!;
      expect(prof.concealmentPercent).toBe(50);
      expect(prof.concealmentPercent).not.toBe(70);

      const overridden = buildTargetCombatProfileFromToken(tok, { concealmentOverride: 0 })!;
      expect(overridden.concealmentPercent).toBe(0);
    });

    it("does NOT confuse See Invisibility or Invisibility Alarm with Invisibility concealment, ignores inactive/disabled buffs, and clamps overrides", () => {
      const seeInvis = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-see",
          items: [
            { id: "b1", type: "buff", name: "See Invisibility", system: { active: true } },
            { id: "b1b", type: "buff", name: "Invisibility Alarm", system: { active: true } },
            { id: "b1c", type: "buff", name: "Invisibility Purge", system: { active: true } },
            { id: "b2", type: "buff", name: "Displacement", system: { active: false } },
            { id: "b3", type: "buff", name: "Blur", system: { active: true, disabled: true } },
            { id: "b4", type: "buff", name: "Blink", system: { active: true }, isActive: false },
          ],
        }),
      )!;
      expect(seeInvis.concealmentPercent).toBe(0);
      expect(seeInvis.invisible).toBe(false);
      expect(seeInvis.hasSeeInvisibility).toBe(true);

      // Adversarial override clamps: NaN, negative, and > 100 fail closed to [0, 100]
      expect(buildTargetCombatProfileFromToken(makeToken({ id: "t-nan" }), { concealmentOverride: Number.NaN })!.concealmentPercent).toBe(0);
      expect(buildTargetCombatProfileFromToken(makeToken({ id: "t-neg" }), { concealmentOverride: -25 })!.concealmentPercent).toBe(0);
      expect(buildTargetCombatProfileFromToken(makeToken({ id: "t-hi" }), { concealmentOverride: 150 })!.concealmentPercent).toBe(100);
      expect(buildTargetCombatProfileFromToken(makeToken({ id: "t-pct-hi" }), { concealmentPercent: 180 })!.concealmentPercent).toBe(100);
      expect(buildTargetCombatProfileFromToken(makeToken({ id: "t-pct-nan" }), { concealmentPercent: Number.NaN })!.concealmentPercent).toBe(0);
    });

    it("clamps Mirror Image to CRB p. 314 max 8 (never 12) and ignores inactive or zero counts", () => {
      const clamped = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-mi-12",
          items: [{ id: "b1", type: "buff", name: "Mirror Image", system: { active: true, level: 12 } }],
        }),
      )!;
      expect(clamped.mirrorImages).toBe(8);

      const neg = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-mi-neg",
          items: [{ id: "b1", type: "buff", name: "Mirror Image", system: { active: true, level: -3 } }],
        }),
      )!;
      expect(neg.mirrorImages).toBeUndefined();

      const inactive = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-mi-off",
          items: [{ id: "b1", type: "buff", name: "Mirror Image", system: { active: false, level: 6 } }],
        }),
      )!;
      expect(inactive.mirrorImages).toBeUndefined();
    });

    it("extracts armorAcBonus and shieldAcBonus from active equipped non-broken gear (ignoring unequipped/broken)", () => {
      const equippedProf = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-ac",
          items: [
            { id: "a1", type: "equipment", name: "+2 Full Plate", system: { subType: "armor", equipped: true, armor: { value: 9, enh: 2 } } },
            { id: "a2", type: "equipment", name: "+1 Chainmail", system: { subType: "armor", equipped: true, armor: { value: 6, enh: 1 } } },
            { id: "s1", type: "equipment", name: "+1 Heavy Steel Shield", system: { subType: "shield", equipped: true, armor: { value: 2, enh: 1 } } },
          ],
          system: { attributes: { ac: { normal: { total: 25 }, touch: { total: 11 }, flatFooted: { total: 24 } } } },
        }),
      )!;
      expect(equippedProf.armorAcBonus).toBe(11);
      expect(equippedProf.shieldAcBonus).toBe(3);

      const ignoredProf = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-ac-bad",
          items: [
            { id: "a1", type: "equipment", name: "Broken Plate", system: { subType: "armor", equipped: true, broken: true, armor: { value: 9, enh: 2 } } },
            { id: "a2", type: "equipment", name: "Spare Armor", system: { subType: "armor", equipped: false, armor: { value: 5, enh: 1 } } },
            { id: "s1", type: "equipment", name: "Unworn Shield", system: { subType: "shield", armor: { value: 2, enh: 0 } } },
          ],
          system: { attributes: { ac: { normal: { total: 12, armorBonus: 9, shieldBonus: 2 }, touch: { total: 12 }, flatFooted: { total: 12 } } } },
        }),
      )!;
      // CRB p. 566: Broken equipped armor halves AC (floor((9+2)/2) = 5) and blocks ac.normal fallback;
      // unequipped shield falls back only when no shield equipped.
      expect(ignoredProf.armorAcBonus).toBe(5);
      expect(ignoredProf.shieldAcBonus).toBe(2);

      // P3-03: Disabled or isActive:false equipped armor/shield MUST also block ac.normal fallback
      const disabledProf = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-ac-disabled",
          items: [
            { id: "a1", type: "equipment", name: "Disabled Plate", system: { subType: "armor", equipped: true, disabled: true, armor: { value: 9, enh: 2 } } },
            { id: "s1", type: "equipment", name: "Inactive Shield", isActive: false, system: { subType: "shield", equipped: true, armor: { value: 2, enh: 1 } } },
          ],
          system: { attributes: { ac: { normal: { total: 24, armorBonus: 11, shieldBonus: 3 }, touch: { total: 10 }, flatFooted: { total: 24 } } } },
        }),
      )!;
      expect(disabledProf.armorAcBonus).toBe(0);
      expect(disabledProf.shieldAcBonus).toBe(0);
    });

    it("extracts creatureTypes/creatureSubtypes/isUndead/isConstruct from traits, race item, and canonical details.race", () => {
      const undeadFromTraits = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-undead",
          system: {
            traits: {
              creatureTypes: { total: new Set(["Undead"]) },
              creatureSubtypes: { standard: ["Incorporeal"], custom: ["Augmented"] },
            },
          },
        }),
      )!;
      expect(undeadFromTraits.creatureTypes).toEqual(["undead"]);
      expect(undeadFromTraits.creatureSubtypes).toEqual(["incorporeal", "augmented"]);
      expect(undeadFromTraits.isUndead).toBe(true);
      expect(undeadFromTraits.isConstruct).toBe(false);

      const constructFromRaceItem = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-construct",
          items: [
            { id: "r1", type: "race", name: "Iron Golem", system: { creatureTypes: ["Construct"], creatureSubtypes: ["Golem"] } },
          ],
        }),
      )!;
      expect(constructFromRaceItem.creatureTypes).toEqual(["construct"]);
      expect(constructFromRaceItem.creatureSubtypes).toEqual(["golem"]);
      expect(constructFromRaceItem.isConstruct).toBe(true);
      expect(constructFromRaceItem.isUndead).toBe(false);

      const undeadFromDetailsString = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-details-undead",
          system: { details: { race: "Undead" } },
        }),
      )!;
      expect(undeadFromDetailsString.isUndead).toBe(true);

      // Adversarial: non-canonical race string must NOT produce bogus creature types
      const hunter = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-hunter",
          system: { details: { race: "Half-Elf Construct Hunter" } },
        }),
      )!;
      expect(hunter.creatureTypes).toEqual([]);
      expect(hunter.isConstruct).toBe(false);
      expect(hunter.isUndead).toBe(false);
    });

    it("detects active protective buff flags and ignores inactive buffs or spellbook spells", () => {
      const activeProf = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-prot-on",
          items: [
            { id: "p1", type: "buff", name: "Freedom of Movement", system: { active: true } },
            { id: "p2", type: "buff", name: "Death Ward", system: { active: true } },
            { id: "p3", type: "buff", name: "Mind Blank", system: { active: true } },
            { id: "p4", type: "buff", name: "True Seeing", system: { active: true } },
            { id: "p5", type: "buff", name: "See Invisibility", system: { active: true } },
          ],
        }),
      )!;
      expect(activeProf.hasFreedomOfMovement).toBe(true);
      expect(activeProf.hasDeathWard).toBe(true);
      expect(activeProf.hasMindBlank).toBe(true);
      expect(activeProf.hasTrueSeeing).toBe(true);
      expect(activeProf.hasSeeInvisibility).toBe(true);

      const inactiveProf = buildTargetCombatProfileFromToken(
        makeToken({
          id: "t-prot-off",
          items: [
            { id: "p1", type: "buff", name: "Freedom of Movement", system: { active: false } },
            { id: "p2", type: "spell", name: "Death Ward", system: { active: true } },
            { id: "p3", type: "buff", name: "Mind Blank", system: { active: true, disabled: true } },
            { id: "p4", type: "buff", name: "True Seeing", system: { active: undefined } },
            { id: "p5", type: "spell", name: "See Invisibility", system: {} },
          ],
        }),
      )!;
      expect(inactiveProf.hasFreedomOfMovement).toBe(false);
      expect(inactiveProf.hasDeathWard).toBe(false);
      expect(inactiveProf.hasMindBlank).toBe(false);
      expect(inactiveProf.hasTrueSeeing).toBe(false);
      expect(inactiveProf.hasSeeInvisibility).toBe(false);
    });
  });

  describe("alt-tactical-bridge.mjs — Wave C3 metadata & Zero-Wire Bane matching", () => {
    it("forwards Merciful nonlethal and Flaming Burst crit-burst dice via strikeDamagePartsToInstances()", async () => {
      const weapon = makeWeaponItem("w-mb", "+1 Merciful Flaming Burst Battleaxe", {
        system: {
          enh: 1,
          specialQualities: ["merciful", "flaming burst"],
          actions: [
            {
              id: "act-1",
              actionType: "mwak",
              damage: { parts: [{ formula: "1d8", types: ["slashing"] }] },
              ability: { critRange: 20, critMult: 3 },
            },
          ],
        },
      });
      const actor = makeFighterActor([weapon]);
      const bundle = buildPipelineBundleFromActor(actor, new Set(["self:mode:merciful"]));
      const strike = bundle.unifiedStrikes[0]!;
      expect(strike.nonlethal).toBe(true);
      expect(strike.damageParts.some((p) => p.scaleWithCritMultiplier === true)).toBe(true);

      const targetToken = makeToken({
        id: "gob-1",
        name: "Goblin",
        system: {
          attributes: { ac: { normal: { total: 14 }, touch: { total: 12 }, flatFooted: { total: 12 } } },
        },
      });

      // Deterministic rolls: nat 20 (0.99), confirm 20 (0.99), then mid dice (0.5)
      stubDiceSequence([0.99, 0.99]);
      const result = await executeStrikeAttackRoll({
        actor,
        strike,
        mode: "single",
        tactical: makeTacticalStub(targetToken),
        isGM: true,
        gmPrivacyMode: false,
      });

      const atk = getRes(result).attacks[0]!;
      expect(atk.hitStatus).toBe("critical-hit");
      expect(atk.damage!.nonlethalDamage).toBeGreaterThan(0);

      // x3 crit Flaming Burst adds 2d10 extra fire dice (category crit-burst, isCritBonus)
      const burstLine = atk.damage!.auditLines.find((l) => l.category === "crit-burst");
      expect(burstLine).toBeTruthy();
      expect(burstLine!.rawAmount).toBe(12); // 2d10 with 0.5 -> 6 + 6

      const flags = getMsg(result).flags["pf1-next"];
      const storedPrimary = flags.rawDamageInstancesByAttack["0"]!;
      expect(storedPrimary.some((inst) => inst.nonlethal === true)).toBe(true);
    });

    it("rolls Vicious self-backlash on hit (recorded deterministically) and 0 on miss", async () => {
      const weapon = makeWeaponItem("w-vic", "+1 Vicious Longsword", {
        system: {
          enh: 1,
          specialQualities: ["vicious"],
        },
      });
      const actor = makeFighterActor([weapon]);
      const bundle = buildPipelineBundleFromActor(actor);
      const strike = bundle.unifiedStrikes[0]!;
      expect(strike.selfBacklashFormula).toBe("1d6");

      const targetToken = makeToken({
        id: "orc-1",
        name: "Orc",
        system: {
          attributes: { ac: { normal: { total: 14 }, touch: { total: 12 }, flatFooted: { total: 12 } } },
        },
      });

      // Hit case: d20 = 15 (0.71), rest 0.5 -> backlash 1d6 = 4
      stubDiceSequence([0.71]);
      const hitRes = await executeStrikeAttackRoll({
        actor,
        strike,
        mode: "single",
        tactical: makeTacticalStub(targetToken),
        isGM: true,
        gmPrivacyMode: false,
      });
      const hitResolution = getRes(hitRes);
      const hitAtk = hitResolution.attacks[0]!;
      expect(hitAtk.hitStatus).toBe("hit");
      expect(hitAtk.selfBacklashFormula).toBe("1d6");
      expect(hitAtk.selfBacklashDamage).toBeGreaterThanOrEqual(1);
      expect(hitAtk.selfBacklashDamage).toBeLessThanOrEqual(6);
      expect(hitResolution.recordedAttacks![0]!.selfBacklashDice?.length).toBe(1);

      // Verify deterministic replay reproduces exact backlash damage
      const replayed = resolveAction({
        actionName: "Vicious Replay",
        attackKind: "melee",
        baseAttackBonus: hitAtk.attackBonus,
        damageInstances: [{ label: "Sword", damageType: "slashing", category: "weapon-base", formula: "1d8", flatBonus: 5, multiplyOnCrit: true }],
        selfBacklashFormula: "1d6",
        recordedAttacks: hitResolution.recordedAttacks,
        target: { tokenId: "orc-1", name: "Orc", ac: 14, touchAc: 12, flatFootedAc: 12 },
      });
      expect(replayed.attacks[0]?.selfBacklashDamage).toBe(hitAtk.selfBacklashDamage);

      // Miss case: nat 1 (0.01) -> 0 backlash, no selfBacklashDice
      stubDiceSequence([0.01]);
      const missRes = await executeStrikeAttackRoll({
        actor,
        strike,
        mode: "single",
        tactical: makeTacticalStub(targetToken),
        isGM: true,
        gmPrivacyMode: false,
      });
      const missResolution = getRes(missRes);
      const missAtk = missResolution.attacks[0]!;
      expect(missAtk.hitStatus).toBe("miss");
      expect(missAtk.selfBacklashFormula).toBe("1d6");
      expect(missAtk.selfBacklashDamage).toBe(0);
      expect(missResolution.recordedAttacks![0]!.selfBacklashDice).toBeUndefined();
    });

    it("applies Brilliant Energy AC bypass vs living armored target and deals 0 damage vs Undead/Construct", async () => {
      const weapon = makeWeaponItem("w-be", "+1 Brilliant Energy Longsword", {
        system: {
          enh: 1,
          specialQualities: ["brilliant energy"],
        },
      });
      const actor = makeFighterActor([weapon]);
      const strike = buildPipelineBundleFromActor(actor).unifiedStrikes[0]!;
      expect(strike.ignoresArmorAndShieldAC).toBe(true);
      expect(strike.cannotHarmConstructsOrUndead).toBe(true);

      const livingArmored = makeToken({
        id: "knight-1",
        name: "Armored Knight",
        items: [
          { id: "a1", type: "equipment", name: "Full Plate", system: { subType: "armor", equipped: true, armor: { value: 9, enh: 1 } } },
          { id: "s1", type: "equipment", name: "Heavy Shield", system: { subType: "shield", equipped: true, armor: { value: 2, enh: 1 } } },
        ],
        system: {
          attributes: { ac: { normal: { total: 24 }, touch: { total: 11 }, flatFooted: { total: 23 } } },
          traits: { creatureTypes: { total: new Set(["humanoid"]) } },
        },
      });

      // Attack bonus = 6 BAB + 4 STR + 1 enh = +11; roll d20 = 2 (0.06) -> total 13 vs AC 24 - (10+3) = 11 -> HIT!
      stubDiceSequence([0.06]);
      const livingRes = await executeStrikeAttackRoll({
        actor,
        strike,
        mode: "single",
        tactical: makeTacticalStub(livingArmored),
        isGM: true,
        gmPrivacyMode: false,
      });
      const livingAtk = getRes(livingRes).attacks[0]!;
      expect(livingAtk.targetDefenseValue).toBe(11);
      expect(livingAtk.brilliantEnergyIgnoredAc).toBe(13);
      expect(livingAtk.hitStatus).toBe("hit");

      const undeadTarget = makeToken({
        id: "lich-1",
        name: "Lich",
        system: {
          attributes: { ac: { normal: { total: 15 }, touch: { total: 12 }, flatFooted: { total: 13 } } },
          traits: { creatureTypes: { total: new Set(["undead"]) } },
        },
      });
      stubDiceSequence([0.99]); // even natural 20 passes harmlessly through undead!
      const undeadRes = await executeStrikeAttackRoll({
        actor,
        strike,
        mode: "single",
        tactical: makeTacticalStub(undeadTarget),
        isGM: true,
        gmPrivacyMode: false,
      });
      const undeadAtk = getRes(undeadRes).attacks[0]!;
      expect(undeadAtk.hitStatus).toBe("miss");
      expect(undeadAtk.brilliantEnergyImmune).toBe(true);
      expect(undeadAtk.finalHpDamage).toBe(0);

      const constructTarget = makeToken({
        id: "golem-1",
        name: "Iron Golem",
        items: [
          { id: "r1", type: "race", name: "Iron Golem", system: { creatureTypes: ["construct"] } },
        ],
        system: {
          attributes: { ac: { normal: { total: 15 }, touch: { total: 12 }, flatFooted: { total: 15 } } },
        },
      });
      stubDiceSequence([0.99]);
      const constructRes = await executeStrikeAttackRoll({
        actor,
        strike,
        mode: "single",
        tactical: makeTacticalStub(constructTarget),
        isGM: true,
        gmPrivacyMode: false,
      });
      const constructAtk = getRes(constructRes).attacks[0]!;
      expect(constructAtk.hitStatus).toBe("miss");
      expect(constructAtk.brilliantEnergyImmune).toBe(true);
      expect(constructAtk.finalHpDamage).toBe(0);
    });

    it("engages Ghost Touch armor AC for Incorporeal touch attacks and ignores normal armor", async () => {
      const touchWeapon = makeWeaponItem("w-incorp", "Incorporeal Touch", {
        system: {
          enh: 0,
          masterwork: false,
          subType: "natural",
          actions: [
            {
              id: "act-1",
              actionType: "msak",
              touch: true,
              damage: { parts: [{ formula: "1d6", types: ["negative"] }] },
              ability: { critRange: 20, critMult: 2 },
            },
          ],
        },
      });
      const wraith = makeFighterActor([touchWeapon], {
        id: "wraith-1",
        name: "Wraith",
        traits: { size: "med", creatureTypes: { total: new Set(["undead"]) }, creatureSubtypes: { total: new Set(["incorporeal"]) } },
      });
      const strike = buildPipelineBundleFromActor(wraith).unifiedStrikes[0]!;

      const gtPaladin = makeToken({
        id: "pal-gt",
        name: "Ghost Touch Paladin",
        items: [
          { id: "a1", type: "equipment", name: "+2 Ghost Touch Chain Shirt", system: { subType: "armor", equipped: true, armor: { value: 4, enh: 2 } } },
        ],
        system: {
          attributes: { ac: { normal: { total: 18 }, touch: { total: 12 }, flatFooted: { total: 16 } } },
        },
      });
      stubDiceSequence([0.5]);
      const gtRes = await executeStrikeAttackRoll({
        actor: wraith,
        strike,
        mode: "single",
        tactical: makeTacticalStub(gtPaladin),
        isGM: true,
        gmPrivacyMode: false,
      });
      expect(getRes(gtRes).attacks[0]!.targetDefenseValue).toBe(18); // touch 12 + Ghost Touch 6

      const normalPaladin = makeToken({
        id: "pal-norm",
        name: "Normal Paladin",
        items: [
          { id: "a1", type: "equipment", name: "+2 Full Plate", system: { subType: "armor", equipped: true, armor: { value: 9, enh: 2 } } },
        ],
        system: {
          attributes: { ac: { normal: { total: 23 }, touch: { total: 12 }, flatFooted: { total: 21 } } },
        },
      });
      stubDiceSequence([0.5]);
      const normRes = await executeStrikeAttackRoll({
        actor: wraith,
        strike,
        mode: "single",
        tactical: makeTacticalStub(normalPaladin),
        isGM: true,
        gmPrivacyMode: false,
      });
      expect(getRes(normRes).attacks[0]!.targetDefenseValue).toBe(12); // normal armor ignored!

      // Non-incorporeal touch attack ignores Ghost Touch armor too
      const wizard = makeFighterActor([touchWeapon], { id: "wiz-1", name: "Wizard" });
      const wizStrike = buildPipelineBundleFromActor(wizard).unifiedStrikes[0]!;
      stubDiceSequence([0.5]);
      const wizRes = await executeStrikeAttackRoll({
        actor: wizard,
        strike: wizStrike,
        mode: "single",
        tactical: makeTacticalStub(gtPaladin),
        isGM: true,
        gmPrivacyMode: false,
      });
      expect(getRes(wizRes).attacks[0]!.targetDefenseValue).toBe(12);

      // P3-02: Incorporeal subtype living solely on a `race` item also engages Ghost Touch armor AC
      const raceIncorpActor = makeFighterActor(
        [
          touchWeapon,
          { id: "r-ghost", type: "race", name: "Spectre", system: { creatureTypes: ["Undead"], creatureSubtypes: ["Incorporeal"] } },
        ],
        { id: "spectre-1", name: "Spectre" },
      );
      const raceStrike = buildPipelineBundleFromActor(raceIncorpActor).unifiedStrikes[0]!;
      stubDiceSequence([0.5]);
      const raceRes = await executeStrikeAttackRoll({
        actor: raceIncorpActor,
        strike: raceStrike,
        mode: "single",
        tactical: makeTacticalStub(gtPaladin),
        isGM: true,
        gmPrivacyMode: false,
      });
      expect(getRes(raceRes).attacks[0]!.targetDefenseValue).toBe(18); // touch 12 + Ghost Touch 6
    });

    it("clears stale flatBonus when situationalDamageDelta cancels weapon flat bonus to 0 (P3-01)", async () => {
      const sword = makeWeaponItem("w-flat", "Plain Longsword", {
        system: {
          enh: 0,
          masterwork: false,
          actions: [
            {
              id: "act-1",
              actionType: "mwak",
              damage: { parts: [{ formula: "1d8", types: ["slashing"] }] },
              ability: { critRange: 19, critMult: 2 },
            },
          ],
        },
      });
      const actor = makeFighterActor([sword]);
      const strike = buildPipelineBundleFromActor(actor).unifiedStrikes[0]!;
      const baseFlat = strike.damageParts[0]!.flat;
      expect(baseFlat).toBe(4); // STR +4

      const targetToken = makeToken({
        id: "t-flat",
        name: "Dummy",
        system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } } },
      });
      // Roll d20 = 15 (0.71), d8 = 5 (0.5 -> 5); with miscDamage = -4, total MUST be 5 (NOT 5 + 4 = 9!)
      stubDiceSequence([0.71, 0.5]);
      const res = await executeStrikeAttackRoll({
        actor,
        strike,
        mode: "single",
        tactical: makeTacticalStub(targetToken),
        formState: { miscDamage: -baseFlat },
        isGM: true,
        gmPrivacyMode: false,
      });
      const atk = getRes(res).attacks[0]!;
      expect(atk.hitStatus).toBe("hit");
      expect(atk.damage!.auditLines[0]!.flatBonus).toBe(0);
      expect(atk.damage!.auditLines[0]!.rawAmount).toBe(5);
    });

    it("auto-matches Bane (Undead) for GM & visible non-private rolls, and leaks ZERO creature types in GM-private / hidden / SECRET player rolls", async () => {
      const baneSword = makeWeaponItem("w-bane", "+1 Undead Bane Longsword", {
        system: {
          enh: 1,
          specialQualities: ["bane (undead)"],
        },
      });
      const actor = makeFighterActor([baneSword]);
      const secretUndead = makeToken(
        {
          id: "npc-secret-undead",
          name: "Masked Crypt Lord",
          system: {
            attributes: { ac: { normal: { total: 18 }, touch: { total: 12 }, flatFooted: { total: 16 } } },
            traits: { creatureTypes: { total: new Set(["undead"]) }, creatureSubtypes: { total: new Set(["augmented"]) } },
          },
        },
        {
          id: "tok-secret-undead",
          name: "Masked Crypt Lord",
          hidden: true,
          disposition: -2,
          displayName: 40,
        },
      );
      const visibleUndead = makeToken(
        {
          id: "npc-vis-undead",
          name: "Skeleton Warrior",
          system: {
            attributes: { ac: { normal: { total: 16 }, touch: { total: 12 }, flatFooted: { total: 14 } } },
            traits: { creatureTypes: { total: new Set(["undead"]) } },
          },
        },
        {
          id: "tok-vis-undead",
          name: "Skeleton Warrior",
          hidden: false,
          disposition: -1,
          displayName: 50,
        },
      );

      // 1. GM with gmPrivacyMode: false -> auto-matches Bane (Undead) in both bundle and direct executeStrikeAttackRoll
      const gmBundle = buildPipelineBundleFromActor(actor, new Set(), {}, {}, {
        targetToken: secretUndead,
        isGM: true,
        gmPrivacyMode: false,
      });
      expect(gmBundle.unifiedStrikes[0]!.damageParts.some((p: { label?: string }) => p.label === "Bane")).toBe(true);

      const baseBundle = buildPipelineBundleFromActor(actor);
      expect(baseBundle.unifiedStrikes[0]!.damageParts.some((p: { label?: string }) => p.label === "Bane")).toBe(false);

      stubDiceSequence([0.7]);
      const gmExec = await executeStrikeAttackRoll({
        actor,
        strike: baseBundle.unifiedStrikes[0]!,
        mode: "single",
        tactical: makeTacticalStub(secretUndead),
        isGM: true,
        gmPrivacyMode: false,
      });
      const gmAtk = getRes(gmExec).attacks[0]!;
      expect(gmAtk.hitStatus).toBe("hit");
      expect(gmAtk.damage!.auditLines.map((l) => l.label)).toContain("Bane");

      // 2. Player with gmPrivacyMode: true against SECRET hidden Undead -> ZERO leaks in pf1Flags / gmReplay
      stubDiceSequence([0.7]);
      const playerPrivExec = await executeStrikeAttackRoll({
        actor,
        strike: baseBundle.unifiedStrikes[0]!,
        mode: "single",
        tactical: makeTacticalStub(secretUndead),
        isGM: false,
        gmPrivacyMode: true,
      });
      const privMsg = getMsg(playerPrivExec);
      const privFlags = privMsg.flags["pf1-next"];
      const privFlagsJson = JSON.stringify(privFlags).toLowerCase();
      expect(privFlagsJson).not.toContain("target:type:");
      expect(privFlagsJson).not.toContain("target:subtype:");
      expect(privFlagsJson).not.toContain("augmented");
      // The weapon name itself says "Undead Bane", so check specifically for leaked target metadata keys/options
      expect(privFlags.gmReplay!.actionInput.rollOptions.some((o) => o.startsWith("target:"))).toBe(false);
      expect(getRes(playerPrivExec).attacks[0]!.damage!.auditLines.some((l) => l.label === "Bane")).toBe(false);

      // Replay through GM snapshot capture hook preserves Zero-Wire privacy on public pf1Flags
      const gmClientStore = new Map<string, unknown>();
      const gmRuntime = {
        game: {
          user: { id: "user-gm-1", isGM: true },
          users: [{ id: "user-gm-1", isGM: true, active: true }],
          settings: {
            get: (_s: string, k: string) => (k === "gmCardSnapshots" ? Object.fromEntries(gmClientStore) : undefined),
            set: async (_s: string, k: string, val: unknown) => {
              if (k === "gmCardSnapshots" && val && typeof val === "object") {
                gmClientStore.clear();
                for (const [ek, ev] of Object.entries(val as Record<string, unknown>)) {
                  gmClientStore.set(ek, ev);
                }
              }
            },
          },
        },
        canvas: {
          tokens: { placeables: [secretUndead] },
        },
        fromUuidSync: (uuid: string) => (uuid === secretUndead.document.uuid ? secretUndead.document : null),
      };
      await captureGmAttackSnapshotOnCreate(privMsg, gmRuntime as never);
      expect(findPersistedGmSnapshot(privMsg.id, gmRuntime as never)).toBeTruthy();
      expect(JSON.stringify(privMsg.flags["pf1-next"])).not.toContain("target:type:");
      expect(JSON.stringify(privMsg.flags["pf1-next"])).not.toContain("target:subtype:");

      // 3. GM with gmPrivacyMode: true -> keeps gmReplay strictly in GM-local client storage (never in public flags) & zero target leaks
      stubDiceSequence([0.7]);
      const gmPrivExec = await executeStrikeAttackRoll({
        actor,
        strike: baseBundle.unifiedStrikes[0]!,
        mode: "single",
        tactical: makeTacticalStub(secretUndead),
        isGM: true,
        gmPrivacyMode: true,
      });
      expect(getMsg(gmPrivExec).flags["pf1-next"].gmReplay).toBeUndefined();
      expect(JSON.stringify(getMsg(gmPrivExec).flags["pf1-next"])).not.toContain("target:type:");
      expect(JSON.stringify(getMsg(gmPrivExec).flags["pf1-next"])).not.toContain("target:subtype:");

      // 4. Non-GM with gmPrivacyMode: false against hidden / SECRET target -> fails closed (NO Bane leak)
      stubDiceSequence([0.7]);
      const playerSecretOpenExec = await executeStrikeAttackRoll({
        actor,
        strike: baseBundle.unifiedStrikes[0]!,
        mode: "single",
        tactical: makeTacticalStub(secretUndead),
        isGM: false,
        gmPrivacyMode: false,
      });
      expect(getRes(playerSecretOpenExec).attacks[0]!.damage!.auditLines.some((l) => l.label === "Bane")).toBe(false);

      // 5. Non-GM with gmPrivacyMode: false against visible non-SECRET Undead -> auto-matches Bane cleanly
      stubDiceSequence([0.7]);
      const playerVisibleExec = await executeStrikeAttackRoll({
        actor,
        strike: baseBundle.unifiedStrikes[0]!,
        mode: "single",
        tactical: makeTacticalStub(visibleUndead),
        isGM: false,
        gmPrivacyMode: false,
      });
      expect(getRes(playerVisibleExec).attacks[0]!.damage!.auditLines.some((l) => l.label === "Bane")).toBe(true);
    });
  });
});
