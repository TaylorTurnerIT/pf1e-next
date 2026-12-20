import { afterEach, describe, expect, it, vi } from "vitest";
import { BonusLedger } from "../../module/engine/bonus-ledger";
import type { ShadowedModifierDiagnostic } from "../../module/engine/types";
import {
  MASTER_ACTOR_ID_FLAG_KEY,
  PINNED_SKILLS_FLAG_KEY,
  buildAnchoredStatBreakdown,
  canMutateActorPlayMode,
  collectHiddenSourcePrivacy,
  computeAnchoredPopoverPosition,
  detectNewStackingCollisions,
  filterEligibleFamiliarMasters,
  filterRedundantLegacyWeaponRows,
  planFamiliarMasterUpdate,
  planPlayModeCarryToggle,
  planPlayModeEquipToggle,
  planPlayModePrepareAdjustment,
  planPlayModeQuantityAdjustment,
  planPlayModeSkillPinToggle,
  resolveInspectStatMapping,
} from "../../module/ux-next/sheets/play-mode-helpers";

const ORIGINAL_GAME = (globalThis as { game?: unknown }).game;
const ORIGINAL_UI = (globalThis as { ui?: unknown }).ui;
const ORIGINAL_WINDOW = (globalThis as { window?: unknown }).window;
const ORIGINAL_FOUNDRY = (globalThis as { foundry?: unknown }).foundry;

afterEach(() => {
  (globalThis as { game?: unknown }).game = ORIGINAL_GAME;
  (globalThis as { ui?: unknown }).ui = ORIGINAL_UI;
  (globalThis as { window?: unknown }).window = ORIGINAL_WINDOW;
  (globalThis as { foundry?: unknown }).foundry = ORIGINAL_FOUNDRY;
});

describe("Stage 2 #7 — Play-Mode Sheet Friction & Stacking-Collision Whisper", () => {
  describe("Play-mode eligibility & safe mutation planners", () => {
    it("enforces strict fail-closed ownership / GM permissions", () => {
      expect(canMutateActorPlayMode({ isOwner: true, isGM: false })).toBe(true);
      expect(canMutateActorPlayMode({ isOwner: false, isGM: true })).toBe(true);
      expect(canMutateActorPlayMode({ isOwner: false, isGM: false })).toBe(false);
      expect(canMutateActorPlayMode({ isOwner: undefined, isGM: false })).toBe(false);
      expect(canMutateActorPlayMode(null)).toBe(false);
      expect(canMutateActorPlayMode(undefined)).toBe(false);
    });

    it("plans equip and carry toggles and rejects non-owners and missing items", () => {
      const sword = { id: "wpn-1", name: "Longsword", system: { equipped: false, carried: true } };

      const equipOn = planPlayModeEquipToggle({ isOwner: true }, sword);
      expect(equipOn.allowed).toBe(true);
      if (equipOn.allowed) {
        expect(equipOn.previousValue).toBe(false);
        expect(equipOn.nextValue).toBe(true);
        expect(equipOn.patch).toEqual({ _id: "wpn-1", "system.equipped": true });
      }

      const carryOff = planPlayModeCarryToggle({ isGM: true }, { id: "itm-2", system: {} });
      expect(carryOff.allowed).toBe(true);
      if (carryOff.allowed) {
        expect(carryOff.previousValue).toBe(true);
        expect(carryOff.nextValue).toBe(false);
        expect(carryOff.patch).toEqual({ _id: "itm-2", "system.carried": false });
      }

      const denied = planPlayModeEquipToggle({ isOwner: false, isGM: false }, sword);
      expect(denied).toMatchObject({ allowed: false, reason: "not-owner" });

      const missing = planPlayModeCarryToggle({ isOwner: true }, null);
      expect(missing).toMatchObject({ allowed: false, reason: "missing-item" });
    });

    it("plans quantity and prepared spell count adjustments with integer floors and NaN guards", () => {
      const potion = { id: "pot-1", name: "Potion of CLW", system: { quantity: 3 } };

      const addPlan = planPlayModeQuantityAdjustment({ isOwner: true }, potion, 2);
      expect(addPlan).toMatchObject({
        allowed: true,
        previousValue: 3,
        nextValue: 5,
        appliedDelta: 2,
        clamped: false,
        patch: { _id: "pot-1", "system.quantity": 5 },
      });

      const clampPlan = planPlayModeQuantityAdjustment({ isOwner: true }, potion, -10);
      expect(clampPlan).toMatchObject({
        allowed: true,
        previousValue: 3,
        nextValue: 0,
        appliedDelta: -3,
        clamped: true,
        patch: { _id: "pot-1", "system.quantity": 0 },
      });

      const floatPlan = planPlayModeQuantityAdjustment({ isOwner: true }, { id: "pot-f", system: { quantity: 2.9 } }, 1.8);
      expect(floatPlan).toMatchObject({ allowed: true, previousValue: 2, nextValue: 3 });

      const nanCurrent = planPlayModeQuantityAdjustment({ isOwner: true }, { id: "pot-nan", system: { quantity: Number.NaN } }, 1);
      expect(nanCurrent).toMatchObject({ allowed: true, previousValue: 0, nextValue: 1 });

      expect(planPlayModeQuantityAdjustment({ isOwner: true }, potion, Number.NaN)).toMatchObject({
        allowed: false,
        reason: "invalid-delta",
      });
      expect(planPlayModeQuantityAdjustment({ isOwner: true }, potion, Number.POSITIVE_INFINITY)).toMatchObject({
        allowed: false,
        reason: "invalid-delta",
      });
      expect(planPlayModeQuantityAdjustment({ isOwner: false, isGM: false }, potion, 1)).toMatchObject({
        allowed: false,
        reason: "not-owner",
      });

      const spell = { id: "sp-1", name: "Fireball", system: { preparation: { value: 1, max: 2 } } };
      expect(planPlayModePrepareAdjustment({ isOwner: true }, spell, 5)).toMatchObject({
        allowed: true,
        previousValue: 1,
        nextValue: 2,
        clamped: true,
        patch: { _id: "sp-1", "system.preparation.value": 2 },
      });
      expect(planPlayModePrepareAdjustment({ isOwner: true }, spell, -5)).toMatchObject({
        allowed: true,
        previousValue: 1,
        nextValue: 0,
        clamped: true,
      });
      expect(planPlayModePrepareAdjustment({ isOwner: true }, spell, Number.NaN)).toMatchObject({
        allowed: false,
        reason: "invalid-delta",
      });
    });

    it("toggles pinned skills under flags[\"pf1-next\"].pinnedSkills safely", () => {
      const pinStealth = planPlayModeSkillPinToggle({ isOwner: true }, ["per", "per", "", 42], "ste");
      expect(pinStealth).toMatchObject({
        allowed: true,
        skillId: "ste",
        pinned: true,
        previousPinnedSkills: ["per"],
        nextPinnedSkills: ["per", "ste"],
        patch: { [`flags.pf1-next.${PINNED_SKILLS_FLAG_KEY}`]: ["per", "ste"] },
      });

      const unpinPer = planPlayModeSkillPinToggle({ isOwner: true }, ["per", "ste"], "per");
      expect(unpinPer).toMatchObject({
        allowed: true,
        skillId: "per",
        pinned: false,
        nextPinnedSkills: ["ste"],
      });

      expect(planPlayModeSkillPinToggle({ isOwner: false, isGM: false }, [], "per")).toMatchObject({
        allowed: false,
        reason: "not-owner",
      });
      expect(planPlayModeSkillPinToggle({ isOwner: true }, [], "   ")).toMatchObject({
        allowed: false,
        reason: "missing-skill",
      });
    });
  });

  describe("Stacking-Collision Whisper detector", () => {
    const existing: ShadowedModifierDiagnostic = {
      target: "fort",
      bonusType: "resistance",
      lostValue: 1,
      sourceLabel: "Minor Charm",
      sourceTag: "item:charm",
      shadowedByLabel: "Cloak of Resistance +2",
      shadowedByTag: "item:cloak",
      winningValue: 2,
      reason: "non-stacking-type",
    };

    const newCollision: ShadowedModifierDiagnostic = {
      target: "ac",
      bonusType: "enhancement",
      lostValue: 2,
      sourceLabel: "Ring of Bark +2",
      sourceTag: "item:bark-ring",
      shadowedByLabel: "Belt +4",
      shadowedByTag: "item:belt-4",
      winningValue: 4,
      reason: "non-stacking-type",
    };

    it("emits whispers ONLY for newly created collisions and ignores same-ability-untyped", () => {
      const faqRow: ShadowedModifierDiagnostic = {
        target: "ac",
        bonusType: "untyped",
        lostValue: 2,
        sourceLabel: "Smite Evil",
        sourceTag: "feat:smite",
        shadowedByLabel: "Divine Grace",
        shadowedByTag: "feat:grace",
        winningValue: 2,
        reason: "same-ability-untyped",
      };

      const res = detectNewStackingCollisions([existing], [existing, newCollision, faqRow], { viewerIsGM: true });
      expect(res.hasNewCollisions).toBe(true);
      expect(res.whispers).toHaveLength(1);
      expect(res.whispers[0]!.message).toBe("+2 Enhancement to Armor Class shadowed by +4 Enhancement (Belt +4)");
      expect(res.whispers[0]!.redacted).toBe(false);
      expect(res.whispers[0]!.dismissible).toBe(true);

      const unchanged = detectNewStackingCollisions([existing, newCollision], [existing, newCollision]);
      expect(unchanged.hasNewCollisions).toBe(false);
      expect(unchanged.headline).toBeNull();
    });

    it("redacts hidden/unidentified source labels for non-GM players while showing them to GMs", () => {
      const playerRes = detectNewStackingCollisions([], [newCollision], {
        viewerIsGM: false,
        hiddenSourceTags: ["item:belt-4"],
      });
      expect(playerRes.hasNewCollisions).toBe(true);
      expect(playerRes.whispers[0]!.redacted).toBe(true);
      expect(playerRes.whispers[0]!.shadowedByLabel).toBe("hidden source");
      expect(playerRes.whispers[0]!.message).not.toContain("Belt +4");
      expect(playerRes.whispers[0]!.message).toContain("(hidden source)");

      const flaggedRes = detectNewStackingCollisions([], [{ ...newCollision, unidentified: true }], {
        viewerIsGM: false,
      });
      expect(flaggedRes.whispers[0]!.redacted).toBe(true);
      expect(flaggedRes.whispers[0]!.sourceLabel).toBe("hidden source");
      expect(flaggedRes.whispers[0]!.message).toContain("Belt +4");

      const gmRes = detectNewStackingCollisions([], [{ ...newCollision, shadowedByHidden: true }], {
        viewerIsGM: true,
        hiddenSourceTags: ["item:belt-4"],
      });
      expect(gmRes.whispers[0]!.redacted).toBe(false);
      expect(gmRes.whispers[0]!.shadowedByLabel).toBe("Belt +4");
    });

    it("SF-1: collects armor/shield/rule/gmOnly aliases and redacts canonicalized tags and suffix labels", () => {
      const items = [
        {
          id: "r4",
          name: "Plain Gold Ring",
          _source: { name: "Ring of Protection +4" },
          system: {
            identified: false,
            rules: [{ sourceTag: "magic:ring-prot-4", label: "Ring of Protection +4" }],
          },
        },
        {
          id: "a1",
          name: "Full Plate +3",
          system: { identified: false },
        },
        {
          id: "g1",
          name: "Secret Amulet",
          system: { identified: true, tag: "secret-amulet" },
          flags: { "pf1-next": { gmOnly: true } },
        },
      ];
      const { hiddenSourceTags, hiddenSourceLabels } = collectHiddenSourcePrivacy(items);
      expect(hiddenSourceTags.has("armor-enh:a1")).toBe(true);
      expect(hiddenSourceTags.has("shield-enh:a1")).toBe(true);
      expect(hiddenSourceTags.has("magic:ring-prot-4")).toBe(true);
      expect(hiddenSourceTags.has("secret-amulet")).toBe(true);
      expect(hiddenSourceLabels.has("Ring of Protection +4")).toBe(true);

      const collisions: ShadowedModifierDiagnostic[] = [
        {
          target: "ac",
          bonusType: "deflection",
          lostValue: 2,
          sourceLabel: "Shield of Faith",
          sourceTag: "spell:sof",
          shadowedByLabel: "Plain Gold Ring",
          shadowedByTag: "MAGIC:RING-PROT-4#1",
          winningValue: 4,
          reason: "non-stacking-type",
        },
        {
          target: "ac",
          bonusType: "armorEnhancement",
          lostValue: 1,
          sourceLabel: "Magic Vestment",
          sourceTag: "spell:mv",
          shadowedByLabel: "Full Plate +3 (Enhancement)",
          shadowedByTag: "ARMOR-ENH:A1",
          winningValue: 3,
          reason: "non-stacking-type",
        },
      ];

      const playerRes = detectNewStackingCollisions([], collisions, {
        viewerIsGM: false,
        hiddenSourceTags,
        hiddenSourceLabels,
      });
      expect(playerRes.whispers).toHaveLength(2);
      for (const w of playerRes.whispers) {
        expect(w.redacted).toBe(true);
        expect(w.shadowedByLabel).toBe("hidden source");
        expect(w.message).toContain("(hidden source)");
        expect(w.message).not.toContain("Plain Gold Ring");
        expect(w.message).not.toContain("Full Plate +3");
      }

      const gmRes = detectNewStackingCollisions([], collisions, {
        viewerIsGM: true,
        hiddenSourceTags,
        hiddenSourceLabels,
      });
      expect(gmRes.whispers.every((w) => !w.redacted)).toBe(true);
    });

    it("caps emitted whispers with maxItems and summarizes multiple collisions", () => {
      const list = [0, 1, 2, 3, 4].map((i) => ({
        ...newCollision,
        sourceTag: `item:src-${i}`,
        sourceLabel: `Item ${i}`,
      }));
      const res = detectNewStackingCollisions([], list, { viewerIsGM: true, maxItems: 2 });
      expect(res.whispers).toHaveLength(2);
      expect(res.headline).toContain("(+1 more)");
    });
  });

  describe("Anchored inspectStat breakdowns & viewport clamping", () => {
    it("supports cmd, cmb, melee, and ranged breakdowns with fallback reconciliation and no double-counting", () => {
      expect(resolveInspectStatMapping("cmd")).toMatchObject({ target: "cmd", baseValue: 10, label: "CMD", signedTotal: false });
      expect(resolveInspectStatMapping("cmb")).toMatchObject({ target: "cmb", label: "CMB", signedTotal: true });
      expect(resolveInspectStatMapping("melee")).toMatchObject({ target: "melee", label: "Melee Attack", signedTotal: true });
      expect(resolveInspectStatMapping("ranged")).toMatchObject({ target: "ranged", label: "Ranged Attack", signedTotal: true });

      const emptyLedger = new BonusLedger([]);
      const fallbackEntries = [
        { target: "cmd", value: 6, bonusType: "untyped" as const, sourceTag: "cmd:bab", sourceLabel: "BAB" },
        { target: "cmd", value: 3, bonusType: "untyped" as const, sourceTag: "cmd:str", sourceLabel: "Strength" },
        { target: "cmd", value: 2, bonusType: "untyped" as const, sourceTag: "cmd:dex", sourceLabel: "Dexterity" },
        { target: "cmb", value: 6, bonusType: "untyped" as const, sourceTag: "cmb:bab", sourceLabel: "BAB" },
        { target: "cmb", value: 3, bonusType: "untyped" as const, sourceTag: "cmb:str", sourceLabel: "Strength" },
        { target: "melee", value: 9, bonusType: "untyped" as const, sourceTag: "melee:total", sourceLabel: "BAB + STR" },
        { target: "ranged", value: 8, bonusType: "untyped" as const, sourceTag: "ranged:total", sourceLabel: "BAB + DEX" },
      ];

      const cmdView = buildAnchoredStatBreakdown(emptyLedger, "cmd", { fallbackEntries });
      expect(cmdView.total).toBe(21);
      expect(cmdView.formattedTotal).toBe("21");
      expect(cmdView.applied).toHaveLength(3);

      const cmbView = buildAnchoredStatBreakdown(emptyLedger, "cmb", { fallbackEntries });
      expect(cmbView.total).toBe(9);
      expect(cmbView.formattedTotal).toBe("+9");

      const meleeView = buildAnchoredStatBreakdown(emptyLedger, "melee", { fallbackEntries });
      expect(meleeView.total).toBe(9);
      expect(meleeView.formattedTotal).toBe("+9");

      const rangedView = buildAnchoredStatBreakdown(emptyLedger, "ranged", { fallbackEntries });
      expect(rangedView.total).toBe(8);
      expect(rangedView.formattedTotal).toBe("+8");

      // When the live ledger already contains entries for `cmb`, fallbackEntries are NOT added
      const liveLedger = new BonusLedger([
        { target: "cmb", value: 12, bonusType: "untyped", sourceTag: "cmb:live", sourceLabel: "Live CMB" },
      ]);
      const liveCmbView = buildAnchoredStatBreakdown(liveLedger, "cmb", { fallbackEntries });
      expect(liveCmbView.total).toBe(12);
      expect(liveCmbView.applied).toHaveLength(1);
    });

    it("computes viewport-clamped anchor coordinates beside the clicked stat chip", () => {
      const rightPos = computeAnchoredPopoverPosition(
        { left: 100, top: 200, width: 60, height: 40 },
        { width: 320, height: 220 },
        { width: 1280, height: 800 },
      );
      expect(rightPos.placement).toBe("right");
      expect(rightPos.left).toBe(168);
      expect(rightPos.top).toBe(200);
      expect(rightPos.clamped).toBe(false);

      // Near right edge: flips left cleanly
      const leftPos = computeAnchoredPopoverPosition(
        { left: 1120, top: 180, width: 80, height: 40 },
        { width: 320, height: 220 },
        { width: 1280, height: 800 },
      );
      expect(leftPos.placement).toBe("left");
      expect(leftPos.left).toBe(792);
      expect(leftPos.clamped).toBe(false);

      // Tiny viewport: clamps strictly inside margins without negative coordinates
      const clampedPos = computeAnchoredPopoverPosition(
        { left: 260, top: 290, width: 50, height: 30 },
        { width: 320, height: 220 },
        { width: 340, height: 320 },
      );
      expect(clampedPos.left).toBeGreaterThanOrEqual(12);
      expect(clampedPos.top).toBeGreaterThanOrEqual(12);
      expect(clampedPos.clamped).toBe(true);
    });
  });

  describe("Familiar Master Actor selection & cycle prevention", () => {
    const ezren = { id: "a-ezren", uuid: "Actor.a-ezren", name: "Ezren", isOwner: true };
    const kyra = { id: "a-kyra", uuid: "Actor.a-kyra", name: "Kyra", isOwner: false };
    const owl = {
      id: "a-owl",
      uuid: "Actor.a-owl",
      name: "Hoot",
      isOwner: true,
      flags: { "pf1-next": { [MASTER_ACTOR_ID_FLAG_KEY]: "a-imp" } },
    };
    const imp = {
      id: "a-imp",
      uuid: "Actor.a-imp",
      name: "Pip",
      isOwner: true,
      flags: { "pf1-next": { [MASTER_ACTOR_ID_FLAG_KEY]: "a-raven" } },
    };
    const raven = { id: "a-raven", uuid: "Actor.a-raven", name: "Quill", isOwner: true };

    it("excludes self, unowned actors for players, and indirect cycles", () => {
      const all = [ezren, kyra, owl, imp, raven];

      // From raven's perspective: owl -> imp -> raven would form a 3-cycle!
      const playerOptions = filterEligibleFamiliarMasters(all, raven, { isGM: false });
      expect(playerOptions.map((o) => o.id)).toEqual(["a-ezren"]);

      const gmOptions = filterEligibleFamiliarMasters(all, raven, { isGM: true });
      expect(gmOptions.map((o) => o.id)).toEqual(["a-ezren", "a-kyra"]);

      // Corrupted pre-existing cycle does not infinite-loop
      const c1 = { id: "c1", name: "C1", isOwner: true, flags: { "pf1-next": { masterActorId: "c2" } } };
      const c2 = { id: "c2", name: "C2", isOwner: true, flags: { "pf1-next": { masterActorId: "c1" } } };
      expect(filterEligibleFamiliarMasters([c1, c2, ezren], raven, { isGM: true }).map((o) => o.id)).toEqual(["a-ezren"]);
    });

    it("validates master update plans and allows clearing the link", () => {
      const all = [ezren, kyra, owl, imp, raven];

      expect(planFamiliarMasterUpdate({ isOwner: true, isGM: false }, raven, "a-ezren", all)).toMatchObject({
        allowed: true,
        masterActorId: "a-ezren",
        patch: { [`flags.pf1-next.${MASTER_ACTOR_ID_FLAG_KEY}`]: "a-ezren" },
      });

      expect(planFamiliarMasterUpdate({ isOwner: true, isGM: false }, raven, "a-raven", all)).toMatchObject({
        allowed: false,
        reason: "cycle",
      });

      expect(planFamiliarMasterUpdate({ isOwner: true, isGM: false }, raven, "a-owl", all)).toMatchObject({
        allowed: false,
        reason: "cycle",
      });

      expect(planFamiliarMasterUpdate({ isOwner: true, isGM: false }, raven, "a-kyra", all)).toMatchObject({
        allowed: false,
        reason: "invalid-master",
      });

      expect(planFamiliarMasterUpdate({ isOwner: true, isGM: false }, raven, "", all)).toMatchObject({
        allowed: true,
        masterActorId: null,
        patch: { [`flags.pf1-next.${MASTER_ACTOR_ID_FLAG_KEY}`]: null },
      });

      expect(planFamiliarMasterUpdate({ isOwner: false, isGM: false }, raven, "a-ezren", all)).toMatchObject({
        allowed: false,
        reason: "not-owner",
      });
    });
  });

  describe("Redundant Legacy Weapon Row Filter", () => {
    const legacyRows = [
      { id: "w-sword", name: "Longsword +1", type: "weapon", system: { equipped: true } },
      { id: "a-sword", name: "Longsword +1", type: "attack", flags: { "pf1-next": { linkedWeaponId: "w-sword" } } },
      { id: "w-backup", name: "Longsword +1", type: "weapon", system: { equipped: false } },
      { id: "w-bow", name: "Composite Longbow", type: "weapon", system: { equipped: true } },
      { id: "a-slam", name: "Slam", type: "attack", system: {} },
    ];
    const strikes = [
      { id: "s-sword", sourceItemId: "w-sword", label: "Longsword +1", category: "melee" },
      { id: "s-trip", sourceItemId: "w-bow", label: "Trip", category: "maneuver" },
    ];

    it("hides duplicate weapon/attack rows covered by Unified Strikes and preserves unequipped/non-strike rows", () => {
      const filtered = filterRedundantLegacyWeaponRows(legacyRows, strikes);
      expect(filtered.hiddenCount).toBe(2);
      expect(filtered.rows.map((r) => r.id)).toEqual(["w-backup", "w-bow", "a-slam"]);
      expect(filtered.showingAllLegacy).toBe(false);
    });

    it("SF-3: reads row.document.flags on live prepared rows and returns non-frozen wrappers", () => {
      const preparedRows = [
        {
          id: "a-live",
          name: "Custom Label",
          type: "attack",
          document: { flags: { "pf1-next": { linkedWeaponId: "w-sword" } } },
        },
        {
          id: "a-other",
          name: "Bite",
          type: "attack",
          document: { flags: {} },
        },
      ];
      const filtered = filterRedundantLegacyWeaponRows(preparedRows, [
        { id: "s-sword", sourceItemId: "w-sword", label: "Longsword +1", category: "melee" },
      ]);
      expect(filtered.hiddenCount).toBe(1);
      expect(filtered.rows.map((r) => r.id)).toEqual(["a-other"]);
      expect(Object.isFrozen(filtered.rows[0]!)).toBe(false);
    });

    it("supports opt-in showLegacy toggle and leaves rows untouched when no strikes exist", () => {
      const shown = filterRedundantLegacyWeaponRows(legacyRows, strikes, { showLegacy: true });
      expect(shown.hiddenCount).toBe(0);
      expect(shown.rows).toHaveLength(5);
      expect(shown.rows.find((r) => r.id === "w-sword")?.isRedundantLegacy).toBe(true);
      expect(shown.rows.find((r) => r.id === "w-backup")?.isRedundantLegacy).toBe(false);

      const noStrikes = filterRedundantLegacyWeaponRows(legacyRows, []);
      expect(noStrikes.hiddenCount).toBe(0);
      expect(noStrikes.rows).toHaveLength(5);
    });
  });

  describe("AltSheetMixin wiring smoke checks", () => {
    it("registers all Stage 2 #7 actions and denies non-owner mutations safely", async () => {
      const warn = vi.fn();
      (globalThis as { ui?: unknown }).ui = { notifications: { warn, info: vi.fn() } };
      (globalThis as { game?: unknown }).game = { user: { isGM: false }, actors: new Map() };
      (globalThis as { window?: unknown }).window = { innerWidth: 1280, innerHeight: 800 };
      (globalThis as { foundry?: unknown }).foundry = {
        applications: {
          api: {
            ApplicationV2: class {},
            HandlebarsApplicationMixin: (Base: new (...args: unknown[]) => object) => Base,
          },
        },
        utils: {
          mergeObject: (a: Record<string, unknown>, b: Record<string, unknown>) => ({ ...a, ...b }),
          getProperty: () => undefined,
          setProperty: () => undefined,
        },
      };

      const mixinModPath = "../../module/applications/actor/alt-sheet-mixin.mjs";
      const { AltSheetMixin } = (await import(mixinModPath)) as {
        AltSheetMixin: (Base: unknown) => {
          new (actor: Record<string, unknown>): Record<string, unknown>;
          DEFAULT_OPTIONS: {
            actions: Record<string, (this: Record<string, unknown>, ev: unknown, target: unknown) => unknown>;
          };
        };
      };

      class DummyBase {
        static PARTS = {};
        actor: Record<string, unknown>;
        constructor(actor: Record<string, unknown>) {
          this.actor = actor;
        }
        render = vi.fn();
      }

      const Mixed = AltSheetMixin(DummyBase);
      const actions = Mixed.DEFAULT_OPTIONS.actions;
      expect(typeof actions.playToggleEquip).toBe("function");
      expect(typeof actions.playToggleCarry).toBe("function");
      expect(typeof actions.playAdjustQuantity).toBe("function");
      expect(typeof actions.playToggleSkillPin).toBe("function");
      expect(typeof actions.selectFamiliarMaster).toBe("function");
      expect(typeof actions.dismissStackingWhisper).toBe("function");
      expect(typeof actions.toggleShowLegacyWeapons).toBe("function");

      const updateEmbeddedDocuments = vi.fn();
      const setFlag = vi.fn();
      const sheet = new Mixed({
        id: "actor-obs",
        isOwner: false,
        items: new Map([["w-1", { id: "w-1", name: "Dagger", type: "weapon", system: { equipped: false, quantity: 1 } }]]),
        updateEmbeddedDocuments,
        setFlag,
      });

      await actions.playToggleEquip!.call(sheet, {}, { dataset: { itemId: "w-1" } });
      await actions.playAdjustQuantity!.call(sheet, {}, { dataset: { itemId: "w-1", quantity: "1" } });
      await actions.playToggleSkillPin!.call(sheet, {}, { dataset: { skill: "per" } });
      await actions.selectFamiliarMaster!.call(sheet, {}, { value: "other" });

      expect(updateEmbeddedDocuments).not.toHaveBeenCalled();
      expect(setFlag).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(4);
    });

    it("SF-2/SF-3/SF-4: handles live numeric size, generic attack math, cmd.flatFooted, noEmpty preservation, zero-delta skip, _onChange buff whisper, and select change listener", async () => {
      const warn = vi.fn();
      const info = vi.fn();
      (globalThis as { ui?: unknown }).ui = { notifications: { warn, info } };
      (globalThis as { game?: unknown }).game = {
        user: { isGM: false },
        actors: new Map([["m-1", { id: "m-1", uuid: "Actor.m-1", name: "Master", isOwner: true }]]),
      };
      (globalThis as { window?: unknown }).window = { innerWidth: 1280, innerHeight: 800 };
      (globalThis as { foundry?: unknown }).foundry = {
        applications: {
          api: {
            ApplicationV2: class {},
            HandlebarsApplicationMixin: (Base: new (...args: unknown[]) => object) => Base,
          },
        },
        utils: {
          mergeObject: (a: Record<string, unknown>, b: Record<string, unknown>) => ({ ...a, ...b }),
          getProperty: () => undefined,
          setProperty: () => undefined,
        },
      };

      const mixinModPath = "../../module/applications/actor/alt-sheet-mixin.mjs";
      const { AltSheetMixin } = (await import(mixinModPath)) as {
        AltSheetMixin: (Base: unknown) => {
          new (actor: Record<string, unknown>): Record<string, unknown>;
          DEFAULT_OPTIONS: {
            actions: Record<string, (this: Record<string, unknown>, ev: unknown, target: unknown) => unknown>;
          };
        };
      };

      const superOnChange = vi.fn(async (_ev: unknown, _target: unknown) => true);
      class DummyBase {
        static PARTS = {};
        actor: Record<string, unknown>;
        element: Record<string, unknown> | null = null;
        constructor(actor: Record<string, unknown>) {
          this.actor = actor;
        }
        render = vi.fn();
        async _prepareContext() {
          return { system: this.actor.system, editable: true, play: true };
        }
        async _preparePartContext(_partId: string, context: Record<string, unknown>) {
          return context;
        }
        async _onChange(ev: unknown, target: unknown) {
          return superOnChange(ev, target);
        }
      }

      const Mixed = AltSheetMixin(DummyBase);
      const actions = Mixed.DEFAULT_OPTIONS.actions;
      expect(typeof actions.playAdjustPrepare).toBe("function");
      expect(typeof actions.playToggleBuff).toBe("function");

      const updateEmbeddedDocuments = vi.fn(async () => []);
      const setFlag = vi.fn(async () => undefined);
      const actor = {
        id: "f-1",
        isOwner: true,
        system: {
          traits: { size: { base: "med", value: 5 } }, // Large (sizeAtk = -1, sizeCmd = +1)
          abilities: { str: { mod: 3, value: 16, total: 16 }, dex: { mod: 2, value: 14, total: 14 } },
          attributes: {
            bab: { total: 6 },
            attack: { shared: 6, general: 0, melee: 0, ranged: 0, meleeAbility: "str", rangedAbility: "dex" },
            cmd: { total: 22, flatFootedTotal: 20 },
          },
        },
        items: new Map([
          ["pot-0", { id: "pot-0", name: "Empty Flask", type: "consumable", system: { quantity: 0 } }],
          ["sp-max", { id: "sp-max", name: "Haste", type: "spell", system: { preparation: { value: 2, max: 2 } } }],
          ["b-1", { id: "b-1", name: "Shield of Faith", type: "buff", system: { active: false }, setActive: vi.fn(async () => undefined) }],
        ]),
        updateEmbeddedDocuments,
        setFlag,
        getFlag: () => undefined,
      };

      const sheet = new Mixed(actor) as Record<string, unknown> & {
        _preparePartContext: (partId: string, ctx: Record<string, unknown>, opts?: unknown) => Promise<Record<string, unknown>>;
        _onRender: (ctx: Record<string, unknown>, opts?: unknown) => void;
        _onChange: (ev: unknown, target: unknown) => Promise<unknown>;
      };

      // SF-4: Zero-delta writes are skipped cleanly
      await actions.playAdjustQuantity!.call(sheet, {}, { dataset: { itemId: "pot-0", quantity: "-1" } });
      await actions.playAdjustPrepare!.call(sheet, {}, { dataset: { itemId: "sp-max", delta: "1" } });
      expect(updateEmbeddedDocuments).not.toHaveBeenCalled();

      // SF-4: DB errors are caught and surfaced via warning toast (no unhandled rejection)
      updateEmbeddedDocuments.mockRejectedValueOnce(new Error("boom"));
      await actions.playAdjustQuantity!.call(sheet, {}, { dataset: { itemId: "pot-0", quantity: "1" } });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("boom"));

      // SF-2: Inspecting melee, ranged, and cmd.flatFooted yields real PF1e math
      const inspect = actions.inspectStat!;
      const prepareNext = () => {
        const ctx: Record<string, unknown> = {
          attacks: Object.assign([{ id: "weapon", items: [{ id: "w-1", name: "Greatsword", type: "weapon", system: { equipped: true } }] }], { noEmpty: true }),
          pf1Next: { strikes: { strikes: [{ id: "s-1", sourceItemId: "w-1", label: "Greatsword", category: "melee" }] } },
        };
        return sheet._preparePartContext("combat", ctx, {});
      };
      const combatCtx = await prepareNext();
      // SF-3: context.attacks.noEmpty preserved after redundant weapon filtering!
      expect((combatCtx.attacks as { noEmpty?: boolean }).noEmpty).toBe(true);

      // Verify derived fallback math via _prepareContext inspect popover (SF-2)
      const typedSheet = sheet as unknown as {
        _prepareContext: (opts?: unknown) => Promise<{
          pf1Next: { modifierPopover: { formattedTotal: string; total: number; applied: { label: string; value: number }[] } };
        }>;
      };
      (actor as Record<string, unknown>).items = new Map();
      // Large (sizeAtk = -1, sizeCmd = +1), BAB 6, STR +3, DEX +2:
      // melee = 6 + 3 - 1 = +8, ranged = 6 + 2 - 1 = +7, cmd.flatFooted = 20 (no positive DEX!)
      inspect.call(sheet, {}, { dataset: { statKey: "melee" } });
      const meleeCtx = await typedSheet._prepareContext({});
      expect(meleeCtx.pf1Next.modifierPopover.total).toBe(8);
      expect(meleeCtx.pf1Next.modifierPopover.formattedTotal).toBe("+8");

      inspect.call(sheet, {}, { dataset: { statKey: "ranged" } });
      const rangedCtx = await typedSheet._prepareContext({});
      expect(rangedCtx.pf1Next.modifierPopover.total).toBe(7);
      expect(rangedCtx.pf1Next.modifierPopover.formattedTotal).toBe("+7");

      inspect.call(sheet, {}, { dataset: { statKey: "cmd.flatFooted" } });
      const cmdFfCtx = await typedSheet._prepareContext({});
      expect(cmdFfCtx.pf1Next.modifierPopover.total).toBe(20);
      expect(cmdFfCtx.pf1Next.modifierPopover.formattedTotal).toBe("20");
      expect(cmdFfCtx.pf1Next.modifierPopover.applied.some((r) => r.label.includes("Dexterity"))).toBe(false);

      // Verify delegated change listener on select[data-familiar-master]
      const listeners = new Map<string, (ev: unknown) => void>();
      sheet.element = {
        addEventListener: (type: string, fn: (ev: unknown) => void) => listeners.set(type, fn),
        querySelectorAll: () => [],
      };
      sheet._onRender({}, {});
      const changeListener = listeners.get("change");
      expect(typeof changeListener).toBe("function");
      const masterEl = { value: "m-1", dataset: {} };
      changeListener?.({
        stopPropagation: vi.fn(),
        target: {
          closest: (sel: string) => (sel.includes("data-familiar-master") ? masterEl : null),
        },
      });
      await new Promise((r) => setTimeout(r, 10));
      expect(setFlag).toHaveBeenCalledWith("pf1-next", MASTER_ACTOR_ID_FLAG_KEY, "m-1");

      // Verify _onChange checks owner/GM for item.<id>.active
      actor.isOwner = false;
      const blocked = await sheet._onChange({}, { dataset: { for: "item.b-1.active" }, type: "checkbox", checked: true });
      expect(blocked).toBe(false);
      expect(superOnChange).not.toHaveBeenCalled();

      actor.isOwner = true;
      const allowed = await sheet._onChange({}, { dataset: { for: "item.b-1.active" }, type: "checkbox", checked: true });
      expect(allowed).toBe(true);
      expect(superOnChange).toHaveBeenCalledTimes(1);
    });
  });
});
