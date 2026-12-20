/**
 * Shard C (Port 30103): Simultaneous Dual-Client (GM + Player) Privacy,
 * Whispered GM Snapshot Persistence Across Target Edits / Token Deletion / Reload,
 * Stoneskin Finite DR Pool (GM Apply + 0-Net Absorb + Recast Reset),
 * Engine-to-Apply Parity (Half pre-DR, ER<Vuln, Incorporeal, Hardness),
 * and Rule-Element Condition Immunities + PF1 v14 Seconds Durations.
 */
import { runShard, runShardIfMain } from "./_shared.mjs";

export async function runShardC(port = 30103) {
  return runShard({
    name: "shard-c-combat-privacy",
    worldId: "pf1e-next-harness-s3",
    port,
    joinPlayer: true,
    fn: async ({ gm, player }) => {
      await gm.resetArena();

      // 1. GM sets up Player-owned PC and secret GM-only NPC (displayName: OWNER)
      const setup = await gm.eval(async () => {
        await game.settings.set("pf1-next", "showNpcDcAndAc", "gm-only");
        const gridPx = canvas.scene.grid.size || 100;
        const playerUser = game.users.find((u) => !u.isGM);
        if (!playerUser) throw new Error("No player user found in harness world");

        const classesPack = game.packs.get("pf1-next.classes");
        const classIdx = await classesPack.getIndex({ fields: ["name"] });
        const fEntry = classIdx.find((e) => e.name.toLowerCase() === "fighter");
        const fDoc = (await classesPack.getDocument(fEntry._id)).toObject();
        delete fDoc._id;
        fDoc.system.level = 8;

        const pc = await Actor.create({
          name: "Amiri PlayerPC",
          type: "character",
          ownership: { default: 0, [playerUser.id]: 3 },
          system: {
            abilities: {
              str: { value: 20 },
              dex: { value: 14 },
              con: { value: 16 },
              int: { value: 10 },
              wis: { value: 12 },
              cha: { value: 10 },
            },
          },
          items: [
            fDoc,
            {
              name: "Bastard Sword",
              type: "weapon",
              system: {
                equipped: true,
                proficient: true,
                subType: "martial",
                weaponSubtype: "1h",
                held: "2h",
                enh: 1,
                actions: {
                  actBsword0000001: {
                    _id: "actBsword0000001",
                    name: "Strike",
                    actionType: "mwak",
                    damage: { parts: [{ formula: "1d10", types: ["slashing"] }] },
                    ability: { attack: "str", damage: "str", critRange: 19, critMult: 2 },
                  },
                },
              },
            },
          ],
        });

        const fDocNpc = foundry.utils.deepClone(fDoc);
        fDocNpc.system.level = 8;

        const secretNpc = await Actor.create({
          name: "Xanthir Secret Boss",
          type: "npc",
          ownership: { default: 0 },
          system: {
            abilities: {
              str: { value: 14 },
              dex: { value: 14 },
              con: { value: 16 },
              int: { value: 12 },
              wis: { value: 12 },
              cha: { value: 10 },
            },
          },
          items: [
            fDocNpc,
            {
              name: "Natural Armor",
              type: "buff",
              system: {
                active: true,
                rules: [{
                  key: "FlatModifier",
                  selector: "ac",
                  value: 11,
                  bonusType: "naturalArmor",
                  label: "Natural Armor",
                }],
              },
            },
            {
              name: "Stoneskin",
              type: "buff",
              system: {
                active: true,
                rules: [{
                  key: "ResistanceDR",
                  kind: "dr",
                  value: 10,
                  bypass: { logic: "or", traits: ["adamantine"] },
                  poolMax: 15,
                  label: "Stoneskin",
                }],
              },
            },
          ],
        });

        const [pcTok, npcTok] = await canvas.scene.createEmbeddedDocuments("Token", [
          {
            name: "Amiri",
            actorId: pc.id,
            x: 5 * gridPx,
            y: 5 * gridPx,
            disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY,
            sight: { enabled: true, range: 60 },
          },
          {
            name: "Xanthir Secret Boss",
            actorId: secretNpc.id,
            x: 6 * gridPx,
            y: 5 * gridPx,
            disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE,
            displayName: CONST.TOKEN_DISPLAY_MODES.OWNER,
          },
        ]);

        const weapon = pc.items.find((i) => i.name === "Bastard Sword");
        return {
          pcId: pc.id,
          npcId: secretNpc.id,
          pcTokenId: pcTok.id,
          npcTokenId: npcTok.id,
          weaponId: weapon.id,
        };
      });

      // Wait briefly for token replication to Player client
      await new Promise((r) => setTimeout(r, 350));

      // 2. PLAYER opens AltAttackDialogPF and rolls against the hidden NPC!
      const playerRoll = await player.eval(async ({ pcId, weaponId }) => {
        const failures = [];
        let passed = 0;
        const ok = (label, cond) => {
          if (cond) passed += 1;
          else failures.push(`${label}: assertion failed`);
        };
        const waitMs = (ms = 120) => new Promise((r) => setTimeout(r, ms));

        const pc = game.actors.get(pcId);
        ok("player.sees_owned_pc", Boolean(pc && pc.isOwner));

        const dlg = new pf1.applications.actor.AltAttackDialogPF({ actor: pc, strikeId: weaponId, mode: "single" });
        await dlg.render({ force: true });
        await waitMs(140);
        const confirmBtn = dlg.element.querySelector('[data-action="confirmAttack"]');
        ok("player.confirm_enabled", Boolean(confirmBtn && !confirmBtn.disabled));
        if (confirmBtn) {
          confirmBtn.click();
          await waitMs(450);
        }

        // Inspect public attack message from PLAYER's perspective
        const attackMsgs = game.messages.contents.filter((m) => m.flags?.["pf1-next"]?.type === "strike-attack");
        const latest = attackMsgs.at(-1);
        ok("player.attack_message_created", Boolean(latest));
        if (latest) {
          const flags = latest.flags["pf1-next"];
          // Zero secret NPC defenses or resolution leaked in public flags!
          ok("privacy.public_flags_no_resolution", flags.resolution === undefined || flags.resolution === null);
          ok("privacy.public_flags_no_secret_name", !JSON.stringify(flags).includes("Xanthir Secret Boss"));

          // Player must NOT see any GM-only snapshot messages OR any secret NPC data in private GM settings!
          const leakedSnapshots = game.messages.contents.filter((m) => m.flags?.["pf1-next"]?.type === "gm-snapshot");
          ok("privacy.player_sees_zero_gm_snapshots", leakedSnapshots.length === 0);
          const playerSnapStore = game.settings.get("pf1-next", "gmAttackSnapshots") ?? {};
          ok("privacy.player_sees_zero_private_settings_snapshots", !JSON.stringify(playerSnapStore).includes("Xanthir Secret Boss"));

          // Check player chat card DOM: secret name must NOT appear, enemy Apply buttons must be pruned!
          const cardEl = document.querySelector(`li.chat-message[data-message-id="${latest.id}"]`);
          ok("privacy.player_card_dom_present", Boolean(cardEl));
          if (cardEl) {
            const text = cardEl.textContent || "";
            ok("privacy.player_dom_hides_secret_name", !text.includes("Xanthir Secret Boss"));
            const applyBtns = cardEl.querySelectorAll('[data-pf1-next-action="apply-damage"], [data-pf1-next-action="apply-damage-half"], [data-pf1-next-action="apply-clustered-damage"]');
            ok("privacy.player_unowned_apply_pruned", applyBtns.length === 0);
          }
        }

        return { passed, failures, attackMsgId: latest?.id ?? null };
      }, setup);

      // 3. GM verifies hydration, target edit + token deletion + browser reload persistence,
      //    Stoneskin finite DR pool (GM pre-mitigated Apply + 0-net Absorb + recast reset),
      //    Engine-to-Apply parity, and Condition Immunity + v14 seconds duration!
      await new Promise((r) => setTimeout(r, 350));

      const gmPreReload = await gm.eval(async ({ attackMsgId, npcId, npcTokenId }) => {
        const failures = [];
        let passed = 0;
        const ok = (label, cond) => {
          if (cond) passed += 1;
          else failures.push(`${label}: assertion failed`);
        };
        const waitMs = (ms = 180) => new Promise((r) => setTimeout(r, ms));
        await waitMs(250);

        const gmPrivateStore = game.settings.get("pf1-next", "gmAttackSnapshots") ?? {};
        const scopedKey = game.world?.id ? `${game.world.id}:${attackMsgId}` : attackMsgId;
        const snapPayload = gmPrivateStore[scopedKey] ?? null;
        ok("gm.snapshot_private_store_persisted", Boolean(snapPayload));
        ok("gm.snapshot_has_authoritative_resolution", Boolean(snapPayload && snapPayload.resolution?.targetName === "Xanthir Secret Boss"));

        // Wave 3A zero-wire check: WorldSettings DB storage MUST contain ZERO secret boss data or gmAttackSnapshots docs!
        const worldStorage = game.settings.storage?.get?.("world");
        const worldDocs = Array.isArray(worldStorage)
          ? worldStorage
          : (worldStorage?.contents ?? (typeof worldStorage?.values === "function" ? Array.from(worldStorage.values()) : []));
        const worldSerialized = JSON.stringify(worldDocs.map((d) => ({ key: d?.key, value: d?.value })));
        ok("privacy.world_settings_zero_gm_snapshots", !worldDocs.some((d) => d?.key === "pf1-next.gmAttackSnapshots" || d?.key === "pf1.gmAttackSnapshots"));
        ok("privacy.world_settings_zero_secret_boss", !worldSerialized.includes("Xanthir Secret Boss"));

        const cardEl = document.querySelector(`li.chat-message[data-message-id="${attackMsgId}"]`);
        ok("gm.card_dom_present", Boolean(cardEl));
        const preReloadText = cardEl?.textContent || "";
        ok("gm.card_hydrated_with_real_target_name", preReloadText.includes("Xanthir Secret Boss"));

        // Mutate NPC AC drastically via its Natural Armor buff and DELETE the NPC token before reloading GM browser!
        const npc = game.actors.get(npcId);
        const nacBuff = npc.items.find((i) => i.name === "Natural Armor");
        if (nacBuff) {
          await nacBuff.update({
            "system.rules": [{
              key: "FlatModifier",
              selector: "ac",
              value: 35,
              bonusType: "naturalArmor",
              label: "Natural Armor",
            }],
          });
        }
        const tok = canvas.scene.tokens.get(npcTokenId);
        if (tok) await tok.delete();

        return { passed, failures, snapTargetAc: snapPayload?.resolution?.targetAc ?? null };
      }, { attackMsgId: playerRoll.attackMsgId, npcId: setup.npcId, npcTokenId: setup.npcTokenId });

      // Reload GM browser completely to prove client-scoped snapshot survives reload after token deletion!
      // Pause player's headless SwiftShader ticker briefly during reload so Chromium's shared GPU process does not stall navigation.
      await player.page.evaluate(() => globalThis.canvas?.app?.ticker?.stop?.()).catch(() => {});
      try {
        await gm.page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
        await gm.page.waitForFunction(() => Boolean(globalThis.game?.ready && globalThis.canvas?.ready), { timeout: 60000 });
      }
      finally {
        await player.page.evaluate(() => globalThis.canvas?.app?.ticker?.start?.()).catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 500));

      const gmPostReload = await gm.eval(async ({ attackMsgId, npcId }) => {
        const failures = [];
        let passed = 0;
        const ok = (label, cond) => {
          if (cond) passed += 1;
          else failures.push(`${label}: assertion failed`);
        };
        const eq = (label, actual, expected) => {
          if (actual === expected) passed += 1;
          else failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        };

        // Post-reload GM card STILL shows hydrated attack-time snapshot!
        const cardEl = document.querySelector(`li.chat-message[data-message-id="${attackMsgId}"]`);
        ok("gm_reload.card_dom_present", Boolean(cardEl));
        ok("gm_reload.hydrated_survives_reload_and_token_delete", Boolean(cardEl?.textContent?.includes("Xanthir Secret Boss")));

        // ------------------------------------------------------------------
        // Stoneskin finite DR pool: GM pre-mitigated Apply + 0-net Absorb + Recast Reset
        // ------------------------------------------------------------------
        const npc = game.actors.get(npcId);
        const startHp = npc.system.attributes.hp.value;
        const stPoolId = npc.pf1eNext.stage4.derived.defenses.dr?.[0]?.id ?? null;
        ok("stoneskin.pool_key_present", Boolean(stPoolId && stPoolId.length > 0));

        // Hit 1: 12 mundane slashing -> DR 10 absorbs 10 (pool 15 -> 5), 2 net HP damage
        await npc.applyDamage(2, {
          resolveDefenses: false,
          defenseBreakdown: { drPoolUpdates: [{ kind: "dr", id: stPoolId, absorbed: 10, remainingAfter: 5 }] },
        });
        eq("stoneskin.hit1_hp_delta", npc.system.attributes.hp.value, startHp - 2);
        eq("stoneskin.hit1_pool_remaining", npc.getFlag("pf1-next", "drPoolRemaining")?.[stPoolId], 5);

        // Hit 2 (0-net Absorb!): 5 mundane slashing -> DR absorbs 5 (pool 5 -> 0), 0 HP damage!
        await npc.applyDamage(0, {
          resolveDefenses: false,
          defenseBreakdown: { drPoolUpdates: [{ kind: "dr", id: stPoolId, absorbed: 5, remainingAfter: 0 }] },
        });
        eq("stoneskin.hit2_zero_net_hp_unchanged", npc.system.attributes.hp.value, startHp - 2);
        eq("stoneskin.hit2_pool_depleted_to_0", npc.getFlag("pf1-next", "drPoolRemaining")?.[stPoolId], 0);

        // Recast Stoneskin (delete old buff, create fresh buff) -> stale pool pruned & fresh pool = 15!
        const oldBuff = npc.items.find((i) => i.type === "buff" && i.name === "Stoneskin");
        if (oldBuff) await oldBuff.delete();
        await npc.createEmbeddedDocuments("Item", [{
          name: "Stoneskin",
          type: "buff",
          system: {
            active: true,
            rules: [{
              key: "ResistanceDR",
              kind: "dr",
              value: 10,
              bypass: { logic: "or", traits: ["adamantine"] },
              poolMax: 15,
              label: "Stoneskin",
            }],
          },
        }]);
        const newPoolId = npc.pf1eNext.stage4.derived.defenses.dr[0]?.id;
        ok("stoneskin.recast_new_pool_key", Boolean(newPoolId && newPoolId !== stPoolId));
        ok("stoneskin.recast_old_pool_cleared", npc.getFlag("pf1-next", "drPoolRemaining")?.[stPoolId] === undefined);

        // ------------------------------------------------------------------
        // Engine-to-Apply Parity: Half before DR/ER, ER before Vulnerability, Incorporeal, Hardness
        // ------------------------------------------------------------------
        const classesPack = game.packs.get("pf1-next.classes");
        const classIdx = await classesPack.getIndex({ fields: ["name"] });
        const fEntry = classIdx.find((e) => e.name.toLowerCase() === "fighter");
        const fDocParity = (await classesPack.getDocument(fEntry._id)).toObject();
        delete fDocParity._id;
        fDocParity.system.level = 10;

        const parityNpc = await Actor.create({
          name: "Parity Defender",
          type: "npc",
          system: {
            abilities: {
              str: { value: 14 },
              dex: { value: 12 },
              con: { value: 16 },
              int: { value: 10 },
              wis: { value: 10 },
              cha: { value: 10 },
            },
            traits: {
              eres: [{ formula: "10", types: ["fire"] }],
              dv: ["fire"],
              dr: [{ formula: "5", types: ["magic"] }],
            },
          },
          items: [fDocParity],
        });
        const parityStartHp = parityNpc.system.attributes.hp.value;
        // 20 fire vs ER 10 + Fire Vulnerability -> (20 - 10) * 1.5 = 15 HP damage
        await parityNpc.applyDamage(20, {
          damageInstances: [{ amount: 20, damageType: "fire", hitGroup: 0 }],
        });
        eq("parity.er_before_vuln_hp", parityNpc.system.attributes.hp.value, parityStartHp - 15);

        // Half damage (ratio 0.5) on 16 mundane slashing vs DR 5/magic -> floor(16*0.5)=8, minus DR 5 = 3 HP!
        await parityNpc.applyDamage(16, {
          ratio: 0.5,
          damageInstances: [{ amount: 16, damageType: "slashing", enhancementBonus: 0, isMagical: false, hitGroup: 0 }],
        });
        eq("parity.half_before_dr_hp", parityNpc.system.attributes.hp.value, parityStartHp - 18);

        // ------------------------------------------------------------------
        // Rule Element Condition Immunity + PF1 v14 Seconds Duration
        // ------------------------------------------------------------------
        const paladinAuraPc = await Actor.create({
          name: "Fearless Paladin",
          type: "character",
          items: [{
            name: "Aura of Courage",
            type: "feat",
            system: {
              subType: "classFeat",
              rules: [{
                key: "ResistanceDR",
                kind: "immunity",
                conditionOrTraitImmunities: ["fear"],
                label: "Aura of Courage",
              }],
            },
          }],
        });
        const immSet = paladinAuraPc.getConditionImmunities();
        ok("conditions.rule_element_fear_immunity", immSet.has("fear") && immSet.has("frightened"));
        await paladinAuraPc.setConditions({ frightened: true });
        ok("conditions.immune_actor_blocks_frightened", !paladinAuraPc.statuses.has("frightened"));

        // Non-immune actor gets ActiveEffect with v14 duration.seconds = 12
        await parityNpc.setConditions({ shaken: { duration: { value: 12, units: "seconds", expiry: null } } });
        const shakenAe = parityNpc.effects.find((e) => e.statuses?.has("shaken"));
        ok("conditions.non_immune_gets_seconds_duration", Boolean(shakenAe && shakenAe.duration?.seconds === 12));

        // ------------------------------------------------------------------
        // Phase 2/3 Live Foundry E2E: Delay/Ready/AFK Hold, Turn-Start Strip XSS+Action+Cleanup, & Live Archetype Level-Up Sync
        // ------------------------------------------------------------------
        const fDocUxA = (await classesPack.getDocument(fEntry._id)).toObject();
        delete fDocUxA._id;
        fDocUxA.system.level = 5;
        const uxActorA = await Actor.create({
          name: 'E2E <svg onload="globalThis.__pf1Xss=1"> StripPC',
          type: "character",
          flags: {
            "pf1-next": {
              bleedFormula: "2",
            },
          },
          system: {
            abilities: {
              str: { value: 14 },
              dex: { value: 12 },
              con: { value: 14 },
              int: { value: 10 },
              wis: { value: 10 },
              cha: { value: 10 },
            },
            traits: { fastHealing: "5" },
          },
          items: [fDocUxA],
        });
        // Deal 20 damage so uxActorA is alive and strictly below maxHp across Round 1 and Round 2
        await uxActorA.applyDamage(20, { resolveDefenses: false });
        const uxActorB = await Actor.create({
          name: "E2E HoldPartner",
          type: "character",
          system: { attributes: { hp: { value: 25, max: 25 } } },
        });
        const uxCombat = await Combat.create({ scene: canvas.scene?.id ?? null });
        const [cA, cB] = await uxCombat.createEmbeddedDocuments("Combatant", [
          { actorId: uxActorA.id, initiative: 20 },
          { actorId: uxActorB.id, initiative: 10 },
        ]);
        await uxCombat.startCombat();
        await new Promise((r) => setTimeout(r, 120));

        // 1. Delay in Round 1 preserves flat-footed (`hasActed === false`)
        await uxCombat.delayCombatant(cA.id);
        await new Promise((r) => setTimeout(r, 100));
        ok("phase2.delay_preserves_round1_flat_footed", cA.getFlag("pf1-next", "hasActed") === false && cA.getFlag("pf1-next", "turnPark")?.kind === "delay");

        // 1b. Live Foundry v14 same-index Act Now ("after" cB) with real Socket.IO JSON round-trip:
        //     cA moves from index 0 (before cB) to index 1 (after cB) -> cA becomes active with hasActed=true
        //     AND cB's `target-turn-end` ActiveEffect expires on the live Foundry v14 server!
        const [endTurnProbe] = await uxActorB.createEmbeddedDocuments("ActiveEffect", [{
          name: "Live Delay End-Turn Probe",
          flags: {
            "pf1-next": {
              expiryTiming: "target-turn-end",
              expiresOnRound: uxCombat.round,
              originCombatId: uxCombat.id,
              targetAnchor: { combatantId: cB.id, actorUuid: uxActorB.uuid },
            },
          },
        }]);
        const actAfterRes = await uxCombat.actFromDelay(cA.id, "after");
        await new Promise((r) => setTimeout(r, 150));
        ok(
          "phase2.delay_act_now_after_same_index_expires_departing_turn_end",
          Boolean(
            actAfterRes
            && uxCombat.combatant?.id === cA.id
            && cA.getFlag("pf1-next", "hasActed") === true
            && !cA.getFlag("pf1-next", "turnPark")
            && !uxActorB.effects.get(endTurnProbe.id),
          ),
        );

        // 1c. Live Foundry v14 "before"-placement Act Now -> nextTurn back to cB:
        //     - Fires cA's native `_onEndTurn`
        //     - Suppresses BOTH PF1 turn-start (preserves `aoosUsed === 1`) AND Foundry native `_onStartTurn` / `_clearMovementHistoryOnStartTurn` on cB!
        await uxCombat.update({ turn: uxCombat.turns.findIndex((t) => t.id === cB.id) });
        await new Promise((r) => setTimeout(r, 80));
        await cB.update({ "flags.pf1-next.aoosUsed": 1 });
        await cA.update({ "flags.pf1-next.turnPark": { kind: "delay", round: uxCombat.round, originalInit: cA.initiative, deferredTurnStart: false } });
        const actBeforeRes = await uxCombat.actFromDelay(cA.id, "before");
        await new Promise((r) => setTimeout(r, 120));
        const nativeEndTurnIds = [];
        const nativeStartTurnIds = [];
        let nativeMoveHistoryClears = 0;
        const origOnEndTurn = uxCombat._onEndTurn.bind(uxCombat);
        const origOnStartTurn = uxCombat._onStartTurn.bind(uxCombat);
        const origClearMoveHistory = uxCombat._clearMovementHistoryOnStartTurn.bind(uxCombat);
        uxCombat._onEndTurn = async (comb, ctx) => {
          nativeEndTurnIds.push(comb?.id);
          return origOnEndTurn(comb, ctx);
        };
        uxCombat._onStartTurn = async (comb, ctx) => {
          nativeStartTurnIds.push(comb?.id);
          return origOnStartTurn(comb, ctx);
        };
        uxCombat._clearMovementHistoryOnStartTurn = async (comb, ctx) => {
          nativeMoveHistoryClears += 1;
          return origClearMoveHistory(comb, ctx);
        };
        try {
          await uxCombat.nextTurn();
          await new Promise((r) => setTimeout(r, 150));
        }
        finally {
          uxCombat._onEndTurn = origOnEndTurn;
          uxCombat._onStartTurn = origOnStartTurn;
          uxCombat._clearMovementHistoryOnStartTurn = origClearMoveHistory;
        }
        ok(
          "phase2.delay_act_now_before_resumes_interrupted_without_double_turn_start",
          Boolean(
            actBeforeRes
            && uxCombat.combatant?.id === cB.id
            && cB.getFlag("pf1-next", "aoosUsed") === 1
            && nativeEndTurnIds.includes(cA.id)
            && !nativeStartTurnIds.includes(cB.id)
            && nativeMoveHistoryClears === 0,
          ),
        );
        await cA.update({ initiative: 20 });
        await new Promise((r) => setTimeout(r, 60));

        // 2. Ready + triggerReady on LOWER-initiative readier (cB=10) interrupting HIGHER-initiative active (cA=20)
        //    must keep `combat.combatant.id === cA.id` (re-indexing `combat.turn` cleanly!)
        await uxCombat.update({ turn: uxCombat.turns.findIndex((t) => t.id === cA.id) });
        await new Promise((r) => setTimeout(r, 80));
        await uxCombat.readyCombatant(cB.id, "Actor A moves");
        const activeIdBeforeReady = uxCombat.combatant?.id;
        const activeInitBeforeReady = Number(uxCombat.combatant?.initiative ?? 0);
        const readyRes = await uxCombat.triggerReady(cB.id);
        await new Promise((r) => setTimeout(r, 80));
        ok(
          "phase2.ready_triggers_before_without_turn_jump",
          Boolean(
            readyRes
            && readyRes.newInitiative > activeInitBeforeReady
            && uxCombat.combatant?.id === activeIdBeforeReady,
          ),
        );

        // 3. AFK Hold -> Run Held Turn -> nextTurn returns to interrupted combatant cleanly
        await uxCombat.update({ turn: 0 });
        await uxCombat.holdCombatant(uxCombat.combatant.id);
        const heldId = uxCombat.combatants.find((c) => c.getFlag("pf1-next", "turnPark")?.kind === "hold")?.id;
        ok("phase2.afk_hold_parks_combatant", Boolean(heldId));
        const interruptedBeforeRun = uxCombat.combatant?.id;
        if (heldId) {
          await uxCombat.runHeldTurn(heldId);
          ok("phase2.run_held_turn_jumps_and_sets_return_ptr", uxCombat.combatant?.id === heldId && uxCombat.getFlag("pf1-next", "resumeAfterHeld")?.combatantId === interruptedBeforeRun);
          await uxCombat.nextTurn();
          ok("phase2.next_turn_resumes_interrupted_combatant", uxCombat.combatant?.id === interruptedBeforeRun && !uxCombat.getFlag("pf1-next", "resumeAfterHeld"));
        }

        // 3b. AFK Hold on LAST runnable combatant wraps round AND advances worldTime by +6s via v14 worldTime.delta
        const lastTurnIdx = uxCombat.turns.length - 1;
        await uxCombat.update({ turn: lastTurnIdx });
        const roundBeforeWrap = uxCombat.round;
        const timeBeforeWrap = game.time.worldTime;
        let sawCombatRoundHook = false;
        const hookId = globalThis.Hooks.once("combatRound", () => {
          sawCombatRoundHook = true;
        });
        await uxCombat.holdCombatant(uxCombat.combatant.id);
        await new Promise((r) => setTimeout(r, 120));
        globalThis.Hooks.off("combatRound", hookId);
        ok(
          "phase2.afk_hold_wrap_advances_world_time_and_hook",
          uxCombat.round === roundBeforeWrap + 1 && game.time.worldTime >= timeBeforeWrap + 6 && sawCombatRoundHook,
        );
        // Clear hold flag on wrapped combatant before Turn-Start Strip check
        for (const c of uxCombat.combatants) {
          if (c.getFlag("pf1-next", "turnPark")) await c.unsetFlag("pf1-next", "turnPark");
        }

        // 3c. Real live Foundry DOM Apply -> Undo -> Apply round-trip on dotted Actor.<id> UUID (v14 ForcedReplacement!)
        const waitForCond = async (predicate, maxTries = 25, stepMs = 50) => {
          for (let i = 0; i < maxTries; i += 1) {
            if (predicate()) return true;
            await new Promise((r) => setTimeout(r, stepMs));
          }
          return predicate();
        };
        const hpBeforeLiveApply = uxActorB.system.attributes.hp.value;
        const liveCardMsg = await ChatMessage.create({
          content: `<div class="pf1-next-card"><button type="button" data-action="applyDamageNext" data-attack-index="0" data-target-uuid="${uxActorB.uuid}" data-value="5" data-ratio="1">Apply</button><span data-undo-slot="0"></span></div>`,
          flags: {
            "pf1-next": {
              type: "damage-card",
            },
          },
        });
        await waitForCond(() => Boolean(document.querySelector(`li.chat-message[data-message-id="${liveCardMsg.id}"] [data-action="applyDamageNext"]`)));
        const liveCardDom = document.querySelector(`li.chat-message[data-message-id="${liveCardMsg.id}"]`);
        const liveApplyBtn = liveCardDom?.querySelector?.('[data-action="applyDamageNext"]');
        ok("phase2.live_card_apply_btn_rendered", Boolean(liveApplyBtn));
        if (liveApplyBtn) {
          liveApplyBtn.click();
          await waitForCond(() => uxActorB.system.attributes.hp.value === hpBeforeLiveApply - 5 && Boolean(liveCardDom?.querySelector?.(".pf1-next-card__undo-btn")));
          const hpAfterApply1 = uxActorB.system.attributes.hp.value;
          const opsAfterApply1 = Object.keys(uxActorB.getFlag("pf1-next", "appliedOps")?.ids ?? {});
          const btnsAfterApply1 = Object.keys(liveCardMsg.getFlag("pf1-next", "appliedButtons") ?? {});
          const liveUndoBtn = liveCardDom?.querySelector?.(".pf1-next-card__undo-btn");
          ok(
            "phase2.dotted_uuid_live_apply_commits_receipt_and_btn",
            hpAfterApply1 === hpBeforeLiveApply - 5
            && opsAfterApply1.some((k) => k.includes(liveCardMsg.id))
            && btnsAfterApply1.length > 0
            && Boolean(liveUndoBtn),
          );
          if (liveUndoBtn) {
            liveUndoBtn.click();
            await waitForCond(() => uxActorB.system.attributes.hp.value === hpBeforeLiveApply && Object.keys(liveCardMsg.getFlag("pf1-next", "appliedButtons") ?? {}).length === 0);
            const hpAfterUndo = uxActorB.system.attributes.hp.value;
            const opsAfterUndo = Object.keys(uxActorB.getFlag("pf1-next", "appliedOps")?.ids ?? {});
            const btnsAfterUndo = Object.keys(liveCardMsg.getFlag("pf1-next", "appliedButtons") ?? {});
            ok(
              "phase2.dotted_uuid_live_undo_clears_receipt_and_btn",
              hpAfterUndo === hpBeforeLiveApply
              && !opsAfterUndo.some((k) => k.includes(liveCardMsg.id))
              && btnsAfterUndo.length === 0,
            );
            // Re-click Apply after Undo -> MUST re-apply cleanly without duplicate block!
            liveApplyBtn.click();
            await waitForCond(() => uxActorB.system.attributes.hp.value === hpBeforeLiveApply - 5);
            ok(
              "phase2.dotted_uuid_live_reapply_after_undo",
              uxActorB.system.attributes.hp.value === hpBeforeLiveApply - 5,
            );
          }
        }

        // 4. Turn-Start Strip XSS safety + no duplicate Fast Healing (auto-resolved by clock) + live Bleed click + deleteCombat cleanup
        await uxCombat.update({ round: (uxCombat.round ?? 1) + 1, turn: uxCombat.turns.findIndex((t) => t.id === cA.id) });
        let stripDom = null;
        for (let i = 0; i < 15 && !stripDom; i += 1) {
          await new Promise((r) => setTimeout(r, 80));
          stripDom = document.querySelector(".pf1-next-turn-strip");
        }
        ok("phase2.turn_strip_no_xss_execution", !globalThis.__pf1Xss && Boolean(stripDom) && !stripDom.innerHTML.includes("<svg"));
        const dupFhBtn = stripDom?.querySelector?.('[data-prompt-kind="fast-healing"]');
        ok("phase2.turn_strip_no_duplicate_fast_healing", !dupFhBtn);
        const bleedBtn = stripDom?.querySelector?.('[data-prompt-kind="bleed"]');
        ok("phase2.turn_strip_bleed_button_present", Boolean(bleedBtn));
        if (bleedBtn) {
          const hpBeforeBleed = uxActorA.system.attributes.hp.value;
          bleedBtn.click();
          await new Promise((r) => setTimeout(r, 160));
          ok("phase2.turn_strip_bleed_applies_damage", uxActorA.system.attributes.hp.value < hpBeforeBleed);
        }
        await uxCombat.delete();
        await new Promise((r) => setTimeout(r, 60));
        ok("phase2.turn_strip_clears_on_delete_combat", !document.querySelector(".pf1-next-turn-strip"));

        await uxActorA.delete();
        await uxActorB.delete();

        await paladinAuraPc.delete();
        await parityNpc.delete();
        await npc.delete();

        return { passed, failures };
      }, { attackMsgId: playerRoll.attackMsgId, npcId: setup.npcId });

      // Clean up player PC
      await gm.eval(async ({ pcId }) => {
        const pc = game.actors.get(pcId);
        if (pc) await pc.delete();
      }, { pcId: setup.pcId });

      const allFailures = [
        ...playerRoll.failures,
        ...gmPreReload.failures,
        ...gmPostReload.failures,
      ];
      const totalPassed = playerRoll.passed + gmPreReload.passed + gmPostReload.passed;

      return {
        ok: allFailures.length === 0,
        passedChecks: totalPassed,
        failedChecks: allFailures.length,
        failures: allFailures,
        details: {
          playerChecks: playerRoll.passed,
          gmPreReloadChecks: gmPreReload.passed,
          gmPostReloadChecks: gmPostReload.passed,
        },
      };
    },
  });
}

runShardIfMain(import.meta.url, runShardC, 30103);
