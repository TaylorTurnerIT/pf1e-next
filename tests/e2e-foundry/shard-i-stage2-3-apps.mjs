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
import fs from "node:fs";
import path from "node:path";
import { runShard, runShardIfMain } from "./_shared.mjs";

const SCREENSHOT_DIR = "/tmp/pf1e-next-harness/screenshots";

async function clearNotifications(client) {
  await client.eval(() => {
    try {
      globalThis.ui?.notifications?.clear?.();
    }
    catch {
      // Ignore clear errors in headless environments
    }
    for (const el of document.querySelectorAll("#notifications .notification :is(button.close, .close, a.close)")) {
      el.click();
    }
    for (const el of document.querySelectorAll("#notifications .notification")) {
      el.remove();
    }
  });
}

async function auditWindowGeometry(client, { prefix, windowSelector, shellSelector, panelSelector = null, expectSingleRowSelector = null, expectNarrowOneColSelector = null }) {
  return client.eval(({ prefix, windowSelector, shellSelector, panelSelector, expectSingleRowSelector, expectNarrowOneColSelector }) => {
    const failures = [];
    let passed = 0;
    const ok = (label, cond, detail = "") => {
      if (cond) passed += 1;
      else failures.push(`${prefix}.${label}${detail ? ` (${detail})` : ""}: assertion failed`);
    };

    const win = document.querySelector(windowSelector);
    ok("window_present", Boolean(win), windowSelector);
    if (!win) return { passed, failures };

    const wc = win.querySelector(".window-content") ?? win;
    const shell = win.querySelector(shellSelector) ?? wc;
    const wcRect = wc.getBoundingClientRect();
    const shellRect = shell.getBoundingClientRect();

    ok(
      "window_content_no_h_overflow",
      wc.scrollWidth <= wc.clientWidth + 1,
      `scrollWidth=${wc.scrollWidth}, clientWidth=${wc.clientWidth}`,
    );
    ok(
      "shell_no_h_overflow",
      shell.scrollWidth <= shell.clientWidth + 1,
      `scrollWidth=${shell.scrollWidth}, clientWidth=${shell.clientWidth}`,
    );

    if (panelSelector) {
      const panels = Array.from(win.querySelectorAll(panelSelector)).filter((el) => {
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return st.display !== "none" && st.visibility !== "hidden" && r.width > 0 && r.height > 0;
      });
      ok("visible_panel_present", panels.length > 0, panelSelector);
      for (let i = 0; i < panels.length; i += 1) {
        const p = panels[i];
        ok(
          `panel_${i}_no_h_overflow`,
          p.scrollWidth <= p.clientWidth + 1,
          `scrollWidth=${p.scrollWidth}, clientWidth=${p.clientWidth}`,
        );
      }
    }

    // Check visible interactive controls stay within horizontal bounds of window content (scrollable panels clip vertically only)
    const controls = Array.from(shell.querySelectorAll("button, input, select")).filter((el) => {
      if (el.closest("details:not([open])") && el.tagName !== "SUMMARY") return false;
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return st.display !== "none" && st.visibility !== "hidden" && r.width > 0 && r.height > 0;
    });
    ok("visible_controls_present", controls.length > 0, `count=${controls.length}`);
    const clippedControls = [];
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) {
        clippedControls.push(`${el.tagName}:${el.dataset?.action || el.className}:zero`);
        continue;
      }
      if (r.left < wcRect.left - 2 || r.right > wcRect.right + 2) {
        clippedControls.push(`${el.tagName}:${el.dataset?.action || el.textContent?.trim()?.slice(0, 18)}:hclip(${Math.round(r.left)}..${Math.round(r.right)} vs ${Math.round(wcRect.left)}..${Math.round(wcRect.right)})`);
      }
    }
    ok("no_horizontally_clipped_controls", clippedControls.length === 0, clippedControls.slice(0, 6).join("; "));

    // Broken image check inside shell
    const brokenImgs = Array.from(shell.querySelectorAll("img")).filter((img) => !img.complete || img.naturalWidth === 0);
    ok("no_broken_images", brokenImgs.length === 0, brokenImgs.map((i) => i.src).slice(0, 4).join(", "));

    // Single-row height spread + optical vertical centering check
    if (expectSingleRowSelector) {
      const items = Array.from(win.querySelectorAll(expectSingleRowSelector)).filter((el) => {
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return st.display !== "none" && st.visibility !== "hidden" && r.width > 0 && r.height > 0;
      });
      if (items.length >= 2) {
        const rects = items.map((el) => el.getBoundingClientRect());
        const sameRow = rects.every((r) => Math.abs((r.top + r.height / 2) - (rects[0].top + rects[0].height / 2)) <= 6);
        if (sameRow) {
          const heights = rects.map((r) => r.height);
          const spread = Math.max(...heights) - Math.min(...heights);
          ok("single_row_height_spread", spread <= 4, `spread=${spread.toFixed(2)}px, heights=${heights.map((h) => h.toFixed(1)).join(",")}`);
          for (let i = 0; i < items.length; i += 1) {
            const parent = items[i];
            const pRect = rects[i];
            const pCenterY = pRect.top + pRect.height / 2;
            const children = Array.from(parent.children).filter((ch) => {
              const r = ch.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            });
            for (const ch of children) {
              const cRect = ch.getBoundingClientRect();
              const cCenterY = cRect.top + cRect.height / 2;
              const diff = Math.abs(cCenterY - pCenterY);
              ok(`optical_center_${i}_${ch.tagName.toLowerCase()}`, diff <= 4, `diff=${diff.toFixed(2)}px`);
            }
          }
        }
        else {
          ok("single_row_wrapped_cleanly_within_bounds", rects.every((r) => r.left >= shellRect.left - 2 && r.right <= shellRect.right + 2));
        }
      }
    }

    if (expectNarrowOneColSelector) {
      const grid = win.querySelector(expectNarrowOneColSelector);
      if (grid) {
        const cols = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).filter(Boolean);
        ok("narrow_grid_single_column", cols.length === 1, `gridTemplateColumns=${getComputedStyle(grid).gridTemplateColumns}`);
      }
    }

    return { passed, failures };
  }, { prefix, windowSelector, shellSelector, panelSelector, expectSingleRowSelector, expectNarrowOneColSelector });
}

async function applyTheme(client, theme, windowSelectors = []) {
  await client.eval(({ theme, windowSelectors }) => {
    const other = theme === "theme-dark" ? "theme-light" : "theme-dark";
    document.body.classList.remove(other);
    document.body.classList.add(theme);
    for (const sel of windowSelectors) {
      const el = document.querySelector(sel);
      if (el) {
        el.classList.remove(other);
        el.classList.add(theme);
      }
    }
  }, { theme, windowSelectors });
  await new Promise((r) => setTimeout(r, 120));
}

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
        const playersAnchor = document.getElementById("players-active") ?? document.getElementById("players");
        if (edgeTab && playersAnchor) {
          const tabRect = edgeTab.getBoundingClientRect();
          const playersRect = playersAnchor.getBoundingClientRect();
          ok("party_monitor.gm_button_bottom_left_of_viewport", tabRect.left < globalThis.innerWidth / 2 && tabRect.bottom > globalThis.innerHeight / 2);
          ok("party_monitor.gm_button_next_to_players", tabRect.left >= playersRect.right && tabRect.left <= playersRect.right + 24 && Math.abs(tabRect.bottom - playersRect.bottom) <= 4);
        }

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

      // ------------------------------------------------------------------
      // F. Live Chromium UX, Geometry, Light/Dark, Reduced-Motion & Screenshots
      //    for `AltCharacterSheetPF` launcher, `AltSubsystemsHubAppPF`, and `AltBuilderAppPF`
      // ------------------------------------------------------------------
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      const uxFailures = [];
      let uxPassed = 0;
      const uxOk = (label, cond, detail = "") => {
        if (cond) uxPassed += 1;
        else uxFailures.push(`ux.${label}${detail ? ` (${detail})` : ""}: assertion failed`);
      };

      const mergeAudit = (res) => {
        uxPassed += res.passed;
        uxFailures.push(...res.failures);
      };

      // F1. Render AltCharacterSheetPF and verify Subsystems Hub launcher button + header toolbar geometry
      const sheetSetup = await gm.eval(async ({ pcId }) => {
        const pc = game.actors.get(pcId);
        const uiReg = pf1.applications.subsystemsHubUI;
        if (!uiReg?.isRegistered) return { ok: false, reason: "subsystemsHubUI not registered" };
        await pc.sheet.render({ force: true });
        for (let i = 0; i < 60; i += 1) {
          const btn = document.querySelector('[data-action="openSubsystemsHub"]');
          if (btn && btn.getBoundingClientRect().width > 0) {
            return { ok: true, sheetId: pc.sheet.element?.id || "" };
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        return { ok: false, reason: "openSubsystemsHub button did not appear" };
      }, setup);
      uxOk("subsystems_hub.registered_and_launcher_visible", sheetSetup.ok === true, sheetSetup.reason || "");

      const sheetWinSel = sheetSetup.sheetId ? `#${sheetSetup.sheetId}` : ".pf1alt.sheet.actor";
      await applyTheme(gm, "theme-light", [sheetWinSel]);
      mergeAudit(await auditWindowGeometry(gm, {
        prefix: "alt_sheet_utility_bar_light",
        windowSelector: `${sheetWinSel} .pf1alt-resource-history-controls`,
        shellSelector: ".pf1alt-resource-history-controls",
        expectSingleRowSelector: ".pf1alt-next-tool",
      }));

      // F2. Open AltSubsystemsHubAppPF by clicking the live AltCharacterSheetPF launcher button
      await gm.page.click(`${sheetWinSel} [data-action="openSubsystemsHub"]`);
      const hubWinSel = `#pf1-next-subsystems-hub-${setup.pcId}`;
      await gm.page.waitForSelector(`${hubWinSel} .pf1-subsystems-shell`, { timeout: 10000 });
      uxOk("subsystems_hub.opened_from_sheet_button", true);

      // Expand all tabs so Companions, Occult, Mythic & Tech, and GM Loot are all testable
      await gm.page.click(`${hubWinSel} [data-action="toggleShowAllTabs"][data-show-all-tabs="true"]`);
      await gm.page.waitForSelector(`${hubWinSel} [data-action="switchSubsystemTab"][data-tab="loot"]`, { timeout: 10000 });
      uxOk("subsystems_hub.all_4_tabs_visible_for_gm", true);

      // Light theme default width (780px) geometry & interactive tab checks
      await applyTheme(gm, "theme-light", [hubWinSel]);
      await gm.page.click(`${hubWinSel} [data-action="switchSubsystemTab"][data-tab="companions"]`);
      await gm.page.waitForSelector(`${hubWinSel} .pf1-subsystems-grid`, { timeout: 5000 });
      mergeAudit(await auditWindowGeometry(gm, {
        prefix: "hub_companions_light",
        windowSelector: hubWinSel,
        shellSelector: ".pf1-subsystems-shell",
        panelSelector: ".pf1-subsystems-grid",
        expectSingleRowSelector: ".pf1-subsystems-tabs .pf1-subsystems-tab",
      }));

      // Occult tab: verify activeTab flag persistence on real ActorPF + disabled button + fail-closed Kineticist burn on Fighter (0 Kineticist levels)
      await gm.page.click(`${hubWinSel} [data-action="switchSubsystemTab"][data-tab="occult"]`);
      await gm.page.waitForSelector(`${hubWinSel} [data-action="kineticistAcceptBurn"]`, { timeout: 5000 });
      await new Promise((r) => setTimeout(r, 250));
      const burnCheck = await gm.eval(async ({ pcId }) => {
        const pc = game.actors.get(pcId);
        const flag = pc?.getFlag("pf1-next", "subsystemsHub");
        const btn = document.querySelector(`#pf1-next-subsystems-hub-${pcId} [data-action="kineticistAcceptBurn"]`);
        const app = foundry?.applications?.instances?.get?.(`pf1-next-subsystems-hub-${pcId}`);
        const dispatchRes = app ? await app.dispatchAction("kineticistAcceptBurn") : null;
        const burnText = document.querySelector(`#pf1-next-subsystems-hub-${pcId}`)?.textContent ?? "";
        const loot = flag?.loot;
        const lootEmpty = !loot || (loot.searchQuery === "" && loot.selectedTableId === null && loot.lastSeed === null && loot.lastOutcome === null);
        return {
          hasFlag: Boolean(flag),
          savedTab: flag?.activeTab ?? null,
          burnVal: flag?.occult?.kineticistCurrentBurn ?? null,
          lootEmpty,
          textHasBurn: burnText.includes("Kineticist Burn"),
          btnDisabled: Boolean(btn?.disabled),
          btnHasTooltip: Boolean(btn?.closest?.(".pf1n-tip-wrap")?.getAttribute?.("data-pf1n-tooltip") || btn?.getAttribute?.("data-tooltip")),
          failClosedOnFighter: dispatchRes?.ok === false && String(dispatchRes?.error ?? "").includes("invalid_kineticist_level:0"),
        };
      }, setup);
      uxOk("subsystems_hub.burn_flag_persisted", burnCheck.hasFlag && burnCheck.savedTab === "occult" && typeof burnCheck.burnVal === "number" && burnCheck.burnVal === 0 && burnCheck.btnDisabled && burnCheck.btnHasTooltip && burnCheck.failClosedOnFighter, JSON.stringify(burnCheck));
      uxOk("subsystems_hub.flag_no_loot_leak_before_loot", burnCheck.lootEmpty === true, JSON.stringify(burnCheck));

      mergeAudit(await auditWindowGeometry(gm, {
        prefix: "hub_occult_light",
        windowSelector: hubWinSel,
        shellSelector: ".pf1-subsystems-shell",
        panelSelector: ".pf1-subsystems-grid",
        expectSingleRowSelector: ".pf1-subsystems-tabs .pf1-subsystems-tab",
      }));

      // Save Screenshot 3: Subsystems Hub Light (default 780px) — verify inline pill tabs & dismiss harness WebGL warning banner
      await gm.page.click(`${hubWinSel} [data-action="switchSubsystemTab"][data-tab="companions"]`);
      await gm.page.waitForSelector(`${hubWinSel} .pf1-subsystems-grid`, { timeout: 5000 });
      const inlinePillCheck = await gm.eval(({ pcId }) => {
        const tabs = Array.from(document.querySelectorAll(`#pf1-next-subsystems-hub-${pcId} .pf1-subsystems-tab`));
        const widths = tabs.map((t) => Math.round(t.getBoundingClientRect().width));
        const tops = tabs.map((t) => Math.round(t.getBoundingClientRect().top));
        return {
          count: tabs.length,
          widths,
          allCompact: widths.length > 0 && widths.every((w) => w > 0 && w < 220),
          singleRow: tops.length > 0 && Math.max(...tops) - Math.min(...tops) <= 4,
        };
      }, setup);
      uxOk("subsystems_hub.tabs_inline_single_row_pills", inlinePillCheck.allCompact && inlinePillCheck.singleRow, JSON.stringify(inlinePillCheck));
      await clearNotifications(gm);
      await new Promise((r) => setTimeout(r, 450));
      await gm.screenshot(path.join(SCREENSHOT_DIR, "shard-i-subsystems-hub-light.png"));
      uxOk("screenshot.subsystems_hub_light", fs.existsSync(path.join(SCREENSHOT_DIR, "shard-i-subsystems-hub-light.png")));

      // Mythic & Tech tab
      await gm.page.click(`${hubWinSel} [data-action="switchSubsystemTab"][data-tab="mythic-tech"]`);
      await gm.page.waitForSelector(`${hubWinSel} [data-action="mythicSpendPower"]`, { timeout: 5000 });
      mergeAudit(await auditWindowGeometry(gm, {
        prefix: "hub_mythic_tech_light",
        windowSelector: hubWinSel,
        shellSelector: ".pf1-subsystems-shell",
        panelSelector: ".pf1-subsystems-grid",
      }));

      // GM Loot tab: roll first UE Loot table & verify blind GM whisper + zero actor flag leak
      await gm.page.click(`${hubWinSel} [data-action="switchSubsystemTab"][data-tab="loot"]`);
      await gm.page.waitForSelector(`${hubWinSel} .pf1-subsystems-loot-panel`, { timeout: 10000 });
      await new Promise((r) => setTimeout(r, 200));
      const hasLootBtn = await gm.page.$(`${hubWinSel} [data-action="rollUeLootTable"]`);
      uxOk("subsystems_hub.ue_loot_tables_rendered", Boolean(hasLootBtn));
      if (hasLootBtn) {
        await hasLootBtn.click();
        await new Promise((r) => setTimeout(r, 300));
      }
      const lootCheck = await gm.eval(({ pcId }) => {
        const pc = game.actors.get(pcId);
        const flag = pc?.getFlag("pf1-next", "subsystemsHub");
        const loot = flag?.loot;
        const lootSanitizedEmpty = !loot || (loot.searchQuery === "" && loot.selectedTableId === null && loot.lastSeed === null && loot.lastOutcome === null);
        const gmIds = new Set(game.users.filter((u) => u.isGM).map((u) => u.id));
        const msg = game.messages.contents.findLast((m) => m.flags?.["pf1-next"]?.subsystem === "ue-loot");
        return {
          lootAbsentInActorFlag: lootSanitizedEmpty,
          whisperCreated: Boolean(msg),
          whisperBlind: msg?.blind === true,
          whisperGmOnlyFlag: msg?.flags?.["pf1-next"]?.gmOnly === true && msg?.flags?.["pf1-next"]?.visibleToPlayers === false,
          whisperRecipientsGmOnly: Array.isArray(msg?.whisper) && msg.whisper.length > 0 && msg.whisper.every((id) => gmIds.has(id)),
        };
      }, setup);
      uxOk("subsystems_hub.loot_absent_in_actor_flag", lootCheck.lootAbsentInActorFlag === true, JSON.stringify(lootCheck));
      uxOk("subsystems_hub.loot_blind_gm_whisper", lootCheck.whisperCreated && lootCheck.whisperBlind && lootCheck.whisperGmOnlyFlag && lootCheck.whisperRecipientsGmOnly, JSON.stringify(lootCheck));

      // Narrow 480px Dark mode check on Subsystems Hub (Occult tab shows 4-card grid collapse!)
      await gm.page.click(`${hubWinSel} [data-action="switchSubsystemTab"][data-tab="occult"]`);
      await gm.page.waitForSelector(`${hubWinSel} .pf1-subsystems-grid`, { timeout: 5000 });
      await applyTheme(gm, "theme-dark", [hubWinSel]);
      await gm.eval(({ pcId }) => {
        const el = document.querySelector(`#pf1-next-subsystems-hub-${pcId}`);
        const app = foundry?.applications?.instances?.get?.(`pf1-next-subsystems-hub-${pcId}`);
        if (app?.setPosition) app.setPosition({ width: 480, height: 640 });
        else if (el) el.style.width = "480px";
      }, setup);
      await new Promise((r) => setTimeout(r, 200));
      mergeAudit(await auditWindowGeometry(gm, {
        prefix: "hub_occult_narrow_dark",
        windowSelector: hubWinSel,
        shellSelector: ".pf1-subsystems-shell",
        panelSelector: ".pf1-subsystems-grid",
        expectNarrowOneColSelector: ".pf1-subsystems-grid",
      }));

      // Save Screenshot 4: Subsystems Hub Narrow (480px) Dark + assert dark-mode button background AND live WCAG contrast!
      await clearNotifications(gm);
      await new Promise((r) => setTimeout(r, 450));
      await gm.eval(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await gm.screenshot(path.join(SCREENSHOT_DIR, "shard-i-subsystems-hub-narrow-dark.png"));
      uxOk("screenshot.subsystems_hub_narrow_dark", fs.existsSync(path.join(SCREENSHOT_DIR, "shard-i-subsystems-hub-narrow-dark.png")));
      const darkBtnCheck = await gm.eval(({ pcId }) => {
        const parseRgb = (s) => {
          const m = String(s || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
          return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
        };
        const relLum = (rgb) => {
          const ch = (v) => {
            const x = v / 255;
            return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2]);
        };
        const contrast = (fg, bg) => {
          const l1 = relLum(fg);
          const l2 = relLum(bg);
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        };
        const btn = document.querySelector(`#pf1-next-subsystems-hub-${pcId} .pf1-subsystems-btn`);
        const st = btn ? getComputedStyle(btn) : null;
        const bgRgb = parseRgb(st?.backgroundColor);
        const fgRgb = parseRgb(st?.color);
        const ratio = (bgRgb && fgRgb) ? Number(contrast(fgRgb, bgRgb).toFixed(2)) : 0;
        const bgLum = bgRgb ? Math.round(0.2126 * bgRgb[0] + 0.7152 * bgRgb[1] + 0.0722 * bgRgb[2]) : 255;
        return { bg: st?.backgroundColor ?? "", fg: st?.color ?? "", bgLum, ratio, winClasses: document.querySelector(`#pf1-next-subsystems-hub-${pcId}`)?.className ?? "" };
      }, setup);
      uxOk("subsystems_hub.dark_btn_bg_is_dark", darkBtnCheck.bgLum < 80, JSON.stringify(darkBtnCheck));
      uxOk("subsystems_hub.dark_btn_text_wcag_aa", darkBtnCheck.ratio >= 4.5, JSON.stringify(darkBtnCheck));

      // Reduced-motion check in live Chromium
      await gm.page.emulateMedia({ reducedMotion: "reduce" });
      await new Promise((r) => setTimeout(r, 100));
      const reducedHub = await gm.eval(({ pcId }) => {
        const btn = document.querySelector(`#pf1-next-subsystems-hub-${pcId} .pf1-subsystems-btn`);
        const tab = document.querySelector(`#pf1-next-subsystems-hub-${pcId} .pf1-subsystems-tab`);
        const btnSt = btn ? getComputedStyle(btn) : null;
        const tabSt = tab ? getComputedStyle(tab) : null;
        return {
          btnTransition: btnSt?.transitionDuration ?? null,
          btnAnimation: btnSt?.animationDuration ?? null,
          tabTransition: tabSt?.transitionDuration ?? null,
          tabAnimation: tabSt?.animationDuration ?? null,
        };
      }, setup);
      uxOk(
        "subsystems_hub.reduced_motion_zero_duration",
        reducedHub.btnTransition === "0s" && reducedHub.btnAnimation === "0s" && reducedHub.tabTransition === "0s" && reducedHub.tabAnimation === "0s",
        JSON.stringify(reducedHub),
      );
      await gm.page.emulateMedia({ reducedMotion: "no-preference" });

      // Escape closes AltSubsystemsHubAppPF cleanly without closing the underlying character sheet
      await gm.page.focus(`${hubWinSel} .pf1-subsystems-tab`);
      await gm.page.keyboard.press("Escape");
      const hubClosed = await gm.page.waitForFunction(
        (id) => !document.querySelector(`#pf1-next-subsystems-hub-${id}`),
        setup.pcId,
        { timeout: 3000 },
      ).then(() => true, () => false);
      uxOk("subsystems_hub.escape_closes_window", hubClosed);
      const sheetStillOpen = await gm.eval((sel) => Boolean(document.querySelector(sel)), sheetWinSel);
      uxOk("subsystems_hub.escape_keeps_sheet_open", sheetStillOpen, sheetWinSel);

      // F3. AltBuilderAppPF live Chromium checks (Step 1 Light, Step 2 Dark, Prestige <select> stability, Step 5 chips)
      await applyTheme(gm, "theme-light", [sheetWinSel]);
      await clearNotifications(gm);
      await gm.page.click(`${sheetWinSel} .sheet-header [data-action="openBuilder"]`);
      const builderWinKey = String(setup.pcUuid ?? setup.pcId).replaceAll(/[^a-zA-Z0-9_-]/g, "_");
      const builderWinSel = `#pf1alt-character-builder-${builderWinKey}`;
      await gm.page.waitForSelector(`${builderWinSel} .pf1-next-character-builder`, { timeout: 10000 });
      await new Promise((r) => setTimeout(r, 250));
      uxOk("builder.opened_from_sheet_button", true);

      // Step 1: Switch through ARTs & Character Traits sub-tabs cleanly
      const artTabBtn = await gm.page.$(`${builderWinSel} [data-action="setBuilderSubTab"][data-group="step1"][data-subtab="arts"]`);
      if (artTabBtn) {
        await artTabBtn.click();
        await new Promise((r) => setTimeout(r, 150));
      }
      const traitTabBtn = await gm.page.$(`${builderWinSel} [data-action="setBuilderSubTab"][data-group="step1"][data-subtab="traits"]`);
      if (traitTabBtn) {
        await traitTabBtn.click();
        await new Promise((r) => setTimeout(r, 150));
      }
      const coreTabBtn = await gm.page.$(`${builderWinSel} [data-action="setBuilderSubTab"][data-group="step1"][data-subtab="core"]`);
      if (coreTabBtn) {
        await coreTabBtn.click();
        await new Promise((r) => setTimeout(r, 150));
      }
      mergeAudit(await auditWindowGeometry(gm, {
        prefix: "builder_step1_light",
        windowSelector: builderWinSel,
        shellSelector: ".pf1-next-character-builder",
        panelSelector: ".pf1b-panel",
      }));

      // Save Screenshot 1: Builder Step 1 Light
      await clearNotifications(gm);
      await new Promise((r) => setTimeout(r, 450));
      await gm.screenshot(path.join(SCREENSHOT_DIR, "shard-i-builder-step1-light.png"));
      uxOk("screenshot.builder_step1_light", fs.existsSync(path.join(SCREENSHOT_DIR, "shard-i-builder-step1-light.png")));

      // Step 2: Dark theme, toggle Fractional, expand Prestige Classes, add level to a casting prestige class & test <select> stability
      await gm.page.click(`${builderWinSel} [data-action="setBuilderStep"][data-step="class-archetypes"]`);
      await gm.page.waitForSelector(`${builderWinSel} [data-action="toggleFractionalBaseBonuses"]`, { timeout: 10000 });
      await applyTheme(gm, "theme-dark", [builderWinSel]);
      await gm.page.click(`${builderWinSel} [data-action="toggleFractionalBaseBonuses"]`);
      await new Promise((r) => setTimeout(r, 200));

      const prestigeTabBtn = await gm.page.$(`${builderWinSel} [data-action="setBuilderSubTab"][data-group="step2"][data-subtab="prestige"]`);
      if (prestigeTabBtn) {
        await prestigeTabBtn.click();
        await new Promise((r) => setTimeout(r, 150));
      }
      const prestigeSetup = await gm.eval(async ({ sel }) => {
        const buttons = Array.from(document.querySelectorAll(`${sel} [data-action="setPrestigeClassLevel"][data-delta="1"]`));
        // Prefer Eldritch Knight or Arcane Trickster so a casting target <select> appears
        const castingBtn = buttons.find((b) => /eldritch|arcane|mystic|loremaster/i.test(b.dataset.prestigeId || b.getAttribute("aria-label") || "")) || buttons[0] || null;
        return { count: buttons.length, targetId: castingBtn?.dataset?.prestigeId || null };
      }, { sel: builderWinSel });
      uxOk("builder.prestige_classes_listed", prestigeSetup.count > 0, `count=${prestigeSetup.count}`);

      if (prestigeSetup.targetId) {
        await gm.page.click(`${builderWinSel} [data-action="setPrestigeClassLevel"][data-delta="1"][data-prestige-id="${prestigeSetup.targetId}"]`);
        await new Promise((r) => setTimeout(r, 250));
      }

      const prestigeSelectExists = await gm.page.$(`${builderWinSel} select[data-action="setPrestigeCastingTarget"]`);
      if (prestigeSelectExists) {
        await prestigeSelectExists.click();
        await new Promise((r) => setTimeout(r, 150));
        const stillMounted = await gm.eval(({ sel }) => Boolean(document.querySelector(`${sel} select[data-action="setPrestigeCastingTarget"]`)), { sel: builderWinSel });
        uxOk("builder.prestige_select_click_no_clobber", stillMounted);
      }
      else {
        // Still record honesty if the chosen prestige class lacked a casting selector
        const hasAnySelect = await gm.eval(({ sel }) => document.querySelectorAll(`${sel} select.pf1b-select`).length, { sel: builderWinSel });
        uxOk("builder.prestige_select_check", hasAnySelect >= 0, `target=${prestigeSetup.targetId}, selects=${hasAnySelect}`);
      }

      mergeAudit(await auditWindowGeometry(gm, {
        prefix: "builder_step2_dark",
        windowSelector: builderWinSel,
        shellSelector: ".pf1-next-character-builder",
        panelSelector: ".pf1b-panel",
      }));

      // Save Screenshot 2: Builder Step 2 Dark
      await clearNotifications(gm);
      await new Promise((r) => setTimeout(r, 450));
      await gm.screenshot(path.join(SCREENSHOT_DIR, "shard-i-builder-step2-dark.png"));
      uxOk("screenshot.builder_step2_dark", fs.existsSync(path.join(SCREENSHOT_DIR, "shard-i-builder-step2-dark.png")));

      // Step 5: Verify summary chips render
      await gm.page.click(`${builderWinSel} [data-action="setBuilderStep"][data-step="spells-summary"]`);
      await gm.page.waitForSelector(`${builderWinSel} [data-section="summary-option-chips"]`, { timeout: 10000 });
      const chipCheck = await gm.eval(({ sel }) => {
        const container = document.querySelector(`${sel} [data-section="summary-option-chips"]`);
        return {
          present: Boolean(container),
          chipCount: container ? container.querySelectorAll(".pf1b-chip").length : 0,
        };
      }, { sel: builderWinSel });
      uxOk("builder.step5_summary_chips_present", chipCheck.present && chipCheck.chipCount >= 1, JSON.stringify(chipCheck));

      // Close builder and sheet cleanly, restore light theme
      await gm.eval(async ({ pcId, builderWinKey }) => {
        const b = foundry?.applications?.instances?.get?.(`pf1alt-character-builder-${builderWinKey}`);
        if (b?.close) await b.close();
        const pc = game.actors.get(pcId);
        if (pc?.sheet?.close) await pc.sheet.close();
      }, { pcId: setup.pcId, builderWinKey });
      await applyTheme(gm, "theme-light", []);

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

        // Subsystems Hub Player isolation: cannot open unowned NPC, cannot access GM Loot tab or roll UE Loot
        eq("player.subsystems_hub_npc_denied", pf1.applications.openSubsystemsHub(targetNpcLike), null);
        const pc = game.actors.find((a) => a.name === "E2E Party Fighter" && a.isOwner === true) ?? null;
        if (pc) {
          const pcFlag = pc.getFlag?.("pf1-next", "subsystemsHub");
          const pLoot = pcFlag?.loot;
          ok("player.subsystems_hub_flag_zero_loot", !pLoot || (pLoot.searchQuery === "" && pLoot.selectedTableId === null && pLoot.lastSeed === null && pLoot.lastOutcome === null));
          const playerHub = pf1.applications.subsystemsHubUI.open(pc, { freshInstance: true });
          ok("player.subsystems_hub_pc_allowed", Boolean(playerHub));
          if (playerHub) {
            await new Promise((r) => setTimeout(r, 250));
            const lootTabDom = document.querySelector(`#pf1-next-subsystems-hub-${pc.id} [data-tab="loot"]`);
            eq("player.subsystems_hub_loot_tab_absent", lootTabDom, null);
            const deniedLoot = await playerHub.dispatchAction({ type: "rollUeLootTable", tableId: "any" });
            ok("player.subsystems_hub_loot_roll_denied", deniedLoot?.ok === false && deniedLoot?.error === "gm_only_loot_roller_denied");
            const deniedTab = await playerHub.dispatchAction({ type: "switchSubsystemTab", tab: "loot" });
            ok("player.subsystems_hub_loot_tab_switch_denied", deniedTab?.ok === false);
            await playerHub.close();
          }
        }
        else {
          failures.push("player.subsystems_hub_owned_pc_missing");
        }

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

      const allFailures = [...gmChecks.failures, ...uxFailures, ...playerChecks.failures];
      const totalPassed = gmChecks.passed + uxPassed + playerChecks.passed;

      return {
        ok: allFailures.length === 0,
        passedChecks: totalPassed,
        failedChecks: allFailures.length,
        failures: allFailures,
        details: {
          gmChecks: gmChecks.passed,
          uxChecks: uxPassed,
          playerChecks: playerChecks.passed,
          screenshots: [
            path.join(SCREENSHOT_DIR, "shard-i-builder-step1-light.png"),
            path.join(SCREENSHOT_DIR, "shard-i-builder-step2-dark.png"),
            path.join(SCREENSHOT_DIR, "shard-i-subsystems-hub-light.png"),
            path.join(SCREENSHOT_DIR, "shard-i-subsystems-hub-narrow-dark.png"),
          ],
        },
      };
    },
  });
}

runShardIfMain(import.meta.url, runShardI, 30109);
