import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveBonusLedger } from "../../module/engine/bonus-ledger";
import {
  CORE_LOSE_DEX_STATUS_IDS,
  collectDenyDexCauses,
  effectiveDenyDex,
  flatFootedDeniesDex,
  hasUncannyDodge,
  normalizeDenyDexStatusId,
} from "../../module/engine/deny-dex";
import { replayOrderedSaveOperations } from "../../module/engine/legacy-change-reducer";
import { RulesBonusLedger } from "../../module/rules/stacking";
import { evaluateFlatModifier } from "../../module/rules/elements/flat-modifier";
import { evaluateStatReplacements } from "../../module/rules/elements/stat-replacement";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import { createRollContext } from "../../module/engine/predicate-evaluator";
import {
  buildTargetCombatProfileFromToken,
  computeContextualSaveDeltaForActor,
} from "../../module/combat-next/target-defense-adapter";
import { createSequenceRng, resolveAction } from "../../module/combat-next/action-resolver";
import { installFoundryModuleShims } from "./_foundry-stub";

/**
 * Domain L1 — Bonus Algebra, Stacking, Same-Ability Guard, Dex Denial, Contextual Saves & Rule Override.
 * Grounded in formal/PF1e/BonusAlgebra.lean, CegarHardening.lean, CharacterLegality.lean, RuleOverride.lean
 * and Master Spec v2.5 (§1 L1.1–L1.5).
 */
describe("L1 — Bonus Algebra, Stacking & Dex-Denial Invariants", () => {
  describe("L1.1 — Single Canonical Bonus Algebra (BonusAlgebra.lean:110-202, CRACK-06, CRACK-07)", () => {
    it("canonical resolveBonusLedger preserves Lean cross-type non-stacking and cross-stacking same-source semantics", () => {
      // Distinct non-stacking typed bonuses from the SAME source stack (naturalArmor + naturalArmorEnhancement)
      const natRes = resolveBonusLedger("ac", [
        { target: "ac", bonusType: "naturalArmor", value: 2, sourceTag: "feature:dragon-scales" },
        { target: "ac", bonusType: "naturalArmorEnhancement", value: 3, sourceTag: "feature:dragon-scales" },
      ]);
      expect(natRes.total).toBe(5);

      // Same-source stacking types ({dodge, untyped, circumstance, racial}) deduplicate across all 4 types (CRACK-07)
      const cr7Res = resolveBonusLedger("ac", [
        { target: "ac", bonusType: "untyped", value: 4, sourceTag: "feat:same-src" },
        { target: "ac", bonusType: "dodge", value: 3, sourceTag: "feat:same-src" },
      ]);
      expect(cr7Res.total).toBe(4);

      // Inherent +7 clamps to +5 on ability target only
      const inhAbility = resolveBonusLedger("str", [
        { target: "str", bonusType: "inherent", value: 7, sourceTag: "spell:wish" },
      ]);
      expect(inhAbility.total).toBe(5);

      // Penalties: same-source min(-), distinct-source additive, order-independent with positive typed bonuses
      const mixedA = resolveBonusLedger("fort", [
        { target: "fort", bonusType: "morale", value: 3, sourceTag: "spell:heroism" },
        { target: "fort", bonusType: "morale", value: -2, sourceTag: "cond:shaken" },
      ]);
      const mixedB = resolveBonusLedger("fort", [
        { target: "fort", bonusType: "morale", value: -2, sourceTag: "cond:shaken" },
        { target: "fort", bonusType: "morale", value: 3, sourceTag: "spell:heroism" },
      ]);
      expect(mixedA.total).toBe(1);
      expect(mixedB.total).toBe(1);
    });

    it("[L1.1-A] RulesBonusLedger must NOT dedup distinct non-stacking bonus types from the same source", () => {
      const ledger = new RulesBonusLedger();
      ledger.add({
        target: "ac",
        bonusType: "naturalArmor",
        value: 2,
        sourceTag: "feature:dragon-scales",
        sourceLabel: "Dragon Scales (Natural Armor)",
      });
      ledger.add({
        target: "ac",
        bonusType: "naturalArmorEnhancement",
        value: 3,
        sourceTag: "feature:dragon-scales",
        sourceLabel: "Dragon Scales (Enhancement)",
      });
      const resolved = ledger.resolve();
      expect(resolved.totals.get("ac-normal") ?? 0).toBe(5);
    });

    it("[L1.1-B] RulesBonusLedger must allow typedFromAbility deflection and untypedAbilityMod from the same source", () => {
      const ledger = new RulesBonusLedger();
      ledger.add({
        target: "ac",
        bonusType: "deflection",
        value: 4,
        sourceTag: "class:paladin-smite",
        sourceLabel: "Smite Evil",
        abilitySource: "cha",
        abilityDerivation: "typedFromAbility",
      });
      ledger.add({
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "class:paladin-smite",
        sourceLabel: "Cha to AC",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      });
      const resolved = ledger.resolve();
      expect(resolved.totals.get("ac-normal") ?? 0).toBe(8);
    });
  });

  describe("L1.2 — Same-Ability Guard, Core-Normalized DenyDexCauses & Uncanny Dodge", () => {
    it("[L1.2-A] evaluateFlatModifier defaults untyped abilitySource to untypedAbilityMod and typed stacking types (dodge/circumstance/racial) to typedFromAbility (Paizo FAQ #v5748eaic9sgk; BonusAlgebra.lean:321)", () => {
      const ctx = createRollContext();
      const untypedEval = evaluateFlatModifier(
        {
          key: "FlatModifier",
          selector: "ac",
          value: 4,
          bonusType: "untyped",
          abilitySource: "cha",
          sourceTag: "class:scaled-fist",
          label: "Scaled Fist Cha AC",
        },
        ctx,
        {},
      );
      expect(untypedEval).toHaveLength(1);
      expect(untypedEval[0]!.abilityDerivation).toBe("untypedAbilityMod");

      // Osyluth Guile: typed dodge bonus equal to Cha stacks with untyped Cha-to-AC.
      const dodgeEval = evaluateFlatModifier(
        {
          key: "FlatModifier",
          selector: "ac",
          value: 4,
          bonusType: "dodge",
          abilitySource: "cha",
          sourceTag: "feat:osyluth-guile",
          label: "Osyluth Guile",
        },
        ctx,
        {},
      );
      expect(dodgeEval).toHaveLength(1);
      expect(dodgeEval[0]!.abilityDerivation).toBe("typedFromAbility");
    });

    it("[L1.2-HELPERS] pure deny-dex helpers normalize all 12 core loseDexToAC statuses, preserve independent non-status flags, and enforce Uncanny Dodge exemptions", () => {
      expect(CORE_LOSE_DEX_STATUS_IDS).toHaveLength(12);
      for (const id of CORE_LOSE_DEX_STATUS_IDS) {
        expect(normalizeDenyDexStatusId(id)).toBe(id);
      }
      expect(normalizeDenyDexStatusId("flat-footed")).toBe("flatFooted");
      expect(normalizeDenyDexStatusId("flat_footed")).toBe("flatFooted");
      expect(normalizeDenyDexStatusId("blinded")).toBe("blind");

      // Uncanny Dodge exempts flatFooted and invisible-attacker
      const ffOnly = collectDenyDexCauses({ statusIds: ["flat-footed", "invisible-attacker"] });
      expect(effectiveDenyDex(ffOnly, false)).toBe(true);
      expect(effectiveDenyDex(ffOnly, true)).toBe(false);
      expect(flatFootedDeniesDex(ffOnly, true)).toBe(false);

      // Uncanny Dodge does NOT exempt blind, cowering, pinned, stunned, helpless, etc.
      for (const nonExempt of ["blind", "cowering", "dying", "helpless", "paralyzed", "petrified", "pinned", "sleep", "stable", "stunned", "unconscious", "feinted"] as const) {
        const set = collectDenyDexCauses({ statusIds: [nonExempt] });
        expect(effectiveDenyDex(set, true)).toBe(true);
        expect(flatFootedDeniesDex(set, true)).toBe(true);
      }

      // Independent non-status loseDexToAC flag survives even when flatFooted is also active
      const ffPlusBuff = collectDenyDexCauses({
        statusIds: ["flatFooted"],
        hasNonStatusLoseDexFlag: true,
      });
      expect(ffPlusBuff.has("flatFooted")).toBe(true);
      expect(ffPlusBuff.has("other")).toBe(true);
      expect(effectiveDenyDex(ffPlusBuff, true)).toBe(true);
      expect(flatFootedDeniesDex(ffPlusBuff, true)).toBe(true);

      // Shared hasUncannyDodge detects active feature item OR roll option
      expect(hasUncannyDodge(["self:feature:uncanny-dodge"])).toBe(true);
      expect(hasUncannyDodge({ items: [{ name: "Uncanny Dodge", isActive: true }] })).toBe(true);
      expect(hasUncannyDodge({ items: [{ name: "Uncanny Dodge", isActive: false }] })).toBe(false);
    });

    it("[L1.2-B] pipeline registers base AC ability contribution in untypedAbilityMod bucket (no double Dex)", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-l12b",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 10, dex: 18, con: 10, int: 10, wis: 10, cha: 10 },
        baseRollContext: createRollContext(),
        rules: [
          {
            key: "FlatModifier",
            selector: "ac",
            value: 4,
            bonusType: "untyped",
            abilitySource: "dex",
            abilityDerivation: "untypedAbilityMod",
            sourceTag: "feature:extra-dex-to-ac",
            label: "Extra Dex to AC",
          },
        ],
      });
      // Base 10 + Dex 4 = 14 (untyped Dex bonus must NOT double-stack to 18)
      expect(prepared.stage4.derived.ac.normal).toBe(14);
      expect(prepared.stage4.derived.ac.touch).toBe(14);
    });

    it("[L1.2-C] Uncanny Dodge retains positive Dex and Dodge while flat-footed across pipeline, bonus-ledger, target-adapter, and action-resolver (Witness a)", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-l12c",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 14, dex: 18, con: 12, int: 10, wis: 10, cha: 10 },
        bab: 5,
        conditions: ["flat-footed"],
        baseRollContext: createRollContext(["self:feature:uncanny-dodge"]),
        rules: [
          {
            key: "FlatModifier",
            selector: "ac",
            value: 1,
            bonusType: "dodge",
            sourceTag: "feat:dodge",
            label: "Dodge",
          },
        ],
      });
      expect({
        acNormal: prepared.stage4.derived.ac.normal,
        acFlatFooted: prepared.stage4.derived.ac.flatFooted,
        cmd: prepared.stage4.derived.cmd.total,
        cmdFlatFooted: prepared.stage4.derived.cmd.flatFooted,
        hasDeniedDexOpt: prepared.stage1.activeOptions.has("self:denied-dex"),
      }).toEqual({
        acNormal: 15,
        acFlatFooted: 15,
        cmd: 22,
        cmdFlatFooted: 22,
        hasDeniedDexOpt: false,
      });

      // BonusLedger + TargetAdapter + ActionResolver agreement
      const ffCauses = collectDenyDexCauses({ statusIds: ["flatFooted"] });
      const ledgerAc = resolveBonusLedger(
        "ac",
        [{ target: "ac", bonusType: "dodge", value: 1, sourceTag: "feat:dodge" }],
        { denyDexCauses: ffCauses, hasUncannyDodge: true },
      );
      expect(ledgerAc.total).toBe(1);

      const targetProfile = buildTargetCombatProfileFromToken({
        id: "tok-ud",
        name: "Barbarian",
        actor: {
          id: "act-ud",
          statuses: new Set(["flatFooted"]),
          items: [{ name: "Uncanny Dodge", type: "feat", system: {} }],
          system: {
            attributes: {
              ac: { normal: { total: 15 }, touch: { total: 15 }, flatFooted: { total: 15 } },
              cmd: { total: 22, flatFootedTotal: 22 },
            },
          },
        },
      })!;
      expect(targetProfile.hasUncannyDodge).toBe(true);
      expect(targetProfile.denyDexCauses?.has("flatFooted")).toBe(true);

      const atkRes = resolveAction({
        attackerName: "Goblin",
        actionName: "Dagger",
        attackKind: "melee",
        baseAttackBonus: 5,
        attackModifiers: [
          {
            target: "attack",
            bonusType: "untyped",
            value: 10,
            sourceTag: "test:denied-dex-probe",
            predicate: ["target:condition:denied-dex"],
          },
        ],
        damageInstances: [{ formula: "1d4+1", damageType: "piercing", category: "weapon-base" }],
        target: targetProfile,
        rng: createSequenceRng([10, 3]), // d20 = 10 -> 10 + 5 = 15 (would be 25 if target:condition:denied-dex leaked!)
      });
      expect(atkRes.attacks[0]!.totalAttack).toBe(15);
    });

    it("[L1.2-W-BCD] Uncanny Dodge + blind / cowering / independent buff loseDexToAC still denies Dex and Dodge at all sites (Witnesses b, c, d)", () => {
      const pipeline = createActorPreparationPipeline();

      // (b) Blinded
      const blindPrep = pipeline.prepare({
        actorId: "actor-l12-blind",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 14, dex: 18, con: 12, int: 10, wis: 10, cha: 10 },
        bab: 5,
        conditions: ["blinded"],
        baseRollContext: createRollContext(["self:feature:uncanny-dodge"]),
        rules: [
          {
            key: "FlatModifier",
            selector: "ac",
            value: 1,
            bonusType: "dodge",
            sourceTag: "feat:dodge",
            label: "Dodge",
          },
        ],
      });
      // Blinded also applies -2 AC penalty: 10 - 2 = 8 (Dex +4 and Dodge +1 denied)
      expect(blindPrep.stage4.derived.ac.normal).toBe(8);
      expect(blindPrep.stage1.activeOptions.has("self:denied-dex")).toBe(true);

      const blindCauses = collectDenyDexCauses({ statusIds: ["blind"] });
      expect(
        resolveBonusLedger(
          "ac",
          [{ target: "ac", bonusType: "dodge", value: 1, sourceTag: "feat:dodge" }],
          { denyDexCauses: blindCauses, hasUncannyDodge: true },
        ).total,
      ).toBe(0);

      // ActionResolver emits target:condition:denied-dex when UD target is blinded
      const blindTarget = buildTargetCombatProfileFromToken({
        id: "tok-blind-ud",
        name: "Blinded Barbarian",
        actor: {
          id: "act-blind-ud",
          statuses: new Set(["blind"]),
          items: [{ name: "Uncanny Dodge", type: "feat", system: {} }],
          system: {
            attributes: {
              ac: { normal: { total: 8 }, touch: { total: 8 }, flatFooted: { total: 8 } },
              cmd: { total: 15, flatFootedTotal: 15 },
            },
          },
        },
      })!;
      const blindAtk = resolveAction({
        attackerName: "Rogue",
        actionName: "Shortsword",
        attackKind: "melee",
        baseAttackBonus: 5,
        attackModifiers: [
          {
            target: "attack",
            bonusType: "untyped",
            value: 2,
            sourceTag: "test:denied-dex-probe",
            predicate: ["target:condition:denied-dex"],
          },
        ],
        damageInstances: [{ formula: "1d6", damageType: "piercing", category: "weapon-base" }],
        target: blindTarget,
        rng: createSequenceRng([10, 3]), // d20 = 10 -> 10 + 5 + 2 = 17
      });
      expect(blindAtk.attacks[0]!.totalAttack).toBe(17);

      // (c) Cowering
      const cowerPrep = pipeline.prepare({
        actorId: "actor-l12-cower",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 14, dex: 18, con: 12, int: 10, wis: 10, cha: 10 },
        bab: 5,
        conditions: ["cowering"],
        baseRollContext: createRollContext(["self:feature:uncanny-dodge"]),
        rules: [
          {
            key: "FlatModifier",
            selector: "ac",
            value: 1,
            bonusType: "dodge",
            sourceTag: "feat:dodge",
            label: "Dodge",
          },
        ],
      });
      // Cowering applies -2 AC penalty and denies Dex & Dodge
      expect(cowerPrep.stage4.derived.ac.normal).toBe(8);
      expect(cowerPrep.stage1.activeOptions.has("self:denied-dex")).toBe(true);

      // (d) Uncanny Dodge + flatFooted + independent buff `loseDexToAC` ("other")
      const ffPlusBuffCauses = collectDenyDexCauses({
        statusIds: ["flatFooted"],
        hasNonStatusLoseDexFlag: true,
      });
      const buffPrep = pipeline.prepare({
        actorId: "actor-l12-buff",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 14, dex: 18, con: 12, int: 10, wis: 10, cha: 10 },
        bab: 5,
        conditions: ["flat-footed"],
        denyDexCauses: ffPlusBuffCauses,
        hasUncannyDodge: true,
        baseRollContext: createRollContext(),
        rules: [
          {
            key: "FlatModifier",
            selector: "ac",
            value: 1,
            bonusType: "dodge",
            sourceTag: "feat:dodge",
            label: "Dodge",
          },
        ],
      });
      expect(buffPrep.stage4.derived.ac.normal).toBe(10);
      expect(buffPrep.stage4.derived.ac.flatFooted).toBe(10);
      expect(buffPrep.stage1.activeOptions.has("self:denied-dex")).toBe(true);
    });

    it("[L1.2-W-EF] Pipeline-vs-legacy ActorPF/rollData parity (Witness e) and registry-driven all-12 loseDexToAC statuses (Witness f)", async () => {
      // (f) Registry-driven verification against actual module/registry/conditions.mjs source
      const condSrc = fs.readFileSync(
        path.resolve(__dirname, "../../module/registry/conditions.mjs"),
        "utf8",
      );
      const entryRegex = /\n {4}([a-zA-Z0-9_]+): \{([\s\S]*?)(?=\n {4}[a-zA-Z0-9_]+: \{|\n {2}\};)/g;
      const registryLoseDexIds: string[] = [];
      let match: RegExpExecArray | null;
      while ((match = entryRegex.exec(condSrc)) !== null) {
        if (match[2]!.includes('"loseDexToAC"')) {
          registryLoseDexIds.push(match[1]!);
        }
      }
      expect(registryLoseDexIds.sort()).toEqual([...CORE_LOSE_DEX_STATUS_IDS].sort());
      for (const id of registryLoseDexIds) {
        const set = collectDenyDexCauses({ statusIds: [id] });
        expect(set.has(normalizeDenyDexStatusId(id)!)).toBe(true);
        expect(effectiveDenyDex(set, false)).toBe(true);
        expect(effectiveDenyDex(set, true)).toBe(id !== "flatFooted");
      }

      // (e) ActorPF helper & BaseActorModel.getRollData agreement for Uncanny Dodge scenarios
      const restore = installFoundryModuleShims();
      try {
        // @ts-expect-error -- Foundry .mjs module without .d.ts declarations
        const { ActorPF } = await import("../../module/documents/actor.mjs");
        // @ts-expect-error -- Foundry .mjs module without .d.ts declarations
        const { BaseActorModel } = await import("../../module/models/actor/abstract/base-actor-model.mjs");

        const makeActorShim = (statuses: string[], nonStatusLoseDex: boolean) => {
          const shim: Record<string, unknown> = {
            statuses: new Set(statuses),
            items: [{ name: "Uncanny Dodge", type: "feat", system: {} }],
            changeFlags: new Set(nonStatusLoseDex || statuses.length > 0 ? ["loseDexToAC"] : []),
            _nonStatusLoseDexToAC: nonStatusLoseDex,
          };
          shim.getDenyDexCauses = ActorPF.prototype.getDenyDexCauses.bind(shim);
          shim.getEffectiveLoseDexToAC = ActorPF.prototype.getEffectiveLoseDexToAC.bind(shim);
          shim.getFlatFootedDeniesDex = ActorPF.prototype.getFlatFootedDeniesDex.bind(shim);
          return shim as {
            getEffectiveLoseDexToAC: () => boolean;
            getFlatFootedDeniesDex: () => boolean;
            statuses: Set<string>;
            changeFlags: Set<string>;
          };
        };

        const udFlat = makeActorShim(["flatFooted"], false);
        expect(udFlat.getEffectiveLoseDexToAC()).toBe(false);
        expect(udFlat.getFlatFootedDeniesDex()).toBe(false);

        const udBlind = makeActorShim(["blind"], false);
        expect(udBlind.getEffectiveLoseDexToAC()).toBe(true);
        expect(udBlind.getFlatFootedDeniesDex()).toBe(true);

        const udFlatPlusBuff = makeActorShim(["flatFooted"], true);
        expect(udFlatPlusBuff.getEffectiveLoseDexToAC()).toBe(true);
        expect(udFlatPlusBuff.getFlatFootedDeniesDex()).toBe(true);

        expect(typeof BaseActorModel.prototype.getRollData).toBe("function");
        const baseActorSrc = fs.readFileSync(
          path.resolve(__dirname, "../../module/models/actor/abstract/base-actor-model.mjs"),
          "utf8",
        );
        expect(baseActorSrc).toContain("this.parent.getEffectiveLoseDexToAC()");
      } finally {
        restore();
      }
    });

    it("[L1.2-E] Helpless sets effective Dex to 0 (-5 modifier) instead of clamping at 0", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-l12e-helpless",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 10, dex: 16, con: 10, int: 10, wis: 10, cha: 10 },
        bab: 3,
        conditions: ["helpless"],
        baseRollContext: createRollContext(),
        rules: [],
      });
      // Effective Dex 0 (-5 mod): AC = 10 + (-5) = 5, Touch AC = 5, FF AC = 5
      expect(prepared.stage4.derived.ac.normal).toBe(5);
      expect(prepared.stage4.derived.ac.touch).toBe(5);
      expect(prepared.stage4.derived.ac.flatFooted).toBe(5);
    });
  });

  describe("L1.3 — Contextual Save Delta Owned by Effective Native Save Baseline", () => {
    it("[L1.3-A] Heroism (+2 morale in actor.changes) + Aura of Courage (+4 morale vs fear) yields +2 delta, not +4", () => {
      const actor = {
        id: "actor-l13a",
        system: {
          attributes: {
            savingThrows: {
              fort: { total: 5 },
              ref: { total: 5 },
              will: { total: 7 },
            },
          },
        },
        changes: [
          {
            id: "chg-heroism",
            target: "allSavingThrows",
            type: "morale",
            operator: "add",
            value: 2,
            isActive: true,
            document: { uuid: "Actor.a1.Item.heroism" },
          },
        ],
      };
      const courageSpatialState = {
        tokenId: "tok-l13",
        activeAuras: [],
        suppressedAuras: [],
        blockedByLineOfEffect: [],
        activeRules: [
          {
            key: "FlatModifier" as const,
            selector: "will",
            bonusType: "morale" as const,
            value: 4,
            sourceTag: "aura:courage",
            label: "Aura of Courage",
            deferred: true,
            predicate: ["save:against:fear"],
          },
        ],
        appliedConditions: [],
        nonEscalatingConditions: [],
        grantedImmunities: [],
        strippedImmunities: [],
        effectiveImmunities: [],
        inAntimagicField: false,
      };
      const delta = computeContextualSaveDeltaForActor(
        actor,
        "will",
        { descriptors: ["fear"] },
        { spatialState: courageSpatialState },
      );
      expect(delta).toBe(2);
    });

    it("[L1.3-CLAMP] ordered save replay handles clamp witness (12 -> 10 + contextual -1 -> delta 0), multi-clamp, and set reset", () => {
      // Spec v2.5 L1.3 clamp witness: base 5 + untyped 7 (max 10) => prepared 10; contextual -1 => 5-1+7=11 -> max 10 => delta 0
      const clampDelta = replayOrderedSaveOperations(
        {
          targetPath: "system.attributes.savingThrows.will.total",
          baseValue: 5,
          orderedOperations: [
            { value: 7, sourceKey: "item:ward", bonusType: "untyped", constraints: { max: 10 } },
          ],
          preparedTotal: 10,
        },
        [{ value: -1, sourceKey: "aura:fear-penalty", bonusType: "penalty" }],
      );
      expect(clampDelta).toBe(0);

      // Multi-clamp witness: base 2 + 5 (max 6) => 6 + 6 (max 10) => 10; contextual -2 => 0 + 5 = 5 (no clamp) + 6 = 11 -> max 10 => delta 0
      const multiClampDelta = replayOrderedSaveOperations(
        {
          targetPath: "system.attributes.savingThrows.fort.total",
          baseValue: 2,
          orderedOperations: [
            { value: 5, sourceKey: "item:a", bonusType: "untyped", constraints: { max: 6 } },
            { value: 6, sourceKey: "item:b", bonusType: "untyped", constraints: { max: 10 } },
          ],
          preparedTotal: 10,
        },
        [{ value: -2, sourceKey: "aura:pen", bonusType: "penalty" }],
      );
      expect(multiClampDelta).toBe(0);

      // Set reset witness on computeContextualSaveDeltaForActor: pre-set +6 morale wiped by set 8, post-set +2 morale shadowed by +4 morale aura => +2 delta
      const setActor = {
        id: "actor-l13-set",
        system: { attributes: { savingThrows: { will: { base: 3, total: 10 } } } },
        changes: [
          { id: "c1", target: "will", type: "morale", operator: "add", value: 6, isActive: true },
          { id: "c2", target: "will", type: "untyped", operator: "set", value: 8, isActive: true },
          { id: "c3", target: "will", type: "morale", operator: "add", value: 2, isActive: true },
        ],
      };
      const setAuraState = {
        tokenId: "tok-l13-set",
        activeAuras: [],
        suppressedAuras: [],
        blockedByLineOfEffect: [],
        activeRules: [
          {
            key: "FlatModifier" as const,
            selector: "will",
            bonusType: "morale" as const,
            value: 4,
            sourceTag: "aura:courage",
            deferred: true,
            predicate: ["save:against:fear"],
          },
        ],
        appliedConditions: [],
        nonEscalatingConditions: [],
        grantedImmunities: [],
        strippedImmunities: [],
        effectiveImmunities: [],
        inAntimagicField: false,
      };
      expect(
        computeContextualSaveDeltaForActor(
          setActor,
          "will",
          { descriptors: ["fear"] },
          { spatialState: setAuraState },
        ),
      ).toBe(2);
    });
  });

  describe("L1.5 — Specificity-Tier Conflict Ambiguity (RuleOverride.lean:81-121)", () => {
    it("[L1.5-A] evaluateStatReplacements emits explicit outcome: 'ambiguous-gm-ruling' on same-tier conflict", () => {
      const res = evaluateStatReplacements(
        [
          {
            key: "StatReplacement",
            target: "ac:dex",
            replacesAbility: "dex",
            withAbility: "cha",
            mode: "replace",
            sourceTag: "oracle:sidestep-secret",
            label: "Sidestep Secret",
            specificityTier: 3,
          },
          {
            key: "StatReplacement",
            target: "ac:dex",
            replacesAbility: "dex",
            withAbility: "wis",
            mode: "replace",
            sourceTag: "monk:custom-wis-replace",
            label: "Custom Wis Replace",
            specificityTier: 3,
          },
        ],
        { str: 0, dex: 2, con: 0, int: 0, wis: 4, cha: 4 },
        createRollContext(),
      );
      expect(res.ambiguities).toHaveLength(1);
      expect(res.outcome).toBe("ambiguous-gm-ruling");
    });
  });
});
