import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  applyToAllTargets,
  enrichText,
  extractEnrichers,
  parseCheckEnricher,
  parseDamageEnricher,
  parseEffectEnricher,
  parseEnricher,
  parseTemplateEnricher,
  renderEnricherHtml,
  type EnricherTargetActor,
} from "../../module/chat/next-enrichers";
import {
  clearLockStateForTests,
  isAnyLockHeld,
  withActorLock,
  withCardLock,
  withOrderedLocks,
} from "../../module/ux-next/actor-lock";
import {
  buildTurnStartStripContext,
  type TurnStartActorInput,
} from "../../module/ux-next/apps/turn-start-strip";
import {
  buildDragMovementPlan,
  type DragEnemyCandidate,
} from "../../module/ux-next/canvas/drag-movement-planner";
import {
  checkUndoDrift,
  type ActorHealthSnapshot,
  type AppliedUndoRecord,
} from "../../module/ux-next/chat/apply-history";
import {
  buildMovementAooCardViewModel,
  buildMovementResolutionPayloads,
  cloneMutableMovementAooFlagPayload,
  sanitizeMovementCardStateForPublic,
  type MovementThreatInput,
} from "../../module/ux-next/chat/movement-aoo-card";
import {
  buildHistoryViewModel,
  canAccessActorHistory,
  createEmptyHistoryState,
  planUndoHistoryEntry,
  recordResourceChange,
} from "../../module/ux-next/history/resource-history-engine";
import {
  clearGmSnapshotCache,
  hydrateAttackCardForViewer,
  pruneUnauthorizedChatButtons,
  type FoundryRuntimeAdapter,
} from "../../module/ux-next/public-privacy-serializer";
import { assertAsyncFuzz, assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F4-privacy-enrichers-locks.fuzz.test.ts";

const hexCanaryArb = fc
  .integer({ min: 0x10_0000, max: 0xff_ffff })
  .map((n) => n.toString(16).toUpperCase());

describe("F4 — Privacy Taint, Enricher XSS/Parser & Lock/Undo Interleaving Fuzzing", () => {
  describe("F4.1 — Canary Taint Privacy Fuzzer (Movement-AoO, Turn-Start, History, Enrichers, Chat Buttons)", () => {
    it("partitions hidden/invisible/SECRET enemies out of public movement-AoO cards and strips exact CMDs from player payloads", () => {
      const sampleArb = fc.record({
        hexHiddenName: hexCanaryArb,
        hexHiddenId: hexCanaryArb,
        hexVisibleName: hexCanaryArb,
        hiddenCmd: fc.integer({ min: 41, max: 97 }),
        visibleCmd: fc.integer({ min: 41, max: 97 }),
        stealthKind: fc.constantFrom("hidden", "invisible", "secret", "unseen", "not-visible"),
        difficultTerrain: fc.boolean(),
        acroMode: fc.constantFrom<"off" | "half" | "full">("off", "half", "full"),
      });

      assertFuzz(
        fc.property(sampleArb, (s) => {
          const hiddenName = `PF1CANARY_AMBUSH_${s.hexHiddenName}`;
          const hiddenId = `tok-ambush-${s.hexHiddenId}`;
          const hiddenUuid = `Scene.s1.Token.${hiddenId}`;
          const hiddenActorUuid = `Actor.secret_${s.hexHiddenId}`;
          const visibleName = `VisibleGuard_${s.hexVisibleName}`;

          const visibleEnemy: DragEnemyCandidate & {
            documentUuid: string;
            actorUuid: string;
          } = {
            id: `tok-vis-${s.hexVisibleName}`,
            documentUuid: `Scene.s1.Token.vis-${s.hexVisibleName}`,
            actorUuid: `Actor.vis_${s.hexVisibleName}`,
            name: visibleName,
            x: 2,
            y: 1,
            size: "med",
            cmd: s.visibleCmd,
            rawDisposition: -1,
            hidden: false,
            visible: true,
            invisible: false,
            unseenByMover: false,
          };

          const hiddenEnemy: DragEnemyCandidate & {
            documentUuid: string;
            actorUuid: string;
          } = {
            id: hiddenId,
            documentUuid: hiddenUuid,
            actorUuid: hiddenActorUuid,
            name: hiddenName,
            x: 3,
            y: 1,
            size: "med",
            cmd: s.hiddenCmd,
            rawDisposition: s.stealthKind === "secret" ? -2 : -1,
            hidden: s.stealthKind === "hidden",
            visible: s.stealthKind !== "not-visible",
            invisible: s.stealthKind === "invisible",
            unseenByMover: s.stealthKind === "unseen",
          };

          const plan = buildDragMovementPlan({
            mover: { id: "tok-pc", name: "Valeros", x: 1, y: 1, size: "med" },
            path: [
              { x: 1, y: 1 },
              { x: 2, y: 2 },
              { x: 3, y: 2 },
            ],
            enemies: [visibleEnemy, hiddenEnemy],
            acrobaticsState: s.acroMode,
            difficultTerrain: s.difficultTerrain,
            privacyMode: "player",
          });

          // Drag planner in player mode must NEVER leak hidden enemy or any numeric CMD/DC
          const planJson = JSON.stringify(plan);
          expect(planJson).not.toContain(hiddenName);
          expect(planJson).not.toContain(hiddenId);
          for (const check of plan.acrobaticsChecks) {
            expect(check.dc).toBeNull();
            expect(check.authoritativeDc).toBeUndefined();
          }

          // Deliberately pass mixed hidden+visible enemies in visibleThreats to test strict partitioning
          const mixedInputs: MovementThreatInput[] = [
            { enemy: visibleEnemy, stepIndex: 1, throughEnemySpace: false },
            { enemy: hiddenEnemy, stepIndex: 2, throughEnemySpace: false },
          ];

          const payloads = buildMovementResolutionPayloads({
            mover: { id: "tok-pc", name: "Valeros" },
            plan,
            visibleThreats: mixedInputs,
            difficultTerrain: s.difficultTerrain,
          });

          expect(payloads.publicCard).not.toBeNull();
          expect(payloads.gmAmbushCard).not.toBeNull();

          const publicCard = payloads.publicCard!;
          const gmAmbush = payloads.gmAmbushCard!;

          // Positive control: GM ambush card carries the hidden enemy
          expect(JSON.stringify(gmAmbush)).toContain(hiddenName);

          // Public sanitized card & player VM must leak ZERO hidden canaries and ZERO visible CMDs/DCs
          const sanitizedPublic = sanitizeMovementCardStateForPublic(publicCard, true);
          const sanitizedJson = JSON.stringify(sanitizedPublic);
          expect(sanitizedJson).not.toContain(hiddenName);
          expect(sanitizedJson).not.toContain(hiddenId);
          expect(sanitizedJson).not.toContain(hiddenUuid);
          expect(sanitizedJson).not.toContain(hiddenActorUuid);
          for (const t of sanitizedPublic.threats) {
            expect(t.authoritativeDc).toBeNull();
            expect(t.cmd).toBeNull();
          }

          const playerVm = buildMovementAooCardViewModel(sanitizedPublic, {
            viewer: "player",
            gmPrivacyMode: true,
          });
          expect(playerVm.showExactDc).toBe(false);
          const playerVmJson = JSON.stringify(playerVm);
          expect(playerVmJson).not.toContain(hiddenName);
          expect(playerVmJson).not.toContain(hiddenId);
          for (const row of playerVm.threats) {
            expect(row.dcLabel).toBeNull();
          }

          // Mutable clone helper must return a safe, deeply mutable copy without mutating original
          const mutableClone = cloneMutableMovementAooFlagPayload(sanitizedPublic);
          expect(() => {
            (mutableClone.threats as unknown as unknown[])[0] = mutableClone.threats[0];
          }).not.toThrow();
          expect(Object.isFrozen(sanitizedPublic.threats)).toBe(true);
        }),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });

    it("leaks zero NPC canary secrets in turn-start strip and resource-history view models for non-GM viewers", () => {
      const npcArb = fc.record({
        hexName: hexCanaryArb,
        hexBleed: hexCanaryArb,
        hexRegen: hexCanaryArb,
        hexConc: hexCanaryArb,
        hexUndo: hexCanaryArb,
        hexHistLabel: hexCanaryArb,
        hp: fc.integer({ min: -5, max: 30 }),
        maxHp: fc.integer({ min: 35, max: 120 }),
      });

      assertFuzz(
        fc.property(npcArb, (s) => {
          const canaries = [
            `PF1CANARY_NPC_${s.hexName}`,
            `PF1CANARY_BLEED_${s.hexBleed}`,
            `PF1CANARY_REGEN_${s.hexRegen}`,
            `PF1CANARY_CONC_${s.hexConc}`,
            `PF1CANARY_UNDO_${s.hexUndo}`,
            `PF1CANARY_HIST_${s.hexHistLabel}`,
          ];

          const npcInput: TurnStartActorInput = {
            id: `npc-${s.hexName}`,
            name: canaries[0]!,
            isOwner: false,
            hasPlayerOwner: false,
            hp: s.hp,
            maxHp: s.maxHp,
            conScore: 14,
            statuses: ["bleed"],
            bleedFormula: `1d6[${canaries[1]}]`,
            fastHealing: 5,
            regeneration: 5,
            regenerationSuppressed: true,
            regenerationSuppressedReason: canaries[2]!,
            concentrationEffects: [{ id: "eff-1", name: canaries[3]! }],
            lastTurnTickUndo: {
              actorUuid: `Actor.npc-${s.hexName}`,
              label: canaries[4]!,
              undone: false,
            },
          };

          // GM positive control sees the strip
          const gmCtx = buildTurnStartStripContext(npcInput, { isGM: true });
          expect(gmCtx.shouldDisplay).toBe(true);

          // Non-GM player viewer MUST NOT display or leak any secret NPC mechanics/prompts
          const playerCtx = buildTurnStartStripContext(npcInput, { isGM: false });
          expect(playerCtx.shouldDisplay).toBe(false);
          expect(playerCtx.prompts).toEqual([]);
          expect(playerCtx.hasTurnTickUndo).toBe(false);
          expect(playerCtx.turnTickUndo).toBeNull();
          const playerJson = JSON.stringify(playerCtx);
          for (const c of canaries.slice(1)) {
            expect(playerJson).not.toContain(c);
          }

          // NPC resource history privacy contract: non-GM denied with zero canary leak (including actorName)
          const actorUuid = `Actor.npc-${s.hexName}`;
          let hist = createEmptyHistoryState(actorUuid);
          hist = recordResourceChange(hist, {
            label: canaries[5]!,
            actorUuid,
            changes: [{ category: "hp", key: "hp.value", before: s.maxHp, after: s.hp }],
          });
          expect(canAccessActorHistory({ actorType: "npc", isOwner: true, isGm: false })).toBe(false);
          const histVm = buildHistoryViewModel(hist, {
            authorized: false,
            actorUuid,
            actorName: canaries[0]!,
            isNpc: true,
          });
          expect(histVm.authorized).toBe(false);
          expect(histVm.actorName).toBe("");
          const histJson = JSON.stringify(histVm);
          expect(histJson).not.toContain(canaries[0]!);
          expect(histJson).not.toContain(canaries[5]!);
        }),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });

    it("hides numeric DCs in @Check enrichers under hideDc:true and prunes unauthorized chat buttons / refuses player hydration", async () => {
      const checkArb = fc.record({
        checkType: fc.constantFrom("fort", "ref", "will", "concentration", "perception"),
        dc: fc.integer({ min: 21, max: 99 }),
        basic: fc.boolean(),
        action: fc.constantFrom(
          "pf1-next-apply-damage",
          "pf1-next-stop-bleed",
          "pf1-next-save",
          "pf1-next-sr",
        ),
        hexSecret: hexCanaryArb,
      });

      await assertAsyncFuzz(
        fc.asyncProperty(checkArb, async (s) => {
          clearGmSnapshotCache();
          const token = `@Check[type:${s.checkType}|dc:${s.dc}${s.basic ? "|basic:true" : ""}]`;
          const parsed = parseCheckEnricher(token);
          expect(parsed).not.toBeNull();

          const gmHtml = renderEnricherHtml(parsed!, { hideDc: false });
          expect(gmHtml).toContain(`data-dc="${s.dc}"`);

          const playerHtml = renderEnricherHtml(parsed!, { hideDc: true });
          expect(playerHtml).not.toContain("data-dc=");
          expect(playerHtml).not.toContain(`DC ${s.dc}`);

          // Unauthorized button pruning
          let removed = false;
          const fakeBtn = {
            dataset: { pf1NextAction: s.action, targetUuid: `Scene.s1.Token.tok-${s.hexSecret}` },
            disabled: false,
            hidden: false,
            setAttribute() {},
            remove() {
              removed = true;
            },
          };
          const fakeRoot = { querySelectorAll: () => [fakeBtn] };
          pruneUnauthorizedChatButtons(
            fakeRoot as never,
            { id: `msg-${s.hexSecret}`, flags: { "pf1-next": { type: "turn-tick" } } },
            {
              game: {
                user: { id: "u-player", isGM: false },
                scenes: {
                  get: () => ({
                    tokens: {
                      get: () => ({ id: `tok-${s.hexSecret}`, actor: { id: "npc-1", isOwner: false } }),
                    },
                  }),
                },
              },
            } as never,
          );
          expect(removed || fakeBtn.hidden || fakeBtn.disabled).toBe(true);

          // Non-GM hydration MUST refuse even when forged gmPrivacyMode: false is set
          let swapped = false;
          const runtime: FoundryRuntimeAdapter = {
            systemId: "pf1-next",
            game: {
              world: { id: "fuzz-world" },
              user: { id: "u-player", isGM: false, isActiveGM: false },
              settings: { get: () => "gm-only" },
            },
            foundry: {
              applications: {
                handlebars: {
                  renderTemplate: async () => {
                    swapped = true;
                    return `PF1CANARY_${s.hexSecret}`;
                  },
                },
              },
            },
          };
          const hydrated = await hydrateAttackCardForViewer(
            {
              id: `msg-${s.hexSecret}`,
              flags: { "pf1-next": { type: "strike-attack", gmPrivacyMode: false } },
            },
            null,
            runtime,
          );
          expect(hydrated).toBe(false);
          expect(swapped).toBe(false);
        }),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });
  });

  describe("F4.2 — Enricher Parser, XSS Escaping & Multi-Target Apply Fuzzer", () => {
    it("never throws on arbitrary/adversarial XSS strings and strictly escapes HTML attributes and labels", () => {
      const xssFragmentArb = fc.constantFrom(
        "<script>alert(1)</script>",
        '" onerror="alert(1)',
        "' onmouseover='evil()",
        "<img src=x onerror=alert(1)>",
        "&\"'<>",
        "Fireball 🔥 [nested] (1d6)",
        "Compendium.pf1-next.buffs.Item.haste",
        "10d6[fire]",
        ";|[]{}",
      );
      const rawTokenArb = fc.oneof(
        fc.string({ minLength: 0, maxLength: 80 }),
        fc.tuple(
          fc.constantFrom("Check", "Damage", "Effect", "Template"),
          xssFragmentArb,
          fc.option(xssFragmentArb, { nil: undefined }),
        ).map(([tag, body, label]) =>
          label !== undefined ? `@${tag}[${body}]{${label}}` : `@${tag}[${body}]`,
        ),
        fc.tuple(
          fc.constantFrom("will", "fort", "ref", "perception"),
          fc.integer({ min: -5, max: 50 }),
          xssFragmentArb,
        ).map(([t, dc, label]) => `@Check[type:${t}|dc:${dc}|traits:${label.replaceAll(/[[\]{}]/g, "")}]{${label.replaceAll("}", "")}}`),
        fc.tuple(
          fc.constantFrom("1d6[fire]", "(2d6[acid],1d4[cold])"),
          xssFragmentArb,
        ).map(([dmg, label]) => `@Damage[${dmg}]{${label.replaceAll("}", "")}}`),
        fc.tuple(
          xssFragmentArb,
          xssFragmentArb,
        ).map(([u, label]) => `@Effect[${u.replaceAll(/[[\]{}|;]/g, "") || "id"}]{${label.replaceAll("}", "")}}`),
        fc.tuple(
          fc.constantFrom("burst", "cone", "line", "emanation", "ray", "circle", "rect"),
          fc.integer({ min: 5, max: 120 }),
          xssFragmentArb,
        ).map(([shape, dist, label]) => `@Template[type:${shape}|distance:${dist}]{${label.replaceAll("}", "")}}`),
      );

      assertFuzz(
        fc.property(rawTokenArb, (input) => {
          expect(() => parseCheckEnricher(input)).not.toThrow();
          expect(() => parseDamageEnricher(input)).not.toThrow();
          expect(() => parseEffectEnricher(input)).not.toThrow();
          expect(() => parseTemplateEnricher(input)).not.toThrow();
          expect(() => extractEnrichers(input)).not.toThrow();
          expect(() => enrichText(input)).not.toThrow();

          const parsed = parseEnricher(input);
          if (parsed) {
            const html = renderEnricherHtml(parsed);
            // Must wrap in safe <a>...</a> and never allow raw <script> or <img injection
            expect(html.startsWith("<a ")).toBe(true);
            expect(html.endsWith("</a>")).toBe(true);
            expect(html.toLowerCase()).not.toContain("<script");
            expect(html.toLowerCase()).not.toContain("<img");
            // Strip the two known static element shells (<a ...> and <i ...></i> and </a>)
            const innerMatch = /^<a [^>]*><i class="[^"]+" aria-hidden="true"><\/i>([\s\S]*)<\/a>$/.exec(html);
            expect(innerMatch).not.toBeNull();
            const labelHtml = innerMatch![1]!;
            // Label must contain zero raw unescaped angle brackets or quotes
            expect(labelHtml).not.toContain("<");
            expect(labelHtml).not.toContain(">");
            expect(labelHtml).not.toContain('"');
          }
        }),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("applies effects to ALL targets without early exit or cross-target payload aliasing even when some targets fail", async () => {
      const targetSpecArb = fc.record({
        hasExisting: fc.boolean(),
        shouldFail: fc.boolean(),
        levelOffset: fc.integer({ min: 0, max: 10 }),
      });

      await assertAsyncFuzz(
        fc.asyncProperty(
          fc.array(targetSpecArb, { minLength: 1, maxLength: 8 }),
          fc.stringMatching(/^[a-z0-9-]{4,12}$/),
          fc.integer({ min: 6, max: 600 }),
          async (specs, slug, durationSeconds) => {
            const uuid = `Compendium.pf1-next.buffs.Item.${slug}`;
            const receivedPayloads: Record<string, unknown>[] = [];
            const actors: EnricherTargetActor[] = specs.map((spec, idx) => {
              const id = `actor-${idx}`;
              const existingItem = spec.hasExisting
                ? {
                    id: `existing-${idx}`,
                    name: "Existing Buff",
                    type: "buff",
                    _stats: { compendiumSource: uuid },
                    update: async (data: Record<string, unknown>) => {
                      if (spec.shouldFail) throw new Error(`update-fail-${idx}`);
                      // Mutate received payload in place to verify deep clone isolation
                      (data as Record<string, unknown>).mutatedBy = id;
                      receivedPayloads.push(data);
                    },
                  }
                : undefined;

              return {
                id,
                name: `Target ${idx}`,
                items: existingItem ? [existingItem] : [],
                createEmbeddedDocuments: async (_embeddedName, data) => {
                  if (spec.shouldFail) throw new Error(`create-fail-${idx}`);
                  const item = data[0]!;
                  item.mutatedBy = id;
                  receivedPayloads.push(item);
                },
              };
            });

            const inputSystem = { nested: { tag: "orig" } };
            const inputSnapshot = structuredClone(inputSystem);
            const result = await applyToAllTargets(actors, {
              uuid,
              level: (actor) => 5 + Number(actor.id.split("-")[1] ?? 0),
              durationSeconds,
              system: inputSystem,
            });

            // Every target MUST be processed (fixes upstream single-actor loop abort bug)
            expect(result.totalTargets).toBe(specs.length);
            expect(result.results).toHaveLength(specs.length);
            expect(result.createdCount + result.updatedCount + result.failedCount).toBe(specs.length);
            expect(result.appliedCount).toBe(result.createdCount + result.updatedCount);

            const expectedFailed = specs.filter((s) => s.shouldFail).length;
            const expectedUpdated = specs.filter((s) => !s.shouldFail && s.hasExisting).length;
            const expectedCreated = specs.filter((s) => !s.shouldFail && !s.hasExisting).length;
            expect(result.failedCount).toBe(expectedFailed);
            expect(result.updatedCount).toBe(expectedUpdated);
            expect(result.createdCount).toBe(expectedCreated);

            // Input payload must never be mutated by per-target mutations
            expect(inputSystem).toEqual(inputSnapshot);
            // Every healthy target received a distinct object reference
            expect(new Set(receivedPayloads).size).toBe(receivedPayloads.length);
          },
        ),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });
  });

  describe("F4.3 — Async Lock Serializability & Single-Undo Idempotency Fuzzer", () => {
    it("guarantees deadlock-free canonical lock ordering, strict mutual exclusion, and re-entrancy/order rejection", async () => {
      const taskArb = fc.record({
        cardId: fc.option(fc.constantFrom("msg-a", "msg-b"), { nil: null }),
        actorIds: fc.array(fc.constantFrom("act-1", "act-2", "act-3", "act-4"), { minLength: 1, maxLength: 3 }),
        yields: fc.integer({ min: 0, max: 2 }),
      });

      await assertAsyncFuzz(
        fc.asyncProperty(fc.array(taskArb, { minLength: 3, maxLength: 8 }), async (tasks) => {
          clearLockStateForTests();
          const activeByResource = new Map<string, number>();
          let maxOverlap = 0;

          await Promise.all(
            tasks.map(async (t) => {
              await withOrderedLocks(
                { cardMessageId: t.cardId, actorKeys: t.actorIds },
                async () => {
                  const uniqueResources = [
                    ...(t.cardId ? [`card:${t.cardId}`] : []),
                    ...new Set(t.actorIds.map((a) => `actor:${a}`)),
                  ];
                  for (const r of uniqueResources) {
                    const count = (activeByResource.get(r) ?? 0) + 1;
                    activeByResource.set(r, count);
                    if (count > maxOverlap) maxOverlap = count;
                  }
                  for (let y = 0; y < t.yields; y += 1) {
                    await Promise.resolve();
                  }
                  for (const r of uniqueResources) {
                    activeByResource.set(r, (activeByResource.get(r) ?? 1) - 1);
                  }
                },
              );
            }),
          );

          expect(maxOverlap).toBe(1);
          expect(isAnyLockHeld()).toBe(false);

          // Same-flow re-entrancy MUST reject immediately
          await expect(
            withActorLock("act-1", async () => {
              await withActorLock("act-1", async () => undefined);
            }),
          ).rejects.toThrow(/re-entrancy/i);

          // Same-flow inverted lock order (actor -> card) MUST reject immediately
          await expect(
            withActorLock("act-1", async () => {
              await withCardLock("msg-a", async () => undefined);
            }),
          ).rejects.toThrow(/order violation/i);

          expect(isAnyLockHeld()).toBe(false);
        }),
        { baseRuns: 100, fileHint: FILE_HINT },
      );
    });

    it("enforces single-undo idempotency on resource history entries and detects vanished defense pools in checkUndoDrift", () => {
      const deltaStepArb = fc.record({
        category: fc.constantFrom<"hp" | "itemUses" | "ammo">("hp", "itemUses", "ammo"),
        delta: fc.integer({ min: -25, max: 25 }).filter((d) => d !== 0),
        label: fc.stringMatching(/^[A-Za-z0-9 ]{3,16}$/),
      });

      assertFuzz(
        fc.property(
          fc.integer({ min: 20, max: 100 }),
          fc.array(deltaStepArb, { minLength: 1, maxLength: 8 }),
          fc.integer({ min: 0, max: 7 }),
          (startHp, steps, pickRaw) => {
            const actorUuid = "Actor.pc-fuzz";
            let state = createEmptyHistoryState(actorUuid);
            let curHp = startHp;
            let curUses = 10;
            let curAmmo = 20;

            for (const step of steps) {
              if (step.category === "hp") {
                const before = curHp;
                curHp += step.delta;
                state = recordResourceChange(state, {
                  label: step.label,
                  actorUuid,
                  undoable: true,
                  changes: [{ category: "hp", key: "hp.value", before, after: curHp }],
                });
              } else if (step.category === "itemUses") {
                const before = curUses;
                curUses = Math.max(0, curUses + step.delta);
                if (curUses === before) continue;
                state = recordResourceChange(state, {
                  label: step.label,
                  actorUuid,
                  undoable: true,
                  changes: [{ category: "itemUses", key: "itemUses:wand1", itemId: "wand1", before, after: curUses }],
                });
              } else {
                const before = curAmmo;
                curAmmo = Math.max(0, curAmmo + step.delta);
                if (curAmmo === before) continue;
                state = recordResourceChange(state, {
                  label: step.label,
                  actorUuid,
                  undoable: true,
                  changes: [{ category: "ammo", key: "ammo:arrows", itemId: "arrows", before, after: curAmmo }],
                });
              }
            }

            if (state.undoStack.length === 0) return;
            const targetIdx = pickRaw % state.undoStack.length;
            const targetEntry = state.undoStack[targetIdx]!;
            const currentValues = {
              "hp.value": curHp,
              "itemUses:wand1": curUses,
              "ammo:arrows": curAmmo,
            };

            const firstUndo = planUndoHistoryEntry(state, targetEntry.id, currentValues);
            expect(firstUndo.ok).toBe(true);
            expect(firstUndo.reason).toBeNull();

            // Second undo on the SAME entry MUST be blocked (zero double-undo duplication!)
            const secondUndo = planUndoHistoryEntry(firstUndo.nextState, targetEntry.id, currentValues);
            expect(secondUndo.ok).toBe(false);
            expect(secondUndo.reason).toBe("already-undone");
            expect(secondUndo.patches).toEqual([]);
          },
        ),
        { baseRuns: 200, fileHint: FILE_HINT },
      );

      // Drift & vanished-pool non-resurrection check on checkUndoDrift
      assertFuzz(
        fc.property(
          fc.integer({ min: 10, max: 100 }),
          fc.integer({ min: 1, max: 30 }),
          fc.integer({ min: 10, max: 60 }),
          fc.integer({ min: 0, max: 10 }),
          fc.boolean(),
          (beforeHp, dmg, poolBefore, poolAfter, poolVanished) => {
            const actorUuid = "Actor.pc-drift";
            const afterHp = beforeHp - dmg;
            const beforeSnap: ActorHealthSnapshot = {
              actorUuid,
              hp: beforeHp,
              temp: 0,
              nonlethal: 0,
              defensePools: { stoneskin: poolBefore },
            };
            const afterSnap: ActorHealthSnapshot = {
              actorUuid,
              hp: afterHp,
              temp: 0,
              nonlethal: 0,
              defensePools: { stoneskin: poolAfter },
            };
            const currentSnap: ActorHealthSnapshot = {
              actorUuid,
              hp: afterHp,
              temp: 0,
              nonlethal: 0,
              ...(poolVanished ? {} : { defensePools: { stoneskin: poolAfter } }),
            };
            const rec: AppliedUndoRecord = {
              buttonKey: "btn-1",
              appliedAt: 1000,
              entries: [{ actorUuid, before: beforeSnap, after: afterSnap }],
            };

            const drift = checkUndoDrift(rec, new Map([[actorUuid, currentSnap]]));
            expect(drift.hasDrift).toBe(poolVanished);
            expect(drift.revertPlans).toHaveLength(1);
            expect(drift.revertPlans[0]!.exactTarget.hp).toBe(beforeHp);
            if (poolVanished) {
              // Never resurrect a vanished defense pool!
              expect(drift.revertPlans[0]!.exactTarget.defensePools).toBeUndefined();
            } else if (poolBefore !== poolAfter) {
              expect(drift.revertPlans[0]!.exactTarget.defensePools?.stoneskin).toBe(poolBefore);
            }
          },
        ),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });
  });
});
