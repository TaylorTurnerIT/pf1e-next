/**
 * Shard J (Port 30110): Permanent Live Foundry VTT v14 All-54-Class Normal Operations
 * & Wave B UX Regression Shard.
 *
 * Verifies inside real live Foundry v14:
 * 1. All 54 playable PF1e classes load from `pf1-next.classes` compendium, normalize
 *    canonically (including camelCase Unchained tags, Vigilante Avenger vs Stalker BAB
 *    differentiation, and all 10 Prestige Classes), mount onto live `ActorPF` documents,
 *    and run `prepareData()` with 0 errors / 0 NaN.
 * 2. Real Alt Character Sheets (`AltCharacterSheetPF`) open cleanly across a
 *    representative multi-category cohort (Core, Unchained, Hybrid Arcanist hybrid
 *    spellbook counters, Occult Kineticist Burn + Subsystems Hub, Prestige Eldritch
 *    Knight & Mystic Theurge) with 0 console/page errors.
 * 3. Live Wave B UX regression checks:
 *    - Buff with `type: "penalty"` (`-2 wis` Dexterity Mutagen) + full attack executes
 *      with 0 console errors and 0 error toasts.
 *    - Attack / Damage / Spell chat cards mount compact icon-only undo buttons
 *      (`fa-rotate-left`) inline right of Apply controls, and clicking Undo restores
 *      exact HP.
 *    - Movement drag provoking AoO / Acrobatics tumble emits ONE deduplicated Movement
 *      AoO & Acrobatics Tumble chat card with clickable Roll Acrobatics, Roll AoO, and
 *      Dismiss buttons.
 *
 * Provenance: `original_book_verified: false`.
 */
import { runShard, runShardIfMain } from "./_shared.mjs";

const ALL_54_EXPECTED_CANONICAL_TAGS = [
  // Core (11)
  "barbarian",
  "bard",
  "cleric",
  "druid",
  "fighter",
  "monk",
  "paladin",
  "ranger",
  "rogue",
  "sorcerer",
  "wizard",
  // Base & Alt (11)
  "alchemist",
  "antipaladin",
  "cavalier",
  "gunslinger",
  "inquisitor",
  "magus",
  "ninja",
  "oracle",
  "samurai",
  "summoner",
  "witch",
  // Unchained (4)
  "unchained_barbarian",
  "unchained_monk",
  "unchained_rogue",
  "unchained_summoner",
  // Hybrid (10)
  "arcanist",
  "bloodrager",
  "brawler",
  "hunter",
  "investigator",
  "shaman",
  "skald",
  "slayer",
  "swashbuckler",
  "warpriest",
  // Occult & Wilderness (8)
  "kineticist",
  "medium",
  "mesmerist",
  "occultist",
  "psychic",
  "shifter",
  "spiritualist",
  "vigilante",
  // Prestige (10)
  "arcane_trickster",
  "assassin",
  "dragon_disciple",
  "duelist",
  "eldritch_knight",
  "hellknight",
  "horizon_walker",
  "mystic_theurge",
  "shadowdancer",
  "stalwart_defender",
];

export async function runShardJ(port = 30110) {
  return runShard({
    name: "shard-j-all54-classes",
    worldId: "pf1e-next-harness-s10",
    port,
    joinPlayer: false,
    fn: async ({ gm }) => {
      await gm.resetArena();

      const res = await gm.eval(async ({ expectedTags }) => {
        const failures = [];
        let passed = 0;
        const ok = (label, cond, detail = "") => {
          if (cond) passed += 1;
          else failures.push(`${label}${detail ? ` (${detail})` : ""}: assertion failed`);
        };
        const eq = (label, actual, expected) => {
          if (actual === expected) passed += 1;
          else failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        };
        const waitMs = (ms = 90) => new Promise((r) => setTimeout(r, ms));
        const waitForCond = async (predicate, maxTries = 35, stepMs = 50) => {
          for (let i = 0; i < maxTries; i += 1) {
            if (predicate()) return true;
            await waitMs(stepMs);
          }
          return predicate();
        };

        // ------------------------------------------------------------------
        // 1. All 54 Playable Classes in `pf1-next.classes` + Live ActorPF prepareData()
        // ------------------------------------------------------------------
        const classesPack = game.packs.get("pf1-next.classes");
        ok("pack.classes_exists", Boolean(classesPack));
        const classIndex = await classesPack.getIndex({ fields: ["name", "system.tag", "system.subType"] });

        const normalizeTag = (raw) => {
          if (typeof pf1eNext?.engine?.normalizeClassTag === "function") {
            return pf1eNext.engine.normalizeClassTag(raw);
          }
          return String(raw ?? "")
            .replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2")
            .toLowerCase()
            .replaceAll(/[^a-z0-9]+/g, "_")
            .replaceAll(/^_+|_+$/g, "");
        };

        const indexByCanonical = new Map();
        for (const entry of classIndex) {
          const rawTag = entry.system?.tag || entry.name || "";
          const canonical = normalizeTag(rawTag);
          if (canonical) indexByCanonical.set(canonical, entry);
        }

        // Verify all 4 camelCase Unchained pack tags resolve cleanly
        const unchainedCamelChecks = [
          ["barbarianUnchained", "unchained_barbarian"],
          ["monkUnchained", "unchained_monk"],
          ["rogueUnchained", "unchained_rogue"],
          ["summonerUnchained", "unchained_summoner"],
        ];
        for (const [camel, canon] of unchainedCamelChecks) {
          eq(`unchained.normalize.${camel}`, normalizeTag(camel), canon);
        }

        const docByCanonical = new Map();
        for (const canonicalTag of expectedTags) {
          const entry = indexByCanonical.get(canonicalTag);
          ok(`compendium.present.${canonicalTag}`, Boolean(entry), `tag=${canonicalTag}`);
          if (!entry) continue;
          const doc = await classesPack.getDocument(entry._id);
          ok(`compendium.load.${canonicalTag}`, Boolean(doc && doc.type === "class"), `id=${entry._id}`);
          if (doc) docByCanonical.set(canonicalTag, doc);
        }

        const cloneClassData = (canonicalTag, level = 5) => {
          const doc = docByCanonical.get(canonicalTag);
          if (!doc) return null;
          const obj = doc.toObject();
          delete obj._id;
          obj.system = obj.system ?? {};
          obj.system.level = level;
          return obj;
        };

        const PRESTIGE_BASE_PAIRINGS = {
          arcane_trickster: [["rogue", 3], ["wizard", 3]],
          assassin: [["rogue", 5]],
          dragon_disciple: [["sorcerer", 5]],
          duelist: [["fighter", 6]],
          eldritch_knight: [["fighter", 1], ["wizard", 5]],
          hellknight: [["fighter", 5]],
          horizon_walker: [["ranger", 6]],
          mystic_theurge: [["wizard", 3], ["cleric", 3]],
          shadowdancer: [["rogue", 5]],
          stalwart_defender: [["fighter", 7]],
        };

        const verifyActorFiniteStats = (actor, label) => {
          actor.reset();
          const attrs = actor.system?.attributes ?? {};
          const checks = [
            ["bab", attrs.bab?.total],
            ["hp.max", attrs.hp?.max],
            ["ac.normal", attrs.ac?.normal?.total],
            ["ac.touch", attrs.ac?.touch?.total],
            ["ac.ff", attrs.ac?.flatFooted?.total],
            ["cmd", attrs.cmd?.total],
            ["fort", attrs.savingThrows?.fort?.total],
            ["ref", attrs.savingThrows?.ref?.total],
            ["will", attrs.savingThrows?.will?.total],
          ];
          const bad = checks.filter(([, v]) => typeof v !== "number" || !Number.isFinite(v));
          ok(
            `prepareData.finite.${label}`,
            bad.length === 0 && Number(attrs.hp?.max ?? 0) >= 1,
            bad.map(([k, v]) => `${k}=${String(v)}`).join(", "),
          );
        };

        // Mount and verify ALL 54 playable classes on live ActorPF documents!
        let classesPreparedCount = 0;
        for (const canonicalTag of expectedTags) {
          const clsData = cloneClassData(canonicalTag, 5);
          if (!clsData) continue;

          const items = [];
          const basePairs = PRESTIGE_BASE_PAIRINGS[canonicalTag];
          if (basePairs) {
            for (const [baseTag, baseLvl] of basePairs) {
              const baseDoc = cloneClassData(baseTag, baseLvl);
              if (baseDoc) items.push(baseDoc);
            }
          }
          items.push(clsData);

          const liveActor = await Actor.create({
            name: `ShardJ ${canonicalTag}`,
            type: "character",
            system: {
              abilities: {
                str: { value: 14 },
                dex: { value: 14 },
                con: { value: 14 },
                int: { value: 14 },
                wis: { value: 14 },
                cha: { value: 14 },
              },
            },
            items,
          });
          verifyActorFiniteStats(liveActor, canonicalTag);
          classesPreparedCount += 1;
          await liveActor.delete();
        }
        eq("prepareData.all54_count", classesPreparedCount, 54);

        // Vigilante Avenger (full BAB = 10) vs Stalker (3/4 BAB = 7) live ClassModel verification!
        const vigAvengerCls = cloneClassData("vigilante", 10);
        if (vigAvengerCls) {
          vigAvengerCls.flags = { "pf1-next": { vigilanteSpecialization: "avenger" } };
        }
        const vigStalkerCls = cloneClassData("vigilante", 10);
        if (vigStalkerCls) {
          vigStalkerCls.flags = { "pf1-next": { vigilanteSpecialization: "stalker" } };
        }
        const vigAvenger = await Actor.create({
          name: "ShardJ Vigilante Avenger",
          type: "character",
          flags: { "pf1-next": { vigilanteSpecialization: "avenger" } },
          items: vigAvengerCls ? [vigAvengerCls] : [],
        });
        const vigStalker = await Actor.create({
          name: "ShardJ Vigilante Stalker",
          type: "character",
          flags: { "pf1-next": { vigilanteSpecialization: "stalker" } },
          items: vigStalkerCls ? [vigStalkerCls] : [],
        });
        vigAvenger.reset();
        vigStalker.reset();
        eq("vigilante.live_avenger_bab_10", vigAvenger.system.attributes.bab.total, 10);
        eq("vigilante.live_stalker_bab_7", vigStalker.system.attributes.bab.total, 7);
        await vigAvenger.delete();
        await vigStalker.delete();

        // ------------------------------------------------------------------
        // 2. Real Alt Character Sheets across Representative Multi-Category Cohort
        // ------------------------------------------------------------------
        const openAndAuditSheet = async (actor, label) => {
          const sheet = actor.sheet;
          await sheet.render({ force: true });
          await waitForCond(() => Boolean(sheet.rendered && sheet.element));
          ok(`sheet.rendered.${label}`, Boolean(sheet.rendered && sheet.element));
          const text = sheet.element?.textContent ?? "";
          ok(`sheet.no_nan_text.${label}`, !/\bNaN\b/.test(text), `found NaN in ${label} sheet`);
          return sheet;
        };

        const cohortSpecs = [
          {
            label: "core_fighter",
            name: "Cohort Fighter",
            classes: [["fighter", 6]],
            abilities: { str: 18, dex: 14, con: 16, int: 10, wis: 12, cha: 10 },
          },
          {
            label: "unchained_monk",
            name: "Cohort Unchained Monk",
            classes: [["unchained_monk", 5]],
            abilities: { str: 16, dex: 16, con: 14, int: 10, wis: 16, cha: 8 },
          },
          {
            label: "unchained_rogue",
            name: "Cohort Unchained Rogue",
            classes: [["unchained_rogue", 5]],
            abilities: { str: 10, dex: 18, con: 14, int: 14, wis: 10, cha: 12 },
          },
          {
            label: "unchained_barbarian",
            name: "Cohort Unchained Barbarian",
            classes: [["unchained_barbarian", 5]],
            abilities: { str: 18, dex: 14, con: 16, int: 10, wis: 12, cha: 8 },
          },
          {
            label: "hybrid_arcanist",
            name: "Cohort Arcanist",
            classes: [["arcanist", 5]],
            abilities: { str: 8, dex: 14, con: 14, int: 18, wis: 10, cha: 14 },
            checkArcanistHybrid: true,
          },
          {
            label: "occult_kineticist",
            name: "Cohort Kineticist",
            classes: [["kineticist", 6]],
            abilities: { str: 10, dex: 16, con: 18, int: 10, wis: 12, cha: 10 },
            checkKineticistHub: true,
          },
          {
            label: "prestige_eldritch_knight",
            name: "Cohort Eldritch Knight",
            classes: [["fighter", 1], ["wizard", 5], ["eldritch_knight", 5]],
            abilities: { str: 16, dex: 12, con: 14, int: 18, wis: 10, cha: 8 },
          },
          {
            label: "prestige_mystic_theurge",
            name: "Cohort Mystic Theurge",
            classes: [["wizard", 3], ["cleric", 3], ["mystic_theurge", 5]],
            abilities: { str: 8, dex: 12, con: 12, int: 18, wis: 18, cha: 10 },
          },
        ];

        for (const spec of cohortSpecs) {
          const classDocs = [];
          for (const [tag, lvl] of spec.classes) {
            const cDoc = cloneClassData(tag, lvl);
            if (cDoc) classDocs.push(cDoc);
          }
          const actor = await Actor.create({
            name: spec.name,
            type: "character",
            system: {
              abilities: Object.fromEntries(
                Object.entries(spec.abilities).map(([k, v]) => [k, { value: v }]),
              ),
            },
          });
          if (classDocs.length > 0) {
            await actor.createEmbeddedDocuments("Item", classDocs);
          }

          // Arcanist hybrid spellbook counters check
          if (spec.checkArcanistHybrid) {
            const sb = actor.itemTypes?.spellcasting?.find((i) => i.system?.class === "arcanist")
              ?? actor.items.find((i) => i.type === "spellcasting");
            ok("cohort.arcanist.spellbook_present", Boolean(sb));
            if (sb) {
              eq("cohort.arcanist.hybrid_type", sb.system.type, "hybrid");
              const lv1 = sb.system.levels?.[1];
              ok(
                "cohort.arcanist.hybrid_distinct_prepared_and_casts",
                Boolean(lv1 && Number(lv1.max) >= 5 && Number(lv1.preparation?.max) === 4),
                `max=${String(lv1?.max)}, prepMax=${String(lv1?.preparation?.max)}`,
              );
            }
          }

          const sheet = await openAndAuditSheet(actor, spec.label);

          // Kineticist Burn + Live Subsystems Hub check
          if (spec.checkKineticistHub) {
            const HubAppCls = pf1.applications?.actor?.AltSubsystemsHubAppPF;
            ok("cohort.kineticist.hub_class_registered", Boolean(HubAppCls));
            if (HubAppCls) {
              const hubApp = new HubAppCls({ actor });
              await hubApp.render({ force: true });
              await waitForCond(() => Boolean(hubApp.rendered && hubApp.element));
              ok("cohort.kineticist.hub_rendered", Boolean(hubApp.rendered && hubApp.element));
              const burnRes = await hubApp.dispatchAction({
                type: "kineticistAcceptBurn",
                gatherMode: "none",
                rawInfusionBurn: 3,
              });
              ok("cohort.kineticist.hub_accept_burn", Boolean(burnRes?.ok));
              const hubFlag = actor.getFlag("pf1-next", "subsystemsHub");
              ok(
                "cohort.kineticist.burn_persisted_and_nonlethal_floor",
                Number(hubFlag?.kineticist?.burn ?? 0) >= 1
                && Number(actor.system?.attributes?.hp?.nonlethal ?? 0) >= 6,
                `burn=${String(hubFlag?.kineticist?.burn)}, nl=${String(actor.system?.attributes?.hp?.nonlethal)}`,
              );
              await hubApp.close();
            }
          }

          await sheet.close();
          await actor.delete();
        }

        // ------------------------------------------------------------------
        // 3. Live Wave B UX Regression Checks
        // ------------------------------------------------------------------
        const gridPx = canvas.scene.grid.size || 100;
        const countErrorToasts = () =>
          document.querySelectorAll("#notifications .notification.error").length;

        // Clear notifications cleanly via Foundry v14 API (never detach managed toast DOM nodes directly)
        try {
          ui.notifications?.clear?.();
        }
        catch {
          // ignore
        }

        // 3a. Buff with `type: "penalty"` (-2 wis Dexterity Mutagen) + Full Attack -> 0 errors & 0 error toasts!
        const alchCls = cloneClassData("alchemist", 6);
        const ftrCls = cloneClassData("fighter", 6);
        const mutagenHero = await Actor.create({
          name: "Vespera Mutagen Hero",
          type: "character",
          system: {
            abilities: {
              str: { value: 14 },
              dex: { value: 16 },
              con: { value: 14 },
              int: { value: 16 },
              wis: { value: 14 },
              cha: { value: 10 },
            },
          },
          items: [
            ...(alchCls ? [alchCls] : []),
            ...(ftrCls ? [ftrCls] : []),
            {
              name: "Dexterity Mutagen",
              type: "buff",
              system: {
                active: true,
                subType: "temp",
                changes: {
                  chgDexMut0000001: {
                    _id: "chgDexMut0000001",
                    formula: "4",
                    target: "dex",
                    type: "alchemical",
                    operator: "add",
                  },
                  chgNacMut0000002: {
                    _id: "chgNacMut0000002",
                    formula: "2",
                    target: "nac",
                    type: "naturalArmor",
                    operator: "add",
                  },
                  chgWisPen0000003: {
                    _id: "chgWisPen0000003",
                    formula: "-2",
                    target: "wis",
                    type: "penalty",
                    operator: "add",
                  },
                },
              },
            },
            {
              name: "+1 Rapier",
              type: "weapon",
              system: {
                equipped: true,
                proficient: true,
                subType: "martial",
                weaponSubtype: "1h",
                held: "1h",
                enh: 1,
                actions: {
                  actRapier0000001: {
                    _id: "actRapier0000001",
                    name: "Melee",
                    actionType: "mwak",
                    damage: { parts: [{ formula: "1d6", types: ["piercing"] }] },
                    ability: { attack: "dex", damage: "str", critRange: 18, critMult: 2 },
                  },
                },
              },
            },
          ],
        });

        const foeFtrCls = cloneClassData("fighter", 6);
        const foeActor = await Actor.create({
          name: "ShardJ Target Dummy",
          type: "npc",
          system: {
            abilities: {
              str: { value: 14 },
              dex: { value: 12 },
              con: { value: 14 },
              int: { value: 10 },
              wis: { value: 10 },
              cha: { value: 8 },
            },
          },
          items: [
            ...(foeFtrCls ? [foeFtrCls] : []),
            {
              name: "Short Sword",
              type: "weapon",
              system: {
                equipped: true,
                proficient: true,
                weaponSubtype: "light",
                held: "1h",
                actions: {
                  actFoeSw00000001: {
                    _id: "actFoeSw00000001",
                    name: "Melee",
                    actionType: "mwak",
                    damage: { parts: [{ formula: "1d6", types: ["piercing"] }] },
                    ability: { attack: "str", damage: "str", critRange: 19, critMult: 2 },
                  },
                },
              },
            },
          ],
        });
        await foeActor.update({ "system.attributes.hp.value": Math.max(40, Number(foeActor.system.attributes.hp.max ?? 40)) });

        // Verify Dexterity Mutagen applied +4 Dex and -2 Wis cleanly without TypeError
        eq("waveb.mutagen_dex_plus_4", mutagenHero.system.abilities.dex.total, 20);
        eq("waveb.mutagen_wis_penalty_minus_2", mutagenHero.system.abilities.wis.total, 12);

        const [heroTok, foeTok] = await canvas.scene.createEmbeddedDocuments("Token", [
          {
            name: "Vespera",
            actorId: mutagenHero.id,
            x: 5 * gridPx,
            y: 5 * gridPx,
            disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY,
          },
          {
            name: "ShardJ Target Dummy",
            actorId: foeActor.id,
            x: 6 * gridPx,
            y: 5 * gridPx,
            disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE,
          },
        ]);
        await waitMs(150);

        const rapierItem = mutagenHero.items.find((i) => i.name === "+1 Rapier");
        const atkDlg = new pf1.applications.actor.AltAttackDialogPF({
          actor: mutagenHero,
          strikeId: rapierItem.id,
          mode: "full",
        });
        await atkDlg.render({ force: true });
        await waitMs(120);
        const confirmBtn = atkDlg.element?.querySelector('[data-action="confirmAttack"]');
        ok("waveb.mutagen_full_attack_confirm_enabled", Boolean(confirmBtn && !confirmBtn.disabled));
        if (confirmBtn) {
          confirmBtn.click();
          await waitMs(350);
        }
        eq("waveb.mutagen_full_attack_zero_error_toasts", countErrorToasts(), 0);

        // 3b. Compact icon-only undo buttons (`fa-rotate-left`) on Attack / Damage / Spell cards + HP restoration
        const cardTypes = ["attack-card", "damage-card", "spell-card"];
        for (const cardType of cardTypes) {
          const hpBefore = foeActor.system.attributes.hp.value;
          const cardMsg = await ChatMessage.create({
            content: `<div class="pf1-next-card"><div class="pf1-next-card__actions"><button type="button" data-action="applyDamageNext" data-attack-index="0" data-target-uuid="${foeActor.uuid}" data-value="7" data-ratio="1">Apply All</button><span data-undo-slot="0"></span></div></div>`,
            flags: { "pf1-next": { type: cardType } },
          });
          await waitForCond(() => Boolean(document.querySelector(`li.chat-message[data-message-id="${cardMsg.id}"] [data-action="applyDamageNext"]`)));
          const cardDom = document.querySelector(`li.chat-message[data-message-id="${cardMsg.id}"]`);
          const applyBtn = cardDom?.querySelector('[data-action="applyDamageNext"]');
          ok(`waveb.undo.${cardType}.apply_rendered`, Boolean(applyBtn));
          if (applyBtn) {
            applyBtn.click();
            await waitForCond(() => foeActor.system.attributes.hp.value === hpBefore - 7 && Boolean(cardDom?.querySelector(".pf1-next-card__undo-btn")));
            const undoBtn = cardDom?.querySelector(".pf1-next-card__undo-btn");
            const undoIcon = undoBtn?.querySelector("i.fa-rotate-left");
            const undoText = (undoBtn?.textContent ?? "").trim();
            ok(
              `waveb.undo.${cardType}.compact_icon_only_btn`,
              Boolean(undoBtn && undoIcon && undoText === ""),
              `btn=${Boolean(undoBtn)}, icon=${Boolean(undoIcon)}, text=${JSON.stringify(undoText)}`,
            );
            if (undoBtn) {
              undoBtn.click();
              await waitForCond(() => foeActor.system.attributes.hp.value === hpBefore);
              eq(`waveb.undo.${cardType}.hp_restored_exact`, foeActor.system.attributes.hp.value, hpBefore);
            }
          }
          await cardMsg.delete();
        }

        // 3c. Movement drag provoking AoO / Acrobatics tumble emits ONE deduplicated card with clickable Roll Acrobatics / Roll AoO / Dismiss buttons!
        await foeActor.update({ "system.attributes.hp.value": Math.max(40, Number(foeActor.system.attributes.hp.max ?? 40)) });
        const controller = pf1.uxNext?.tacticalOverlayController;
        ok("waveb.movement_aoo.controller_mounted", Boolean(controller));
        if (controller) {
          const heroPlaceable = canvas.tokens?.placeables?.find((t) => t.id === heroTok.id);
          ok("waveb.movement_aoo.mover_placeable_found", Boolean(heroPlaceable));
          if (heroPlaceable) {
            const beforeCount = game.messages.contents.filter(
              (m) => m.flags?.["pf1-next"]?.type === "movement-aoo",
            ).length;

            // Drag path leaving threatened square (5,5) adjacent to hostile at (6,5) -> (5,4) -> (5,3)
            const waypoints = [
              { x: 5, y: 5 },
              { x: 5, y: 4 },
              { x: 5, y: 3 },
            ];
            let commit1 = null;
            try {
              controller.onDragWaypoints(heroPlaceable, waypoints);
              commit1 = await controller.commitDragAndClear();
              // Repeat identical drag immediately inside the 1500ms dedupe window -> MUST NOT emit a duplicate card!
              controller.onDragWaypoints(heroPlaceable, waypoints);
              await controller.commitDragAndClear();
              await waitMs(150);
            }
            catch (dragErr) {
              failures.push(`waveb.movement_aoo.commit_threw: ${dragErr?.message || String(dragErr)}`);
            }

            const movementMsgs = game.messages.contents.filter(
              (m) => m.flags?.["pf1-next"]?.type === "movement-aoo",
            );
            eq("waveb.movement_aoo.emitted_exactly_one_deduplicated_card", movementMsgs.length - beforeCount, 1);
            ok("waveb.movement_aoo.commit_returned_public_card", Boolean(commit1?.emittedPublicCard));

            const latestMoveMsg = movementMsgs.at(-1);
            await waitForCond(() => Boolean(document.querySelector(`li.chat-message[data-message-id="${latestMoveMsg?.id}"]`)));
            const moveDom = document.querySelector(`li.chat-message[data-message-id="${latestMoveMsg?.id}"]`);
            const acroBtn = moveDom?.querySelector('[data-action="rollMovementAcrobatics"]');
            const aooBtn = moveDom?.querySelector('[data-action="rollMovementAoo"]');
            const dismissBtn = moveDom?.querySelector('[data-action="dismissMovementAoo"]');

            ok("waveb.movement_aoo.roll_acrobatics_btn", Boolean(acroBtn));
            ok("waveb.movement_aoo.roll_aoo_btn", Boolean(aooBtn));
            ok("waveb.movement_aoo.dismiss_btn", Boolean(dismissBtn));

            if (dismissBtn) {
              dismissBtn.click();
              await waitForCond(() => Boolean(latestMoveMsg?.getFlag?.("pf1-next", "movementAoo")?.dismissed));
              ok(
                "waveb.movement_aoo.dismiss_clicked_updates_state",
                latestMoveMsg?.getFlag?.("pf1-next", "movementAoo")?.dismissed === true,
              );
            }
          }
        }

        eq("waveb.final_zero_error_toasts", countErrorToasts(), 0);

        await canvas.scene.deleteEmbeddedDocuments("Token", [heroTok.id, foeTok.id]);
        await mutagenHero.delete();
        await foeActor.delete();

        return {
          passed,
          failures,
          details: {
            classesPreparedCount,
            cohortSheetsAudited: cohortSpecs.length,
            original_book_verified: false,
          },
        };
      }, { expectedTags: ALL_54_EXPECTED_CANONICAL_TAGS });

      return {
        ok: res.failures.length === 0,
        passedChecks: res.passed,
        failedChecks: res.failures.length,
        failures: res.failures,
        details: res.details,
      };
    },
  });
}

runShardIfMain(import.meta.url, runShardJ, 30110);
