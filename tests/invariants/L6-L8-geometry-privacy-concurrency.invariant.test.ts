import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  buildSpellChatCardViewModel,
  resolveSpellCast,
} from "../../module/combat-next/spell-resolver";
import {
  pruneUnauthorizedChatButtons,
  handlePF1NextSpellOrEnricherAction,
} from "../../module/ux-next/foundry-bindings";
import { expectDefectWitness } from "./_defect-witness";

/**
 * Domains L6, L7 & L8 — Foundry v14 Geometry/Spreads, Zero-Wire Confidentiality,
 * Settings Scope, Turn-Tick Button Pruning & Pending-Only SR.
 * Grounded in Foundry v14.371.0 source (`client-settings.mjs`, `server-backend.mjs`,
 * `region.mjs`, `data.mjs`) and Master Spec v2.5 (§6–§7 L6–L8).
 */
describe("L6–L8 — Geometry, Zero-Wire Confidentiality & Concurrency Invariants", () => {
  describe("L7.1 — Zero-Wire Confidentiality & Scope Audit", () => {
    it("[L7.1-A] module/settings.mjs registers pf1.gmAttackSnapshots with scope: 'client' (NOT 'user')", () => {
      const settingsPath = path.resolve(process.cwd(), "module/settings.mjs");
      const source = fs.readFileSync(settingsPath, "utf8");
      const blockMatch = source.match(/register\("pf1",\s*"gmAttackSnapshots",\s*\{[\s\S]*?\}\);/);
      expect(blockMatch).not.toBeNull();
      const scopeMatch = blockMatch![0].match(/scope:\s*"([^"]+)"/);
      expectDefectWitness(scopeMatch?.[1] ?? "", "client", "user", "L7.1-A");
    });

    it("[L7.1-B] buildSpellChatCardViewModel hides caster.id under omitNpcCasterStats (gmPrivacyMode + NPC caster)", () => {
      const resolution = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        caster: {
          id: "Actor.secretBoss123",
          name: "Secret Lich",
          casterLevel: 12,
          spellPenetrationBonus: 2,
          isNpc: true,
        },
        sr: true,
        save: { type: "ref", dc: 19, effect: "half" },
        damageParts: [{ amount: 30, damageType: "fire" }],
        targets: [
          {
            id: "tok-pc1",
            name: "Valeros",
            disposition: "friendly",
            isNpc: false,
            saves: { fort: 8, ref: 5, will: 4 },
            sr: 0,
            defenses: {},
          },
        ],
      });
      const vm = buildSpellChatCardViewModel(resolution, {
        viewer: "player",
        gmPrivacyMode: true,
      });
      expectDefectWitness(vm.caster.id, "npc-caster", "Actor.secretBoss123", "L7.1-B");
    });

    it("[L7.1-C] pruneUnauthorizedChatButtons prunes turn-tick action buttons (pf1-next-stop-bleed) for non-owners", () => {
      const fakeBtn = {
        dataset: { pf1NextAction: "pf1-next-stop-bleed", targetUuid: "Scene.s1.Token.t-enemy" },
        disabled: false,
        hidden: false,
        removed: false,
        setAttribute() {},
        remove() {
          this.removed = true;
        },
      };
      const fakeRoot = {
        querySelectorAll: () => [fakeBtn],
      };
      pruneUnauthorizedChatButtons(
        fakeRoot,
        { id: "msg-tick", flags: { "pf1-next": { type: "turn-tick" } } },
        {
          game: {
            user: { isGM: false },
            scenes: {
              get: () => ({
                tokens: {
                  get: () => ({
                    id: "t-enemy",
                    actor: { id: "npc-1", isOwner: false },
                  }),
                },
              }),
            },
          },
        } as never,
      );
      const isHiddenOrRemoved = fakeBtn.removed || fakeBtn.hidden || fakeBtn.disabled;
      expectDefectWitness(isHiddenOrRemoved, true, false, "L7.1-C");
    });

    it("pending-only SR button stays hidden when all targets have SR 0 (holding boundary)", () => {
      const resolution = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        caster: {
          id: "pc-wiz",
          name: "Ezren",
          casterLevel: 6,
          spellPenetrationBonus: 0,
          isNpc: false,
        },
        sr: true,
        save: { type: "ref", dc: 17, effect: "half" },
        damageParts: [{ amount: 20, damageType: "fire" }],
        targets: [
          {
            id: "tok-goblin",
            name: "Goblin",
            disposition: "hostile",
            isNpc: true,
            saves: { fort: 2, ref: 4, will: 0 },
            sr: 0,
            defenses: {},
          },
        ],
      });
      const vm = buildSpellChatCardViewModel(resolution, { viewer: "player", gmPrivacyMode: true });
      expect(vm.actions.srCheck).toBeNull();
    });
  });

  describe("L7.1 / L8 — Active-GM Pre-Flight Check on Player Socket Requests", () => {
    it("[L7.1-NO-GM] player Roll Save warns and returns applied:false when no active GM is connected", async () => {
      const warnings: string[] = [];
      const resolution = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        saveResolutionMode: "auto-npc-prompt-pc",
        caster: {
          id: "pc-wiz",
          name: "Ezren",
          casterLevel: 6,
          spellPenetrationBonus: 0,
          isNpc: false,
        },
        sr: false,
        save: { type: "ref", dc: 17, effect: "half" },
        damageParts: [{ amount: 20, damageType: "fire" }],
        targets: [
          {
            id: "tok-pc1",
            name: "Valeros",
            disposition: "friendly",
            isNpc: false,
            saves: { fort: 8, ref: 5, will: 4 },
            sr: 0,
            defenses: {},
          },
        ],
      });
      const emitted: unknown[] = [];
      const msg = {
        id: "msg-no-gm",
        flags: {
          "pf1-next": {
            type: "spell-cast",
            resolution,
          },
        },
      };
      const outcome = await handlePF1NextSpellOrEnricherAction(
        {
          action: "pf1-next-save",
          targetId: "tok-pc1",
          targetUuid: null,
          attackIndex: null,
          value: null,
          ratio: 1,
          conditionId: null,
          duration: null,
        },
        msg as never,
        {
          game: {
            user: { id: "u-player", isGM: false },
            users: { activeGM: null },
            messages: {
              get: () => msg,
            },
            socket: {
              emit: (_ch: string, payload: unknown) => emitted.push(payload),
            },
            scenes: { active: null },
          },
          canvas: {
            tokens: {
              placeables: [
                {
                  id: "tok-pc1",
                  actor: {
                    id: "actor-pc1",
                    isOwner: true,
                    system: { attributes: { savingThrows: { ref: { total: 5 } } } },
                  },
                },
              ],
            },
          },
          ui: {
            notifications: {
              warn: (m: string) => warnings.push(m),
            },
          },
        } as never,
      );
      expectDefectWitness(
        { applied: outcome.applied, emittedCount: emitted.length },
        { applied: false, emittedCount: 0 },
        { applied: true, emittedCount: 1 },
        "L7.1-NO-GM",
      );
    });
  });
});
