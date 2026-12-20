/**
 * Shard I (Port 30109): Simultaneous Dual-Client (GM + Player) Live Foundry v14
 * Stage 2 & Stage 3 Apps Verification:
 * - GM Party Monitor & Encounter Balance Tuner (`AltPartyMonitorAppPF`, edge tab, blind group roll)
 * - GM Legacy `pf1` Migration Workbench (`AltMigrationWorkbenchAppPF`, dry-run, commit, lossless rollback)
 * - Polymorph & Wild Shape Manager (`AltPolymorphAppPF`, Record-keyed `changes`/`actions`, live update & revert)
 * - Per-Character Undo/Redo (`AltResourceHistoryAppPF`, PC flag persistence vs Zero-Wire L7.1 GM client NPC store)
 * - GM Disbelief Tracker Launcher initialization (`pf1.applications.disbeliefTrackerLauncher`)
 * - Player-client denial & privacy checks (edge tab absent, launchers denied, Zero-Wire NPC history, blind roll hidden)
 *
 * Wave-2 hookup (do NOT edit `tools/foundry-harness/run-all.mjs` in Wave 1):
 *   { id: "I", name: "shard-i-stage2-3-apps", file: "tests/e2e-foundry/shard-i-stage2-3-apps.mjs", port: 30109 },
 */
import { runShard, runShardIfMain } from "./_shared.mjs";

export async function runShardI(port = 30109) {
  return runShard({
    name: "shard-i-stage2-3-apps",
    worldId: "pf1e-next-harness-s9",
    port,
    joinPlayer: true,
    fn: async ({ gm, player }) => {
      await gm.resetArena();

      // 1. Seed a player-owned PC and a GM-only hostile NPC on the active scene.
      const setup = await gm.eval(async () => {
        const gridPx = canvas.scene.grid.size || 100;
        const playerUser = game.users.find((u) => !u.isGM);
        if (!playerUser) throw new Error("No player user found in harness world");

        const classesPack = game.packs.get("pf1-next.classes");
        const classIdx = await classesPack.getIndex({ fields: ["name"] });
        const fEntry = classIdx.find((e) => e.name.toLowerCase() === "fighter");
        if (!fEntry) throw new Error("Fighter class not found in pf1-next.classes pack");

        const fDocPc = (await classesPack.getDocument(fEntry._id)).toObject();
        delete fDocPc._id;
        fDocPc.system.level = 6;

        const fDocNpc = foundry.utils.deepClone(fDocPc);
        fDocNpc.system.level = 4;

        const pc = await Actor.create({
          name: "E2E Party Fighter",
          type: "character",
          ownership: { default: 0, [playerUser.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
          system: {
            traits: { size: "med" },
            abilities: {
              str: { value: 18 },
              dex: { value: 14 },
              con: { value: 16 },
              int: { value: 10 },
              wis: { value: 12 },
              cha: { value: 10 },
            },
          },
          items: [fDocPc],
        });

        const npc = await Actor.create({
          name: "E2E Goblin Raider",
          type: "npc",
          ownership: { default: 0 },
          system: {
            traits: { size: "sm" },
            abilities: {
              str: { value: 14 },
              dex: { value: 16 },
              con: { value: 12 },
              int: { value: 10 },
              wis: { value: 10 },
              cha: { value: 8 },
            },
          },
          items: [fDocNpc],
        });

        const [pcTok, npcTok] = await canvas.scene.createEmbeddedDocuments("Token", [
          {
            name: "E2E Party Fighter",
            actorId: pc.id,
            x: 4 * gridPx,
            y: 4 * gridPx,
            disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY,
            sight: { enabled: true, range: 60 },
          },
          {
            name: "E2E Goblin Raider",
            actorId: npc.id,
            x: 6 * gridPx,
            y: 4 * gridPx,
            disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE,
            displayName: CONST.TOKEN_DISPLAY_MODES.OWNER,
          },
        ]);

        return {
          pcId: pc.id,
          pcUuid: pc.uuid,
          npcId: npc.id,
          npcUuid: npc.uuid,
          pcTokenId: pcTok.id,
          npcTokenId: npcTok.id,
          playerUserId: playerUser.id,
        };
      });

      await new Promise((r) => setTimeout(r, 350));

      // 2. GM client live Foundry v14 checks for all Stage 2 & Stage 3 apps.
      const gmChecks = await gm.eval(async ({ pcId, npcId, npcUuid }) => {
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
        const waitForCond = async (predicate, maxTries = 40, stepMs = 50) => {
          for (let i = 0; i < maxTries; i += 1) {
            if (predicate()) return true;
            await new Promise((r) => setTimeout(r, stepMs));
          }
          return predicate();
        };
        const isRecordObject = (val) => val !== null && typeof val === "object" && !Array.isArray(val);

        const pc = game.actors.get(pcId);
        const npc = game.actors.get(npcId);
        ok("setup.pc_and_npc_present", Boolean(pc && npc));

        // ------------------------------------------------------------------
        // A. Party Monitor (`AltPartyMonitorAppPF`)
        // ------------------------------------------------------------------
        const pmUi = pf1.applications.partyMonitorUI;
        ok("party_monitor.controller_registered", Boolean(pmUi && pmUi.isRegistered === true));
        const edgeTab = document.getElementById("pf1-pm-edge-tab");
        ok("party_monitor.gm_edge_tab_present", Boolean(edgeTab));

        const pmApp = pmUi.open();
        ok("party_monitor.app_opened", Boolean(pmApp));
        const pmRendered = await waitForCond(() => Boolean(document.querySelector("#pf1-next-party-monitor .pf1-next-party-monitor")));
        ok("party_monitor.window_rendered", pmRendered);

        const pmPartyText = document.querySelector("#pf1-next-party-monitor")?.textContent ?? "";
        ok("party_monitor.party_tab_lists_pc", pmPartyText.includes("E2E Party Fighter"));

        if (pmApp) {
          await pmApp.switchTab("tuner");
          const tunerRendered = await waitForCond(() => Boolean(document.querySelector("#pf1-next-party-monitor .pf1-pm-tuner")));
          ok("party_monitor.tuner_tab_rendered", tunerRendered);
          const pmTunerText = document.querySelector("#pf1-next-party-monitor .pf1-pm-tuner")?.textContent ?? "";
          ok("party_monitor.tuner_lists_scene_enemy", pmTunerText.includes("E2E Goblin Raider"));

          await pmApp.switchTab("party");
          const rollResult = await pmApp.triggerSecretGroupRoll("perception", { dc: 15 });
          ok("party_monitor.secret_roll_returned", Boolean(rollResult && rollResult.blind === true && rollResult.gmOnly === true));
        }

        await waitForCond(() => game.messages.contents.some((m) => m.flags?.["pf1-next"]?.isSecretGroupRoll === true));
        const secretMsg = game.messages.contents.findLast((m) => m.flags?.["pf1-next"]?.isSecretGroupRoll === true);
        const gmIds = new Set(game.users.filter((u) => u.isGM).map((u) => u.id));
        ok("party_monitor.secret_msg_created", Boolean(secretMsg));
        if (secretMsg) {
          eq("party_monitor.secret_msg_blind", secretMsg.blind, true);
          eq("party_monitor.secret_msg_visible_to_players_false", secretMsg.flags?.["pf1-next"]?.visibleToPlayers, false);
          ok(
            "party_monitor.secret_msg_gm_only_whisper",
            Array.isArray(secretMsg.whisper)
            && secretMsg.whisper.length > 0
            && secretMsg.whisper.every((id) => gmIds.has(id)),
          );
          eq("party_monitor.secret_msg_flag_blind", secretMsg.flags?.["pf1-next"]?.blind, true);
          eq("party_monitor.secret_msg_flag_gm_only", secretMsg.flags?.["pf1-next"]?.gmOnly, true);
        }

        pmUi.close();

        // ------------------------------------------------------------------
        // B. Migration Workbench (`AltMigrationWorkbenchAppPF`)
        // ------------------------------------------------------------------
        const mwUi = pf1.applications.migrationWorkbenchUI;
        ok("migration_workbench.controller_registered", Boolean(mwUi && mwUi.isRegistered === true));
        const mwApp = mwUi.open();
        ok("migration_workbench.app_opened", Boolean(mwApp));
        const mwRendered = await waitForCond(() => Boolean(document.querySelector("#pf1-next-migration-workbench .pf1-next-migration-workbench")));
        ok("migration_workbench.window_rendered", mwRendered);

        const actorCountBefore = game.actors.size;
        const legacyActorJson = {
          _id: "legacy-actor-001",
          name: "Legacy Imported Hero",
          type: "character",
          system: {
            abilities: {
              str: { value: 16 },
              dex: { value: 12 },
              con: { value: 14 },
              int: { value: 10 },
              wis: { value: 10 },
              cha: { value: 10 },
            },
          },
          flags: {
            pf1: {
              customNote: "migrated-note-sentinel",
            },
          },
        };

        let importedActorId = null;
        if (mwApp) {
          const previewRes = await mwApp.loadExportObject(legacyActorJson);
          ok("migration_workbench.dry_run_ok", previewRes?.ok === true && previewRes?.dryRun === true);
          ok("migration_workbench.dry_run_has_backup", previewRes?.summary?.hasLegacyBackupSnapshot === true);
          eq("migration_workbench.dry_run_zero_actor_writes", game.actors.size, actorCountBefore);
          ok("migration_workbench.dry_run_actor_not_created", !game.actors.some((a) => a.name === "Legacy Imported Hero"));

          const commitRes = await mwApp.commitStagedImport();
          ok("migration_workbench.commit_ok", commitRes?.ok === true && commitRes?.createdActorsCount === 1);
          const created = game.actors.find((a) => a.name === "Legacy Imported Hero");
          ok("migration_workbench.created_actor_exists", Boolean(created));
          if (created) {
            importedActorId = created.id;
            ok(
              "migration_workbench.created_actor_valid_v14_id",
              /^[A-Za-z0-9]{16}$/.test(created.id) && created.id !== "legacy-actor-001",
            );
            const backup = created.getFlag("pf1-next", "legacyBackup");
            ok(
              "migration_workbench.created_actor_legacy_backup_present",
              Boolean(backup && backup._id === "legacy-actor-001"),
            );
            eq(
              "migration_workbench.created_actor_custom_note_copied",
              created.getFlag("pf1-next", "customNote"),
              "migrated-note-sentinel",
            );

            const rollbackRes = await mwApp.rollbackDocument("Actor", created.id, { confirmed: true });
            ok("migration_workbench.rollback_ok", rollbackRes?.ok === true);
            ok("migration_workbench.rollback_clears_legacy_backup", created.getFlag("pf1-next", "legacyBackup") === undefined);
            ok("migration_workbench.rollback_clears_copied_custom_note", created.getFlag("pf1-next", "customNote") === undefined);
            eq("migration_workbench.rollback_preserves_legacy_pf1_flag", created.flags?.pf1?.customNote, "migrated-note-sentinel");
          }
        }

        if (importedActorId) {
          const toDelete = game.actors.get(importedActorId);
          if (toDelete) await toDelete.delete();
        }
        mwUi.close();

        // ------------------------------------------------------------------
        // C. Polymorph Manager (`AltPolymorphAppPF`)
        // ------------------------------------------------------------------
        const polyUi = pf1.applications.polymorphUI;
        ok("polymorph.controller_registered", Boolean(polyUi && polyUi.isRegistered === true));
        const origSize = pc.system.traits.size?.base ?? pc.system.traits.size;
        const polyApp = polyUi.open(pc);
        ok("polymorph.app_opened", Boolean(polyApp));
        const polyRendered = await waitForCond(() => Boolean(document.querySelector(`#pf1-next-polymorph-manager-${pc.id}`)));
        ok("polymorph.window_rendered", polyRendered);

        if (polyApp) {
          const applyRes = await polyApp.applySelectedForm("beast-shape-2-tiger");
          ok("polymorph.apply_tiger_ok", applyRes?.applied === true);
          eq("polymorph.size_changed_to_lg", pc.system.traits.size?.base ?? pc.system.traits.size, "lg");

          const managedItems = pc.items.filter((i) => i.getFlag("pf1-next", "polymorphManaged") === true);
          const buffItem = managedItems.find((i) => i.type === "buff");
          const attackItems = managedItems.filter((i) => i.type === "attack");
          ok("polymorph.managed_buff_created", Boolean(buffItem));
          ok("polymorph.managed_natural_attacks_created", attackItems.length >= 1);

          if (buffItem) {
            const rawChanges = buffItem._source?.system?.changes;
            ok(
              "polymorph.buff_changes_record_keyed",
              isRecordObject(rawChanges) && Object.keys(rawChanges).length > 0,
            );
            let buffUpdateOk = false;
            try {
              await buffItem.update({ "system.active": false });
              buffUpdateOk = buffItem.system.active === false;
            }
            catch (err) {
              failures.push(`polymorph.buff_update_threw: ${err?.message ?? String(err)}`);
            }
            ok("polymorph.buff_toggle_active_false_ok", buffUpdateOk);
          }

          if (attackItems.length > 0) {
            const allActionsRecordKeyed = attackItems.every((atk) => {
              const rawActions = atk._source?.system?.actions;
              return isRecordObject(rawActions) && Object.keys(rawActions).length > 0;
            });
            ok("polymorph.attack_actions_record_keyed", allActionsRecordKeyed);
          }

          const revertRes = await polyApp.revertCurrentForm();
          ok("polymorph.revert_ok", revertRes?.reverted === true);
          eq("polymorph.size_restored", pc.system.traits.size?.base ?? pc.system.traits.size, origSize);
          eq(
            "polymorph.managed_items_deleted_on_revert",
            pc.items.filter((i) => i.getFlag("pf1-next", "polymorphManaged") === true).length,
            0,
          );
        }

        polyUi.close(pc);

        // ------------------------------------------------------------------
        // D. Per-Character Undo/Redo (`AltResourceHistoryAppPF`) & Zero-Wire L7.1
        // ------------------------------------------------------------------
        const rhUi = pf1.applications.resourceHistoryUI;
        ok("history.controller_registered", Boolean(rhUi && rhUi.isRegistered === true));
        eq(
          "history.gm_npc_setting_scope_client",
          game.settings.settings.get("pf1-next.gmNpcResourceHistory")?.scope,
          "client",
        );

        const pcHistApp = rhUi.open(pc);
        ok("history.pc_app_opened", Boolean(pcHistApp));
        const pcStartHp = pc.system.attributes.hp.value;
        const pcDamagedHp = pcStartHp - 5;
        await pc.update({ "system.attributes.hp.value": pcDamagedHp });
        const pcRec = await rhUi.record(pc, {
          label: "PC HP Loss",
          actorUuid: pc.uuid,
          changes: [{ category: "hp", key: "hp.value", before: pcStartHp, after: pcDamagedHp }],
        });
        ok("history.pc_record_ok", pcRec?.ok === true && pcRec?.recorded === true && pcRec?.isNpc === false);
        const pcFlag = pc.getFlag("pf1-next", "resourceHistory");
        ok("history.pc_flag_persisted", Boolean(pcFlag && Array.isArray(pcFlag.undoStack) && pcFlag.undoStack.length >= 1));

        const pcUndo = await rhUi.undo(pc);
        ok("history.pc_undo_ok", pcUndo?.ok === true && pc.system.attributes.hp.value === pcStartHp);
        const pcRedo = await rhUi.redo(pc);
        ok("history.pc_redo_ok", pcRedo?.ok === true && pc.system.attributes.hp.value === pcDamagedHp);
        await pcHistApp?.close?.();

        const npcStartHp = npc.system.attributes.hp.value;
        const npcDamagedHp = npcStartHp - 7;
        await npc.update({ "system.attributes.hp.value": npcDamagedHp });
        const npcRec = await rhUi.record(npc, {
          label: "NPC Secret HP Loss",
          actorUuid: npc.uuid,
          changes: [{ category: "hp", key: "hp.value", before: npcStartHp, after: npcDamagedHp }],
        });
        ok("history.npc_record_ok", npcRec?.ok === true && npcRec?.recorded === true && npcRec?.isNpc === true);
        ok("history.npc_flag_strictly_undefined", npc.getFlag("pf1-next", "resourceHistory") === undefined);

        const gmNpcStore = game.settings.get("pf1-next", "gmNpcResourceHistory") ?? {};
        const hasNpcStoreEntry = Object.entries(gmNpcStore).some(
          ([k, v]) => k.includes(npcId) || v?.actorUuid === npcUuid,
        );
        ok("history.npc_stored_in_gm_client_setting", hasNpcStoreEntry);

        const worldStorage = game.settings.storage?.get?.("world");
        const worldDocs = Array.isArray(worldStorage)
          ? worldStorage
          : (worldStorage?.contents ?? (typeof worldStorage?.values === "function" ? Array.from(worldStorage.values()) : []));
        ok(
          "history.world_settings_zero_gm_npc_history",
          !worldDocs.some((d) => d?.key === "pf1-next.gmNpcResourceHistory" || d?.key === "pf1.gmNpcResourceHistory"),
        );

        const npcUndo = await rhUi.undo(npc);
        ok("history.npc_undo_ok", npcUndo?.ok === true && npc.system.attributes.hp.value === npcStartHp);
        const npcRedo = await rhUi.redo(npc);
        ok("history.npc_redo_ok", npcRedo?.ok === true && npc.system.attributes.hp.value === npcDamagedHp);

        // ------------------------------------------------------------------
        // E. GM Disbelief Tracker Launcher
        // ------------------------------------------------------------------
        const disbeliefLauncher = pf1.applications.disbeliefTrackerLauncher;
        ok(
          "disbelief.launcher_initialized",
          Boolean(
            disbeliefLauncher
            && disbeliefLauncher.attached === true
            && typeof disbeliefLauncher.invokeForPlaceable === "function",
          ),
        );

        return {
          passed,
          failures,
          secretMsgId: secretMsg?.id ?? null,
        };
      }, setup);

      await new Promise((r) => setTimeout(r, 350));

      // 3. Player client live Foundry v14 security & Zero-Wire privacy checks.
      const playerChecks = await player.eval(async ({ npcId, npcUuid, secretMsgId }) => {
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

        // Party Monitor strictly absent & denied on Player client
        eq("player.party_monitor_edge_tab_absent", document.getElementById("pf1-pm-edge-tab"), null);
        eq("player.party_monitor_not_registered", pf1.applications.partyMonitorUI.isRegistered, false);
        eq("player.party_monitor_open_denied", pf1.applications.partyMonitorUI.open(), null);

        // Migration Workbench strictly denied on Player client
        eq("player.migration_workbench_not_registered", pf1.applications.migrationWorkbenchUI.isRegistered, false);
        eq("player.migration_workbench_open_denied", pf1.applications.migrationWorkbenchUI.open(), null);

        // Zero-Wire L7.1: NPC resource history strictly absent & denied on Player client
        const playerNpc = game.actors.get(npcId) ?? null;
        if (playerNpc) {
          ok("player.npc_flag_resource_history_undefined", playerNpc.flags?.["pf1-next"]?.resourceHistory === undefined);
          ok("player.npc_get_flag_resource_history_undefined", playerNpc.getFlag?.("pf1-next", "resourceHistory") === undefined);
        }
        else {
          ok("player.unowned_npc_hidden_or_no_flag", true);
        }

        const playerNpcStore = game.settings.get("pf1-next", "gmNpcResourceHistory") ?? {};
        const npcLeakedToPlayer = Object.entries(playerNpcStore).some(
          ([k, v]) => k.includes(npcId) || v?.actorUuid === npcUuid,
        );
        eq("player.gm_npc_setting_zero_entries_for_gm_npc", npcLeakedToPlayer, false);

        const targetNpcLike = playerNpc ?? { id: npcId, uuid: npcUuid, type: "npc", isOwner: false, flags: {} };
        eq("player.npc_history_open_denied", pf1.applications.resourceHistoryUI.open(targetNpcLike), null);
        const deniedUndo = await pf1.applications.resourceHistoryUI.undo(targetNpcLike);
        ok("player.npc_history_undo_denied", deniedUndo?.ok === false && deniedUndo?.denied === true);
        const deniedRedo = await pf1.applications.resourceHistoryUI.redo(targetNpcLike);
        ok("player.npc_history_redo_denied", deniedRedo?.ok === false && deniedRedo?.denied === true);
        const deniedRecord = await pf1.applications.resourceHistoryUI.record(targetNpcLike, {
          label: "Unauthorized Probe",
          actorUuid: npcUuid,
          changes: [{ category: "hp", key: "hp.value", before: 10, after: 5 }],
        });
        ok("player.npc_history_record_denied", deniedRecord?.ok === false && deniedRecord?.denied === true);

        // Blind group roll must NOT be readable as unblinded public text by Player
        ok("player.secret_msg_id_present", Boolean(secretMsgId));
        const candidateMsgs = game.messages.contents.filter(
          (m) => m.id === secretMsgId || m.flags?.["pf1-next"]?.isSecretGroupRoll === true,
        );
        const leakedBlindRoll = candidateMsgs.some((m) => {
          if (m.blind !== true) return true;
          if (m.flags?.["pf1-next"]?.visibleToPlayers !== false) return true;
          const cardEl = document.querySelector(`li.chat-message[data-message-id="${m.id}"]`);
          if (!cardEl) return false;
          const text = cardEl.textContent ?? "";
          return Boolean(cardEl.querySelector(".pf1-pm-chat-secret-roll"))
            || text.includes("GM Blind")
            || text.includes("E2E Party Fighter");
        });
        eq("player.blind_group_roll_not_readable", leakedBlindRoll, false);

        return { passed, failures };
      }, { npcId: setup.npcId, npcUuid: setup.npcUuid, secretMsgId: gmChecks.secretMsgId });

      // 4. Clean up seeded actors and tokens.
      await gm.eval(async ({ pcId, npcId, pcTokenId, npcTokenId }) => {
        const tokIds = [pcTokenId, npcTokenId].filter((id) => canvas.scene.tokens.has(id));
        if (tokIds.length > 0) await canvas.scene.deleteEmbeddedDocuments("Token", tokIds);
        const pc = game.actors.get(pcId);
        if (pc) await pc.delete();
        const npc = game.actors.get(npcId);
        if (npc) await npc.delete();
      }, setup);

      const allFailures = [...gmChecks.failures, ...playerChecks.failures];
      const totalPassed = gmChecks.passed + playerChecks.passed;

      return {
        ok: allFailures.length === 0,
        passedChecks: totalPassed,
        failedChecks: allFailures.length,
        failures: allFailures,
        details: {
          gmChecks: gmChecks.passed,
          playerChecks: playerChecks.passed,
        },
      };
    },
  });
}

runShardIfMain(import.meta.url, runShardI, 30109);
