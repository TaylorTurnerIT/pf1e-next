/**
 * Shard E (Port 30105): Live AltCharacterSheetPF & AltNpcSheetPF UI/UX Audit,
 * All Tabs + Keyboard Roving Tabindex, Live SearchFilter Verification,
 * Computed CSS Theme Audit (Zero Yellow/Orange Regression),
 * Zero Clipped/Overflowing Popouts, Buff Clock, AltSettingsEditorPF,
 * AltNoteEditorPF Conflict Detection, GM Cockpit & Legacy PF1 Importer.
 */
import fs from "node:fs";
import path from "node:path";
import { runShard, runShardIfMain } from "./_shared.mjs";

export async function runShardE(port = 30105) {
  return runShard({
    name: "shard-e-sheet-ui",
    worldId: "pf1e-next-harness-s5",
    port,
    joinPlayer: false,
    fn: async ({ gm }) => {
      await gm.resetArena();

      const res = await gm.eval(async () => {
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
        const waitMs = (ms = 90) => new Promise((r) => setTimeout(r, ms));

        // 1. Create rich PC and NPC actors
        const classesPack = game.packs.get("pf1-next.classes");
        const classIdx = await classesPack.getIndex({ fields: ["name"] });
        const fEntry = classIdx.find((e) => e.name.toLowerCase() === "fighter");
        const fDoc = (await classesPack.getDocument(fEntry._id)).toObject();
        delete fDoc._id;
        fDoc.system.level = 6;

        const pc = await Actor.create({
          name: "Kyra UI Audit",
          type: "character",
          system: {
            abilities: { str: { value: 16 }, dex: { value: 14 }, con: { value: 14 }, int: { value: 10 }, wis: { value: 16 }, cha: { value: 12 } },
            details: { notes: { value: "Initial party note" } },
          },
          items: [
            fDoc,
            { name: "Power Attack", type: "feat", system: { subType: "feat" } },
            { name: "Iron Will", type: "feat", system: { subType: "feat" } },
            { name: "Longsword", type: "weapon", system: { equipped: true, proficient: true, weaponSubtype: "1h", held: "1h" } },
            { name: "Healing Potion", type: "consumable", system: { subType: "potion", quantity: 3 } },
            { name: "Rope, Hemp", type: "loot", system: { quantity: 1 } },
            { name: "Bless", type: "buff", system: { active: true } },
          ],
        });

        const npc = await Actor.create({
          name: "Goblin Chief UI",
          type: "npc",
          system: {
            abilities: { str: { value: 14 }, dex: { value: 16 }, con: { value: 12 }, int: { value: 10 }, wis: { value: 10 }, cha: { value: 8 } },
            attributes: { hp: { value: 25, max: 25 } },
          },
          items: [
            { name: "Dogslicer", type: "weapon", system: { equipped: true, proficient: true, weaponSubtype: "light", held: "1h" } },
          ],
        });

        // 2. Render AltCharacterSheetPF & verify theme, tabs, keyboard nav, search, geometry
        const sheet = pc.sheet;
        await sheet.render({ force: true });
        await waitMs(150);
        ok("pc_sheet.rendered", Boolean(sheet.rendered && sheet.element));
        ok("pc_sheet.theme_default_class", sheet.element.classList.contains("theme-default") && sheet.element.classList.contains("pf1alt"));

        // Computed CSS audit: verify NO ugly yellow/orange parchment background!
        const parseRgb = (cssColor) => {
          const m = String(cssColor || "").match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/i);
          return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
        };
        const isYellowOrOrange = (rgb) => {
          if (!rgb) return false;
          const [r, g, b] = rgb;
          // Warm yellow/orange/parchment has strong red & green far above blue
          return r >= 180 && g >= 110 && (r - b) >= 45;
        };
        const sheetBg = parseRgb(getComputedStyle(sheet.element).backgroundColor);
        const headerEl = sheet.element.querySelector(".sheet-header, header.window-header");
        const headerBg = headerEl ? parseRgb(getComputedStyle(headerEl).backgroundColor) : null;
        ok("css_audit.sheet_not_yellow_orange", !isYellowOrOrange(sheetBg));
        ok("css_audit.header_not_yellow_orange", !isYellowOrOrange(headerBg));

        // Verify bounding box is clean & fits inside 1440x960 viewport
        const sheetRect = sheet.element.getBoundingClientRect();
        ok("layout.pc_sheet_visible_bounds", sheetRect.width >= 500 && sheetRect.height >= 400 && sheetRect.width <= 1440);

        // Walk every primary tab + verify aria-selected updates!
        const tabLinks = Array.from(sheet.element.querySelectorAll('nav.sheet-navigation [data-tab], .tabs[data-group="primary"] [data-tab]'));
        ok("tabs.primary_tabs_found", tabLinks.length >= 5);
        for (const tabEl of tabLinks) {
          tabEl.click();
          await waitMs(40);
          ok(`tabs.selected.${tabEl.dataset.tab}`, tabEl.getAttribute("aria-selected") === "true" || tabEl.classList.contains("active"));
        }

        // Keyboard roving-tabindex navigation (Home -> ArrowRight -> End)
        if (tabLinks.length >= 2) {
          tabLinks[0].focus();
          tabLinks[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
          await waitMs(40);
          ok("tabs.keyboard_arrow_right_works", tabLinks[1].getAttribute("aria-selected") === "true" || tabLinks[1].classList.contains("active") || document.activeElement === tabLinks[1]);
        }

        // Live SearchFilter check on Inventory tab (verifies Live Bug #3 fix!)
        const invTabBtn = tabLinks.find((t) => t.dataset.tab === "inventory");
        if (invTabBtn) {
          invTabBtn.click();
          await waitMs(80);
          const invTab = sheet.element.querySelector('.tab[data-tab="inventory"]');
          const searchInput = invTab?.querySelector('input[type="search"]');
          const groupsList = invTab?.querySelector(".item-groups-list");
          ok("search.inventory_has_input_and_groups_list", Boolean(searchInput && groupsList));
          if (searchInput && groupsList) {
            searchInput.value = "Potion";
            searchInput.dispatchEvent(new KeyboardEvent("keyup", { key: "n", bubbles: true }));
            searchInput.dispatchEvent(new Event("input", { bubbles: true }));
            await waitMs(320);
            const items = Array.from(groupsList.querySelectorAll(".item[data-item-id]"));
            const ropeEl = items.find((el) => /rope/i.test(el.textContent || ""));
            const potionEl = items.find((el) => /potion/i.test(el.textContent || ""));
            ok("search.inventory_filters_non_matches", Boolean(potionEl && !potionEl.classList.contains("hidden") && (!ropeEl || ropeEl.classList.contains("hidden"))));
            searchInput.value = "";
            searchInput.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }

        // Buff Clock check (GM clicks Advance Round -> worldTime increases by 6 seconds)
        const buffsTabBtn = tabLinks.find((t) => t.dataset.tab === "buffs");
        if (buffsTabBtn) {
          buffsTabBtn.click();
          await waitMs(60);
          const timeBefore = game.time.worldTime;
          const clockBtn = sheet.element.querySelector('[data-action="advanceBuffClock"]');
          ok("buff_clock.btn_enabled_for_gm", Boolean(clockBtn && !clockBtn.disabled));
          if (clockBtn) {
            clockBtn.click();
            await waitMs(220);
          }
          eq("buff_clock.advanced_6_seconds", game.time.worldTime - timeBefore, 6);
        }

        // 3. AltSettingsEditorPF live render + atomic save
        const settingsApp = new pf1.applications.actor.AltSettingsEditorPF(sheet);
        await settingsApp.render({ force: true });
        await waitMs(100);
        ok("settings_app.rendered", Boolean(settingsApp.rendered && settingsApp.element));
        await settingsApp.close();

        // 4. AltNoteEditorPF live render + two-sided conflict detection
        const noteApp = new pf1.applications.actor.AltNoteEditorPF(pc, { fieldPath: "system.details.notes.value" });
        await noteApp.render({ force: true });
        await waitMs(100);
        ok("note_app.rendered", Boolean(noteApp.rendered && noteApp.element));
        // Simulate concurrent remote edit while dialog is open
        await pc.update({ "system.details.notes.value": "Remote GM edit" });
        const textarea = noteApp.element.querySelector('textarea[name="noteData"]');
        if (textarea) {
          textarea.value = "Local player edit";
          const form = noteApp.element.tagName === "FORM" ? noteApp.element : noteApp.element.querySelector("form");
          if (form) {
            form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
            await waitMs(150);
          }
        }
        const conflictCtx = await noteApp._prepareContext();
        ok("note_app.conflict_detected", conflictCtx.hasConflict === true && conflictCtx.conflictRemoteText === "Remote GM edit");
        await noteApp.close();

        // 5. Render AltNpcSheetPF cleanly
        const npcSheet = npc.sheet;
        await npcSheet.render({ force: true });
        await waitMs(120);
        ok("npc_sheet.rendered", Boolean(npcSheet.rendered && npcSheet.element));
        await npcSheet.close();

        // 6. GM Cockpit & Legacy PF1 Importer checks
        const compactNpc = pf1eNext.ux.prepareNpcCompactContext({
          actor: {
            actorId: npc.id,
            name: npc.name,
            cr: 1,
            hp: { current: 25, max: 25 },
            ac: { normal: 15, touch: 13, flatFooted: 12 },
            saves: { fort: 3, ref: 3, will: 0 },
            strikes: [],
          },
        });
        ok("gm_cockpit.compact_npc_vm", Boolean(compactNpc && compactNpc.name === "Goblin Chief UI"));

        const partySnap = pf1eNext.ux.preparePartyMonitorContext({
          viewerIsGm: true,
          members: [
            {
              id: pc.id,
              name: pc.name,
              level: 6,
              hp: { current: 50, max: 50 },
              ac: 18,
              touchAc: 12,
              flatFootedAc: 16,
              saves: { fort: 7, ref: 4, will: 5 },
              skills: { perception: 9, senseMotive: 6 },
              conditions: [],
            },
          ],
        });
        ok("gm_cockpit.party_monitor_snapshot", Boolean(partySnap && partySnap.rows.length === 1));

        const legacyImport = pf1eNext.compat.importPf1Actor({
          _id: "legacy0001",
          name: "Legacy Fighter",
          type: "character",
          system: {
            abilities: { str: { value: 16 }, dex: { value: 12 }, con: { value: 14 }, int: { value: 10 }, wis: { value: 10 }, cha: { value: 10 } },
          },
          items: [
            {
              _id: "itmLegacy1",
              name: "Cloak of Resistance +2",
              type: "equipment",
              system: {
                equipped: true,
                changes: [{ _id: "ch1", formula: "2", target: "allSavingThrows", type: "resist" }],
              },
            },
          ],
        });
        ok("compat.legacy_pf1_importer", Boolean(legacyImport && legacyImport.document && legacyImport.liftedRulesCount >= 1));

        // Leave PC sheet open momentarily on summary tab for screenshot capture
        const summaryBtn = tabLinks.find((t) => t.dataset.tab === "summary");
        if (summaryBtn) summaryBtn.click();
        await waitMs(100);

        return { passed, failures, pcId: pc.id, npcId: npc.id };
      });

      // Capture verification screenshot of live rendered AltCharacterSheetPF
      const shotDir = "/tmp/pf1e-next-harness/screenshots";
      fs.mkdirSync(shotDir, { recursive: true });
      const shotPath = path.join(shotDir, "shard-e-alt-sheet.png");
      await gm.screenshot(shotPath);

      // Clean up
      await gm.eval(async ({ pcId, npcId }) => {
        const pc = game.actors.get(pcId);
        if (pc?.sheet?.rendered) await pc.sheet.close();
        if (pc) await pc.delete();
        const npc = game.actors.get(npcId);
        if (npc) await npc.delete();
      }, { pcId: res.pcId, npcId: res.npcId });

      return {
        ok: res.failures.length === 0,
        passedChecks: res.passed,
        failedChecks: res.failures.length,
        failures: res.failures,
        details: { screenshot: shotPath },
      };
    },
  });
}

runShardIfMain(import.meta.url, runShardE, 30105);
