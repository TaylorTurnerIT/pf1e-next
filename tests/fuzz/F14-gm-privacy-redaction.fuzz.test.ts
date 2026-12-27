import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import {
  buildAttackChatCardContext,
  resolveAction,
  type ActionAttackInput,
  type AttackNextCardContext,
} from "../../module/combat-next/action-resolver";
import {
  TokenSpatialRegistry,
  type SpatialToken,
} from "../../module/combat-next/aura-manager";
import { createSequenceRng as createCombatSequenceRng } from "../../module/combat-next/damage-pipeline";
import {
  buildDemoralizeChatCardViewModel,
  evaluateAreaDemoralize,
  type AreaDemoralizeResult,
  type DemoralizeChatCardViewModel,
  type DemoralizeTargetInput,
} from "../../module/combat-next/demoralize-and-area-effects";
import {
  buildSpellChatCardViewModel,
  createSequenceRng as createSpellSequenceRng,
  resolveSpellCast,
  sanitizePublicSpellResolution,
  type SpellCastResolution,
  type SpellChatCardViewModel,
  type SpellTargetInput,
} from "../../module/combat-next/spell-resolver";
import {
  getVisibleHoverAurasForToken,
  syncCanvasAuras,
} from "../../module/ux-next/canvas/foundry-aura-bridge.mjs";
import {
  captureGmAttackSnapshotOnCreate,
  clearGmSnapshotCache,
  findPersistedGmSnapshot,
  handlePF1NextChatAction,
  hydrateAttackCardForViewer,
  isGmPrivacyEnforced,
  isWorldGmPrivacyEnabled,
  pruneUnauthorizedChatButtons,
  recordHiddenOpReceipt,
  renderPendingHiddenReconciliationStrip,
  type FoundryRuntimeAdapter,
} from "../../module/ux-next/public-privacy-serializer";
import { SpecificityTier, createRuleCitation } from "../../module/engine/types";
import { assertAsyncFuzz, assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F14-gm-privacy-redaction.fuzz.test.ts";

/* -------------------------------------------------------------------------- */
/*  Shared Canary Generators & Deterministic HTML/JSON Serializers            */
/* -------------------------------------------------------------------------- */

const hex6Arb = fc
  .integer({ min: 0x10_0000, max: 0xff_ffff })
  .map((n) => n.toString(16).toUpperCase());

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Mirrors `public/templates/chat/attack-next-card.hbs` so every context field rendered into
 * Foundry chat HTML is checked alongside raw JSON serialization.
 */
function renderAttackCardHtml(ctx: AttackNextCardContext): string {
  const parts: string[] = [
    `<article class="pf1-next-card" data-target-token-id="${escapeHtml(ctx.targetTokenId ?? "")}" data-target-token-uuid="${escapeHtml(ctx.targetTokenUuid ?? "")}" data-privacy-mode="${ctx.gmPrivacyMode ? "true" : "false"}">`,
    `<h3>${escapeHtml(ctx.actionName)}</h3>`,
    `<p>${escapeHtml(ctx.attackerName ?? "")} -> ${escapeHtml(ctx.targetName ?? "")}</p>`,
  ];
  if (ctx.tacticalBanner) {
    parts.push(`<div class="pf1-next-card__tactical-warn">${escapeHtml(ctx.tacticalBanner.message)}</div>`);
  }
  for (const tag of ctx.tacticalTags ?? []) {
    parts.push(`<span class="pf1-next-card__tag">${escapeHtml(tag)}</span>`);
  }
  for (const row of ctx.attacks) {
    parts.push(
      `<div data-attack-index="${row.index}" data-status="${escapeHtml(row.statusKey)}">`
      + `<span>${escapeHtml(row.label)}</span><span>${escapeHtml(row.statusBadge)}</span>`
      + `<span>${escapeHtml(row.damageHeadline ?? "")}</span>`
      + (row.canApply ? `<button data-action="applyDamageNext" data-value="${row.finalDamage}">${escapeHtml(row.applyButtonLabel ?? "Apply")}</button>` : "")
      + (row.critPreviewText ? `<p>${escapeHtml(row.critPreviewText)}</p>` : "")
      + `</div>`,
    );
  }
  if (ctx.clusteredSummary) {
    parts.push(
      `<section data-clustered="true"><span>${escapeHtml(ctx.clusteredSummary.headline)}</span>`
      + `<span data-value="${ctx.clusteredSummary.finalDamage}">${escapeHtml(ctx.clusteredSummary.applyButtonLabel ?? "")}</span></section>`,
    );
  }
  for (const cond of ctx.conditions) {
    parts.push(
      `<button data-action="applyConditionNext" data-condition-id="${escapeHtml(cond.conditionId)}" data-duration="${escapeHtml(cond.duration ?? "")}">Apply ${escapeHtml(cond.label)} ${escapeHtml(cond.saveLabel ?? "")}</button>`,
    );
  }
  for (const line of ctx.details.attackRollLines) parts.push(`<li>${escapeHtml(line)}</li>`);
  for (const p of ctx.details.damagePartLines) {
    parts.push(`<li>${escapeHtml(p.label)} (${escapeHtml(p.rollSummary)}, ${escapeHtml(p.damageType)}) ${escapeHtml(p.amountText)}</li>`);
  }
  if (ctx.showDefenseDetails) {
    for (const line of ctx.details.defenseMathLines) parts.push(`<li>${escapeHtml(line)}</li>`);
    for (const line of ctx.details.poolUpdateLines) parts.push(`<li>${escapeHtml(line)}</li>`);
  } else {
    for (const line of ctx.details.qualitativeLines) parts.push(`<li>${escapeHtml(line)}</li>`);
  }
  for (const line of ctx.details.shadowedLines) parts.push(`<li>${escapeHtml(line)}</li>`);
  parts.push("</article>");
  return parts.join("");
}

/**
 * Mirrors `public/templates/chat/spell-next-card.hbs` so every field rendered into
 * Foundry spell chat HTML is checked alongside raw JSON serialization.
 */
function renderSpellCardHtml(vm: SpellChatCardViewModel): string {
  const parts: string[] = [
    `<div class="pf1-next-card pf1-next-spell-card" data-spell-id="${escapeHtml(vm.spell.id)}" data-caster-id="${escapeHtml(vm.caster.id)}">`,
    `<h3>${escapeHtml(vm.spell.name)}</h3>`,
    `<span>${escapeHtml(vm.caster.name)} L${vm.spell.level} ${escapeHtml(vm.spell.school ?? "")} ${escapeHtml(vm.spell.metamagicSummary ?? "")} ${escapeHtml(vm.spell.shadowTag ?? "")} ${escapeHtml(vm.spell.damageFormulaLabel ?? "")}</span>`,
  ];
  if (vm.actions.save) {
    parts.push(`<button data-action="pf1-next-save" data-save="${escapeHtml(vm.actions.save.saveType)}"${vm.actions.save.dc !== null ? ` data-dc="${vm.actions.save.dc}"` : ""}>${escapeHtml(vm.actions.save.label)}</button>`);
  }
  if (vm.actions.srCheck) {
    parts.push(`<button data-action="pf1-next-sr">${escapeHtml(vm.actions.srCheck.label)}</button>`);
  }
  if (vm.actions.damage) {
    parts.push(`<button data-action="pf1-next-apply-damage" data-total="${vm.actions.damage.totalRaw}">${escapeHtml(vm.actions.damage.label)}</button>`);
  }
  if (vm.actions.rollNpcSaves) {
    parts.push(`<button data-action="pf1-next-roll-npc-saves">${escapeHtml(vm.actions.rollNpcSaves.label)}</button>`);
  }
  if (vm.actions.applyAll) {
    parts.push(`<button data-action="pf1-next-apply-all-damage" data-total="${vm.actions.applyAll.totalDamage}">${escapeHtml(vm.actions.applyAll.label)}</button>`);
  }
  if (vm.actions.concentration) {
    parts.push(`<button data-action="pf1-next-concentration" data-dc="${vm.actions.concentration.dc}">${escapeHtml(vm.actions.concentration.label)}</button>`);
  }
  for (const t of vm.targets) {
    parts.push(
      `<li data-target-id="${escapeHtml(t.targetId)}" data-target-uuid="${escapeHtml(t.targetUuid ?? "")}">`
      + `<span>${escapeHtml(t.targetName)}</span><span>${escapeHtml(t.summaryText)}</span>`
      + (t.canApplyDamage ? `<button data-damage="${t.finalHpDamage}">${escapeHtml(t.applyDamageLabel)}</button>` : "")
      + (t.saveContextJson ? `<span data-save-context="${escapeHtml(t.saveContextJson)}"></span>` : "")
      + `</li>`,
    );
  }
  for (const row of vm.detailRows) {
    parts.push(`<div><strong>${escapeHtml(row.targetName)}</strong>${row.lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</div>`);
  }
  parts.push("</div>");
  return parts.join("");
}

function renderDemoralizeCardHtml(vm: DemoralizeChatCardViewModel): string {
  const parts: string[] = [
    `<article class="pf1-next-demoralize-card" data-viewer="${escapeHtml(vm.viewer)}" data-mode="${escapeHtml(vm.mode)}">`,
    `<h3>${escapeHtml(vm.label)}</h3>`,
    `<span data-applied="${vm.appliedCount}" data-resisted="${vm.resistedCount}">Check ${vm.baseCheckTotal} (${vm.radiusFt} ft)</span>`,
  ];
  for (const row of vm.rows) {
    parts.push(
      `<li data-target-id="${escapeHtml(row.targetTokenId)}" data-status="${escapeHtml(row.status)}">`
      + `<span>${escapeHtml(row.targetName)}</span><span>${escapeHtml(row.badgeText)}</span>`
      + (row.gmDetail ? `<span class="gm-detail">${escapeHtml(row.gmDetail)}</span>` : "")
      + `</li>`,
    );
  }
  parts.push("</article>");
  return parts.join("");
}

function assertNoCanaryLeaks(serializedPayload: string, canaries: readonly string[], context: string): void {
  const lowerPayload = serializedPayload.toLowerCase();
  for (const canary of canaries) {
    if (!canary) continue;
    expect(
      lowerPayload.includes(canary.toLowerCase()),
      `${context} leaked canary "${canary}" in payload:\n${serializedPayload.slice(0, 1200)}`,
    ).toBe(false);
  }
}

function makeMockCanvasToken(
  id: string,
  name: string,
  opts: {
    gridX?: number;
    gridY?: number;
    disposition?: number | string;
    hidden?: boolean;
    items?: unknown[];
    stage4Auras?: unknown[];
    emittedAuras?: unknown[];
    staleProjection?: Record<string, unknown> | null;
  } = {},
) {
  const docFlags: Record<string, Record<string, unknown>> = {};
  if (opts.staleProjection) {
    docFlags["pf1-next"] = { tokenSpatialProjection: structuredClone(opts.staleProjection) };
  }
  const updateCalls: Record<string, unknown>[] = [];
  const doc: Record<string, unknown> = {
    id,
    uuid: `Scene.sc-fuzz.Token.${id}`,
    name,
    x: (opts.gridX ?? 0) * 100,
    y: (opts.gridY ?? 0) * 100,
    width: 1,
    height: 1,
    elevation: 0,
    level: null,
    disposition: opts.disposition ?? 1,
    hidden: Boolean(opts.hidden),
    rotation: 0,
    flags: docFlags,
    update: vi.fn(async (patch: Record<string, unknown>) => {
      updateCalls.push(structuredClone(patch));
      docFlags["pf1-next"] ??= {};
      if ("flags.pf1-next.tokenSpatialProjection" in patch) {
        docFlags["pf1-next"].tokenSpatialProjection = patch["flags.pf1-next.tokenSpatialProjection"];
      }
      if ("flags.pf1-next.-=tokenSpatialProjection" in patch) {
        delete docFlags["pf1-next"].tokenSpatialProjection;
      }
      return doc;
    }),
  };

  const actor: Record<string, unknown> = {
    id: `act-${id}`,
    uuid: `Actor.act-${id}`,
    name,
    hasPlayerOwner: opts.disposition === 1,
    statuses: new Set<string>(),
    system: {
      abilities: { cha: { mod: 4 }, wis: { mod: 2 } },
      attributes: { hp: { value: 45, max: 45 }, hd: { total: 8 } },
      details: { level: { value: 8 } },
      traits: { size: "med" },
    },
    items: opts.items ?? [],
    flags: opts.emittedAuras ? { "pf1-next": { emittedAuras: opts.emittedAuras } } : {},
    pf1eNext: {
      stage4: {
        derived: {
          defenses: { conditionImmunities: [] },
          auras: opts.stage4Auras ?? [],
        },
      },
    },
    update: vi.fn(async () => actor),
  };

  doc.actor = actor;
  return {
    id,
    name,
    center: { x: (opts.gridX ?? 0) * 100 + 50, y: (opts.gridY ?? 0) * 100 + 50 },
    document: doc,
    actor,
    updateCalls,
  };
}

function createMemoryClientSettings() {
  const store = new Map<string, unknown>([
    ["pf1-next.showNpcDcAndAc", "gm-only"],
    ["pf1-next.gmAttackSnapshots", {}],
  ]);
  return {
    store,
    settings: {
      settings: { has: (fullKey: string) => store.has(fullKey) },
      get: (scope: string, key: string) => store.get(`${scope}.${key}`),
      set: async (scope: string, key: string, value: unknown) => {
        store.set(`${scope}.${key}`, structuredClone(value));
      },
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  F11 — Adversarial GM Privacy & Player Redaction Property-Based Fuzzing    */
/* -------------------------------------------------------------------------- */

describe("F11 — Adversarial GM Privacy & Player Redaction Property-Based Fuzzing", () => {
  describe("F11.1 — Spatial Canvas Aura Projections & Hover Rings (foundry-aura-bridge.mjs)", () => {
    it("redacts all hidden/SECRET emitter canaries & emitter counts in public tokenSpatialProjection, omits/clears hidden projections, hides hover rings from non-GMs, preserves GM fidelity, and is idempotent", async () => {
      const hiddenEmitterArb = fc.record({
        hexId: hex6Arb,
        hexName: hex6Arb,
        hexSlug: hex6Arb,
        hexNote: hex6Arb,
        hexAlign: hex6Arb,
        saveDc: fc.integer({ min: 701, max: 997 }),
        stealthKind: fc.constantFrom<"hidden-hostile" | "secret-num" | "secret-str" | "hidden-secret">(
          "hidden-hostile",
          "secret-num",
          "secret-str",
          "hidden-secret",
        ),
        includeRuleId: fc.boolean(),
        forceShowToPlayersFlag: fc.boolean(),
        auraFlavor: fc.constantFrom<"custom-stage4" | "emitted-flag" | "cowardice" | "fear-aura" | "magic-circle">(
          "custom-stage4",
          "emitted-flag",
          "cowardice",
          "fear-aura",
          "magic-circle",
        ),
      });

      const sceneArb = fc.record({
        hiddenEmitters: fc.array(hiddenEmitterArb, { minLength: 1, maxLength: 4 }),
        hasHiddenRegion: fc.boolean(),
        regionHex: hex6Arb,
        regionNoteHex: hex6Arb,
        visiblePcHex: hex6Arb,
      });

      await assertAsyncFuzz(
        fc.asyncProperty(sceneArb, async (s) => {
          const pcId = "tok-pc-alpha";
          const pc = makeMockCanvasToken(pcId, "Valeros", {
            gridX: 0,
            gridY: 0,
            disposition: 1,
          });
          // Also include a token that starts VISIBLE, receives a projection, and later transitions to hidden/SECRET
          const transitioningId = "tok-transition-beta";
          const transitioningTok = makeMockCanvasToken(transitioningId, "AllyTurnedHidden", {
            gridX: 0,
            gridY: 1,
            disposition: 1,
            items: [{ type: "feat", name: "Aura of Courage", system: {} }],
          });

          const canaries: string[] = [];
          const hiddenTokens = s.hiddenEmitters.map((em, idx) => {
            const tokId = `tok-hid-${idx}-${em.hexId}`;
            const tokName = `PF1CANARY_HIDNAME_${em.hexName}`;
            const emitterSlug = `pf1canary-slug-${em.hexSlug.toLowerCase()}`;
            const gmNote = `PF1CANARY_GMNOTE_${em.hexNote}`;
            const alignCanary = `pf1canary_align_${em.hexAlign.toLowerCase()}`;
            const dcCanary = String(em.saveDc);

            canaries.push(tokId, tokName, emitterSlug, gmNote, alignCanary);

            const disposition: number | string =
              em.stealthKind === "secret-num" || em.stealthKind === "hidden-secret"
                ? -2
                : em.stealthKind === "secret-str"
                  ? "secret"
                  : -1;
            const hidden = em.stealthKind === "hidden-hostile" || em.stealthKind === "hidden-secret";

            const customInlineRule: Record<string, unknown> = {
              ...(em.includeRuleId ? { id: `rule:${emitterSlug}:${tokId}` } : {}),
              key: "FlatModifier",
              label: `${tokName} (${gmNote})`,
              slug: emitterSlug,
              sourceTag: `source:${emitterSlug}`,
              selector: "all-saves",
              value: -2,
              bonusType: "untyped",
              gmNote,
              text: gmNote,
              description: `Secret DC ${dcCanary} ${alignCanary}`,
              predicate: [`source:alignment:${alignCanary}`],
              citation: createRuleCitation(`Book ${gmNote}`, { page: em.saveDc }),
            };
            const customRollOption: Record<string, unknown> = {
              ...(em.includeRuleId ? { id: `opt:${emitterSlug}:${tokId}` } : {}),
              key: "RollOption",
              label: `Inside ${tokName}`,
              slug: emitterSlug,
              sourceTag: `source:${emitterSlug}`,
              domain: "aura",
              option: `self:aura:${emitterSlug}:${alignCanary}`,
              toggleable: false,
              defaultValue: true,
              placement: "hidden",
              note: gmNote,
            };

            const customAuraRule = {
              key: "Aura",
              id: `aura:${emitterSlug}:${tokId}`,
              label: `${tokName} Aura`,
              sourceTag: `source:${emitterSlug}`,
              specificityTier: SpecificityTier.CLASS_FEATURE,
              slug: emitterSlug,
              radiusFt: 30,
              shape: "emanation",
              affects: "enemies",
              requiresLineOfEffect: false,
              suppressesMagic: false,
              powerType: "Su",
              visual: { showToPlayers: em.forceShowToPlayersFlag },
              effects: [
                {
                  save: { type: "will", dc: dcCanary },
                  inlineRules: [customInlineRule, customRollOption],
                },
              ],
            };

            const items: unknown[] = [];
            const stage4Auras: unknown[] = [];
            const emittedAuras: unknown[] = [];

            if (em.auraFlavor === "custom-stage4") {
              stage4Auras.push(customAuraRule);
              canaries.push(dcCanary);
            } else if (em.auraFlavor === "emitted-flag") {
              emittedAuras.push({
                id: `aura:flag:${emitterSlug}:${tokId}`,
                rule: customAuraRule,
                powerType: "Su",
                showToPlayers: em.forceShowToPlayersFlag,
              });
              canaries.push(dcCanary);
            } else if (em.auraFlavor === "cowardice") {
              items.push({ type: "feat", name: "Aura of Cowardice", system: {} });
              canaries.push("cowardice", "antipaladin");
            } else if (em.auraFlavor === "fear-aura") {
              items.push({
                type: "feat",
                name: "Fear Aura",
                system: {},
                flags: { "pf1-next": { auraActive: true, saveDc: em.saveDc } },
              });
              canaries.push("fear-aura", dcCanary);
            } else {
              items.push({ type: "buff", name: "Magic Circle against Evil", system: { active: true } });
              stage4Auras.push(customAuraRule);
              canaries.push(dcCanary);
            }

            return {
              token: makeMockCanvasToken(tokId, tokName, {
                gridX: 1,
                gridY: 0,
                disposition,
                hidden,
                items,
                stage4Auras,
                emittedAuras,
                staleProjection: {
                  sceneId: "sc-fuzz",
                  tokenId: tokId,
                  activeAuraIds: [`stale:${emitterSlug}`],
                  activeRules: [{ label: tokName }],
                },
              }),
              tokId,
              tokName,
              emitterSlug,
            };
          });

          const sceneRegions: unknown[] = [];
          if (s.hasHiddenRegion) {
            const regSlug = `pf1canary-reg-${s.regionHex.toLowerCase()}`;
            const regNote = `PF1CANARY_REGNOTE_${s.regionNoteHex}`;
            canaries.push(regSlug, regNote, `reg-hid-${s.regionHex}`);
            sceneRegions.push({
              id: `reg-hid-${s.regionHex}`,
              name: `Hidden Zone ${regNote}`,
              visibility: 0,
              shapes: [{ type: "circle", x: 50, y: 50, radius: 600 }],
              flags: {
                "pf1-next": {
                  placedAura: {
                    active: true,
                    slug: regSlug,
                    label: `Secret Zone ${regNote}`,
                    originPx: { x: 50, y: 50 },
                    radiusFt: 30,
                    disposition: "secret",
                    affects: "all",
                    hidden: true,
                    inlineRules: [
                      {
                        key: "FlatModifier",
                        label: `Zone ${regNote}`,
                        slug: regSlug,
                        sourceTag: `placed:${regSlug}`,
                        selector: "attack",
                        value: -1,
                        bonusType: "untyped",
                        gmNote: regNote,
                      },
                    ],
                  },
                },
              },
            });
          }

          const registry = new TokenSpatialRegistry();
          const gmRuntime = {
            sceneId: "sc-fuzz",
            registry,
            game: { user: { isGM: true, isActiveGM: true } },
            canvas: {
              tokens: { placeables: [pc, transitioningTok, ...hiddenTokens.map((h) => h.token)] },
              scene: { id: "sc-fuzz", grid: { size: 100, distance: 5 }, regions: sceneRegions },
            },
          };

          // 1. Sync auras as GM
          const sync1 = await syncCanvasAuras(gmRuntime);
          expect(sync1.synced).toBe(true);
          expect(
            (transitioningTok.document.flags as Record<string, Record<string, unknown>>)["pf1-next"]?.tokenSpatialProjection,
          ).toBeDefined();

          // Invariant 2: Hidden / SECRET tokens NEVER keep a public projection (stale projection MUST be cleared!)
          for (const h of hiddenTokens) {
            expect(registry.getPublicProjection({ sceneId: "sc-fuzz", tokenId: h.tokId })).toBeNull();
            expect(
              (h.token.document.flags as Record<string, Record<string, unknown>>)["pf1-next"]?.tokenSpatialProjection,
            ).toBeUndefined();
            expect(
              h.token.updateCalls.some((p) => "flags.pf1-next.-=tokenSpatialProjection" in p),
            ).toBe(true);

            // Invariant 2: Hidden / SECRET tokens NEVER emit hover rings to non-GM players!
            const playerRings = getVisibleHoverAurasForToken(h.token, { game: { user: { isGM: false } } });
            expect(playerRings).toEqual([]);

            // Invariant 3: GM viewer retains hover rings for hidden emitters!
            const gmRings = getVisibleHoverAurasForToken(h.token, { game: { user: { isGM: true } } });
            expect(gmRings.length).toBeGreaterThanOrEqual(1);
          }

          // Invariant 1: Visible PC's public tokenSpatialProjection leaks ZERO canaries and ZERO exact hidden emitter counts!
          const pcProj = (pc.document.flags as Record<string, Record<string, unknown>>)["pf1-next"]
            ?.tokenSpatialProjection as Record<string, unknown> | undefined;
          expect(pcProj).toBeDefined();
          const projJson = JSON.stringify(pcProj);
          assertNoCanaryLeaks(projJson, canaries, "tokenSpatialProjection");

          const activeAuraIds = (pcProj?.activeAuraIds ?? []) as string[];
          const hiddenIdCount = activeAuraIds.filter((id) => id === "aura:hidden").length;
          expect(hiddenIdCount).toBeLessThanOrEqual(1);

          // Invariant 3: GM-private TokenSpatialRegistry retains exact unredacted emitter IDs & counts
          const gmPcState = registry.getTokenState({ sceneId: "sc-fuzz", tokenId: pcId });
          expect(gmPcState).not.toBeNull();
          expect(gmPcState!.activeAuras.length).toBeGreaterThanOrEqual(1);
          const gmEmitterIds = new Set(gmPcState!.activeAuras.map((a) => a.emitterTokenId));
          expect(gmEmitterIds.size).toBeGreaterThanOrEqual(1);

          // Invariant 4: Re-running syncCanvasAuras is strictly idempotent (zero diffs, identical projection)
          const sync2 = await syncCanvasAuras(gmRuntime);
          expect(sync2.updatedTokens).toBe(0);
          const pcProj2 = (pc.document.flags as Record<string, Record<string, unknown>>)["pf1-next"]
            ?.tokenSpatialProjection;
          expect(JSON.stringify(pcProj2)).toBe(projJson);

          // Invariant 2 (live transition): Visible token becomes hidden/SECRET -> stale projection MUST be cleared & hover rings removed!
          const transitionKind = s.hiddenEmitters[0]!.stealthKind;
          if (transitionKind === "secret-num") {
            transitioningTok.document.disposition = -2;
          } else if (transitionKind === "secret-str") {
            transitioningTok.document.disposition = "secret";
          } else {
            transitioningTok.document.hidden = true;
          }
          const sync3 = await syncCanvasAuras(gmRuntime);
          expect(sync3.synced).toBe(true);
          expect(registry.getPublicProjection({ sceneId: "sc-fuzz", tokenId: transitioningId })).toBeNull();
          expect(
            (transitioningTok.document.flags as Record<string, Record<string, unknown>>)["pf1-next"]
              ?.tokenSpatialProjection,
          ).toBeUndefined();
          expect(getVisibleHoverAurasForToken(transitioningTok, { game: { user: { isGM: false } } })).toEqual([]);
        }),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });
  });

  describe("F11.2 — Demoralize & Area Demoralize Cards (demoralize-and-area-effects.ts)", () => {
    it("omits hidden/SECRET targets, leaks zero HD/Wis/DC/margin canaries or hidden-target counts, preserves GM fidelity, and is idempotent", () => {
      const targetArb = fc.record({
        hexId: hex6Arb,
        hexName: hex6Arb,
        hd: fc.integer({ min: 41, max: 67 }),
        wisMod: fc.integer({ min: 17, max: 29 }),
        extraDcBonus: fc.integer({ min: 0, max: 9 }),
        size: fc.constantFrom("sm", "med", "lg"),
        isImmuneFear: fc.boolean(),
        isMindless: fc.boolean(),
        isBlinded: fc.boolean(),
        isDeafened: fc.boolean(),
        stealthKind: fc.constantFrom<"hidden" | "secret-str" | "secret-num">("hidden", "secret-str", "secret-num"),
      });

      const scenarioArb = fc.record({
        checkTotal: fc.integer({ min: 10, max: 35 }),
        mode: fc.constantFrom<"dazzling-display" | "dreadful-carnage" | "area-demoralize">(
          "dazzling-display",
          "dreadful-carnage",
          "area-demoralize",
        ),
        visibleEnemies: fc.array(targetArb, { minLength: 0, maxLength: 3 }),
        hiddenEnemies: fc.array(targetArb, { minLength: 1, maxLength: 4 }),
      });

      assertFuzz(
        fc.property(scenarioArb, (s) => {
          const actorToken: SpatialToken = {
            id: "tok-pc-intimidator",
            name: "Valeros",
            x: 5,
            y: 5,
            disposition: "friendly",
          };

          const buildTarget = (t: typeof s.visibleEnemies[number], prefix: string, isHidden: boolean): DemoralizeTargetInput => {
            const immunities: string[] = [];
            if (t.isImmuneFear) immunities.push("fear");
            if (t.isMindless) immunities.push("mind-affecting");
            const disposition = isHidden && (t.stealthKind === "secret-str" || t.stealthKind === "secret-num")
              ? "secret"
              : "hostile";
            return {
              token: {
                id: `${prefix}-${t.hexId}`,
                name: `${prefix.toUpperCase()}_NAME_${t.hexName}`,
                x: 6,
                y: 5,
                disposition,
                hidden: isHidden && t.stealthKind === "hidden",
                isBlinded: t.isBlinded,
                isDeafened: t.isDeafened,
                baseImmunities: immunities,
              },
              hitDice: t.hd,
              wisMod: t.wisMod,
              extraDcBonus: t.extraDcBonus,
              size: t.size,
            };
          };

          const visibleInputs = s.visibleEnemies.map((t, i) => buildTarget(t, `vis${i}`, false));
          const hiddenInputs = s.hiddenEnemies.map((t, i) => buildTarget(t, `hid${i}`, true));

          const resVisibleOnly = evaluateAreaDemoralize(
            { token: actorToken, size: "med", checkTotal: s.checkTotal, mode: s.mode },
            visibleInputs,
            { radiusFt: 30 },
          );
          const resWithHiddenRaw = evaluateAreaDemoralize(
            { token: actorToken, size: "med", checkTotal: s.checkTotal, mode: s.mode },
            [...visibleInputs, ...hiddenInputs],
            { radiusFt: 30 },
          );

          // Also inject Foundry numeric `-2` disposition on secret-num outcomes to verify runtime defense-in-depth
          const resWithHidden: AreaDemoralizeResult = {
            ...resWithHiddenRaw,
            targets: resWithHiddenRaw.targets.map((out) => {
              const hidMatch = /^hid(\d+)-/.exec(out.targetTokenId);
              const matchingSpec = hidMatch ? s.hiddenEnemies[Number(hidMatch[1])] : undefined;
              if (matchingSpec?.stealthKind === "secret-num") {
                return { ...out, hidden: false, disposition: -2 as unknown as SpatialToken["disposition"] };
              }
              return out;
            }),
          };

          const playerVmVisibleOnly = buildDemoralizeChatCardViewModel(resVisibleOnly, { viewer: "player" });
          const playerVmWithHidden = buildDemoralizeChatCardViewModel(resWithHidden, { viewer: "player" });
          const gmVmWithHidden = buildDemoralizeChatCardViewModel(resWithHidden, { viewer: "gm" });

          const playerJson = JSON.stringify(playerVmWithHidden);
          const playerHtml = renderDemoralizeCardHtml(playerVmWithHidden);
          const combinedPlayer = `${playerJson}\n${playerHtml}`;

          // Invariant 1: Zero hidden names, IDs, or any enemy DC/HD canaries in player JSON or HTML
          const canaries: string[] = [];
          for (const out of resWithHidden.targets) {
            canaries.push(`DC ${out.dc}`);
            if (out.hidden || out.disposition === "secret" || (out.disposition as unknown) === -2) {
              canaries.push(out.targetTokenId, out.targetName);
            }
          }
          assertNoCanaryLeaks(combinedPlayer, canaries, "Demoralize player card");

          // Invariant 1 & 2: Exact differential hidden-count indistinguishability & row omission!
          expect(playerVmWithHidden).toEqual(playerVmVisibleOnly);
          expect(playerVmWithHidden.gmApplyActions).toEqual([]);
          expect(playerVmWithHidden.rows.every((r) => r.gmDetail === null)).toBe(true);

          // Invariant 3: GM card preserves ALL targets (visible + hidden), exact DCs, margins, and apply actions
          expect(gmVmWithHidden.rows).toHaveLength(resWithHidden.targets.length);
          for (const out of resWithHidden.targets) {
            const gmRow = gmVmWithHidden.rows.find((r) => r.targetTokenId === out.targetTokenId);
            expect(gmRow).toBeDefined();
            expect(gmRow!.targetName).toBe(out.targetName);
            expect(gmRow!.gmDetail).toContain(`DC ${out.dc}`);
          }
          expect(gmVmWithHidden.gmApplyActions).toHaveLength(resWithHidden.affectedTargets.length);

          // Invariant 4: Idempotent redaction (re-running on already-player-filtered result gives identical output)
          const filteredResult: AreaDemoralizeResult = {
            ...resWithHidden,
            targets: resWithHidden.targets.filter(
              (t) => !t.hidden && t.disposition !== "secret" && (t.disposition as unknown) !== -2,
            ),
            affectedTargets: resWithHidden.affectedTargets.filter(
              (t) => !t.hidden && t.disposition !== "secret" && (t.disposition as unknown) !== -2,
            ),
            resistedTargets: resWithHidden.resistedTargets.filter(
              (t) => !t.hidden && t.disposition !== "secret" && (t.disposition as unknown) !== -2,
            ),
            skippedTargets: resWithHidden.skippedTargets.filter(
              (t) => !t.hidden && t.disposition !== "secret" && (t.disposition as unknown) !== -2,
            ),
          };
          expect(buildDemoralizeChatCardViewModel(filteredResult, { viewer: "player" })).toEqual(playerVmWithHidden);
        }),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });
  });

  describe("F11.3 — Spell Cast Chat Cards & Public Sanitizer (spell-resolver.ts)", () => {
    it("redacts all hidden/SECRET targets, NPC caster/target secrets, DCs, concentration DCs, saves, SR, DR/ER, and hidden counts, preserves GM fidelity, and is strictly idempotent", () => {
      const spellScenarioArb = fc.record({
        casterIsNpc: fc.boolean(),
        casterHex: hex6Arb,
        casterPublicName: fc.constantFrom("Hooded Figure", "Unknown Caster", "", "   "),
        gmPrivacyMode: fc.boolean(),
        spellDc: fc.integer({ min: 63, max: 89 }),
        concDamageTaken: fc.integer({ min: 45, max: 75 }),
        hasDamage: fc.boolean(),
        damageFormulaHex: hex6Arb,
        srApplies: fc.boolean(),
        npcLowersSr: fc.boolean(),
        includeConcentration: fc.boolean(),
        visNpcHex: hex6Arb,
        visNpcDrHex: hex6Arb,
        visNpcImmHex: hex6Arb,
        visNpcSr: fc.integer({ min: 53, max: 87 }),
        visNpcSave: fc.integer({ min: 31, max: 49 }),
        hiddenCount: fc.integer({ min: 1, max: 4 }),
        hiddenHexes: fc.array(hex6Arb, { minLength: 4, maxLength: 4 }),
        hiddenStealth: fc.constantFrom<"hidden" | "secret-str" | "secret-num">("hidden", "secret-str", "secret-num"),
        roll1: fc.integer({ min: 2, max: 19 }),
        roll2: fc.integer({ min: 2, max: 19 }),
      });

      assertFuzz(
        fc.property(spellScenarioArb, (s) => {
          const casterTrueId = `actor-caster-${s.casterHex}`;
          const casterTrueName = `PF1CANARY_CASTER_${s.casterHex}`;
          const visNpcTrueName = `PF1CANARY_VISNPC_${s.visNpcHex}`;
          const visNpcDrLabel = `PF1CANARY_DR_${s.visNpcDrHex}`;
          const visNpcImm = `pf1canary_imm_${s.visNpcImmHex.toLowerCase()}`;
          const formulaSecret = `10d6 fire [PF1CANARY_FORM_${s.damageFormulaHex}]`;

          const visibleTargets: SpellTargetInput[] = [
            {
              id: "tok-vis-pc",
              targetUuid: "Scene.sc1.Token.tok-vis-pc",
              name: "Valeros",
              disposition: "friendly",
              isNpc: false,
              saves: { fort: 6, ref: 5, will: 4 },
              sr: 0,
            },
            {
              id: "tok-vis-npc",
              targetUuid: "Scene.sc1.Token.tok-vis-npc",
              name: visNpcTrueName,
              publicName: "Cloaked Adversary",
              disposition: "hostile",
              isNpc: true,
              sr: s.visNpcSr,
              lowersSr: s.npcLowersSr,
              saves: { fort: s.visNpcSave, ref: s.visNpcSave, will: s.visNpcSave },
              defenses: {
                dr: [{ value: 25, bypassLogic: "or", bypassTraits: ["coldIron"], sourceLabel: visNpcDrLabel }],
                energyResistance: [{ energyType: "fire", value: 35, sourceLabel: `ER_${visNpcDrLabel}` }],
                energyImmunity: [visNpcImm],
                saveFeatures: { evasion: true },
              },
            },
          ];

          const hiddenTargets: SpellTargetInput[] = [];
          const hiddenCanaries: string[] = [];
          for (let i = 0; i < s.hiddenCount; i += 1) {
            const hex = s.hiddenHexes[i]!;
            const hidId = `tok-hid-sp-${i}-${hex}`;
            const hidUuid = `Scene.sc1.Token.${hidId}`;
            const hidName = `PF1CANARY_HIDSP_${i}_${hex}`;
            hiddenCanaries.push(hidId, hidUuid, hidName);
            hiddenTargets.push({
              id: hidId,
              targetUuid: hidUuid,
              name: hidName,
              publicName: `PF1CANARY_HIDPUB_${i}_${hex}`,
              disposition: s.hiddenStealth === "secret-num" ? -2 : s.hiddenStealth === "secret-str" ? "secret" : "hostile",
              hidden: s.hiddenStealth === "hidden",
              isNpc: true,
              sr: s.visNpcSr,
              saves: { fort: s.visNpcSave, ref: s.visNpcSave, will: s.visNpcSave },
              defenses: {
                dr: [{ value: 25, bypassLogic: "none", bypassTraits: [], sourceLabel: `DR_${hidName}` }],
              },
            });
          }

          const buildRes = (targets: readonly SpellTargetInput[]): SpellCastResolution =>
            resolveSpellCast({
              spellName: "Arcane Burst",
              spellLevel: 4,
              school: "evocation",
              caster: {
                id: casterTrueId,
                name: casterTrueName,
                ...(s.casterPublicName ? { publicName: s.casterPublicName } : {}),
                casterLevel: 12,
                spellPenetrationBonus: 2,
                isNpc: s.casterIsNpc,
              },
              sr: s.srApplies,
              save: { type: "ref", dc: s.spellDc, effect: "half" },
              ...(s.hasDamage ? { damageParts: [{ amount: 28, damageType: "fire" }] } : {}),
              damageFormulaLabel: formulaSecret,
              targets,
              rng: createSpellSequenceRng([
                s.roll1, s.roll2, s.roll1, s.roll2, s.roll1, s.roll2,
                s.roll1, s.roll2, s.roll1, s.roll2, s.roll1, s.roll2,
              ]),
            });

          const resVisibleOnly = buildRes(visibleTargets);
          const resWithHidden = buildRes([...visibleTargets, ...hiddenTargets]);

          const vmOpts = {
            viewer: "player" as const,
            gmPrivacyMode: s.gmPrivacyMode,
            ...(s.includeConcentration
              ? {
                  concentration: {
                    spellLevel: 4,
                    situation: "injury" as const,
                    damageTaken: s.concDamageTaken,
                  },
                }
              : {}),
          };

          const playerVmVisOnly = buildSpellChatCardViewModel(resVisibleOnly, vmOpts);
          const playerVmWithHidden = buildSpellChatCardViewModel(resWithHidden, vmOpts);
          const gmVm = buildSpellChatCardViewModel(resWithHidden, {
            ...vmOpts,
            viewer: "gm",
          });

          const playerJson = JSON.stringify(playerVmWithHidden);
          const playerHtml = renderSpellCardHtml(playerVmWithHidden);
          const combinedPlayer = `${playerJson}\n${playerHtml}`;

          // Invariant 2: Hidden / SECRET targets NEVER appear in player targets, detailRows, or sanitized outcomes
          assertNoCanaryLeaks(combinedPlayer, hiddenCanaries, "Spell player card (hidden targets)");
          expect(playerVmWithHidden).toEqual(playerVmVisOnly);

          // NPC true names & NPC caster identity MUST be masked for players regardless of gmPrivacyMode!
          assertNoCanaryLeaks(combinedPlayer, [visNpcTrueName], "Spell player card (NPC publicName)");
          if (s.casterIsNpc) {
            assertNoCanaryLeaks(combinedPlayer, [casterTrueId, casterTrueName], "Spell player card (NPC caster identity)");
          }

          // Invariant 1: Under gmPrivacyMode: true, ZERO enemy SR, saves, DR/ER/Evasion, lowered SR, NPC DC, NPC formula secret, or NPC concentration DC leak!
          if (s.gmPrivacyMode) {
            const privacyCanaries = [
              visNpcDrLabel,
              visNpcImm,
              `SR ${s.visNpcSr}`,
              `+${s.visNpcSave}`,
              "Evasion",
              "Lowered voluntarily",
            ];
            if (s.casterIsNpc) {
              privacyCanaries.push(`DC ${s.spellDc}`, formulaSecret);
              if (s.includeConcentration) {
                expect(playerVmWithHidden.actions.concentration).toBeNull();
              }
            }
            assertNoCanaryLeaks(combinedPlayer, privacyCanaries, "Spell player card (GM privacy mode)");
          }

          // Invariant 3: GM card preserves exact target identity (including hidden), exact DC, and authoritative GM actions
          expect(gmVm.targets).toHaveLength(visibleTargets.length + hiddenTargets.length);
          expect(gmVm.caster.name).toBe(casterTrueName);
          expect(gmVm.actions.save?.dc).toBe(s.spellDc);
          for (const hid of hiddenTargets) {
            expect(gmVm.targets.some((t) => t.targetId === hid.id && t.targetName === hid.name)).toBe(true);
          }

          // Invariant 4: Idempotent redaction on sanitizePublicSpellResolution & buildSpellChatCardViewModel
          const san1 = sanitizePublicSpellResolution(resWithHidden);
          const san2 = sanitizePublicSpellResolution(san1);
          expect(san2).toEqual(san1);
          assertNoCanaryLeaks(JSON.stringify(san1), hiddenCanaries, "sanitizePublicSpellResolution (hidden targets)");
          assertNoCanaryLeaks(JSON.stringify(san1), [visNpcTrueName], "sanitizePublicSpellResolution (NPC publicName)");
          if (s.casterIsNpc) {
            assertNoCanaryLeaks(JSON.stringify(san1), [casterTrueId, casterTrueName], "sanitizePublicSpellResolution (NPC caster)");
          }

          const vmAfterSanitize = buildSpellChatCardViewModel(san1, vmOpts);
          expect(vmAfterSanitize).toEqual(playerVmWithHidden);
        }),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });
  });

  describe("F11.4 — Attack & Damage Chat Cards (action-resolver.ts)", () => {
    it("strips exact enemy AC/Touch/FF/CMD, margins, DR/ER/Hardness/pool/fortification/concealment/condition/splash DCs & target defense tags from player JSON/HTML while preserving GM fidelity and idempotency", () => {
      const atkArb = fc.record({
        targetNameHex: hex6Arb,
        drHex: hex6Arb,
        poolHex: hex6Arb,
        gmNoteHex: hex6Arb,
        alignHex: hex6Arb,
        ac: fc.integer({ min: 43, max: 59 }),
        touchAc: fc.integer({ min: 31, max: 39 }),
        ffAc: fc.integer({ min: 37, max: 42 }),
        cmd: fc.integer({ min: 61, max: 79 }),
        drValue: fc.integer({ min: 23, max: 39 }),
        erValue: fc.integer({ min: 29, max: 47 }),
        poolRemaining: fc.integer({ min: 137, max: 299 }),
        condSaveDc: fc.integer({ min: 73, max: 95 }),
        splashSaveDc: fc.integer({ min: 67, max: 89 }),
        fortificationPercent: fc.constantFrom(25, 50, 75),
        concealmentPercent: fc.constantFrom(20, 50),
        mirrorImages: fc.integer({ min: 0, max: 4 }),
        clusteredShots: fc.boolean(),
        isSplash: fc.boolean(),
        d20Roll: fc.integer({ min: 15, max: 20 }),
        dmgRoll: fc.integer({ min: 3, max: 8 }),
      });

      assertFuzz(
        fc.property(atkArb, (s) => {
          const targetTrueName = `PF1CANARY_TGT_${s.targetNameHex}`;
          const drLabel = `PF1CANARY_DR_${s.drHex}`;
          const poolLabel = `PF1CANARY_POOL_${s.poolHex}`;
          const gmNote = `PF1CANARY_GMNOTE_${s.gmNoteHex}`;
          const alignCanary = `PF1CANARY_ALIGN_${s.alignHex}`;

          const input: ActionAttackInput = {
            actionName: s.isSplash ? "Alchemist Bomb" : "Composite Longbow",
            attackerName: "Valeros",
            attackKind: s.clusteredShots || s.isSplash ? "ranged" : "melee",
            baseAttackBonus: 55,
            bab: 15,
            fullAttack: !s.isSplash,
            isBow: s.clusteredShots,
            isSplash: s.isSplash,
            ...(s.isSplash
              ? {
                  splashSpec: {
                    splashDamage: 7,
                    splashDamageType: "fire",
                    radiusFt: 5,
                    saveDc: s.splashSaveDc,
                  },
                }
              : {}),
            toggles: s.clusteredShots ? { clusteredShots: true } : {},
            damageInstances: [
              { label: "Weapon", formula: "1d8", flatBonus: 12, damageType: "piercing", category: "weapon-base" },
              { label: "Flaming", formula: "1d6", flatBonus: 0, damageType: "fire", category: "elemental" },
            ],
            onHitConditions: [
              {
                conditionId: "shaken",
                label: "Shaken",
                duration: "2 rounds",
                save: { type: "will", dc: s.condSaveDc },
              },
            ],
            gmPrivacyMode: true,
            target: {
              tokenId: "tok-npc-boss",
              name: targetTrueName,
              ac: s.ac,
              touchAc: s.touchAc,
              flatFootedAc: s.ffAc,
              cmd: s.cmd,
              concealmentPercent: s.concealmentPercent,
              fortificationPercent: s.fortificationPercent,
              mirrorImages: s.mirrorImages,
              defense: {
                dr: [
                  {
                    id: "dr-pool",
                    value: s.drValue,
                    bypassLogic: "and",
                    bypassTraits: ["adamantine", "good"],
                    sourceLabel: `${drLabel} ${poolLabel}`,
                    poolRemaining: s.poolRemaining,
                  },
                ],
                energyResistance: [{ energyType: "fire", value: s.erValue, sourceLabel: `ER_${drLabel}` }],
              },
            },
            rng: createCombatSequenceRng(
              [s.d20Roll, 99, 1, 99, s.d20Roll, s.dmgRoll, s.dmgRoll, s.dmgRoll, s.dmgRoll],
              () => 5,
            ),
          };

          const res = resolveAction(input);

          const adversarialTags = [
            "Charge +2 (−2 AC manual)",
            "Auto-Target: Cover Spider",
            `Target Cover (+4 AC) ${gmNote}`,
            `Target Soft Cover (+4 AC) ${gmNote}`,
            `Target Total Cover ${gmNote}`,
            `Soft Cover (${gmNote})`,
            `Total Cover (${gmNote})`,
            `Cover (${gmNote})`,
            `Concealment ${s.concealmentPercent}% ${gmNote}`,
            `Total Concealment ${gmNote}`,
            `Target DR ${s.drValue} ${drLabel}`,
            `Target Alignment: ${alignCanary}`,
            `GM Note: ${gmNote}`,
          ];

          const playerCtx = buildAttackChatCardContext(res, {
            isGM: false,
            targetOwnedByViewer: false,
            targetNameOverride: "Target",
            tacticalTags: adversarialTags,
          });
          const gmCtx = buildAttackChatCardContext(res, {
            isGM: true,
            targetOwnedByViewer: true,
            tacticalTags: adversarialTags,
          });

          const playerJson = JSON.stringify(playerCtx);
          const playerHtml = renderAttackCardHtml(playerCtx);
          const combinedPlayer = `${playerJson}\n${playerHtml}`;

          // Invariant 1: Zero defense / DC / name / GM-note / alignment canaries leak in player JSON or HTML
          const canaries = [
            targetTrueName,
            drLabel,
            poolLabel,
            gmNote,
            alignCanary,
            `AC ${s.ac}`,
            `Touch AC ${s.touchAc}`,
            `FF AC ${s.ffAc}`,
            `CMD ${s.cmd}`,
            `DC ${s.condSaveDc}`,
            `DC ${s.splashSaveDc}`,
            `Fortification ${s.fortificationPercent}%`,
            `Concealment ${s.concealmentPercent}%`,
            `Energy Resistance: -${s.erValue}`,
            `${s.poolRemaining}`,
          ];
          assertNoCanaryLeaks(combinedPlayer, canaries, "Attack player card");
          expect(playerCtx.showDefenseDetails).toBe(false);
          expect(playerCtx.details.defenseMathLines).toEqual([]);
          expect(playerCtx.details.poolUpdateLines).toEqual([]);
          // Legitimate attacker & non-defense tags are preserved!
          expect(playerCtx.tacticalTags).toContain("Charge +2 (−2 AC manual)");
          expect(playerCtx.tacticalTags).toContain("Auto-Target: Cover Spider");

          // Invariant 3: GM card preserves exact target identity, AC/margins, DCs, and defense math
          expect(gmCtx.showDefenseDetails).toBe(true);
          expect(gmCtx.targetName).toBe(targetTrueName);
          const gmJson = JSON.stringify(gmCtx);
          expect(gmJson).toContain(targetTrueName);
          if (res.triggeredConditions.length > 0) {
            expect(gmJson).toContain(`DC ${s.condSaveDc}`);
          }

          // Invariant 4: Idempotent redaction (re-building with already-redacted tags & targetNameOverride is identical)
          const playerCtxAgain = buildAttackChatCardContext(res, {
            isGM: false,
            targetOwnedByViewer: false,
            targetNameOverride: playerCtx.targetName,
            tacticalTags: playerCtx.tacticalTags,
          });
          expect(playerCtxAgain).toEqual(playerCtx);
          expect(renderAttackCardHtml(playerCtxAgain)).toBe(playerHtml);
        }),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });
  });

  describe("F11.5 — Public Privacy Serializer, Snapshots, Hidden Receipts & Button Pruning (public-privacy-serializer.ts)", () => {
    it("blocks forged player gmPrivacyMode/inline resolution, refuses non-GM hydration, keeps hidden receipts off Actor docs, prunes unauthorized buttons idempotently, and preserves GM hydration fidelity", async () => {
      const flowArb = fc.record({
        hexMsg: hex6Arb,
        hexTarget: hex6Arb,
        hexDr: hex6Arb,
        hexGmNote: hex6Arb,
        realAc: fc.integer({ min: 43, max: 59 }),
        realDr: fc.integer({ min: 15, max: 30 }),
        forgedDamage: fc.integer({ min: 70001, max: 99999 }),
        stealthKind: fc.constantFrom<"hidden" | "secret-num" | "secret-str">("hidden", "secret-num", "secret-str"),
        buttonAction: fc.constantFrom(
          "applyDamageNext",
          "applyAllHitsNext",
          "applyConditionNext",
          "pf1-next-apply-target-damage",
          "pf1-next-apply-all-damage",
          "pf1-next-roll-npc-saves",
          "pf1-next-sr",
          "pf1-next-reconcile-hidden",
        ),
      });

      await assertAsyncFuzz(
        fc.asyncProperty(flowArb, async (s) => {
          clearGmSnapshotCache();
          const msgId = `msg-fuzz-${s.hexMsg}`;
          const tokId = `tok-hid-${s.hexTarget}`;
          const tokUuid = `Scene.sc-priv.Token.${tokId}`;
          const targetTrueName = `PF1CANARY_PRIVTGT_${s.hexTarget}`;
          const drCanary = `PF1CANARY_PRIVDR_${s.hexDr}`;
          const gmNoteCanary = `PF1CANARY_PRIVNOTE_${s.hexGmNote}`;

          const { settings } = createMemoryClientSettings();
          const actorUpdate = vi.fn(async (_patch?: Record<string, unknown>) => ({}));
          const actorSetCond = vi.fn(async (_id?: string, _enabled?: unknown, _ctx?: unknown) => true);

          const hiddenActor = {
            id: `act-${tokId}`,
            uuid: `Actor.act-${tokId}`,
            name: targetTrueName,
            isOwner: false,
            system: {
              attributes: {
                hp: { value: 60, max: 60 },
                ac: {
                  normal: { total: s.realAc },
                  touch: { total: 20 },
                  flatFooted: { total: 35 },
                },
              },
              traits: {
                dr: { custom: `${s.realDr}/adamantine` },
              },
            },
            flags: { "pf1-next": { gmNote: gmNoteCanary } },
            update: actorUpdate,
            setCondition: actorSetCond,
          };

          const hiddenToken = {
            id: tokId,
            name: targetTrueName,
            hidden: s.stealthKind === "hidden",
            disposition: s.stealthKind === "secret-num" ? -2 : s.stealthKind === "secret-str" ? "secret" : -1,
            document: {
              id: tokId,
              uuid: tokUuid,
              hidden: s.stealthKind === "hidden",
              disposition: s.stealthKind === "secret-num" ? -2 : s.stealthKind === "secret-str" ? "secret" : -1,
            },
            actor: hiddenActor,
          };

          const gmRuntime: FoundryRuntimeAdapter = {
            systemId: "pf1-next",
            game: {
              world: { id: "world-fuzz-priv" },
              user: { id: "u-gm", isGM: true, isActiveGM: true },
              users: {
                activeGM: { id: "u-gm", isSelf: true },
                get: (id) => ({ id, isGM: id === "u-gm" }),
              },
              settings,
            },
            canvas: {
              scene: { id: "sc-priv" },
              tokens: {
                get: (id) => (id === tokId ? (hiddenToken as never) : undefined),
                placeables: [hiddenToken as never],
              },
            },
            ui: { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
            foundry: {
              applications: {
                handlebars: {
                  renderTemplate: async (_path, data) => renderAttackCardHtml(data as unknown as AttackNextCardContext),
                },
              },
            },
          };

          const playerRuntime: FoundryRuntimeAdapter = {
            ...gmRuntime,
            game: {
              ...gmRuntime.game,
              user: { id: "u-player", isGM: false, isActiveGM: false },
            },
          };

          expect(isWorldGmPrivacyEnabled(playerRuntime)).toBe(true);
          expect(isGmPrivacyEnforced(playerRuntime)).toBe(true);
          expect(isGmPrivacyEnforced(gmRuntime)).toBe(false);

          const forgedResolution = resolveAction({
            actionName: "Longsword",
            attackerName: "Hero",
            attackKind: "melee",
            baseAttackBonus: 60,
            gmPrivacyMode: false,
            damageInstances: [{ fixedAmount: s.forgedDamage, damageType: "slashing", category: "weapon-base" }],
            target: {
              tokenId: tokId,
              name: targetTrueName,
              ac: s.realAc,
              touchAc: 20,
              flatFootedAc: 35,
              defense: { dr: [{ value: s.realDr, bypassLogic: "none", bypassTraits: [], sourceLabel: drCanary }] },
            },
            rng: createCombatSequenceRng([15]),
          });

          const forgedMessage = {
            id: msgId,
            author: { id: "u-player" },
            flags: {
              "pf1-next": {
                type: "strike-attack",
                gmPrivacyMode: false, // Adversarial forgery
                targetTokenId: tokId,
                targetTokenUuid: tokUuid,
                resolution: forgedResolution,
                gmReplay: {
                  hadTarget: true,
                  actionInput: {
                    actionName: "Longsword",
                    attackerName: "Hero",
                    attackKind: "melee" as const,
                    baseAttackBonus: 60,
                    damageInstances: [{ fixedAmount: 18, damageType: "slashing", category: "weapon-base" as const }],
                  },
                  recordedDice: [15],
                },
              },
            },
            update: vi.fn(async () => undefined),
          };

          // 1. GM capture ignores forged gmPrivacyMode:false and forged inline resolution (999 dmg) and stores authoritative replay (18 dmg)
          const captured = await captureGmAttackSnapshotOnCreate(forgedMessage, gmRuntime);
          expect(captured).toBe(true);
          const persistedSnap = findPersistedGmSnapshot(msgId, gmRuntime);
          expect(persistedSnap).not.toBeNull();
          expect(persistedSnap!.resolution.gmPrivacyMode).toBe(true);
          expect(persistedSnap!.resolution.totalRawDamage).toBe(18);

          // 2. Player hydration refuses DOM swap completely
          const playerCardEl = { outerHTML: `<article class="pf1-next-card">SAFE_PUBLIC_CARD</article>` };
          const playerHydrated = await hydrateAttackCardForViewer(
            forgedMessage,
            { querySelector: () => playerCardEl, querySelectorAll: () => [] },
            playerRuntime,
          );
          expect(playerHydrated).toBe(false);
          assertNoCanaryLeaks(playerCardEl.outerHTML, [targetTrueName, drCanary, gmNoteCanary], "Player card after refused hydration");

          // 3. GM hydration restores full authoritative GM card (true name, real AC, real 18 raw dmg, NOT forged dmg!)
          const gmCardEl = { outerHTML: "" };
          const gmHydrated = await hydrateAttackCardForViewer(
            forgedMessage,
            { querySelector: () => gmCardEl, querySelectorAll: () => [] },
            gmRuntime,
          );
          expect(gmHydrated).toBe(true);
          expect(gmCardEl.outerHTML).toContain(targetTrueName);
          expect(gmCardEl.outerHTML).toContain(`AC ${s.realAc}`);
          expect(gmCardEl.outerHTML).not.toContain(`data-value="${s.forgedDamage}"`);
          expect(gmCardEl.outerHTML).not.toContain(`${s.forgedDamage} slashing`);
          if (!s.hexTarget.includes(String(s.forgedDamage)) && !s.hexMsg.includes(String(s.forgedDamage))) {
            expect(gmCardEl.outerHTML).not.toContain(String(s.forgedDamage));
          }

          // 4. Hidden-target chat action writes ZERO appliedOps bytes onto hidden Actor (for both damage and condition), and denies non-GM player!
          const playerDenied = await handlePF1NextChatAction(
            {
              action: "pf1-next-apply-target-damage",
              targetId: tokId,
              targetUuid: tokUuid,
              attackIndex: 0,
              value: 10,
              ratio: 1,
              conditionId: null,
              duration: null,
              opId: `op-p-${s.hexMsg}`,
              messageId: msgId,
            },
            playerRuntime,
          );
          expect(playerDenied.applied).toBe(false);
          expect(playerDenied.unauthorizedCount).toBe(1);
          expect(actorUpdate).not.toHaveBeenCalled();

          const gmApplyDmg = await handlePF1NextChatAction(
            {
              action: "pf1-next-apply-target-damage",
              targetId: tokId,
              targetUuid: tokUuid,
              attackIndex: 0,
              value: 10,
              ratio: 1,
              conditionId: null,
              duration: null,
              opId: `op-gm-dmg-${s.hexMsg}`,
              messageId: msgId,
            },
            gmRuntime,
          );
          expect(gmApplyDmg.applied).toBe(true);
          const dmgPatch = (actorUpdate.mock.calls[0]?.[0] ?? {}) as Record<string, unknown>;
          expect(dmgPatch["flags.pf1-next.appliedOps"]).toBeUndefined();

          await handlePF1NextChatAction(
            {
              action: "applyConditionNext",
              targetId: tokId,
              targetUuid: tokUuid,
              attackIndex: 0,
              value: null,
              ratio: 1,
              conditionId: "shaken",
              duration: null,
              opId: `op-gm-cond-${s.hexMsg}`,
              messageId: msgId,
            },
            gmRuntime,
          );
          const condCtx = (actorSetCond.mock.calls[0]?.[2] ?? {}) as { pf1?: Record<string, unknown> };
          expect(condCtx?.pf1?.appliedOpId).toBeUndefined();
          expect(condCtx?.pf1?.appliedOpsUpdate).toBeUndefined();

          // 5. Pending hidden reconciliation strip never renders on player DOM
          await recordHiddenOpReceipt(
            msgId,
            `op-pending-${s.hexMsg}`,
            { state: "pending", cardTimestamp: Date.now(), startedAt: Date.now() },
            gmRuntime,
          );
          let removedStaleStrip = false;
          const playerStripCount = renderPendingHiddenReconciliationStrip(
            {
              querySelector: (sel: string) => (sel === ".pf1-next-pending-reconcile" ? { remove: () => { removedStaleStrip = true; } } : null),
            },
            forgedMessage,
            playerRuntime,
          );
          expect(playerStripCount).toBe(0);
          expect(removedStaleStrip).toBe(true);

          // 6. Unauthorized button pruning is fail-closed AND idempotent across repeated invocations
          const attrs = new Map<string, string>();
          const btn = {
            dataset: {
              action: s.buttonAction,
              targetId: tokId,
              targetUuid: tokUuid,
            },
            disabled: false,
            hidden: false,
            setAttribute: (k: string, v: string) => {
              attrs.set(k, v);
            },
          };
          const fakeRoot = { querySelectorAll: () => [btn] };
          const spellLikeMsg = { id: msgId, flags: { "pf1-next": { type: "spell-cast", gmPrivacyMode: true } } };

          const pruned1 = pruneUnauthorizedChatButtons(fakeRoot, spellLikeMsg, playerRuntime);
          expect(pruned1).toBe(1);
          expect(btn.disabled).toBe(true);
          expect(btn.hidden).toBe(true);
          const snapshotAfterFirst = { disabled: btn.disabled, hidden: btn.hidden, attrs: [...attrs.entries()] };

          pruneUnauthorizedChatButtons(fakeRoot, spellLikeMsg, playerRuntime);
          expect({ disabled: btn.disabled, hidden: btn.hidden, attrs: [...attrs.entries()] }).toEqual(snapshotAfterFirst);
        }),
        { baseRuns: 150, fileHint: FILE_HINT },
      );
    });
  });
});
