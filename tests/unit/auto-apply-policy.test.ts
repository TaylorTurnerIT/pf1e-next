import { describe, expect, it } from "vitest";
import {
  checkUndoDrift,
  type AppliedUndoRecord,
} from "../../module/ux-next/chat/apply-history";
import {
  AUTO_APPLY_FAST_PLAY_SETTING,
  AUTO_APPLY_HISTORY_SOURCE,
  AutoApplyReceiptLedger,
  DEFAULT_AUTO_APPLY_FAST_PLAY_MODE,
  SECRET_VISIBILITY_LEVEL,
  buildAutoApplyAuditRecord,
  buildAutoApplyReceiptKey,
  evaluateAutoApplyEligibility,
  normalizeAutoApplyFastPlayMode,
  requiresGmOnlyAutoApplyHistory,
  type AutoApplyEligibilityRequest,
} from "../../module/ux-next/chat/auto-apply-policy";
import {
  createEmptyHistoryState,
  planUndoStep,
  recordResourceChange,
} from "../../module/ux-next/history/resource-history-engine";

function makeBaseRequest(
  overrides: Partial<AutoApplyEligibilityRequest> = {},
): AutoApplyEligibilityRequest {
  return {
    mode: "gm-only",
    activeGmIsSelf: true,
    messageId: "msg-001",
    sender: {
      senderId: "user-gm-1",
      isGM: true,
    },
    sourceActor: {
      actorUuid: "Actor.attacker-1",
      isOwnedBySender: true,
    },
    target: {
      actorUuid: "Actor.target-1",
      actorType: "npc",
      hidden: false,
      invisibleToAttacker: false,
      isSecret: false,
      ownershipLevel: 0,
    },
    roll: {
      hit: true,
      criticalStatus: "none",
      netDamage: 14,
      hitIndex: 0,
      label: "Longsword (+12)",
      round: 2,
      turn: 1,
    },
    ...overrides,
  };
}

function makeUndoReceipt(
  targetActorUuid: string,
  overrides: Partial<AppliedUndoRecord> = {},
): AppliedUndoRecord {
  return {
    buttonKey: "btn-dmg-0",
    appliedAt: 1_760_000_000_000,
    messageId: "msg-001",
    appliedOpIds: ["op-1"],
    entries: [
      {
        actorUuid: targetActorUuid,
        before: {
          actorUuid: targetActorUuid,
          hp: 40,
          temp: 5,
          nonlethal: 0,
          defensePools: { acid: 10 },
          erDefensePools: { fire: 20 },
        },
        after: {
          actorUuid: targetActorUuid,
          hp: 31,
          temp: 0,
          nonlethal: 0,
          defensePools: { acid: 5 },
          erDefensePools: { fire: 20 },
        },
      },
    ],
    ...overrides,
  };
}

describe("Auto-Apply Fast-Play Policy Engine (Stage 4 #13c)", () => {
  describe("fail-closed mode and primary-GM defaults", () => {
    it("defaults strictly to 'off' and exports the expected setting key", () => {
      expect(DEFAULT_AUTO_APPLY_FAST_PLAY_MODE).toBe("off");
      expect(AUTO_APPLY_FAST_PLAY_SETTING).toBe("autoApplyFastPlayMode");
      expect(normalizeAutoApplyFastPlayMode(undefined)).toBe("off");
      expect(normalizeAutoApplyFastPlayMode(null)).toBe("off");
      expect(normalizeAutoApplyFastPlayMode("everything")).toBe("off");
      expect(normalizeAutoApplyFastPlayMode("gm-only")).toBe("gm-only");
      expect(normalizeAutoApplyFastPlayMode("authenticated-owner")).toBe("authenticated-owner");
    });

    it("blocks everything when mode is 'off' even for the active primary GM", () => {
      const decision = evaluateAutoApplyEligibility(
        makeBaseRequest({ mode: "off" }),
      );
      expect(decision.eligible).toBe(false);
      expect(decision.reason).toBe("mode-off");
      expect(decision.mode).toBe("off");
    });

    it.each([undefined, null, "", "all-players", "GM-ONLY", 123])(
      "fails closed when mode is missing or invalid (%s)",
      (badMode) => {
        const decision = evaluateAutoApplyEligibility(
          makeBaseRequest({ mode: badMode as unknown as string }),
        );
        expect(decision.eligible).toBe(false);
        expect(decision.reason).toBe("mode-invalid");
      },
    );

    it.each([false, undefined, null, "true", 1])(
      "rejects any client where activeGmIsSelf is not strictly true (%s)",
      (flag) => {
        const decision = evaluateAutoApplyEligibility(
          makeBaseRequest({ activeGmIsSelf: flag as unknown as boolean }),
        );
        expect(decision.eligible).toBe(false);
        expect(decision.reason).toBe("not-active-primary-gm");
      },
    );

    it("rejects missing messageId, targetActorUuid, receiptKey, or invalid hitIndex", () => {
      expect(
        evaluateAutoApplyEligibility(makeBaseRequest({ messageId: "" })).reason,
      ).toBe("missing-message-id");
      expect(
        evaluateAutoApplyEligibility(makeBaseRequest({ messageId: "   " })).reason,
      ).toBe("missing-message-id");
      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({ target: { actorUuid: "", actorType: "npc" } }),
        ).reason,
      ).toBe("missing-target-uuid");
      expect(
        evaluateAutoApplyEligibility(makeBaseRequest({ receiptKey: "" })).reason,
      ).toBe("missing-receipt-key");
      expect(
        evaluateAutoApplyEligibility(makeBaseRequest({ receiptKey: null })).reason,
      ).toBe("missing-receipt-key");
      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            receiptKey: undefined,
            roll: { hit: true, netDamage: 10, hitIndex: -1 },
          }),
        ).reason,
      ).toBe("missing-receipt-key");
      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            receiptKey: undefined,
            roll: { hit: true, netDamage: 10, hitIndex: 1.5 },
          }),
        ).reason,
      ).toBe("missing-receipt-key");
      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            receiptKey: "explicit-key-1",
            roll: { hit: true, netDamage: 10, hitIndex: -2 },
          }),
        ).reason,
      ).toBe("missing-receipt-key");
    });

    it("approves valid GM roll with derived canonical receipt key", () => {
      const decision = evaluateAutoApplyEligibility(makeBaseRequest());
      expect(decision.eligible).toBe(true);
      expect(decision.reason).toBeNull();
      expect(decision.requiresConfirmation).toBeNull();
      expect(decision.zeroWireSuppressed).toBe(false);
      expect(decision.receiptKey).toBe(
        buildAutoApplyReceiptKey({
          messageId: "msg-001",
          hitIndex: 0,
          targetActorUuid: "Actor.target-1",
        }),
      );
    });
  });

  describe("strict server-authenticated authorization", () => {
    it("in 'gm-only' mode allows GM rolls and blocks player rolls even if player owns source actor", () => {
      expect(
        evaluateAutoApplyEligibility(makeBaseRequest({ mode: "gm-only" })).eligible,
      ).toBe(true);

      const playerOwned = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "gm-only",
          sender: { senderId: "user-player-1", isGM: false },
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: true },
        }),
      );
      expect(playerOwned.eligible).toBe(false);
      expect(playerOwned.reason).toBe("sender-not-gm");
    });

    it("in 'authenticated-owner' mode allows GM and authenticated owner, blocks non-owner", () => {
      const gmAllowed = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "user-gm-1", isGM: true },
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: false },
        }),
      );
      expect(gmAllowed.eligible).toBe(true);

      const ownerAllowed = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "user-player-1", isGM: false },
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: true },
        }),
      );
      expect(ownerAllowed.eligible).toBe(true);

      const nonOwnerDenied = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "user-player-2", isGM: false },
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: false },
        }),
      );
      expect(nonOwnerDenied.eligible).toBe(false);
      expect(nonOwnerDenied.reason).toBe("sender-not-owner");
    });

    it("never trusts spoofed payload userId or non-boolean truthy privilege flags", () => {
      const spoofedPayload = {
        ...makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "user-mallory", isGM: false },
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: false },
        }),
        userId: "user-gm-1",
        payloadUserId: "user-gm-1",
      } as unknown as AutoApplyEligibilityRequest;

      const decision = evaluateAutoApplyEligibility(spoofedPayload);
      expect(decision.eligible).toBe(false);
      expect(decision.reason).toBe("sender-not-owner");
      expect(decision.senderId).toBe("user-mallory");

      const truthyGm = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "gm-only",
          sender: { senderId: "user-mallory", isGM: "true" as unknown as boolean },
        }),
      );
      expect(truthyGm.eligible).toBe(false);
      expect(truthyGm.reason).toBe("sender-not-gm");

      const truthyOwner = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "user-mallory", isGM: false },
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: 1 as unknown as boolean },
        }),
      );
      expect(truthyOwner.eligible).toBe(false);
      expect(truthyOwner.reason).toBe("sender-not-owner");

      const missingSender = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "", isGM: true },
        }),
      );
      expect(missingSender.eligible).toBe(false);
      expect(missingSender.reason).toBe("missing-sender");
    });

    it("requires a non-empty sourceActorUuid for non-GM senders in authenticated-owner mode (FTM-02)", () => {
      const blankSource = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "user-player-1", isGM: false },
          sourceActor: { actorUuid: "", isOwnedBySender: true },
        }),
      );
      expect(blankSource.eligible).toBe(false);
      expect(blankSource.reason).toBe("sender-not-owner");

      const nullSource = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "user-player-1", isGM: false },
          sourceActor: null,
        }),
      );
      expect(nullSource.eligible).toBe(false);
      expect(nullSource.reason).toBe("sender-not-owner");
    });
  });

  describe("Zero-Wire privacy guards for hidden/invisible/SECRET targets", () => {
    it.each([
      { label: "hidden token", target: { actorUuid: "Actor.npc-h", actorType: "npc", hidden: true } },
      { label: "invisible target", target: { actorUuid: "Actor.npc-i", actorType: "npc", invisibleToAttacker: true } },
      { label: "SECRET (-2) ownership", target: { actorUuid: "Actor.npc-s", actorType: "npc", ownershipLevel: SECRET_VISIBILITY_LEVEL } },
      { label: "SECRET (-2) disposition", target: { actorUuid: "Actor.npc-d", actorType: "npc", disposition: SECRET_VISIBILITY_LEVEL } },
      { label: "secret string disposition", target: { actorUuid: "Actor.npc-ds", actorType: "npc", disposition: "Secret" } },
      { label: "explicit isSecret flag", target: { actorUuid: "Actor.npc-x", actorType: "npc", isSecret: true } },
    ])("blocks $label on player-triggered rolls even if allowHiddenTargetMutation is true", ({ target }) => {
      const playerDecision = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "user-player-1", isGM: false },
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: true },
          target,
          allowHiddenTargetMutation: true,
        }),
      );
      expect(playerDecision.eligible).toBe(false);
      expect(playerDecision.reason).toBe("target-hidden-zero-wire");
      expect(playerDecision.zeroWireSuppressed).toBe(true);
      expect(playerDecision.gmOnlyHistory).toBe(true);

      const gmDecision = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "user-gm-1", isGM: true },
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: false },
          target,
        }),
      );
      expect(gmDecision.eligible).toBe(true);
      expect(gmDecision.gmOnlyHistory).toBe(true);
    });

    it("blocks SECRET (-2) rollMode for players and respects allowHiddenTargetMutation=false for GM", () => {
      const playerSecretRoll = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "user-player-1", isGM: false },
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: true },
          target: { actorUuid: "Actor.pc-2", actorType: "character", hidden: false },
          roll: { hit: true, netDamage: 9, hitIndex: 0, rollMode: SECRET_VISIBILITY_LEVEL },
        }),
      );
      expect(playerSecretRoll.eligible).toBe(false);
      expect(playerSecretRoll.reason).toBe("target-hidden-zero-wire");
      expect(playerSecretRoll.zeroWireSuppressed).toBe(true);

      const gmDisabled = evaluateAutoApplyEligibility(
        makeBaseRequest({
          target: { actorUuid: "Actor.npc-h", actorType: "npc", hidden: true },
          allowHiddenTargetMutation: false,
        }),
      );
      expect(gmDisabled.eligible).toBe(false);
      expect(gmDisabled.reason).toBe("target-hidden-policy-disabled");
    });

    it("evaluates Zero-Wire privacy before ledger lookup so players cannot probe duplicate state", () => {
      const ledger = new AutoApplyReceiptLedger();
      const key = buildAutoApplyReceiptKey({
        messageId: "msg-probe",
        hitIndex: 0,
        targetActorUuid: "Actor.hidden-boss",
      })!;
      ledger.record(key);

      const decision = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          messageId: "msg-probe",
          sender: { senderId: "user-player-1", isGM: false },
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: true },
          target: { actorUuid: "Actor.hidden-boss", actorType: "npc", hidden: true },
          receiptLedger: ledger,
        }),
      );
      expect(decision.eligible).toBe(false);
      expect(decision.reason).toBe("target-hidden-zero-wire");
    });
  });

  describe("self-damage guard", () => {
    it("blocks self-damage without explicit confirmation and allows once confirmed", () => {
      const blocked = evaluateAutoApplyEligibility(
        makeBaseRequest({
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: true },
          target: { actorUuid: "Actor.pc-1", actorType: "character" },
        }),
      );
      expect(blocked.eligible).toBe(false);
      expect(blocked.reason).toBe("self-damage-requires-confirmation");
      expect(blocked.requiresConfirmation).toBe("self-damage");

      const confirmed = evaluateAutoApplyEligibility(
        makeBaseRequest({
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: true },
          target: { actorUuid: "Actor.pc-1", actorType: "character" },
          selfDamageConfirmed: true,
        }),
      );
      expect(confirmed.eligible).toBe(true);
      expect(confirmed.requiresConfirmation).toBeNull();
    });
  });

  describe("ambiguous roll and damage conservation guards", () => {
    it("blocks missed attacks and ambiguous missing hit state", () => {
      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({ roll: { hit: false, netDamage: 12, hitIndex: 0 } }),
        ).reason,
      ).toBe("attack-missed");

      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({ roll: { netDamage: 12, hitIndex: 0 } }),
        ).reason,
      ).toBe("attack-hit-ambiguous");

      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({ roll: { isAutoHit: true, netDamage: 12, hitIndex: 0 } }),
        ).eligible,
      ).toBe(true);
    });

    it("blocks unconfirmed critical threats and unrecognized critical statuses", () => {
      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            roll: { hit: true, criticalStatus: "threat", netDamage: 24, hitIndex: 0 },
          }),
        ).reason,
      ).toBe("critical-unconfirmed");

      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            roll: { hit: true, criticalStatus: "maybe", netDamage: 24, hitIndex: 0 },
          }),
        ).reason,
      ).toBe("critical-status-ambiguous");

      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            roll: { hit: true, criticalStatus: "confirmed", netDamage: 24, hitIndex: 0 },
          }),
        ).eligible,
      ).toBe(true);

      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            roll: { hit: true, criticalStatus: "failed", netDamage: 12, hitIndex: 0 },
          }),
        ).eligible,
      ).toBe(true);
    });

    it("blocks unresolved save-for-half targets and allows resolved failed/saved spells", () => {
      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            roll: { saveForHalf: true, saveStatus: "pending", netDamage: 18, hitIndex: 0 },
          }),
        ).reason,
      ).toBe("save-unresolved");

      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            roll: { saveForHalf: true, netDamage: 18, hitIndex: 0 },
          }),
        ).reason,
      ).toBe("save-unresolved");

      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            roll: { hit: true, hasUnresolvedSave: true, netDamage: 18, hitIndex: 0 },
          }),
        ).reason,
      ).toBe("save-unresolved");

      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            roll: { saveForHalf: true, saveStatus: "negated", netDamage: 18, hitIndex: 0 },
          }),
        ).reason,
      ).toBe("save-negated");

      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            roll: { saveForHalf: true, saveStatus: "mystery", netDamage: 18, hitIndex: 0 },
          }),
        ).reason,
      ).toBe("save-status-ambiguous");

      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            roll: { saveForHalf: true, saveStatus: "failed", netDamage: 18, hitIndex: 0 },
          }),
        ).eligible,
      ).toBe(true);

      expect(
        evaluateAutoApplyEligibility(
          makeBaseRequest({
            roll: { saveForHalf: true, saveStatus: "saved", netDamage: 9, hitIndex: 0 },
          }),
        ).eligible,
      ).toBe(true);
    });

    it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
      "blocks non-finite netDamage (%s)",
      (netDamage) => {
        const decision = evaluateAutoApplyEligibility(
          makeBaseRequest({ roll: { hit: true, netDamage, hitIndex: 0 } }),
        );
        expect(decision.eligible).toBe(false);
        expect(decision.reason).toBe("damage-non-finite");
      },
    );

    it.each([0, -0, -1, -25])(
      "blocks non-positive netDamage (%s)",
      (netDamage) => {
        const decision = evaluateAutoApplyEligibility(
          makeBaseRequest({ roll: { hit: true, netDamage, hitIndex: 0 } }),
        );
        expect(decision.eligible).toBe(false);
        expect(decision.reason).toBe("damage-non-positive");
      },
    );
  });

  describe("AutoApplyReceiptLedger idempotency, FIFO bounding, and reload recovery", () => {
    it("prevents delimiter collisions in canonical receipt keys", () => {
      const k1 = buildAutoApplyReceiptKey({
        messageId: "msg::0",
        hitIndex: 1,
        targetActorUuid: "Actor.t",
      });
      const k2 = buildAutoApplyReceiptKey({
        messageId: "msg",
        hitIndex: 0,
        targetActorUuid: "1::Actor.t",
      });
      expect(k1).not.toBeNull();
      expect(k2).not.toBeNull();
      expect(k1).not.toBe(k2);
    });

    it("blocks duplicate receipt keys so damage is never double-applied", () => {
      const ledger = new AutoApplyReceiptLedger(10);
      const req = makeBaseRequest({ receiptLedger: ledger });

      const first = evaluateAutoApplyEligibility(req);
      expect(first.eligible).toBe(true);
      if (!first.eligible) return;

      expect(ledger.tryClaim(first.receiptKey, {
        messageId: first.messageId,
        hitIndex: first.hitIndex,
        targetActorUuid: first.targetActorUuid,
      })).toBe(true);
      expect(ledger.tryClaim(first.receiptKey)).toBe(false);

      const second = evaluateAutoApplyEligibility(req);
      expect(second.eligible).toBe(false);
      expect(second.reason).toBe("duplicate-receipt");

      // Rollback release allows retry only when explicitly released before mutation
      expect(ledger.release(first.receiptKey)).toBe(true);
      expect(evaluateAutoApplyEligibility(req).eligible).toBe(true);
    });

    it("evicts oldest entries strictly in FIFO order when maxEntries is exceeded", () => {
      const ledger = new AutoApplyReceiptLedger(3);
      ledger.record("k1", { recordedAt: 1 });
      ledger.record("k2", { recordedAt: 2 });
      ledger.record("k3", { recordedAt: 3 });
      expect(ledger.size).toBe(3);

      // Duplicate insert must not evict k1
      expect(ledger.record("k2")).toBe(false);
      expect(ledger.has("k1")).toBe(true);

      // New entry evicts k1
      expect(ledger.record("k4", { recordedAt: 4 })).toBe(true);
      expect(ledger.size).toBe(3);
      expect(ledger.has("k1")).toBe(false);
      expect(ledger.has("k2")).toBe(true);
      expect(ledger.has("k3")).toBe(true);
      expect(ledger.has("k4")).toBe(true);
    });

    it("persists and restores across reloads without double-applying", () => {
      const initial = new AutoApplyReceiptLedger(2);
      const req = makeBaseRequest();
      const first = evaluateAutoApplyEligibility(req);
      expect(first.eligible).toBe(true);
      if (!first.eligible) return;
      initial.record(first.receiptKey, {
        messageId: first.messageId,
        hitIndex: first.hitIndex,
        targetActorUuid: first.targetActorUuid,
        recordedAt: 12345,
      });

      const rawSnapshot = JSON.parse(JSON.stringify(initial.toSnapshot()));
      const corrupted = [{ bad: true }, null, 42, ...rawSnapshot];
      const restored = AutoApplyReceiptLedger.fromSnapshot(corrupted, 2);

      const afterReload = evaluateAutoApplyEligibility(
        makeBaseRequest({ receiptLedger: restored }),
      );
      expect(afterReload.eligible).toBe(false);
      expect(afterReload.reason).toBe("duplicate-receipt");
    });
  });

  describe("buildAutoApplyAuditRecord & privacy-split undo integration", () => {
    it("flags gmOnlyHistory=true for NPC, non-PC, hidden PC, and unknown targets; false only for visible PC", () => {
      expect(requiresGmOnlyAutoApplyHistory({ actorUuid: "Actor.n", actorType: "npc" })).toBe(true);
      expect(requiresGmOnlyAutoApplyHistory({ actorUuid: "Actor.h", actorType: "hazard" })).toBe(true);
      expect(requiresGmOnlyAutoApplyHistory({ actorUuid: "Actor.u" })).toBe(true);
      expect(
        requiresGmOnlyAutoApplyHistory({ actorUuid: "Actor.p", actorType: "character", hidden: true }),
      ).toBe(true);
      expect(
        requiresGmOnlyAutoApplyHistory({ actorUuid: "Actor.p", actorType: "character", isNpc: true }),
      ).toBe(true);
      expect(
        requiresGmOnlyAutoApplyHistory({ actorUuid: "Actor.p", actorType: "character", hidden: false }),
      ).toBe(false);

      const npcDecision = evaluateAutoApplyEligibility(
        makeBaseRequest({ target: { actorUuid: "Actor.npc-1", actorType: "npc" } }),
      );
      expect(npcDecision.eligible).toBe(true);
      const npcAudit = buildAutoApplyAuditRecord(
        npcDecision,
        makeUndoReceipt("Actor.npc-1"),
        { userName: "GM" },
      );
      expect(npcAudit).not.toBeNull();
      expect(npcAudit!.gmOnlyHistory).toBe(true);
      expect(npcAudit!.storageTarget).toBe("gm-local-store");

      const pcDecision = evaluateAutoApplyEligibility(
        makeBaseRequest({
          target: { actorUuid: "Actor.pc-2", actorType: "character", hidden: false },
        }),
      );
      expect(pcDecision.eligible).toBe(true);
      const pcAudit = buildAutoApplyAuditRecord(
        pcDecision,
        makeUndoReceipt("Actor.pc-2"),
        { userName: "GM" },
      );
      expect(pcAudit).not.toBeNull();
      expect(pcAudit!.gmOnlyHistory).toBe(false);
      expect(pcAudit!.storageTarget).toBe("pc-actor-flag");

      // Caller override can still force gmOnlyHistory=true for privacy safety
      const forcedGmOnly = buildAutoApplyAuditRecord(
        pcDecision,
        makeUndoReceipt("Actor.pc-2"),
        { targetHidden: true },
      );
      expect(forcedGmOnly!.gmOnlyHistory).toBe(true);
      expect(forcedGmOnly!.storageTarget).toBe("gm-local-store");
    });

    it.each(["blindroll", "gmroll", "selfroll", "SECRET", "  BlindRoll  "])(
      "treats Foundry private string rollMode (%s) as Zero-Wire private for players and gmOnlyHistory (FTM-01)",
      (rollMode) => {
        const playerDecision = evaluateAutoApplyEligibility(
          makeBaseRequest({
            mode: "authenticated-owner",
            sender: { senderId: "user-player-1", isGM: false },
            sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: true },
            target: { actorUuid: "Actor.pc-2", actorType: "character", hidden: false },
            roll: { hit: true, netDamage: 9, hitIndex: 0, rollMode },
          }),
        );
        expect(playerDecision.eligible).toBe(false);
        expect(playerDecision.reason).toBe("target-hidden-zero-wire");
        expect(playerDecision.zeroWireSuppressed).toBe(true);
        expect(playerDecision.gmOnlyHistory).toBe(true);

        const gmDecision = evaluateAutoApplyEligibility(
          makeBaseRequest({
            target: { actorUuid: "Actor.pc-2", actorType: "character", hidden: false },
            roll: { hit: true, netDamage: 9, hitIndex: 0, rollMode },
          }),
        );
        expect(gmDecision.eligible).toBe(true);
        expect(gmDecision.gmOnlyHistory).toBe(true);
      },
    );

    it("blocks roll.isBlind and roll.isSecret on player rolls and flags gmOnlyHistory", () => {
      for (const flag of [{ isBlind: true }, { isSecret: true }]) {
        const playerDecision = evaluateAutoApplyEligibility(
          makeBaseRequest({
            mode: "authenticated-owner",
            sender: { senderId: "user-player-1", isGM: false },
            sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: true },
            target: { actorUuid: "Actor.pc-2", actorType: "character", hidden: false },
            roll: { hit: true, netDamage: 9, hitIndex: 0, ...flag },
          }),
        );
        expect(playerDecision.eligible).toBe(false);
        expect(playerDecision.reason).toBe("target-hidden-zero-wire");
        expect(playerDecision.gmOnlyHistory).toBe(true);
      }

      const publicRoll = evaluateAutoApplyEligibility(
        makeBaseRequest({
          target: { actorUuid: "Actor.pc-2", actorType: "character", hidden: false },
          roll: { hit: true, netDamage: 9, hitIndex: 0, rollMode: "publicroll" },
        }),
      );
      expect(publicRoll.eligible).toBe(true);
      expect(publicRoll.gmOnlyHistory).toBe(false);
    });

    it("returns null for rejected decisions, malformed receipts, or zero-diff snapshots (FTM-03)", () => {
      const rejected = evaluateAutoApplyEligibility(makeBaseRequest({ mode: "off" }));
      expect(buildAutoApplyAuditRecord(rejected, makeUndoReceipt("Actor.target-1"))).toBeNull();

      const approved = evaluateAutoApplyEligibility(makeBaseRequest());
      expect(buildAutoApplyAuditRecord(approved, makeUndoReceipt("Actor.other"))).toBeNull();

      const malformedEntries = {
        buttonKey: "btn-bad",
        appliedAt: 1,
        entries: [null, "bad", { actorUuid: "Actor.target-1", before: null, after: null }],
      } as unknown as AppliedUndoRecord;
      expect(buildAutoApplyAuditRecord(approved, malformedEntries)).toBeNull();

      const noDiffReceipt: AppliedUndoRecord = {
        buttonKey: "btn-noop",
        appliedAt: 1,
        entries: [
          {
            actorUuid: "Actor.target-1",
            before: { actorUuid: "Actor.target-1", hp: 40, temp: 0, nonlethal: 0 },
            after: { actorUuid: "Actor.target-1", hp: 40, temp: 0, nonlethal: 0 },
          },
        ],
      };
      expect(buildAutoApplyAuditRecord(approved, noDiffReceipt)).toBeNull();
    });

    it("produces records directly compatible with apply-history.ts and resource-history-engine.ts", () => {
      const decision = evaluateAutoApplyEligibility(
        makeBaseRequest({
          mode: "authenticated-owner",
          sender: { senderId: "user-owner-1", isGM: false },
          sourceActor: { actorUuid: "Actor.pc-1", isOwnedBySender: true },
          target: { actorUuid: "Actor.pc-2", actorType: "character", hidden: false },
        }),
      );
      expect(decision.eligible).toBe(true);

      const receipt = makeUndoReceipt("Actor.pc-2");
      const audit = buildAutoApplyAuditRecord(decision, receipt, { userName: "<b>Alice</b>" });
      expect(audit).not.toBeNull();
      expect(audit!.resourceHistoryEntry.source).toBe(AUTO_APPLY_HISTORY_SOURCE);
      expect(audit!.resourceHistoryEntry.userId).toBe("user-owner-1");
      expect(audit!.resourceHistoryEntry.userName).toBe("Alice");

      // 1. Direct compatibility with checkUndoDrift from apply-history.ts
      const currentMap = new Map([
        [
          "Actor.pc-2",
          {
            actorUuid: "Actor.pc-2",
            hp: 31,
            temp: 0,
            nonlethal: 0,
            defensePools: { acid: 5 },
            erDefensePools: { fire: 20 },
          },
        ],
      ]);
      const cleanDrift = checkUndoDrift(audit!.applyHistoryRecord, currentMap);
      expect(cleanDrift.hasDrift).toBe(false);
      expect(cleanDrift.revertPlans[0]?.exactTarget.hp).toBe(40);
      expect(cleanDrift.revertPlans[0]?.exactTarget.temp).toBe(5);
      expect(cleanDrift.revertPlans[0]?.exactTarget.defensePools?.acid).toBe(10);

      // 2. Direct compatibility with recordResourceChange & planUndoStep from resource-history-engine.ts
      const state0 = createEmptyHistoryState("Actor.pc-2");
      const state1 = recordResourceChange(state0, audit!.resourceHistoryEntry);
      expect(state1.undoStack).toHaveLength(1);
      // Fire ER pool had no change (20 -> 20) and must be omitted; HP, Temp HP, and Acid DR remain.
      expect(state1.undoStack[0]?.changes.map((c) => c.key)).toEqual([
        "hp.value",
        "hp.temp",
        "drPool.acid",
      ]);

      const undoPlan = planUndoStep(state1, {
        "hp.value": 31,
        "hp.temp": 0,
        "drPool.acid": 5,
      });
      expect(undoPlan.ok).toBe(true);
      expect(undoPlan.drift.hasDrift).toBe(false);
      expect(undoPlan.patches.map((p) => [p.change.key, p.targetValue])).toEqual([
        ["hp.value", 40],
        ["hp.temp", 5],
        ["drPool.acid", 10],
      ]);
    });
  });
});
