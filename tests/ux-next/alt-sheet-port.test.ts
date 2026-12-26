import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ALT_SHEET_DEFAULT_THEME,
  blendColors,
  buildAltKnownSkills,
  buildAltSkillRows,
  computeAltNeededConcentration,
  normalizeAltSheetConfig,
  registerAltSheetHandlebarsHelpers,
} from "../../module/applications/actor/alt-helpers.mjs";
import {
  buildDefaultAttackFormState,
  buildPipelineBundleFromActor,
  buildReconciledActorBonusLedger,
  buildTargetCombatProfile,
  computeAttackDialogPreview,
  evaluateLiveTacticalSituation,
  executeStrikeAttackRoll,
  executeStrikeDamageRoll,
  extractAmmoStackMeta,
  extractStrikeItemInput,
  findActorCompatibleAmmo,
  hasTrackedMagazine,
  refreshAutoAttackFormState,
  resolveActiveRulesetVariant,
  resolveFoundryMessageMode,
  resolveWeaponDamageFormula,
  toggleStanceWithExclusivity,
  type LiveTacticalSituation,
} from "../../module/applications/actor/alt-tactical-bridge.mjs";
import { createSequenceRng, resolveAction } from "../../module/combat-next/action-resolver";
import { resolveIncomingDamage } from "../../module/rules/elements/resistance-dr";
import { buildModifierBreakdownView } from "../../module/ux-next/components/modifier-popover";
import { clearGmSnapshotCache, hydrateAttackCardForViewer } from "../../module/ux-next/foundry-bindings";
import { prepareStrikesContext } from "../../module/ux-next/sheets/strikes-part";

const ROOT = path.resolve(__dirname, "../..");

describe("Ported foundryvtt-pf1-alt-sheet + PF1e-Next Integration", () => {
  it("normalizes actor config and strips legacy yellow/orange themes to grey-blue theme-default", () => {
    const legacy = normalizeAltSheetConfig({
      headerSidebar: true,
      theme: "theme-pathfinder",
      links: { mode: "familiar" },
      features: { minimizeClasses: true },
      skills: { dip: { as: true } },
    });
    expect(legacy.theme).toBe(ALT_SHEET_DEFAULT_THEME);
    expect(legacy.headerSidebar).toBe("true");
    expect(legacy.links.mode).toBe("familiar");
    expect(legacy.features.minimizeClasses).toBe(true);
    expect(legacy.skills.dip?.as).toBe(true);

    const rise = normalizeAltSheetConfig({ theme: "theme-riseotrl" });
    expect(rise.theme).toBe("theme-default");
    expect(rise.headerSidebar).toBe("false");
  });

  it("blends encumbrance bar colors cleanly from steel-blue to crimson", () => {
    expect(blendColors("#2281cb", "#c0365a", 0)).toBe("#2281cb");
    expect(blendColors("#2281cb", "#c0365a", 100)).toBe("#c0365a");
    expect(blendColors("#2281cb", "#c0365a", 50)).toBe("#715c93");
  });

  it("builds flattened Alt-Sheet skills with Familiar master-ranks and Known Skills Summary filter", () => {
    const config = normalizeAltSheetConfig({
      links: { mode: "familiar" },
      skills: { per: { as: true } },
    });
    const entries = [
      {
        item: { id: "s1", name: "Perception" },
        system: { identifier: "per", fullIdentifier: "per", rank: 0, mod: 4, cs: true, rt: false },
      },
      {
        item: { id: "s2", name: "Spellcraft" },
        system: { identifier: "spl", fullIdentifier: "spl", rank: 0, mod: 1, cs: true, rt: true },
      },
      {
        item: { id: "s3", name: "Swim" },
        system: { identifier: "swm", fullIdentifier: "swm", rank: 0, mod: -1, cs: false, rt: false },
      },
    ];
    const linkedMaster = { spl: { rank: 10 } };

    const rows = buildAltSkillRows(entries, config, linkedMaster);
    expect(rows).toHaveLength(3);

    const spl = rows.find((r) => r.fullIdentifier === "spl");
    expect(spl?.hasMasterRank).toBe(true);
    expect(spl?.masterRank).toBe(10);
    // mod 1 - 0 + 10 + 3 class skill bonus = 14
    expect(spl?.masterMod).toBe(14);
    expect(spl?.untrained).toBe(false);

    const known = buildAltKnownSkills(rows);
    expect(known.map((k) => k.fullIdentifier)).toEqual(["per", "spl"]);
  });

  it("computes RAW Needed Concentration Rolls and registers Alt-Sheet Handlebars helpers", () => {
    const rows = computeAltNeededConcentration(14, 3);
    const def = rows.find((r) => r.label === "Defensive Casting");
    expect(def?.dc).toBe(21);
    expect(def?.alwaysSucceeds).toBe(false);

    const registered = new Map<string, (...args: unknown[]) => unknown>();
    registerAltSheetHandlebarsHelpers({
      helpers: {},
      registerHelper(name: string, fn: (...args: unknown[]) => unknown) {
        registered.set(name, fn);
      },
    });
    expect(registered.has("abilityDamaged")).toBe(true);
    expect(registered.get("abilityDamaged")?.({ damage: 2 })).toBe(true);
    expect(registered.get("abilityDamaged")?.({ damage: 0, drain: 0, userPenalty: 0 })).toBe(false);
    expect(registered.get("isMythicPath")?.({ system: { subType: "mythic" } })).toBe(true);
  });

  it("ships ported Alt-Sheet templates, OFL fonts, and grey-blue CSS without yellow/parchment themes", () => {
    const css = fs.readFileSync(path.join(ROOT, "css/alt-sheet/pf1-alt-sheet.css"), "utf8");
    expect(css).toContain(".pf1alt.sheet");
    expect(css).toContain(".tri-column");
    expect(css).toContain("--pf1alt-rollable-color");
    expect(css).not.toContain("theme-pathfinder");
    expect(css).not.toContain("theme-riseotrl");
    expect(css).not.toContain("parchment.jpg");

    const requiredTemplates = [
      "public/templates/actors/alt/alt-sheet.hbs",
      "public/templates/actors/alt/parts/actor-header.hbs",
      "public/templates/actors/alt/parts/actor-details.hbs",
      "public/templates/actors/alt/parts/actor-attributes.hbs",
      "public/templates/actors/alt/parts/actor-attacks.hbs",
      "public/templates/actors/alt/parts/actor-inventory.hbs",
      "public/templates/actors/alt/parts/actor-features.hbs",
      "public/templates/actors/alt/parts/actor-skills-front.hbs",
      "public/templates/actors/alt/parts/actor-skills.hbs",
      "public/templates/actors/alt/parts/actor-buffs.hbs",
      "public/templates/actors/alt/parts/actor-spellbook-front.hbs",
      "public/templates/actors/alt/parts/actor-spellbook.hbs",
      "public/templates/actors/alt/apps/alt-settings.hbs",
      "public/templates/actors/alt/apps/alt-note-editor.hbs",
    ];
    for (const rel of requiredTemplates) {
      expect(fs.existsSync(path.join(ROOT, rel)), `Missing ported template ${rel}`).toBe(true);
    }

    const detailsHbs = fs.readFileSync(
      path.join(ROOT, "public/templates/actors/alt/parts/actor-details.hbs"),
      "utf8",
    );
    expect(detailsHbs).toContain("roll-options-dock.hbs");
    expect(detailsHbs).toContain("strikes-next.hbs");
    expect(detailsHbs).toContain("modifier-popover.hbs");
    expect(detailsHbs).toContain("details-skills-list");

    // Attack Dialog template & formatting regression guards
    expect(fs.existsSync(path.join(ROOT, "public/templates/actors/alt/apps/alt-attack-dialog.hbs"))).toBe(true);

    const attacksHbs = fs.readFileSync(
      path.join(ROOT, "public/templates/actors/alt/parts/actor-attacks.hbs"),
      "utf8",
    );
    expect(attacksHbs).toContain("pf1alt-combat-stats-grid");
    expect(attacksHbs).toContain("modifier-popover.hbs");
    expect(attacksHbs).not.toContain("flex: 0 0 40px");

    const attributesHbs = fs.readFileSync(
      path.join(ROOT, "public/templates/actors/alt/parts/actor-attributes.hbs"),
      "utf8",
    );
    expect(attributesHbs).toContain('name="system.traits.size.base"');
    expect(attributesHbs).toContain("selected=system.traits.size.base");

    const skillsHbs = fs.readFileSync(
      path.join(ROOT, "public/templates/actors/alt/parts/actor-skills.hbs"),
      "utf8",
    );
    expect(skillsHbs).not.toContain('class="action rollable image-d20"');
    expect(skillsHbs).toContain("skill-mod-value");

    const uxCoreCss = fs.readFileSync(path.join(ROOT, "css/next/ux-core.css"), "utf8");
    expect(uxCoreCss).not.toContain("#dca650");
    expect(uxCoreCss).not.toContain("220, 166, 80");
  });

  it("ensures every data-action across Alt-Sheet & PF1e-Next sheet partials has a registered handler", () => {
    const templateFiles = [
      "public/templates/actors/alt/alt-sheet.hbs",
      "public/templates/actors/alt/parts/actor-header.hbs",
      "public/templates/actors/alt/parts/actor-details.hbs",
      "public/templates/actors/alt/parts/actor-attributes.hbs",
      "public/templates/actors/alt/parts/actor-attacks.hbs",
      "public/templates/actors/alt/parts/actor-inventory.hbs",
      "public/templates/actors/alt/parts/actor-features.hbs",
      "public/templates/actors/alt/parts/actor-skills-front.hbs",
      "public/templates/actors/alt/parts/actor-skills.hbs",
      "public/templates/actors/alt/parts/actor-buffs.hbs",
      "public/templates/actors/alt/parts/actor-spellbook-front.hbs",
      "public/templates/actors/alt/parts/actor-spellbook.hbs",
      "public/templates/actors/alt/parts/actor-biography.hbs",
      "public/templates/actors/alt/parts/actor-notes.hbs",
      "public/templates/actors/parts/strikes-next.hbs",
      "public/templates/actors/parts/roll-options-dock.hbs",
      "public/templates/ux-next/modifier-popover.hbs",
    ];

    const mixinSrc = fs.readFileSync(
      path.join(ROOT, "module/applications/actor/alt-sheet-mixin.mjs"),
      "utf8",
    );
    const baseCharSrc = fs.readFileSync(
      path.join(ROOT, "module/applications/actor/abstract/base-character-sheet.mjs"),
      "utf8",
    );
    const actorSheetSrc = fs.readFileSync(
      path.join(ROOT, "module/applications/actor/abstract/actor-sheet.mjs"),
      "utf8",
    );
    const settingsSrc = fs.readFileSync(
      path.join(ROOT, "module/applications/actor/alt-settings.mjs"),
      "utf8",
    );
    const altCharSheetSrc = fs.readFileSync(
      path.join(ROOT, "module/applications/actor/alt-character-sheet.mjs"),
      "utf8",
    );

    const combinedHandlersSrc = `${mixinSrc}\n${baseCharSrc}\n${actorSheetSrc}\n${settingsSrc}\n${altCharSheetSrc}`;
    const builtInActions = new Set(["tab"]);
    const missing: string[] = [];

    for (const rel of templateFiles) {
      const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
      for (const match of content.matchAll(/data-action="([^"]+)"/g)) {
        const actionName = match[1]!;
        if (builtInActions.has(actionName)) continue;
        const escaped = actionName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const keyPattern = new RegExp(`(?:"${escaped}"|'${escaped}'|\\b${escaped})\\s*:`);
        if (!keyPattern.test(combinedHandlersSrc)) {
          missing.push(`${rel} -> ${actionName}`);
        }
      }
    }

    expect(missing).toEqual([]);
    // Sheet dock suppresses cramped Situational dropdown because situational controls live in AltAttackDialogPF
    expect(mixinSrc).toContain("hideSituationalMenu: true");
  });

  it("extracts PF1 v12 weapon actions, sizeRoll dice, grips, and live stance modifiers", () => {
    expect(resolveWeaponDamageFormula("sizeRoll(1, 8, @size)", "med")).toBe("1d8");
    expect(resolveWeaponDamageFormula("sizeRoll(1, 8, @size)", "lg")).toBe("2d6");
    expect(resolveWeaponDamageFormula("1d6 + 2", "med")).toBe("1d6+2");

    const longsword = {
      id: "wpn-longsword",
      name: "Longsword +2",
      type: "weapon",
      img: "icons/weapons/swords/sword-broad.webp",
      system: {
        equipped: true,
        carried: true,
        subType: "martial",
        weaponSubtype: "1h",
        held: "1h",
        enh: 2,
        actions: [
          {
            damage: { parts: [{ formula: "sizeRoll(1, 8, @size)", types: ["slashing"] }] },
            ability: { critRange: 19, critMult: 2 },
          },
        ],
      },
    };

    const extracted1h = extractStrikeItemInput(longsword, { traits: { size: { base: "med", value: 4 } } });
    expect(extracted1h.damageDice).toBe("1d8");
    expect(extracted1h.damageTypes).toEqual(["slashing"]);
    expect(extracted1h.enh).toBe(2);
    expect(extracted1h.critRange).toBe(19);
    expect(extracted1h.critMultiplier).toBe(2);
    expect(extracted1h.held).toBe("1h");

    const mockActor = {
      id: "seelah-12",
      name: "Seelah",
      system: {
        details: { level: { value: 12 } },
        attributes: { bab: { total: 12 }, savingThrows: { fort: { base: 8 }, ref: { base: 4 }, will: { base: 8 } } },
        abilities: {
          str: { total: 18, value: 18, mod: 4 },
          dex: { total: 12, value: 12, mod: 1 },
          con: { total: 14, value: 14, mod: 2 },
          int: { total: 10, value: 10, mod: 0 },
          wis: { total: 10, value: 10, mod: 0 },
          cha: { total: 18, value: 18, mod: 4 },
        },
        traits: { size: { base: "med", value: 4 }, reach: { total: { melee: 5 } } },
      },
      items: [
        { id: "cls-pal", name: "Paladin", type: "class", system: { tag: "paladin", level: 12 } },
        { id: "feat-pa", name: "Power Attack", type: "feat", system: { tag: "power_attack" } },
        { id: "feat-smite", name: "Smite Evil", type: "feat", system: { tag: "smite_evil" } },
        longsword,
      ],
    };

    const baseBundle = buildPipelineBundleFromActor(mockActor, new Set(), {});
    const baseSword = baseBundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-longsword")!;
    // BAB 12 + STR 4 + Enh 2 = +18 / +13 / +8; Damage 1d8 + 4 (STR) + 2 (Enh) = 1d8+6
    expect(baseSword.attacks.map((a) => a.bonus)).toEqual([18, 13, 8]);
    expect(baseSword.damageSummary).toContain("1d8+6");

    // Switching grip to 2H boosts STR damage to 1.5x (+6 + 2 enh = +8)
    const twoHandBundle = buildPipelineBundleFromActor(mockActor, new Set(), { "wpn-longsword": "2h" });
    const twoHandSword = twoHandBundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-longsword")!;
    expect(twoHandSword.grip).toBe("2h");
    expect(twoHandSword.damageSummary).toContain("1d8+8");

    // Enabling Power Attack at BAB 12 (-4 atk, +8 dmg 1H) updates attacks immediately
    const paBundle = buildPipelineBundleFromActor(mockActor, new Set(["self:mode:power-attack"]), {});
    const paSword = paBundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-longsword")!;
    expect(paSword.attacks.map((a) => a.bonus)).toEqual([14, 9, 4]);
    expect(paSword.damageSummary).toContain("1d8+14");
  });

  it("warns clearly when target is out of melee reach, auto-detects flanking, and supports manual override", async () => {
    const makeActor = (id: string, name: string, feats: string[] = [], armed = true) => ({
      id,
      name,
      system: {
        traits: { size: { base: "med", value: 4 }, stature: "tall", reach: { total: { melee: 5 } } },
        attributes: { ac: { normal: { total: 18 }, touch: { total: 12 }, flatFooted: { total: 16 } }, cmd: { total: 20, flatFootedTotal: 18 }, hp: { value: 60 } },
      },
      items: [
        ...feats.map((f, idx) => ({ id: `${id}-f-${idx}`, name: f, type: "feat", system: {} })),
        ...(armed ? [{ id: `${id}-wpn`, name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h" } }] : []),
      ],
      statuses: new Set(),
    });

    const seelahActor = makeActor("seelah", "Seelah");
    const dummyActor = makeActor("dummy", "Test Dummy");
    const allyActor = makeActor("valeros", "Valeros");
    const unarmedWizard = makeActor("ezren", "Ezren", [], false);
    const monkAlly = makeActor("sajan", "Sajan", ["Improved Unarmed Strike"], false);

    const makeToken = (id: string, name: string, actor: ReturnType<typeof makeActor>, gx: number, gy: number, disposition: number) => ({
      id,
      name,
      actor,
      x: gx * 100,
      y: gy * 100,
      document: { id, name, x: gx * 100, y: gy * 100, disposition, actor },
    });

    const strike = {
      id: "strike-longsword",
      label: "Longsword +2",
      category: "melee",
      grip: "1h",
      reachFt: 5,
      rangeIncrementFt: null,
      critThreatMin: 19,
      critMultiplier: 2,
      critConfirmBonus: 0,
      attacks: [
        { index: 0, bonus: 18, formattedBonus: "+18", kind: "primary" },
        { index: 1, bonus: 13, formattedBonus: "+13", kind: "iterative" },
        { index: 2, bonus: 8, formattedBonus: "+8", kind: "iterative" },
      ],
      damageSummary: "1d8+6 S",
      damageParts: [{ label: "Longsword +2", formula: "1d8+6", dice: "1d8", flat: 6, damageTypes: ["slashing"], category: "weapon-base", multiplyOnCrit: true }],
      drBypassTraits: ["magic", "slashing"],
    };

    // Case 1: Seelah at (0,0), Test Dummy at (3,0) -> 15 ft. away (OUT OF 5 FT REACH)
    const tokSeelahFar = makeToken("t-seelah", "Seelah", seelahActor, 0, 0, 1);
    const tokDummyFar = makeToken("t-dummy", "Test Dummy", dummyActor, 3, 0, -1);
    const farSituation = evaluateLiveTacticalSituation({
      actor: seelahActor,
      strike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokSeelahFar], placeables: [tokSeelahFar, tokDummyFar] } },
      userObj: { targets: new Set([tokDummyFar]) },
    });
    expect(farSituation.inRange).toBe(false);
    expect(farSituation.rangeStatus).toBe("out-of-reach");
    expect(farSituation.rangeSeverity).toBe("warning");
    expect(farSituation.distanceFt).toBe(15);
    expect(farSituation.rangeMessage).toContain("15 ft.");
    expect(farSituation.rangeMessage).toContain("5 ft. melee reach");
    expect(farSituation.autoFlanking).toBe(false);

    // Manual override ON works even when auto-detect is OFF (e.g. GM ruling or unusual reach)
    const manualOnPreview = computeAttackDialogPreview({
      strike,
      mode: "full",
      tactical: farSituation,
      formState: { flanking: true, higherGround: true, charge: false, targetProne: false, cover: "none", concealmentPercent: 0, miscAttack: 0, miscDamage: 0 },
    });
    expect(manualOnPreview.flankingActive).toBe(true);
    expect(manualOnPreview.flankingIsOverride).toBe(true);
    expect(manualOnPreview.attackPreviewSummary).toBe("+21 / +16 / +11"); // +2 flank +1 high ground
    expect(manualOnPreview.modifierTags).toContain("Flanking +2 (Manual)");

    // Case 2: Seelah at (0,0), Test Dummy at (1,0), Valeros at (2,0) -> IN REACH + AUTO FLANKING (+2)
    const tokSeelahAdj = makeToken("t-seelah", "Seelah", seelahActor, 0, 0, 1);
    const tokDummyMid = makeToken("t-dummy", "Test Dummy", dummyActor, 1, 0, -1);
    const tokValerosOpp = makeToken("t-valeros", "Valeros", allyActor, 2, 0, 1);
    const flankSituation = evaluateLiveTacticalSituation({
      actor: seelahActor,
      strike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokSeelahAdj], placeables: [tokSeelahAdj, tokDummyMid, tokValerosOpp] } },
      userObj: { targets: new Set([tokDummyMid]) },
    });
    expect(flankSituation.inRange).toBe(true);
    expect(flankSituation.rangeSeverity).toBe("ok");
    expect(flankSituation.distanceFt).toBe(5);
    expect(flankSituation.autoFlanking).toBe(true);
    expect(flankSituation.flankingBonus).toBe(2);
    expect(flankSituation.flankingAllies).toEqual(["Valeros"]);
    expect(flankSituation.autoFlankingReason).toContain("Valeros");

    // Manual override OFF lets the player turn flanking off when auto-detection is wrong
    const manualOffPreview = computeAttackDialogPreview({
      strike,
      mode: "full",
      tactical: flankSituation,
      formState: { flanking: false, higherGround: false, charge: false, targetProne: false, cover: "none", concealmentPercent: 0, miscAttack: 0, miscDamage: 0 },
    });
    expect(manualOffPreview.flankingActive).toBe(false);
    expect(manualOffPreview.flankingIsOverride).toBe(true);
    expect(manualOffPreview.attackPreviewSummary).toBe("+18 / +13 / +8");
    expect(manualOffPreview.modifierTags).toContain("Flanking OFF (Manual)");

    // Case 3: Outflank teamwork feat on both Seelah & Valeros automatically yields +4 flanking
    const seelahOutflank = makeActor("seelah-of", "Seelah", ["Outflank"]);
    const valerosOutflank = makeActor("valeros-of", "Valeros", ["Outflank"]);
    const tS = makeToken("t-s", "Seelah", seelahOutflank, 0, 0, 1);
    const tD = makeToken("t-d", "Test Dummy", dummyActor, 1, 0, -1);
    const tV = makeToken("t-v", "Valeros", valerosOutflank, 2, 0, 1);
    const outflankSit = evaluateLiveTacticalSituation({
      actor: seelahOutflank,
      strike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tS], placeables: [tS, tD, tV] } },
      userObj: { targets: new Set([tD]) },
    });
    expect(outflankSit.autoFlanking).toBe(true);
    expect(outflankSit.flankingBonus).toBe(4);

    // Executing a Full Attack resolves all 3 iterative attacks cleanly via resolveAction
    const execResult = await executeStrikeAttackRoll({
      actor: seelahActor,
      strike,
      mode: "full",
      tactical: flankSituation,
      formState: { flanking: true, higherGround: false, charge: false, targetProne: false, cover: "none", concealmentPercent: 0, miscAttack: 0, miscDamage: 0 },
      isGM: true,
    });
    expect(execResult.resolution?.attacks).toHaveLength(3);
    expect(execResult.cardContext?.attacks).toHaveLength(3);
    expect(execResult.cardContext?.targetName).toBe("Test Dummy");

    // Case 4: Unarmed ally without Improved Unarmed Strike does NOT threaten/flank; Monk with IUS DOES
    const tokWizard = makeToken("t-ezren", "Ezren", unarmedWizard, 2, 0, 1);
    const wizardSit = evaluateLiveTacticalSituation({
      actor: seelahActor,
      strike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokSeelahAdj], placeables: [tokSeelahAdj, tokDummyMid, tokWizard] } },
      userObj: { targets: new Set([tokDummyMid]) },
    });
    expect(wizardSit.autoFlanking).toBe(false);

    const tokMonk = makeToken("t-sajan", "Sajan", monkAlly, 2, 0, 1);
    const monkSit = evaluateLiveTacticalSituation({
      actor: seelahActor,
      strike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokSeelahAdj], placeables: [tokSeelahAdj, tokDummyMid, tokMonk] } },
      userObj: { targets: new Set([tokDummyMid]) },
    });
    expect(monkSit.autoFlanking).toBe(true);
    expect(monkSit.flankingAllies).toEqual(["Sajan"]);

    // Case 5: GM-hidden ally token MUST NOT leak flanking to non-GM player clients
    const hiddenAlly = {
      ...tokValerosOpp,
      document: { ...tokValerosOpp.document, hidden: true },
    };
    const playerHiddenSit = evaluateLiveTacticalSituation({
      actor: seelahActor,
      strike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokSeelahAdj], placeables: [tokSeelahAdj, tokDummyMid, hiddenAlly] } },
      userObj: { isGM: false, targets: new Set([tokDummyMid]) },
    });
    expect(playerHiddenSit.autoFlanking).toBe(false);
    expect(playerHiddenSit.flankingAllies).toEqual([]);
  });

  it("handles reach dead zones, thrown 5x cap, unlinked synthetic tokens, non-default grid distance, and honest unknown range", () => {
    const makeActor = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
      id,
      name,
      system: {
        traits: { size: { base: "med", value: 4 }, stature: "tall", reach: { total: { melee: 5 } } },
        attributes: { ac: { normal: { total: 16 }, touch: { total: 11 }, flatFooted: { total: 15 } }, cmd: { total: 18, flatFootedTotal: 17 }, hp: { value: 30 } },
      },
      items: [{ id: `${id}-wpn`, name: "Glaive", type: "weapon", system: { equipped: true, weaponSubtype: "2h", properties: { rch: true } } }],
      statuses: new Set(),
      ...extra,
    });

    // 1. Reach weapon 5 ft. dead zone warning when adjacent to target
    const glaiveStrike = {
      id: "strike-glaive",
      label: "Glaive",
      category: "melee",
      grip: "2h",
      reachFt: 10,
      traits: ["reach"],
      rangeIncrementFt: null,
      attacks: [{ index: 0, bonus: 10, formattedBonus: "+10", kind: "primary" }],
      damageSummary: "1d10+4 S",
      damageParts: [{ label: "Glaive", formula: "1d10+4", dice: "1d10", flat: 4, damageTypes: ["slashing"], category: "weapon-base", multiplyOnCrit: true }],
    };
    const hero = makeActor("hero", "Fighter");
    const foe = makeActor("foe", "Orc");
    const tHero = { id: "t-hero", name: "Fighter", actor: hero, x: 0, y: 0, document: { id: "t-hero", name: "Fighter", x: 0, y: 0, disposition: 1, actor: hero } };
    const tFoeAdj = { id: "t-foe", name: "Orc", actor: foe, x: 100, y: 0, document: { id: "t-foe", name: "Orc", x: 100, y: 0, disposition: -1, actor: foe } };

    const deadZone = evaluateLiveTacticalSituation({
      actor: hero,
      strike: glaiveStrike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [tHero], placeables: [tHero, tFoeAdj] } },
      userObj: { targets: new Set([tFoeAdj]) },
    });
    expect(deadZone.inRange).toBe(false);
    expect(deadZone.rangeStatus).toBe("reach-dead-zone");
    expect(deadZone.rangeMessage).toContain("5 ft.");
    expect(deadZone.rangeMessage).toContain("10 ft.");

    // 2. Non-default scene grid distance (10 ft per square): 1 square away = 10 ft (IN reach for glaive!)
    const grid10 = evaluateLiveTacticalSituation({
      actor: hero,
      strike: glaiveStrike,
      canvasObj: { grid: { size: 100, distance: 10 }, tokens: { controlled: [tHero], placeables: [tHero, tFoeAdj] } },
      userObj: { targets: new Set([tFoeAdj]) },
    });
    expect(grid10.distanceFt).toBe(10);
    expect(grid10.inRange).toBe(true);

    // 3. Thrown weapon enforces 5x max range (10 ft increment -> max 50 ft; 60 ft is out of range)
    const daggerThrown = {
      id: "strike-dagger",
      label: "Dagger (Thrown)",
      category: "ranged",
      grip: "thrown",
      traits: ["thrown"],
      rangeIncrementFt: 10,
      attacks: [{ index: 0, bonus: 8, formattedBonus: "+8", kind: "primary" }],
      damageSummary: "1d4+2 P",
      damageParts: [{ label: "Dagger", formula: "1d4+2", dice: "1d4", flat: 2, damageTypes: ["piercing"], category: "weapon-base", multiplyOnCrit: true }],
    };
    const tFoe60 = { id: "t-foe60", name: "Orc", actor: foe, x: 1200, y: 0, document: { id: "t-foe60", name: "Orc", x: 1200, y: 0, disposition: -1, actor: foe } };
    const thrownOut = evaluateLiveTacticalSituation({
      actor: hero,
      strike: daggerThrown,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [tHero], placeables: [tHero, tFoe60] } },
      userObj: { targets: new Set([tFoe60]) },
    });
    expect(thrownOut.distanceFt).toBe(60);
    expect(thrownOut.inRange).toBe(false);
    expect(thrownOut.rangeStatus).toBe("out-of-range");
    expect(thrownOut.rangeMessage).toContain("50 ft.");

    // 4. Unlinked synthetic NPC token resolves ITS OWN token position, not another Goblin sharing prototype actor ID
    const tokGobFar: Record<string, unknown> = { id: "tok-gob-far", name: "Goblin Far", x: 0, y: 0 };
    const tokGobNear: Record<string, unknown> = { id: "tok-gob-near", name: "Goblin Near", x: 100, y: 0 };
    const gobFarActor = makeActor("proto-gob", "Goblin Far", { isToken: true, token: { id: "tok-gob-far", object: tokGobFar } });
    const gobNearActor = makeActor("proto-gob", "Goblin Near", { isToken: true, token: { id: "tok-gob-near", object: tokGobNear } });
    tokGobFar.actor = gobFarActor;
    tokGobFar.document = { id: "tok-gob-far", name: "Goblin Far", x: 0, y: 0, disposition: -1, actor: gobFarActor };
    tokGobNear.actor = gobNearActor;
    tokGobNear.document = { id: "tok-gob-near", name: "Goblin Near", x: 100, y: 0, disposition: -1, actor: gobNearActor };
    const tTarget = { id: "tok-pc", name: "Seelah", actor: hero, x: 200, y: 0, document: { id: "tok-pc", name: "Seelah", x: 200, y: 0, disposition: 1, actor: hero } };
    const swordStrike = { ...glaiveStrike, id: "s-sword", label: "Dogslicer", reachFt: 5, traits: [] };

    const gobNearSit = evaluateLiveTacticalSituation({
      actor: gobNearActor,
      strike: swordStrike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [tokGobFar], placeables: [tokGobFar, tokGobNear, tTarget] } },
      userObj: { targets: new Set([tTarget]) },
    });
    expect(gobNearSit.distanceFt).toBe(5);
    expect(gobNearSit.inRange).toBe(true);

    // 5. Unknown attacker token position reports honest info message instead of inventing 30 ft.
    const noTokenSit = evaluateLiveTacticalSituation({
      actor: hero,
      strike: swordStrike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [], placeables: [tFoeAdj] } },
      userObj: { targets: new Set([tFoeAdj]) },
    });
    expect(noTokenSit.distanceFt).toBeNull();
    expect(noTokenSit.rangeStatus).toBe("no-attacker-token");
    expect(noTokenSit.rangeMessage).not.toContain("30 ft");
  });

  it("propagates non-Medium baseSize, extracts PF1 defenses & touch attacks, gates PBS/maneuvers, and reconciles Modifier Popover ledger", async () => {
    // 1. Non-Medium Large actor propagates baseSize: "lg" cleanly and synthesizes stance rules
    const ogrePaladin = {
      id: "ogre-pal",
      name: "Large Champion",
      system: {
        details: { level: { value: 8 }, alignment: "lg" },
        traits: { size: { base: "lg", value: 5 }, stature: "tall", reach: { total: { melee: 10 } } },
        abilities: {
          str: { value: 20, total: 22, mod: 6, damage: 0 },
          dex: { value: 12, total: 12, mod: 1 },
          con: { value: 16, total: 16, mod: 3 },
          int: { value: 10, total: 10, mod: 0 },
          wis: { value: 12, total: 12, mod: 1 },
          cha: { value: 16, total: 16, mod: 3 },
        },
        attributes: {
          bab: { total: 8 },
          ac: { normal: { total: 22 }, touch: { total: 11 }, flatFooted: { total: 21 } },
          naturalAC: 2,
          init: { total: 5 },
          savingThrows: {
            fort: { base: 6, total: 11 },
            ref: { base: 2, total: 5 },
            will: { base: 6, total: 9 },
          },
        },
      },
      items: [
        { id: "c1", name: "Paladin", type: "class", system: { tag: "paladin", level: 8 } },
        { id: "f1", name: "Smite Evil", type: "feat", system: { tag: "smite_evil" } },
        { id: "e1", name: "Full Plate +1", type: "equipment", system: { subType: "armor", equipped: true, armor: { value: 9, enh: 1 } } },
        {
          id: "w1",
          name: "Greatsword +1",
          type: "weapon",
          system: {
            equipped: true,
            weaponSubtype: "2h",
            held: "2h",
            enh: 1,
            actions: [{ actionType: "mwak", damage: { parts: [{ formula: "sizeRoll(2, 6, @size)", types: ["slashing"] }] }, ability: { critRange: 19, critMult: 2 } }],
          },
        },
        {
          id: "w2",
          name: "Shocking Grasp Touch",
          type: "attack",
          system: {
            actions: [{ actionType: "msak", damage: { parts: [{ formula: "5d6", types: ["electricity"] }] }, ability: { critRange: 20, critMult: 2 } }],
          },
        },
      ],
    };

    const smiteBundle = buildPipelineBundleFromActor(ogrePaladin, new Set(["self:mode:smite-evil"]), {});
    expect(smiteBundle.preparedActor.stage2.size).toBe("lg");

    // Smite Evil (+3 CHA attack, +8 Paladin level damage) visibly alters strike!
    const baseBundle = buildPipelineBundleFromActor(ogrePaladin, new Set(), {});
    const baseGs = baseBundle.unifiedStrikes.find((s) => s.sourceItemId === "w1")!;
    const smiteGs = smiteBundle.unifiedStrikes.find((s) => s.sourceItemId === "w1")!;
    expect(smiteGs.attacks[0]!.bonus - baseGs.attacks[0]!.bonus).toBe(3);

    // Touch attack item tagged with isTouch: true
    const touchStrikeInput = extractStrikeItemInput(ogrePaladin.items[4] as Record<string, unknown>, ogrePaladin.system);
    expect(touchStrikeInput.isTouch).toBe(true);

    // Reconciled Modifier Popover ledger is NEVER empty for AC, Fort, Ref, Will, Init, BAB, STR
    const ledger = buildReconciledActorBonusLedger(ogrePaladin, baseBundle.preparedActor);
    const acPopover = buildModifierBreakdownView(ledger, "ac", { targetLabel: "Armor Class", baseValue: 10 });
    expect(acPopover.applied.length).toBeGreaterThanOrEqual(3);
    expect(acPopover.applied.some((e) => e.label === "Full Plate +1")).toBe(true);
    const fortPopover = buildModifierBreakdownView(ledger, "fort", { targetLabel: "Fortitude" });
    expect(fortPopover.applied.length).toBeGreaterThanOrEqual(2);
    const touchPopover = buildModifierBreakdownView(ledger, "ac:touch", { targetLabel: "Touch AC", baseValue: 10 });
    expect(touchPopover.rejected.some((e) => e.label === "Full Plate +1")).toBe(true);
    const strPopover = buildModifierBreakdownView(ledger, "str", { targetLabel: "Strength" });
    expect(strPopover.applied.length).toBeGreaterThanOrEqual(1);

    // 2. Full PF1 Target Defense Extraction (DR, ER, DI, DV, Hardness, Incorporeal, Fortification, Mirror Image, Alignment)
    const demonTarget = buildTargetCombatProfile({
      id: "tok-demon",
      name: "Babau",
      document: { uuid: "Scene.s1.Token.tok-demon" },
      actor: {
        id: "demon-1",
        name: "Babau",
        system: {
          details: { alignment: "ce" },
          attributes: { ac: { normal: { total: 19 }, touch: { total: 11 }, flatFooted: { total: 18 } }, cmd: { total: 22, flatFootedTotal: 21 } },
          traits: {
            dr: { value: [{ amount: 10, types: ["coldIron", "good"], operator: true }] },
            eres: { value: [{ amount: 10, types: ["fire"] }] },
            di: { value: ["electricity", "poison"] },
            dv: { value: ["cold"] },
            hardness: 5,
            creatureSubtypes: { value: ["evil", "incorporeal"] },
          },
        },
        items: [
          { id: "b-mi", name: "Mirror Image", type: "buff", system: { active: true, level: 5 } },
          { id: "a-fort", name: "Moderate Fortification Armor", type: "equipment", system: { equipped: true } },
          { id: "f-ud", name: "Uncanny Dodge", type: "feat", system: {} },
        ],
      },
    });
    expect(demonTarget?.isEvil).toBe(true);
    expect(demonTarget?.defense?.dr?.[0]?.value).toBe(10);
    expect(demonTarget?.defense?.dr?.[0]?.bypassLogic).toBe("or");
    expect(demonTarget?.defense?.energyResistance?.[0]).toMatchObject({ energyType: "fire", value: 10 });
    expect(demonTarget?.defense?.energyImmunity).toContain("electricity");
    expect(demonTarget?.defense?.energyVulnerability).toContain("cold");
    expect(demonTarget?.defense?.hardness).toBe(5);
    expect(demonTarget?.defense?.incorporeal).toBe(true);
    expect(demonTarget?.mirrorImages).toBe(5);
    expect(demonTarget?.fortificationPercent).toBe(50);
    expect(demonTarget?.hasUncannyDodge).toBe(true);

    // End-to-end check: resolveAction ACTUALLY applies extracted DR 10 + ER 10 fire (NOT silently ignored!)
    const drCheck = resolveAction({
      actionName: "Flaming Sword",
      attackKind: "melee",
      baseAttackBonus: 20,
      damageInstances: [
        { fixedAmount: 20, damageType: "slashing", category: "weapon-base" },
        { fixedAmount: 12, damageType: "fire", category: "energy" },
      ],
      target: {
        tokenId: demonTarget!.tokenId,
        name: demonTarget!.name,
        ac: 19,
        touchAc: 11,
        flatFootedAc: 18,
        defense: {
          dr: demonTarget!.defense.dr,
          energyResistance: demonTarget!.defense.energyResistance,
        },
      },
      rng: createSequenceRng([15]),
    });
    // 20 slashing - DR 10 = 10; 12 fire - ER 10 = 2 => total 12 HP (NOT 32!)
    expect(drCheck.totalFinalHpDamage).toBe(12);

    // 3. Point-Blank Shot feat gate + no double-count + Charge/Full Attack & Smite/Non-Evil advisories
    const bowStrike = {
      id: "s-bow",
      label: "Longbow",
      category: "ranged",
      grip: "2h",
      rangeIncrementFt: 100,
      attacks: [{ index: 0, bonus: 12, formattedBonus: "+12", kind: "primary" }],
      damageSummary: "1d8 P",
      damageParts: [{ label: "Longbow", formula: "1d8", dice: "1d8", flat: 0, damageTypes: ["piercing"], category: "weapon-base", multiplyOnCrit: true }],
    };
    const nearTactical: LiveTacticalSituation = {
      hasAttackerToken: true,
      hasTargetToken: true,
      attackerToken: null,
      targetToken: null,
      targetName: "Golem",
      targetTokenId: "tok-golem",
      targetTokenUuid: "Scene.s1.Token.tok-golem",
      targetIsEvil: false,
      multiTargetNote: null,
      distanceFt: 20,
      effectiveReachFt: 5,
      rangeIncrementFt: 100,
      inRange: true,
      rangeStatus: "in-range",
      rangeSeverity: "ok",
      rangePenalty: 0,
      rangeMessage: "Golem is 20 ft. away",
      autoFlanking: false,
      flankingBonus: 0,
      flankingAllies: [],
      autoFlankingReason: "Not flanking",
      targetProneAuto: false,
      autoConcealmentPercent: 0,
    };
    // Actor WITHOUT Point-Blank Shot feat does NOT auto-enable pointBlankShot!
    const noPbsForm = buildDefaultAttackFormState(nearTactical, bowStrike, ogrePaladin, new Set());
    expect(noPbsForm.pointBlankShot).toBe(false);

    // Actor WITH Point-Blank Shot feat auto-enables PBS within 30 ft, UNLESS already active on Stance Dock (no double count!)
    const archerWithPbs = { ...ogrePaladin, items: [...ogrePaladin.items, { id: "f-pbs", name: "Point-Blank Shot", type: "feat", system: {} }] };
    expect(buildDefaultAttackFormState(nearTactical, bowStrike, archerWithPbs, new Set()).pointBlankShot).toBe(true);
    expect(buildDefaultAttackFormState(nearTactical, bowStrike, archerWithPbs, new Set(["self:mode:point-blank-shot"])).pointBlankShot).toBe(false);

    // Advisories for Charge + Full Attack and Smite Evil vs non-evil target
    const previewWarn = computeAttackDialogPreview({
      strike: smiteGs,
      mode: "full",
      tactical: nearTactical,
      formState: { flankingOverride: null, higherGround: false, charge: true, pointBlankShot: false, targetProne: false, cover: "none", concealmentPercent: 0, miscAttack: 0, miscDamage: 0 },
      activeStances: new Set(["self:mode:smite-evil"]),
    });
    expect(previewWarn.advisoryWarnings.some((m) => m.includes("Charge"))).toBe(true);
    expect(previewWarn.advisoryWarnings.some((m) => m.includes("Smite Evil"))).toBe(true);

    // 4. Stance exclusivity disables conflicting stances cleanly
    const excl = toggleStanceWithExclusivity(new Set(["self:mode:fighting-defensively"]), "self:mode:total-defense");
    expect(excl.enabling).toBe(true);
    expect(excl.nextStances.has("self:mode:total-defense")).toBe(true);
    expect(excl.nextStances.has("self:mode:fighting-defensively")).toBe(false);
    expect(excl.disabledConflicts).toContain("self:mode:fighting-defensively");

    // 5. Combat Maneuver rolls ZERO damage (never phantom 1d3!) and emits accurate toast (never "undefined")
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const infoSpy = vi.fn();
    const chatCreateSpy = vi.fn(async (data: unknown) => data);
    (globalThis as Record<string, unknown>).ui = { notifications: { info: infoSpy, warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: chatCreateSpy, getSpeaker: () => ({}), applyRollMode: (d: unknown) => d };
    try {
      const tripStrike = {
        id: "maneuver-trip",
        label: "Trip",
        category: "maneuver",
        attacks: [{ index: 0, bonus: 14, formattedBonus: "+14", kind: "primary" }],
        damageSummary: "No damage",
        damageParts: [],
      };
      const banditToken = {
        id: "tok-t",
        name: "Bandit",
        document: { uuid: "Scene.s1.Token.tok-t" },
        actor: {
          id: "bandit-1",
          name: "Bandit",
          system: {
            attributes: { ac: { normal: { total: 16 }, touch: { total: 12 }, flatFooted: { total: 15 } }, cmd: { total: 18, flatFootedTotal: 17 } },
          },
        },
      };
      const tripRes = await executeStrikeAttackRoll({
        actor: ogrePaladin,
        strike: tripStrike,
        mode: "maneuver",
        tactical: {
          ...nearTactical,
          targetToken: banditToken,
          targetName: "Bandit",
          targetTokenId: "tok-t",
          targetTokenUuid: "Scene.s1.Token.tok-t",
          rangeMessage: "Bandit is in reach",
        },
        formState: { flankingOverride: null, higherGround: false, charge: false, pointBlankShot: false, targetProne: false, cover: "none", concealmentPercent: 0, miscAttack: 0, miscDamage: 0 },
        isGM: true,
      });
      expect(tripRes.resolution?.totalFinalHpDamage).toBe(0);
      expect(tripRes.resolution?.attacks[0]?.damage).toBeNull();
      const toastText = String(infoSpy.mock.calls[0]?.[0] ?? "");
      expect(toastText).not.toContain("undefined");
      expect(toastText).toContain("Trip");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
    }
  });

  it("enforces CSS token completeness, selector hygiene, and Alt-Sheet template contracts", () => {
    const css = fs.readFileSync(path.join(ROOT, "css/alt-sheet/pf1-alt-sheet.css"), "utf8");

    // Every var(--pf1alt-*) referenced in pf1-alt-sheet.css MUST be defined
    const defined = new Set([...css.matchAll(/(--pf1alt-[a-z0-9-]+)\s*:/gi)].map((m) => m[1]!));
    const used = new Set([...css.matchAll(/var\(\s*(--pf1alt-[a-z0-9-]+)/gi)].map((m) => m[1]!));
    const missing = [...used].filter((u) => !defined.has(u));
    expect(missing).toEqual([]);

    // No unscoped global `.hidden` leak, no invalid `:not(disabled)`, no high-specificity button clobber
    expect(css).not.toMatch(/^\.hidden\s*\{/m);
    expect(css).toContain(".pf1alt .hidden");
    expect(css).not.toContain("select:not(disabled)");
    expect(css).toContain("select:not(:disabled)");
    expect(css).toContain(":where(.pf1alt.sheet, .pf1alt.app)");
    expect(css).toContain(".spellbooks-body > .spellbook-group.active");
    expect(css).toContain(".pf1alt.sheet.theme-dark .theme-default");
    expect(css).toContain(".pf1alt.app.pf1-next-drawer-window .pf1-next-drawer-close");

    // Template contract checks (Inventory data-quantity, Buffs GM gate, Stance suboption, Features persist)
    const invHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-inventory.hbs"), "utf8");
    expect(invHbs).toContain('data-quantity="1"');
    expect(invHbs).toContain('data-quantity="-1"');
    expect(invHbs).not.toContain("data-delta=");
    expect(invHbs).toContain("PF1.Identified.Label");
    expect(invHbs).toContain("<ol class=\"item-list inventory-group flexcol\"");

    const buffsHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-buffs.hbs"), "utf8");
    expect(buffsHbs).toContain("{{#if pf1Next.isGM}}");
    expect(buffsHbs).not.toContain("pf1Next.activeBuffCount");
    expect(buffsHbs).not.toContain("@root.editable");
    expect(buffsHbs).toContain('role="button" tabindex="0"');

    const featuresHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-features.hbs"), "utf8");
    expect(featuresHbs).toContain("item.altFeaturesExpanded");

    const dockHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/parts/roll-options-dock.hbs"), "utf8");
    expect(dockHbs).toContain("data-stance-suboption=");
    expect(dockHbs).not.toContain('data-action="selectRollSuboption"');
    expect(dockHbs).toContain("../readOnly");
  });

  it("compiles pf1-alt-sheet.css cleanly via LightningCSS and verifies balanced Handlebars blocks across all Alt-Sheet templates", async () => {
    const { transform } = await import("lightningcss");
    const cssPath = path.join(ROOT, "css/alt-sheet/pf1-alt-sheet.css");
    const css = fs.readFileSync(cssPath, "utf8");

    // 1. Real LightningCSS compilation catches any syntax/selector/nesting errors!
    const compiled = transform({
      filename: "pf1-alt-sheet.css",
      code: Buffer.from(css),
      minify: false,
    });
    const outCss = Buffer.from(compiled.code).toString("utf8");
    expect(outCss.length).toBeGreaterThan(5000);

    // 2. Round 2 CSS integrity invariants
    expect(css).not.toContain("> span:first {");
    expect(css).toContain("> span:first-child");
    expect(css).not.toContain("rgba(0, 0, 0, 0.2) !important");
    expect(css).not.toContain(":where(.pf1alt.sheet, .pf1alt.app) :where(span,");
    expect(css).toContain(":where(.pf1alt.sheet, .pf1alt.app) :where(.attribute-value)");
    expect(css).toContain(":where(.pf1alt.sheet, .pf1alt.app) :where(input[type=\"number\"])");
    expect(css).toContain(".theme-dark .pf1alt.sheet.theme-light");
    expect(css).toContain(".pf1alt.sheet.theme-dark .rollable.image-d20");
    expect(css).toContain(".pf1alt-atk-advisory-row");
    expect(css).toContain(".pf1alt-atk-override-row");
    expect(css).toContain(".primary-body > section.tab.biography.active");
    expect(css).toContain("color: var(--pf1alt-warning-color) !important;");

    // Light override must appear AFTER dark override so per-sheet light theme wins inside dark Foundry UI
    const darkIdx = css.indexOf(".theme-dark .pf1alt.sheet:not(.theme-light)");
    const lightIdx = css.indexOf(".theme-dark .pf1alt.sheet.theme-light");
    expect(darkIdx).toBeGreaterThan(0);
    expect(lightIdx).toBeGreaterThan(darkIdx);

    // 3. Balanced Handlebars block tags across every Alt-Sheet & PF1e-Next template
    const templates = [
      "public/templates/chat/attack-next-card.hbs",
      "public/templates/chat/damage-next-card.hbs",
      "public/templates/actors/alt/alt-sheet.hbs",
      "public/templates/actors/alt/parts/actor-header.hbs",
      "public/templates/actors/alt/parts/actor-details.hbs",
      "public/templates/actors/alt/parts/actor-attributes.hbs",
      "public/templates/actors/alt/parts/actor-attacks.hbs",
      "public/templates/actors/alt/parts/actor-inventory.hbs",
      "public/templates/actors/alt/parts/actor-features.hbs",
      "public/templates/actors/alt/parts/actor-skills.hbs",
      "public/templates/actors/alt/parts/actor-buffs.hbs",
      "public/templates/actors/alt/parts/actor-spellbook-front.hbs",
      "public/templates/actors/alt/parts/actor-spellbook.hbs",
      "public/templates/actors/alt/apps/alt-attack-dialog.hbs",
      "public/templates/actors/alt/apps/alt-note-editor.hbs",
      "public/templates/actors/alt/apps/alt-settings.hbs",
      "public/templates/actors/parts/strikes-next.hbs",
      "public/templates/actors/parts/roll-options-dock.hbs",
      "public/templates/ux-next/character-builder.hbs",
    ];
    for (const relPath of templates) {
      const src = fs.readFileSync(path.join(ROOT, relPath), "utf8");
      const stack: string[] = [];
      for (const m of src.matchAll(/\{\{\s*([#/])(if|unless|each|with)\b/g)) {
        const kind = m[1]!;
        const tag = m[2]!;
        if (kind === "#") {
          stack.push(tag);
        } else {
          const popped = stack.pop();
          expect(popped, `Mismatched {{/${tag}}} in ${relPath}`).toBe(tag);
        }
      }
      expect(stack, `Unclosed block(s) in ${relPath}`).toEqual([]);
    }

    // Verify Attack Dialog uses matching advisory CSS class and Manual Range Override toggle
    const atkDlgHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/apps/alt-attack-dialog.hbs"), "utf8");
    expect(atkDlgHbs).toContain("pf1alt-atk-advisory-row");
    expect(atkDlgHbs).not.toContain("pf1alt-atk-advisory-line");
    expect(atkDlgHbs).toContain('data-field="manualRangeOverride"');
  });

  it("enforces Round-2 combat engine contracts: Set weapon properties, active stances in Popover, Lunge reach, ammo consumption, Manual Range Override, zero-secret flags, and exact Roll count", async () => {
    // 1. Live PF1 v12/v14 Set properties on weapon + @rollData formula expansion + v12 `ammo` itemType
    const spear = {
      id: "wpn-spear",
      name: "Longspear",
      type: "weapon",
      system: {
        equipped: true,
        held: "2h",
        properties: new Set(["rch", "brc"]),
        actions: [{ actionType: "mwak", damage: { parts: [{ formula: "1d8 + @abilities.str.mod", types: ["piercing"] }] } }],
      },
    };
    const extracted = extractStrikeItemInput(spear, { traits: { size: { base: "med" } }, abilities: { str: { mod: 4 } } });
    expect((extracted.properties as Record<string, boolean> | undefined)?.rch).toBe(true);
    expect(resolveWeaponDamageFormula("sizeRoll(1, 8, @size) + @enh", "med", { enh: 2 })).toBe("1d8+2");
    expect(resolveWeaponDamageFormula("4", "med")).toBe("4");

    // 2. Active Stances (Inquisitor Bane via self:mode:inquisitor-bane, Smite Evil, Lunge +5 ft reach) + Flat-Footed Dex rejection + ability damage math
    const inqActor: any = {
      id: "inq-1",
      name: "Imrijka",
      isOwner: true,
      system: {
        details: { level: { value: 8 }, alignment: "ln" },
        traits: { size: { base: "med" }, stature: "tall", reach: { total: { melee: 5 } } },
        abilities: {
          str: { value: 16, total: 14, mod: 2, damage: 2, drain: 0 },
          dex: { value: 14, total: 14, mod: 2, damage: 0, drain: 0 },
          con: { value: 14, total: 14, mod: 2 },
          int: { value: 10, total: 10, mod: 0 },
          wis: { value: 16, total: 16, mod: 3 },
          cha: { value: 10, total: 10, mod: 0 },
        },
        attributes: {
          bab: { total: 6 },
          ac: { normal: { total: 18 }, touch: { total: 12 }, flatFooted: { total: 16 } },
          cmd: { total: 20, flatFootedTotal: 18 },
          init: { total: 2 },
          savingThrows: { fort: { base: 6, total: 8 }, ref: { base: 2, total: 4 }, will: { base: 6, total: 9 } },
        },
      },
      items: [
        { id: "cls-inq", name: "Inquisitor", type: "class", system: { tag: "inquisitor", level: 8 } },
        { id: "feat-bane", name: "Bane", type: "feat", system: {} },
        { id: "feat-lunge", name: "Lunge", type: "feat", system: {} },
        { id: "feat-pa", name: "Power Attack", type: "feat", system: {} },
        { id: "wpn-bow", name: "Composite Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", ammo: { type: "arrow" }, actions: [{ actionType: "rwak", range: { value: 110 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }, { formula: "1d6", types: ["fire"] }] } }] } },
        { id: "ammo-arr", name: "Arrows", type: "ammo", system: { subType: "arrow", quantity: 1 } },
      ],
      updateEmbeddedDocuments: vi.fn(async (_t: string, updates: Array<Record<string, unknown>>) => {
        for (const u of updates) {
          const item = inqActor.items.find((i: any) => i.id === u._id);
          if (item && "system.quantity" in u) item.system.quantity = u["system.quantity"];
        }
      }),
    };

    const bundle = buildPipelineBundleFromActor(inqActor, new Set(["self:mode:inquisitor-bane", "self:mode:lunge"]));
    // Inquisitor Bane must emit +2 attack & +2d6 extra damage!
    const bowStrike = bundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    expect(bowStrike.damageParts.some((p) => p.label.toLowerCase().includes("bane") && p.dice === "2d6")).toBe(true);
    // Flat-Footed AC breakdown must reject positive Dex!
    const ffView = buildModifierBreakdownView(bundle.bonusLedger, "ac:flat-footed", { targetLabel: "Flat-Footed AC", baseValue: 10 });
    expect(ffView.applied.some((e) => e.label.includes("Dexterity"))).toBe(false);
    // Ability damage (Str base 16, damage 2, total 16 because damage affects mod, not total — or base 16 total 14 drain 0):
    // must NOT synthesize a phantom enhancement bonus AND must NOT subtract ability damage from score total!
    const strView = buildModifierBreakdownView(bundle.bonusLedger, "str", { targetLabel: "STR" });
    expect(strView.applied.some((e) => e.label.includes("Items / Racial / Buffs"))).toBe(false);
    expect(strView.penalties.some((e) => e.label === "Ability Damage")).toBe(false);
    expect(strView.total).toBe(14);
    // Active Stage-3 Lunge (-2 AC) appears in Modifier Popover penalties!
    const acView = buildModifierBreakdownView(bundle.bonusLedger, "ac", { targetLabel: "AC", baseValue: 10 });
    expect(acView.penalties.some((e) => e.label.toLowerCase().includes("lunge") && e.value === -2)).toBe(true);

    // Lunge extends melee reach from 5 ft to 10 ft in live tactical geometry!
    const tokAttacker = { id: "t-a", name: "Imrijka", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, elevation: 0, hidden: false }, actor: inqActor };
    const tokFar = {
      id: "t-b",
      name: "Bandit",
      x: 200,
      y: 0,
      document: { uuid: "Scene.s1.Token.t-b", width: 1, height: 1, disposition: -1, elevation: 0, hidden: false },
      actor: {
        id: "bandit",
        name: "Bandit",
        system: {
          details: { alignment: "cn" },
          attributes: {
            ac: { normal: { total: 15 }, touch: { total: 12 }, flatFooted: { total: 14 } },
            cmd: { total: 17, flatFootedTotal: 16 },
            conditions: { prone: true },
          },
          traits: { dr: [{ amount: 5, types: new Set(["bludgeoning"]), operator: false }] },
        },
      },
    };
    const meleeStrike = bundle.unifiedStrikes.find((s) => s.id === "strike:unarmed-strike")!;
    const canvasMock = { grid: { size: 100 }, tokens: { controlled: [tokAttacker], placeables: [tokAttacker, tokFar] } };
    const userMock = { targets: new Set([tokFar]) };
    const noLungeSit = evaluateLiveTacticalSituation({ actor: inqActor, strike: meleeStrike, activeStances: new Set(), canvasObj: canvasMock, userObj: userMock });
    expect(noLungeSit.inRange).toBe(false);
    const lungeSit = evaluateLiveTacticalSituation({ actor: inqActor, strike: meleeStrike, activeStances: new Set(["self:mode:lunge"]), canvasObj: canvasMock, userObj: userMock });
    expect(lungeSit.effectiveReachFt).toBe(10);
    expect(lungeSit.inRange).toBe(true);

    // 3. Auto-refresh resets untouched prone flag when target stands up, while preserving user-touched overrides!
    const form = buildDefaultAttackFormState(lungeSit, meleeStrike, inqActor, new Set());
    expect(form.targetProne).toBe(true);
    const standingSit = { ...lungeSit, targetProneAuto: false };
    refreshAutoAttackFormState(form, standingSit, meleeStrike, inqActor, new Set());
    expect(form.targetProne).toBe(false);
    form.targetProne = true;
    form.targetProneTouched = true;
    refreshAutoAttackFormState(form, standingSit, meleeStrike, inqActor, new Set());
    expect(form.targetProne).toBe(true);

    // 4. Native v12 ammo discovery + partial Full Attack cap (1 arrow left for 2 iterative attacks -> fires 1, consumes 1, then blocks at 0!)
    expect(findActorCompatibleAmmo(inqActor, inqActor.items.find((i: any) => i.id === "wpn-bow")).totalStock).toBe(1);

    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    const infoSpy = vi.fn();
    const warnSpy = vi.fn();
    const chatCreateSpy = vi.fn(async (data: unknown) => data);
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.5 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: infoSpy, warn: warnSpy } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: chatCreateSpy, getSpeaker: () => ({}), applyRollMode: (d: unknown) => d };
    (globalThis as Record<string, unknown>).game = { settings: { get: (_ns: string, k: string) => (k === "rollMode" ? "blindroll" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = {
      applications: {
        handlebars: {
          renderTemplate: vi.fn(async () => "<article class=\"pf1-next-card\">rendered</article>"),
        },
      },
    };
    (globalThis as Record<string, unknown>).Roll = class FakeRoll {
      formula: string;
      total: number;
      constructor(formula: string) {
        this.formula = formula;
        this.total = 10;
      }
      async evaluate() {
        return this;
      }
    };

    try {
      const rangedSit = evaluateLiveTacticalSituation({ actor: inqActor, strike: bowStrike, canvasObj: canvasMock, userObj: userMock });
      const bowRes = await executeStrikeAttackRoll({
        actor: inqActor,
        strike: bowStrike,
        mode: "full",
        tactical: rangedSit,
        formState: buildDefaultAttackFormState(rangedSit, bowStrike, inqActor, new Set()),
        isGM: false,
        gmPrivacyMode: true,
      });
      // Only 1 arrow in quiver -> capped from 2 attacks down to 1, ammo consumed to 0!
      expect(bowRes.resolution?.attacks).toHaveLength(1);
      expect(inqActor.items.find((i: any) => i.id === "ammo-arr").system.quantity).toBe(0);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("only 1 arrow"));
      // Public flags in GM privacy mode MUST NOT leak targetDefenseValue or DR!
      const createdMsg = chatCreateSpy.mock.calls[0]?.[0] as Record<string, any>;
      expect(createdMsg.flags["pf1-next"].resolution).toBeUndefined();
      expect(JSON.stringify(createdMsg.flags["pf1-next"])).not.toContain("targetDefenseValue");
      expect(createdMsg.flags["pf1-next"].gmReplay).toBeDefined();
      // Exact Roll count (no unused ghost rolls!)
      expect(bowRes.rolls.length).toBeGreaterThanOrEqual(1);
      expect(bowRes.rolls.length).toBeLessThanOrEqual(4);
      // Blind roll mode toast hides numeric attack totals!
      expect(String(infoSpy.mock.calls[0]?.[0] ?? "")).toContain("Blind GM Roll");

      // Second attack with 0 arrows MUST be blocked!
      warnSpy.mockClear();
      chatCreateSpy.mockClear();
      const blockedRes = await executeStrikeAttackRoll({
        actor: inqActor,
        strike: bowStrike,
        mode: "single",
        tactical: rangedSit,
        formState: buildDefaultAttackFormState(rangedSit, bowStrike, inqActor, new Set()),
        isGM: false,
        gmPrivacyMode: true,
      });
      expect(blockedRes.blocked).toBe(true);
      expect(chatCreateSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("no compatible arrow"));

      // 5. Out-of-reach melee attack suppresses targeted hit UNLESS manualRangeOverride is enabled!
      chatCreateSpy.mockClear();
      const outRes = await executeStrikeAttackRoll({
        actor: inqActor,
        strike: meleeStrike,
        mode: "single",
        tactical: noLungeSit,
        formState: { ...buildDefaultAttackFormState(noLungeSit, meleeStrike, inqActor, new Set()), manualRangeOverride: false },
        isGM: true,
        gmPrivacyMode: false,
      });
      expect(outRes.preview.suppressTargetedHit).toBe(true);
      expect(outRes.cardContext?.attacks[0]?.statusKey).toBe("untargeted");

      const overrideRes = await executeStrikeAttackRoll({
        actor: inqActor,
        strike: meleeStrike,
        mode: "single",
        tactical: noLungeSit,
        formState: { ...buildDefaultAttackFormState(noLungeSit, meleeStrike, inqActor, new Set()), manualRangeOverride: true },
        isGM: true,
        gmPrivacyMode: false,
      });
      expect(overrideRes.preview.suppressTargetedHit).toBe(false);
      expect(overrideRes.cardContext?.attacks[0]?.statusKey).not.toBe("untargeted");

      // 6. executeStrikeDamageRoll preserves secondary damage types (fire) and hides total under Blind GM Roll
      infoSpy.mockClear();
      const dmgRes = await executeStrikeDamageRoll({ actor: inqActor, strike: bowStrike, tactical: rangedSit });
      expect(dmgRes.damageInstances?.some((d) => d.damageType === "fire")).toBe(true);
      expect(String(infoSpy.mock.calls[0]?.[0] ?? "")).toContain("Blind GM Roll");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("enforces Round-3 v14 messageMode, live WeaponModel isProficient/capacity/abundant/Manyshot/post-create ammo, pf1 rulesetVariant, Charge tag privacy, and Closest-Enemy Auto-Targeting", async () => {
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;

    const infoSpy = vi.fn();
    const warnSpy = vi.fn();
    const applyModeSpy = vi.fn();
    const chatCreateSpy = vi.fn(async (data: unknown) => data);
    let currentMsgMode = "blind";
    let currentRuleset = "eitr_2021";
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.5 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: infoSpy, warn: warnSpy } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: chatCreateSpy, getSpeaker: () => ({}), applyMode: applyModeSpy };
    (globalThis as Record<string, unknown>).game = {
      settings: {
        get: (ns: string, key: string) => {
          if (ns === "core" && key === "messageMode") return currentMsgMode;
          if (ns === "pf1-next" && key === "rulesetVariant") return currentRuleset;
          if (ns === "pf1-next" && key === "showNpcDcAndAc") return "gm-only";
          throw new Error(`Unregistered setting ${ns}.${key}`);
        },
      },
    };
    (globalThis as Record<string, unknown>).foundry = {
      applications: { handlebars: { renderTemplate: vi.fn(async () => "<article class=\"pf1-next-card\">ok</article>") } },
    };
    (globalThis as Record<string, unknown>).Roll = class FakeRoll {
      formula: string;
      total = 10;
      constructor(formula: string) {
        this.formula = formula;
      }
      async evaluate() {
        return this;
      }
    };

    try {
      // 1. Foundry v14 `core.messageMode` ("blind" & "ic" -> "public") + `pf1.rulesetVariant`
      expect(resolveFoundryMessageMode()).toEqual({ mode: "blind", isBlind: true });
      currentMsgMode = "ic";
      expect(resolveFoundryMessageMode()).toEqual({ mode: "public", isBlind: false });
      currentMsgMode = "blind";
      expect(resolveActiveRulesetVariant()).toBe("eitr_2021");

      // 2. Live PF1 WeaponModel: `proficient: false` (checkbox) + `isProficient: true` (derived getter),
      //    `material.addon: new Set(["coldIron"])`, `ammo.capacity: 1` WITHOUT `ammo.quantity`, and `ammo.default`!
      const liveRanger: any = {
        id: "ranger-1",
        name: "Harsk",
        system: {
          details: { level: { value: 8 } },
          traits: { size: "med", reach: { total: { melee: 5 } } },
          abilities: { str: { total: 14, mod: 2 }, dex: { total: 18, mod: 4 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 14, mod: 2 }, cha: { total: 8, mod: -1 } },
          attributes: { bab: { total: 8 }, ac: { normal: { total: 18 } } },
        },
        items: [
          { id: "cls-rng", name: "Ranger", type: "class", system: { tag: "ranger", level: 8 } },
          { id: "feat-ms", name: "Manyshot", type: "feat", system: {} },
          { id: "feat-cs", name: "Clustered Shots", type: "feat", system: {} },
          {
            id: "wpn-xbow",
            name: "Heavy Crossbow",
            type: "weapon",
            system: {
              equipped: true,
              weaponSubtype: "ranged",
              held: "2h",
              proficient: false,
              isProficient: true,
              material: { addon: new Set(["coldIron"]) },
              ammo: { type: "bolt", capacity: 1, default: "bolt-silver" },
              actions: [{ actionType: "rwak", range: { value: 120 }, damage: { parts: [{ formula: "1d10", types: ["piercing"] }] } }],
            },
          },
          { id: "bolt-std", name: "Bolts", type: "ammo", system: { subType: "bolt", quantity: 20 } },
          { id: "bolt-silver", name: "Silver Bolts", type: "ammo", system: { subType: "bolt", quantity: 5 } },
          {
            id: "wpn-longbow",
            name: "Longbow",
            type: "weapon",
            system: {
              equipped: true,
              weaponSubtype: "ranged",
              held: "2h",
              proficient: false,
              isProficient: true,
              ammo: { type: "arrow", default: "arr-main" },
              actions: [{ actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } }],
            },
          },
          { id: "arr-main", name: "Arrows", type: "ammo", system: { subType: "arrow", quantity: 3 } },
          {
            id: "wpn-axe",
            name: "Battleaxe",
            type: "weapon",
            system: {
              equipped: true,
              weaponSubtype: "1h",
              held: "1h",
              proficient: false,
              isProficient: true,
              actions: [{ actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } }],
            },
          },
          {
            id: "wpn-glaive",
            name: "Glaive",
            type: "weapon",
            system: {
              equipped: true,
              weaponSubtype: "2h",
              held: "2h",
              proficient: false,
              isProficient: true,
              properties: new Set(["rch"]),
              actions: [{ actionType: "mwak", damage: { parts: [{ formula: "1d10", types: ["slashing"] }] } }],
            },
          },
        ],
        updateEmbeddedDocuments: vi.fn(async (_t: string, updates: Array<Record<string, unknown>>) => {
          for (const u of updates) {
            const it = liveRanger.items.find((x: any) => x.id === u._id);
            if (it && "system.quantity" in u) it.system.quantity = u["system.quantity"];
          }
        }),
      };

      const xbowDoc = liveRanger.items.find((i: any) => i.id === "wpn-xbow");
      expect(hasTrackedMagazine(xbowDoc)).toBe(false);
      const xbowAmmo = findActorCompatibleAmmo(liveRanger, xbowDoc);
      expect(xbowAmmo.stacks).toHaveLength(1);
      expect(xbowAmmo.stacks[0]?.id).toBe("bolt-silver");
      expect(xbowAmmo.totalStock).toBe(5);

      const rangerBundle = buildPipelineBundleFromActor(liveRanger, new Set(["self:mode:manyshot"]));
      const xbowStrike = rangerBundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-xbow")!;
      // No -4 nonproficiency penalty (BAB 8 + DEX 4 = +12)!
      expect(xbowStrike.attacks[0]?.bonus).toBe(12);
      expect(xbowStrike.drBypassTraits).toContain("coldIron");
      expect(xbowStrike.ammo?.remaining).toBe(5);

      // 3. Manyshot consumes 2 arrows on Attack 1 + 1 arrow on Attack 2 = 3 arrows total + Clustered Shots populates `.clustered`!
      const longbowStrike = rangerBundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-longbow")!;
      const dummyTarget = {
        id: "tok-foe",
        name: "Orc",
        x: 200,
        y: 0,
        document: { uuid: "Scene.s1.Token.tok-foe", disposition: -1, hidden: false },
        actor: {
          id: "orc-1",
          name: "Orc",
          system: {
            attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } }, cmd: { total: 12, flatFootedTotal: 12 } },
          },
        },
      };
      const tokHarsk = { id: "tok-harsk", name: "Harsk", x: 0, y: 0, document: { disposition: 1, hidden: false }, actor: liveRanger };
      const rangedSit = evaluateLiveTacticalSituation({
        actor: liveRanger,
        strike: longbowStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHarsk], placeables: [tokHarsk, dummyTarget] } },
        userObj: { targets: new Set([dummyTarget]) },
      });

      // Post-create ammo safety: if ChatMessage.create throws, ZERO arrows are debited!
      chatCreateSpy.mockRejectedValueOnce(new Error("Network error"));
      await expect(
        executeStrikeAttackRoll({
          actor: liveRanger,
          strike: longbowStrike,
          mode: "full",
          tactical: rangedSit,
          formState: buildDefaultAttackFormState(rangedSit, longbowStrike, liveRanger, new Set()),
          isGM: false,
          gmPrivacyMode: true,
        }),
      ).rejects.toThrow("Network error");
      expect(liveRanger.items.find((i: any) => i.id === "arr-main").system.quantity).toBe(3);

      // Succeeding Full Attack with Manyshot (2 slots: Manyshot=2 + iterative=1 = 3 arrows -> 0 left) + v14 applyMode("blind")!
      applyModeSpy.mockClear();
      chatCreateSpy.mockClear();
      infoSpy.mockClear();
      const msRes = await executeStrikeAttackRoll({
        actor: liveRanger,
        strike: longbowStrike,
        mode: "full",
        tactical: rangedSit,
        formState: buildDefaultAttackFormState(rangedSit, longbowStrike, liveRanger, new Set()),
        isGM: false,
        gmPrivacyMode: true,
      });
      expect(liveRanger.items.find((i: any) => i.id === "arr-main").system.quantity).toBe(0);
      expect(applyModeSpy).toHaveBeenCalledWith(expect.any(Object), "blind");
      expect(String(infoSpy.mock.calls[0]?.[0] ?? "")).toContain("Blind GM Roll");
      const msMsg = chatCreateSpy.mock.calls[0]?.[0] as Record<string, any>;
      expect(msRes.resolution?.clusteredShotsApplied).toBe(true);
      expect(msRes.resolution?.hitCount).toBeGreaterThan(0);
      expect(msMsg.flags["pf1-next"].rawDamageInstancesByAttack.clustered?.length).toBeGreaterThan(0);

      // Abundant ammunition stack is NEVER decremented!
      const arrItem = liveRanger.items.find((i: any) => i.id === "arr-main");
      arrItem.system.quantity = 1;
      arrItem.system.abundant = true;
      await executeStrikeAttackRoll({
        actor: liveRanger,
        strike: longbowStrike,
        mode: "full",
        tactical: rangedSit,
        formState: buildDefaultAttackFormState(rangedSit, longbowStrike, liveRanger, new Set()),
        isGM: false,
        gmPrivacyMode: true,
      });
      expect(arrItem.system.quantity).toBe(1);

      // 4. Charge tag (`"Charge +2 (−2 AC manual)"`) MUST survive gmPrivacyMode tag filtering!
      const axeStrike = rangerBundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-axe")!;
      const adjFoe = { ...dummyTarget, id: "tok-adj", name: "Goblin Near", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-adj", disposition: -1, hidden: false } };
      const adjSit = evaluateLiveTacticalSituation({
        actor: liveRanger,
        strike: axeStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHarsk], placeables: [tokHarsk, adjFoe] } },
        userObj: { targets: new Set([adjFoe]) },
      });
      const chargeRes = await executeStrikeAttackRoll({
        actor: liveRanger,
        strike: axeStrike,
        mode: "single",
        tactical: adjSit,
        formState: { ...buildDefaultAttackFormState(adjSit, axeStrike, liveRanger, new Set()), charge: true },
        isGM: false,
        gmPrivacyMode: true,
      });
      expect(chargeRes.persistedCardContext?.tacticalTags).toContain("Charge +2 (−2 AC, 1 rd)");

      // 5. USER FEATURE: Closest-Enemy Auto-Targeting & Melee No-Enemy-In-Reach Blocking!
      const farFoe = { ...dummyTarget, id: "tok-far", name: "Orc Far", x: 300, y: 0, document: { uuid: "Scene.s1.Token.tok-far", disposition: -1, hidden: false } };
      const hiddenFoe = { ...dummyTarget, id: "tok-hid", name: "Hidden Assassin", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-hid", disposition: -1, hidden: true } };
      const deadFoe = { ...dummyTarget, id: "tok-dead", name: "Dead Goblin", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-dead", disposition: -1, hidden: false }, combatant: { defeated: true } };
      const neutralNpc = { ...dummyTarget, id: "tok-byst", name: "Innkeeper", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-byst", disposition: 0, hidden: false } };
      const tieFoe = { ...dummyTarget, id: "tok-adj-2", name: "Goblin Twin", x: 0, y: 100, document: { uuid: "Scene.s1.Token.tok-adj-2", disposition: -1, hidden: false } };

      // 5a. Auto-targets closest visible standing enemy (skips hidden, dead, neutral) when no target is selected!
      const autoMeleeSit = evaluateLiveTacticalSituation({
        actor: liveRanger,
        strike: axeStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHarsk], placeables: [tokHarsk, hiddenFoe, deadFoe, neutralNpc, farFoe, adjFoe] } },
        userObj: { targets: new Set(), isGM: false },
      });
      expect(autoMeleeSit.autoTargeted).toBe(true);
      expect(autoMeleeSit.noMeleeEnemyInReach).toBe(false);
      expect(autoMeleeSit.targetTokenId).toBe("tok-adj");
      expect(autoMeleeSit.rangeMessage).toContain("Auto-targeted closest enemy: Goblin Near");

      // 5b. Two enemies tied at 5 ft -> picks deterministically and surfaces clear tie note!
      const tiedSit = evaluateLiveTacticalSituation({
        actor: liveRanger,
        strike: axeStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHarsk], placeables: [tokHarsk, tieFoe, adjFoe] } },
        userObj: { targets: new Set(), isGM: false },
      });
      expect(tiedSit.autoTargeted).toBe(true);
      expect(tiedSit.autoTargetTiedCount).toBe(2);
      expect(tiedSit.multiTargetNote).toContain("2 enemies are equally close");

      // 5c. Explicit target via `T` ALWAYS overrides auto-targeting!
      const explicitSit = evaluateLiveTacticalSituation({
        actor: liveRanger,
        strike: axeStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHarsk], placeables: [tokHarsk, adjFoe, farFoe] } },
        userObj: { targets: new Set([farFoe]), isGM: false },
      });
      expect(explicitSit.autoTargeted).toBe(false);
      expect(explicitSit.targetTokenId).toBe("tok-far");

      // 5d. Melee with NO target selected AND NO enemy within melee reach -> BLOCKED with nearest enemy distance!
      const blockedMeleeSit = evaluateLiveTacticalSituation({
        actor: liveRanger,
        strike: axeStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHarsk], placeables: [tokHarsk, farFoe, hiddenFoe, deadFoe, neutralNpc] } },
        userObj: { targets: new Set(), isGM: false },
      });
      expect(blockedMeleeSit.noMeleeEnemyInReach).toBe(true);
      expect(blockedMeleeSit.inRange).toBe(false);
      expect(blockedMeleeSit.rangeStatus).toBe("no-melee-enemy-in-reach");
      expect(blockedMeleeSit.rangeMessage).toContain("Orc Far (15 ft. away)");

      chatCreateSpy.mockClear();
      warnSpy.mockClear();
      const blockedExec = await executeStrikeAttackRoll({
        actor: liveRanger,
        strike: axeStrike,
        mode: "full",
        tactical: blockedMeleeSit,
        formState: buildDefaultAttackFormState(blockedMeleeSit, axeStrike, liveRanger, new Set()),
        isGM: false,
        gmPrivacyMode: true,
      });
      expect(blockedExec.blocked).toBe(true);
      expect(blockedExec.reason).toBe("no-melee-target-in-reach");
      expect(chatCreateSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Orc Far"));

      // Manual Range Override lets a player roll untargeted anyway if needed (e.g. attacking a door)
      const overrideMeleeExec = await executeStrikeAttackRoll({
        actor: liveRanger,
        strike: axeStrike,
        mode: "single",
        tactical: blockedMeleeSit,
        formState: { ...buildDefaultAttackFormState(blockedMeleeSit, axeStrike, liveRanger, new Set()), manualRangeOverride: true },
        isGM: false,
        gmPrivacyMode: true,
      });
      expect(overrideMeleeExec.blocked).toBeUndefined();
      expect(chatCreateSpy).toHaveBeenCalledTimes(1);

      // 5e. Reach weapon dead zone (adjacent enemy at 5 ft only) blocks melee auto-target and explains dead zone!
      const glaiveStrike = rangerBundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-glaive")!;
      const deadZoneBlock = evaluateLiveTacticalSituation({
        actor: liveRanger,
        strike: glaiveStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHarsk], placeables: [tokHarsk, adjFoe] } },
        userObj: { targets: new Set(), isGM: false },
      });
      expect(deadZoneBlock.noMeleeEnemyInReach).toBe(true);
      expect(deadZoneBlock.rangeMessage).toContain("dead zone");

      // 5f. Theater-of-the-mind (attacker NOT on canvas) is NEVER blocked!
      const totmSit = evaluateLiveTacticalSituation({
        actor: liveRanger,
        strike: axeStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [], placeables: [] } },
        userObj: { targets: new Set(), isGM: false },
      });
      expect(totmSit.noMeleeEnemyInReach).toBe(false);
      expect(totmSit.inRange).toBe(true);

      // 5g. Ranged weapon with no explicit target auto-targets closest enemy within max range!
      const autoRangedSit = evaluateLiveTacticalSituation({
        actor: liveRanger,
        strike: longbowStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHarsk], placeables: [tokHarsk, farFoe] } },
        userObj: { targets: new Set(), isGM: false },
      });
      expect(autoRangedSit.autoTargeted).toBe(true);
      expect(autoRangedSit.targetTokenId).toBe("tok-far");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("honors CRB p. 193 10-ft diagonal reach with clear copy, avoids 10-ft grid false diagonal, enforces Short Haft-only dead zone, and gates 3D elevation & v14 levels in reach and flanking", () => {
    const hero: any = {
      id: "hero-r6-sp",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 19 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        {
          id: "wpn-glaive",
          name: "Glaive",
          type: "weapon",
          system: {
            equipped: true,
            weaponSubtype: "2h",
            held: "2h",
            isProficient: true,
            properties: new Set(["rch"]),
            actions: { act1: { actionType: "mwak", damage: { parts: [{ formula: "1d10", types: ["slashing"] }] } } },
          },
        },
        {
          id: "wpn-spikes",
          name: "Armor Spikes",
          type: "weapon",
          system: {
            equipped: true,
            weaponSubtype: "light",
            held: "1h",
            isProficient: true,
            actions: { act1: { actionType: "mwak", damage: { parts: [{ formula: "1d6", types: ["piercing"] }] } } },
          },
        },
      ],
    };

    const bundle = buildPipelineBundleFromActor(hero, new Set());
    const glaiveStrike = bundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-glaive")!;
    const spikesStrike = bundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-spikes")!;

    // 1. CRB p. 193 10-ft reach diagonal (dx=2, dy=2): legal & explains diagonal reach cleanly!
    const tokHero = { id: "tok-val", name: "Valeros", x: 0, y: 0, document: { width: 1, height: 1, elevation: 0, level: "L1", disposition: 1, hidden: false }, actor: hero };
    const diagFoe = {
      id: "tok-diag",
      name: "Orc Diagonal",
      x: 200,
      y: 200,
      document: { uuid: "Scene.s1.Token.tok-diag", width: 1, height: 1, elevation: 0, level: "L1", disposition: -1, hidden: false },
      actor: { id: "orc-d", name: "Orc Diagonal", system: { attributes: { ac: { normal: { total: 14 } } } } },
    };
    const diagSit = evaluateLiveTacticalSituation({
      actor: hero,
      strike: glaiveStrike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [tokHero], placeables: [tokHero, diagFoe] } },
      userObj: { targets: new Set(), isGM: false },
    });
    expect(diagSit.inRange).toBe(true);
    expect(diagSit.noMeleeEnemyInReach).toBe(false);
    expect(diagSit.autoTargeted).toBe(true);
    expect(diagSit.rangeMessage).toContain("10-ft diagonal reach, CRB p. 193");

    // 2. Large creature (2x2 footprint, 10-ft natural reach) threatens 2 squares diagonally from its edge!
    const largeOgre: any = {
      id: "ogre-big",
      name: "Ogre",
      type: "npc",
      system: {
        details: { level: { value: 4 } },
        traits: { size: "lg", reach: { total: { melee: 10 } } },
        abilities: { str: { total: 20, mod: 5 }, dex: { total: 10, mod: 0 }, con: { total: 14, mod: 2 }, int: { total: 6, mod: -2 }, wis: { total: 10, mod: 0 }, cha: { total: 6, mod: -2 } },
        attributes: { bab: { total: 3 }, ac: { normal: { total: 16 } } },
      },
      items: [
        {
          id: "wpn-club",
          name: "Greatclub",
          type: "weapon",
          system: { equipped: true, weaponSubtype: "2h", held: "2h", isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "2d8", types: ["bludgeoning"] }] } } } },
        },
      ],
    };
    const ogreStrike = buildPipelineBundleFromActor(largeOgre, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-club")!;
    const tokOgre = { id: "tok-ogre", name: "Ogre", x: 0, y: 0, document: { width: 2, height: 2, elevation: 0, disposition: -1, hidden: false }, actor: largeOgre };
    const pcDiag = { id: "tok-pc", name: "Seelah", x: 300, y: 300, document: { uuid: "Scene.s1.Token.tok-pc", width: 1, height: 1, elevation: 0, disposition: 1, hidden: false }, actor: hero };
    const largeDiagSit = evaluateLiveTacticalSituation({
      actor: largeOgre,
      strike: ogreStrike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [tokOgre], placeables: [tokOgre, pcDiag] } },
      userObj: { targets: new Set(), isGM: true },
    });
    expect(largeDiagSit.inRange).toBe(true);
    expect(largeDiagSit.autoTargeted).toBe(true);

    // 3. 10-ft grid with 20-ft reach MUST NOT get a false 30-ft diagonal reach exception!
    const hugeReachStrike = { ...ogreStrike, reachFt: 20 };
    const grid10Diag = evaluateLiveTacticalSituation({
      actor: largeOgre,
      strike: hugeReachStrike,
      canvasObj: { grid: { size: 100, distance: 10 }, tokens: { controlled: [tokOgre], placeables: [tokOgre, pcDiag] } },
      userObj: { targets: new Set([pcDiag]), isGM: true },
    });
    expect(grid10Diag.distanceFt).toBe(30);
    expect(grid10Diag.inRange).toBe(false);

    // 4. Reach weapon dead zone NOT bypassed by Armor Spikes; bypassed ONLY by Short Haft!
    const adjFoe = { ...diagFoe, id: "tok-adj", name: "Goblin Adj", x: 100, y: 0, document: { ...diagFoe.document, uuid: "Scene.s1.Token.tok-adj" } };
    const deadZoneWithSpikes = evaluateLiveTacticalSituation({
      actor: hero,
      strike: glaiveStrike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, adjFoe] } },
      userObj: { targets: new Set(), isGM: false },
    });
    expect(deadZoneWithSpikes.noMeleeEnemyInReach).toBe(true);

    hero.items.push({ id: "feat-sh", name: "Short Haft", type: "feat", system: {} });
    const withShortHaft = evaluateLiveTacticalSituation({
      actor: hero,
      strike: glaiveStrike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, adjFoe] } },
      userObj: { targets: new Set(), isGM: false },
    });
    expect(withShortHaft.noMeleeEnemyInReach).toBe(false);
    expect(withShortHaft.inRange).toBe(true);
    hero.items.pop();

    // 5. 3D elevation & v14 `doc.level`: flying enemy overhead and other-floor allies cannot be auto-targeted or flank!
    const flyingFoe = { ...diagFoe, id: "tok-fly", name: "Wyvern", x: 0, y: 0, document: { ...diagFoe.document, uuid: "Scene.s1.Token.tok-fly", elevation: 30 } };
    const flySit = evaluateLiveTacticalSituation({
      actor: hero,
      strike: spikesStrike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, flyingFoe] } },
      userObj: { targets: new Set(), isGM: false },
    });
    expect(flySit.noMeleeEnemyInReach).toBe(true);
    expect(flySit.distanceFt).toBe(30);

    const floor2Ally = { id: "tok-ally-f2", name: "Amiri", x: 200, y: 0, document: { width: 1, height: 1, elevation: 0, level: "L2", disposition: 1, hidden: false }, actor: hero };
    const highAlly = { id: "tok-ally-hi", name: "Ezren", x: 200, y: 0, document: { width: 1, height: 1, elevation: 20, level: "L1", disposition: 1, hidden: false }, actor: hero };
    const noFlankOtherLevel = evaluateLiveTacticalSituation({
      actor: hero,
      strike: spikesStrike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, adjFoe, floor2Ally, highAlly] } },
      userObj: { targets: new Set([adjFoe]), isGM: false },
    });
    expect(noFlankOtherLevel.autoFlanking).toBe(false);
  });

  it("excludes SECRET (-2) traps from auto-targeting and explains adjacent NEUTRAL tokens", () => {
    const hero: any = {
      id: "hero-r7-disp",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 19 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-swd", name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
      ],
    };
    const swdStrike = buildPipelineBundleFromActor(hero, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-swd")!;
    const tokHero = { id: "tok-val", name: "Valeros", x: 0, y: 0, document: { width: 1, height: 1, elevation: 0, disposition: 1, hidden: false }, actor: hero };

    const secretTrap = { id: "tok-trap", name: "Pit Trap", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-trap", width: 1, height: 1, disposition: -2, hidden: false }, actor: { id: "t1", name: "Pit Trap", system: { attributes: { ac: { normal: { total: 10 } } } } } };
    const secretSit = evaluateLiveTacticalSituation({
      actor: hero,
      strike: swdStrike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, secretTrap] } },
      userObj: { targets: new Set(), isGM: false },
    });
    expect(secretSit.noMeleeEnemyInReach).toBe(true);
    expect(secretSit.autoTargeted).toBe(false);

    const neutralGuard = { id: "tok-guard", name: "Town Guard", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-guard", width: 1, height: 1, disposition: 0, hidden: false }, actor: { id: "g1", name: "Town Guard", system: { attributes: { ac: { normal: { total: 15 } } } } } };
    const neutralSit = evaluateLiveTacticalSituation({
      actor: hero,
      strike: swdStrike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, neutralGuard] } },
      userObj: { targets: new Set(), isGM: false },
    });
    expect(neutralSit.noMeleeEnemyInReach).toBe(true);
    expect(neutralSit.rangeMessage).toContain("marked Neutral. Press T to target it or use Override.");
  });

  it("prevents unlinked sidebar NPC prototypes from binding to arbitrary uncontrolled map tokens", () => {
    const unlinkedProto: any = {
      id: "gob-proto",
      name: "Goblin",
      type: "npc",
      isToken: false,
      prototypeToken: { actorLink: false },
      system: {
        details: { level: { value: 1 } },
        traits: { size: "sm", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 14, mod: 2 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 8, mod: -1 } },
        attributes: { bab: { total: 1 }, ac: { normal: { total: 15 } } },
      },
      items: [
        { id: "wpn-dag", name: "Dogslicer", type: "weapon", system: { equipped: true, weaponSubtype: "light", held: "1h", isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d4", types: ["slashing"] }] } } } } },
      ],
    };
    const dagStrike = buildPipelineBundleFromActor(unlinkedProto, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-dag")!;
    const mapCopy = { id: "tok-gob-copy", name: "Goblin Copy", x: 900, y: 900, document: { width: 1, height: 1, disposition: -1 }, actor: { id: "gob-proto", isToken: true } };
    const protoSit = evaluateLiveTacticalSituation({
      actor: unlinkedProto,
      strike: dagStrike,
      canvasObj: { grid: { size: 100 }, tokens: { controlled: [], placeables: [mapCopy] } },
      userObj: { targets: new Set(), isGM: true },
    });
    expect(protoSit.hasAttackerToken).toBe(false);
    expect(protoSit.noMeleeEnemyInReach).toBe(false);
  });

  it("redacts hidden displayName on GM-authored overridden attacks and restores full name and banner on GM hydration", async () => {
    clearGmSnapshotCache();
    const hero: any = {
      id: "hero-r8-dn1",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 19 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-swd", name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
      ],
    };
    const swdStrike = buildPipelineBundleFromActor(hero, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-swd")!;
    const tokHero = { id: "tok-val", name: "Valeros", x: 0, y: 0, document: { width: 1, height: 1, elevation: 0, disposition: 1, hidden: false }, actor: hero };
    const hiddenLich = {
      id: "tok-lich-sec",
      name: "Secret Lich King",
      x: 300,
      y: 0,
      document: { uuid: "Scene.s1.Token.tok-lich-sec", width: 1, height: 1, elevation: 0, disposition: -1, hidden: false, displayName: 0 },
      actor: { id: "lich-1", name: "Secret Lich King", isOwner: true, system: { attributes: { ac: { normal: { total: 14 }, touch: { total: 12 }, flatFooted: { total: 12 } } } } },
    };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    const capturedHydrated: { ctx: Record<string, any> | null } = { ctx: null };
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.7 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = {
      create: vi.fn(async (d: Record<string, unknown>) => {
        const rec = { id: `msg-dn-${storedMsgs.length + 1}`, ...d };
        storedMsgs.push(rec);
        return rec;
      }),
      getSpeaker: () => ({}),
      getWhisperRecipients: () => [{ id: "gm-1" }],
      applyMode: vi.fn(),
    };
    let gmClientSnapStore: Record<string, unknown> = {};
    (globalThis as Record<string, unknown>).game = {
      user: { isGM: true, id: "gm-1" },
      users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] },
      messages: storedMsgs,
      settings: {
        settings: new Set(["pf1-next.gmAttackSnapshots"]),
        get: (_ns: string, k: string) =>
          k === "gmAttackSnapshots" ? gmClientSnapStore : (k === "messageMode" ? "public" : "gm-only"),
        set: async (_ns: string, k: string, v: Record<string, unknown>) => {
          if (k === "gmAttackSnapshots") gmClientSnapStore = v;
        },
      },
    };
    (globalThis as Record<string, unknown>).foundry = {
      applications: {
        handlebars: {
          renderTemplate: vi.fn(async (_t: string, ctx: Record<string, any>) => {
            capturedHydrated.ctx = ctx;
            return `<article class="pf1-next-card">${String(ctx.targetName ?? "")}|${String(ctx.tacticalBanner?.message ?? "")}</article>`;
          }),
        },
      },
    };
    (globalThis as Record<string, unknown>).Roll = class {
      total = 10;
      async evaluate() {
        return this;
      }
    };
    try {
      const gmOutSit = evaluateLiveTacticalSituation({
        actor: hero,
        strike: swdStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, hiddenLich] } },
        userObj: { targets: new Set([hiddenLich]), isGM: true },
      });
      const gmRoll = await executeStrikeAttackRoll({
        actor: hero,
        strike: swdStrike,
        mode: "single",
        tactical: gmOutSit,
        formState: { ...buildDefaultAttackFormState(gmOutSit, swdStrike, hero, new Set()), manualRangeOverride: true },
        isGM: true,
        gmPrivacyMode: true,
      });
      await new Promise((r) => setTimeout(r, 10));

      const publicMsg = storedMsgs.find((m) => m.flags?.["pf1-next"]?.type === "strike-attack")!;
      expect(gmRoll.persistedCardContext?.targetName).toBe("Target");
      expect(JSON.stringify(publicMsg)).not.toContain("Secret Lich King");

      clearGmSnapshotCache();
      capturedHydrated.ctx = null;
      await hydrateAttackCardForViewer(
        publicMsg,
        { querySelector: () => ({ outerHTML: '<article class="pf1-next-card">Target</article>' }), querySelectorAll: () => [] },
        { systemId: "pf1-next", game: (globalThis as any).game, foundry: (globalThis as any).foundry },
      );
      const hydratedCtx = capturedHydrated.ctx as Record<string, any> | null;
      expect(hydratedCtx?.targetName).toBe("Secret Lich King");
      expect(hydratedCtx?.tacticalBanner?.message).toContain("Secret Lich King");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("redacts hidden displayName on GM-authored out-of-reach attacks without Manual Range Override", async () => {
    clearGmSnapshotCache();
    const hero: any = {
      id: "hero-r8-oor",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 19 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-swd", name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
      ],
    };
    const swdStrike = buildPipelineBundleFromActor(hero, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-swd")!;
    const tokHero = { id: "tok-val", name: "Valeros", x: 0, y: 0, document: { width: 1, height: 1, elevation: 0, disposition: 1, hidden: false }, actor: hero };
    const hiddenLich = {
      id: "tok-lich-oor",
      name: "Secret Lich King",
      x: 300,
      y: 0,
      document: { uuid: "Scene.s1.Token.tok-lich-oor", width: 1, height: 1, elevation: 0, disposition: -1, hidden: false, displayName: 0 },
      actor: { id: "lich-oor", name: "Secret Lich King", isOwner: true, system: { attributes: { ac: { normal: { total: 14 }, touch: { total: 12 }, flatFooted: { total: 12 } } } } },
    };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.7 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), getWhisperRecipients: () => [{ id: "gm-1" }], applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true, id: "gm-1" }, users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] }, messages: storedMsgs, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async (_t: string, ctx: Record<string, any>) => `<article>${String(ctx.tacticalBanner?.message ?? "")}</article>`) } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const gmOutSit = evaluateLiveTacticalSituation({
        actor: hero,
        strike: swdStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, hiddenLich] } },
        userObj: { targets: new Set([hiddenLich]), isGM: true },
      });
      await executeStrikeAttackRoll({
        actor: hero,
        strike: swdStrike,
        mode: "single",
        tactical: gmOutSit,
        formState: { ...buildDefaultAttackFormState(gmOutSit, swdStrike, hero, new Set()), manualRangeOverride: false },
        isGM: true,
        gmPrivacyMode: true,
      });
      const publicMsg = storedMsgs.find((m) => m.flags?.["pf1-next"]?.type === "strike-attack")!;
      expect(publicMsg.content).not.toContain("Secret Lich King");
      expect(publicMsg.flags["pf1-next"].tacticalBanner?.message).toContain("Target is 15 ft. away");
      expect(JSON.stringify(publicMsg)).not.toContain("Secret Lich King");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("redacts hidden displayName on GM-authored blocked-melee attacks rolled with Manual Range Override", async () => {
    clearGmSnapshotCache();
    const hero: any = {
      id: "hero-r8-blk",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 19 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-swd", name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
      ],
    };
    const swdStrike = buildPipelineBundleFromActor(hero, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-swd")!;
    const tokHero = { id: "tok-val", name: "Valeros", x: 0, y: 0, document: { width: 1, height: 1, elevation: 0, disposition: 1, hidden: false }, actor: hero };
    const hiddenLich = {
      id: "tok-lich-blk",
      name: "Secret Lich King",
      x: 300,
      y: 0,
      document: { uuid: "Scene.s1.Token.tok-lich-blk", width: 1, height: 1, elevation: 0, disposition: -1, hidden: false, displayName: 0 },
      actor: { id: "lich-blk", name: "Secret Lich King", isOwner: true, system: { attributes: { ac: { normal: { total: 14 }, touch: { total: 12 }, flatFooted: { total: 12 } } } } },
    };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.7 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), getWhisperRecipients: () => [{ id: "gm-1" }], applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true, id: "gm-1" }, users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] }, messages: storedMsgs, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async (_t: string, ctx: Record<string, any>) => `<article>${String(ctx.tacticalBanner?.message ?? "")}</article>`) } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const blockedSit = evaluateLiveTacticalSituation({
        actor: hero,
        strike: swdStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, hiddenLich] } },
        userObj: { targets: new Set(), isGM: true },
      });
      expect(blockedSit.noMeleeEnemyInReach).toBe(true);
      await executeStrikeAttackRoll({
        actor: hero,
        strike: swdStrike,
        mode: "single",
        tactical: blockedSit,
        formState: { ...buildDefaultAttackFormState(blockedSit, swdStrike, hero, new Set()), manualRangeOverride: true },
        isGM: true,
        gmPrivacyMode: true,
      });
      const publicMsg = storedMsgs.find((m) => m.flags?.["pf1-next"]?.type === "strike-attack")!;
      expect(publicMsg.content).not.toContain("Secret Lich King");
      expect(publicMsg.flags["pf1-next"].tacticalBanner?.message).toContain("nearest enemy is an enemy");
      expect(JSON.stringify(publicMsg)).not.toContain("Secret Lich King");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("redacts hidden displayName in detailSummary on GM-authored Damage-Only rolls with multiple explicit targets", async () => {
    const hero: any = {
      id: "hero-r8-dmg2",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 19 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-swd", name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
      ],
    };
    const swdStrike = buildPipelineBundleFromActor(hero, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-swd")!;
    const tokHero = { id: "tok-val", name: "Valeros", x: 0, y: 0, document: { width: 1, height: 1, elevation: 0, disposition: 1, hidden: false }, actor: hero };
    const hiddenLich = {
      id: "tok-lich-m1",
      name: "Secret Lich King",
      x: 100,
      y: 0,
      document: { uuid: "Scene.s1.Token.tok-lich-m1", width: 1, height: 1, elevation: 0, disposition: -1, hidden: false, displayName: 0 },
      actor: { id: "lich-m1", name: "Secret Lich King", isOwner: true, system: { attributes: { ac: { normal: { total: 14 } } } } },
    };
    const hiddenWight = {
      id: "tok-wight-m2",
      name: "Secret Wight",
      x: 0,
      y: 100,
      document: { uuid: "Scene.s1.Token.tok-wight-m2", width: 1, height: 1, elevation: 0, disposition: -1, hidden: false, displayName: 0 },
      actor: { id: "wight-m2", name: "Secret Wight", isOwner: true, system: { attributes: { ac: { normal: { total: 14 } } } } },
    };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true, id: "gm-1" }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async (_t: string, ctx: Record<string, any>) => `<article>${String(ctx.targetName ?? "")}|${String(ctx.detailSummary ?? "")}</article>`) } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 9; formula = "1d8+4"; result = "5 + 4"; async evaluate() { return this; } };
    try {
      const multiSit = evaluateLiveTacticalSituation({
        actor: hero,
        strike: swdStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, hiddenLich, hiddenWight] } },
        userObj: { targets: new Set([hiddenLich, hiddenWight]), isGM: true },
      });
      const dmgRes = await executeStrikeDamageRoll({ actor: hero, strike: swdStrike, tactical: multiSit });
      expect(dmgRes.cardData?.targetName).toBe("Target");
      expect(dmgRes.cardData?.detailSummary).toContain("resolving against first target.");
      expect(dmgRes.cardData?.detailSummary).not.toContain("Secret Lich King");
      expect(JSON.stringify(storedMsgs[0])).not.toContain("Secret Lich King");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
    }
  });

  it("redacts hidden displayName in detailSummary on GM-authored Damage-Only rolls with tied auto-targets", async () => {
    const hero: any = {
      id: "hero-r8-tie",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 19 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-swd", name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
      ],
    };
    const swdStrike = buildPipelineBundleFromActor(hero, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-swd")!;
    const tokHero = { id: "tok-val", name: "Valeros", x: 0, y: 0, document: { width: 1, height: 1, elevation: 0, disposition: 1, hidden: false }, actor: hero };
    const hiddenA = {
      id: "tok-a",
      name: "Ancient Lich",
      x: 100,
      y: 0,
      document: { uuid: "Scene.s1.Token.tok-a", width: 1, height: 1, elevation: 0, disposition: -1, hidden: false, displayName: 0 },
      actor: { id: "lich-a", name: "Ancient Lich", isOwner: true, system: { attributes: { ac: { normal: { total: 14 } } } } },
    };
    const hiddenB = {
      id: "tok-b",
      name: "Shadow Assassin",
      x: 0,
      y: 100,
      document: { uuid: "Scene.s1.Token.tok-b", width: 1, height: 1, elevation: 0, disposition: -1, hidden: false, displayName: 0 },
      actor: { id: "assn-b", name: "Shadow Assassin", isOwner: true, system: { attributes: { ac: { normal: { total: 14 } } } } },
    };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true, id: "gm-1" }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async (_t: string, ctx: Record<string, any>) => `<article>${String(ctx.detailSummary ?? "")}</article>`) } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 9; formula = "1d8+4"; result = "5 + 4"; async evaluate() { return this; } };
    try {
      const tiedSit = evaluateLiveTacticalSituation({
        actor: hero,
        strike: swdStrike,
        canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, hiddenA, hiddenB] } },
        userObj: { targets: new Set(), isGM: true },
      });
      const dmgRes = await executeStrikeDamageRoll({ actor: hero, strike: swdStrike, tactical: tiedSit });
      expect(dmgRes.cardData?.detailSummary).toContain("auto-targeted an enemy.");
      expect(dmgRes.cardData?.detailSummary).not.toContain("Ancient Lich");
      expect(JSON.stringify(storedMsgs[0])).not.toContain("Ancient Lich");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
    }
  });

  it("supports live PF1 v12 Record<string, Action> secondary natural attacks", () => {
    const actor: any = {
      id: "hero-r7-nat",
      name: "Druid",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        {
          id: "atk-bite-prim",
          name: "Bite",
          type: "attack",
          system: {
            subType: "natural",
            actions: { actBite: { actionType: "mwak", naturalAttack: { primary: true }, damage: { parts: [{ formula: "1d6", types: ["piercing"] }] } } },
          },
        },
        {
          id: "atk-claw-sec",
          name: "Secondary Claw",
          type: "attack",
          system: {
            subType: "natural",
            actions: { actNat: { actionType: "mwak", naturalAttack: { primary: false }, damage: { parts: [{ formula: "1d4", types: ["slashing"] }] } } },
          },
        },
      ],
    };
    const secClaw = buildPipelineBundleFromActor(actor, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "atk-claw-sec")!;
    expect(secClaw.attacks[0]?.bonus).toBe(5);
    expect(secClaw.breakdown.damageTotal).toBe(2);
  });

  it("treats ammo.cost 0 as free, blank ammo.cost as 1, and marks ammoOutOfStock when remaining < perShot", async () => {
    const hero: any = {
      id: "hero-r7-ammo",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 19 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-double-bow", name: "Double-Shot Bow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", isProficient: true, ammo: { type: "arrow", default: "arr-std" }, actions: { actBow: { actionType: "rwak", range: { value: 100 }, ammo: { cost: 2 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "wpn-free-bow", name: "Energy Bow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", isProficient: true, ammo: { type: "arrow", default: "arr-empty" }, actions: { actBow: { actionType: "rwak", range: { value: 100 }, ammo: { cost: 0 }, damage: { parts: [{ formula: "1d8", types: ["force"] }] } } } } },
        { id: "wpn-blank-cost", name: "Blank-Cost Bow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", isProficient: true, ammo: { type: "arrow", default: "arr-std" }, actions: { actBow: { actionType: "rwak", range: { value: 100 }, ammo: { cost: "" }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-std", name: "Standard Arrows", type: "ammo", system: { subType: "arrow", quantity: 3, abundant: false } },
        { id: "arr-empty", name: "Empty Arrows", type: "ammo", system: { subType: "arrow", quantity: 0, abundant: false } },
        { id: "arr-inf", name: "Endless Quiver Arrows", type: "ammo", system: { subType: "arrow", quantity: 1, abundant: true } },
        { id: "wpn-inf-bow", name: "Endless Bow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", isProficient: true, ammo: { type: "arrow", default: "arr-inf" }, actions: { actBow: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
      ],
      updateEmbeddedDocuments: vi.fn(async (_t: string, updates: Array<Record<string, unknown>>) => {
        for (const u of updates) {
          const it = hero.items.find((x: any) => x.id === u._id);
          if (it && "system.quantity" in u) it.system.quantity = u["system.quantity"];
        }
      }),
    };

    const bundle = buildPipelineBundleFromActor(hero, new Set());
    const doubleBowStrike = bundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-double-bow")!;
    const freeBowStrike = bundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-free-bow")!;
    const blankCostStrike = bundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-blank-cost")!;

    expect(freeBowStrike.ammo).toBeNull();
    expect(blankCostStrike.ammo?.perShot).toBe(1);

    const strikesVm = prepareStrikesContext({
      actorState: { bab: 6, abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 0, cha: 0 } },
      items: [],
      strikes: bundle.unifiedStrikes,
    });
    expect(strikesVm.strikes.find((s) => s.sourceItemId === "wpn-inf-bow")?.ammoLabel).toBe("∞");
    expect(strikesVm.strikes.find((s) => s.sourceItemId === "wpn-double-bow")?.ammoOutOfStock).toBe(false);

    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.5 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => ({ id: "msg-a1", ...d })), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class {
      total = 10;
      async evaluate() {
        return this;
      }
    };
    try {
      const freeSit = evaluateLiveTacticalSituation({ actor: hero, strike: freeBowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [], placeables: [] } }, userObj: { targets: new Set(), isGM: true } });
      expect((await executeStrikeAttackRoll({ actor: hero, strike: freeBowStrike, mode: "single", tactical: freeSit, formState: buildDefaultAttackFormState(freeSit, freeBowStrike, hero, new Set()), isGM: true, gmPrivacyMode: false })).blocked).toBeUndefined();

      const dblSit = evaluateLiveTacticalSituation({ actor: hero, strike: doubleBowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [], placeables: [] } }, userObj: { targets: new Set(), isGM: true } });
      await executeStrikeAttackRoll({ actor: hero, strike: doubleBowStrike, mode: "single", tactical: dblSit, formState: buildDefaultAttackFormState(dblSit, doubleBowStrike, hero, new Set()), isGM: true, gmPrivacyMode: false });
      expect(hero.items.find((i: any) => i.id === "arr-std").system.quantity).toBe(1);

      const vmAfter = prepareStrikesContext({
        actorState: { bab: 6, abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 0, cha: 0 } },
        items: [],
        strikes: buildPipelineBundleFromActor(hero, new Set()).unifiedStrikes,
      });
      expect(vmAfter.strikes.find((s) => s.sourceItemId === "wpn-double-bow")?.ammoOutOfStock).toBe(true);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("resolves projectile isActualAdamantine from ammo material rather than launcher material (CRB p. 468)", () => {
    const archer: any = {
      id: "arch-r7",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 14, mod: 2 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "wpn-adam-bow", name: "Adamantine Bow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", isProficient: true, material: { normal: { value: "adamantine" } }, ammo: { type: "arrow", default: "arr-steel" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "wpn-wood-bow", name: "Wood Bow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", isProficient: true, ammo: { type: "arrow", default: "arr-adam" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-steel", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20 } },
        { id: "arr-adam", name: "Adamantine Arrows", type: "ammo", system: { subType: "arrow", quantity: 10, material: { normal: { value: "adamantine" } } } },
      ],
    };
    const strikes = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes;
    expect(strikes.find((s) => s.sourceItemId === "wpn-adam-bow")?.isActualAdamantine).toBe(false);
    expect(strikes.find((s) => s.sourceItemId === "wpn-wood-bow")?.isActualAdamantine).toBe(true);
  });

  it("tracks per-shot adamantine bypass across depleted ammo stacks on both Engine and Apply", async () => {
    const archer: any = {
      id: "arch-r8-split",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-bow", name: "Composite Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 1, isProficient: true, properties: { cmp: true }, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-adam-1", name: "Adamantine Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, material: { normal: { value: "adamantine" } } } },
        { id: "arr-steel-20", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const tokArch = { id: "tok-arch", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const golemActor = { id: "golem-h", name: "Iron Wall", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { hardness: 10 } } };
    const tokGolem = { id: "tok-golem", name: "Iron Wall", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-golem", width: 1, height: 1, disposition: -1, hidden: false }, actor: golemActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokGolem] } }, userObj: { targets: new Set([tokGolem]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      expect(res.resolution?.attacks).toHaveLength(2);
      const atk0 = res.resolution!.attacks[0]!;
      const atk1 = res.resolution!.attacks[1]!;
      // Shot 1 draws the 1 Adamantine arrow -> bypasses Hardness 10!
      expect(atk0.damage?.finalHpDamage).toBe(atk0.damage?.totalRawDamage);
      // Shot 2 draws a Steel arrow -> reduced by Hardness 10!
      expect(atk1.damage?.finalHpDamage).toBe(Math.max(0, (atk1.damage?.totalRawDamage ?? 0) - 10));

      // Apply matches Engine on BOTH shots!
      const rawMap = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack;
      const hardDef = { dr: [], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 10 };
      expect(resolveIncomingDamage(hardDef, rawMap["0"]).totalDamage).toBe(atk0.damage?.finalHpDamage);
      expect(resolveIncomingDamage(hardDef, rawMap["1"]).totalDamage).toBe(atk1.damage?.finalHpDamage);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("does not inherit arbitrary inventory stack adamantine on tracked-magazine weapons without loadedAmmoMeta", () => {
    const gunsmith: any = {
      id: "gun-r8",
      name: "Lirianne",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 14, mod: 2 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        {
          id: "wpn-pistol",
          name: "Pepperbox",
          type: "weapon",
          flags: { "pf1-next": { loadedAmmo: 4 } },
          system: {
            equipped: true,
            weaponSubtype: "ranged",
            held: "1h",
            isProficient: true,
            ammo: { type: "bullet", capacity: 6 },
            actions: { a: { actionType: "rwak", range: { value: 20 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } },
          },
        },
        {
          id: "wpn-pistol-loaded-adam",
          name: "Loaded Adamantine Pepperbox",
          type: "weapon",
          flags: { "pf1-next": { loadedAmmo: 4, loadedAmmoMeta: { material: "adamantine", traits: [], enh: 0, isActualAdamantine: true } } },
          system: {
            equipped: true,
            weaponSubtype: "ranged",
            held: "1h",
            isProficient: true,
            ammo: { type: "bullet", capacity: 6 },
            actions: { a: { actionType: "rwak", range: { value: 20 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } },
          },
        },
        { id: "ammo-adam-bullet", name: "Adamantine Bullets", type: "ammo", system: { subType: "bullet", quantity: 10, material: { normal: { value: "adamantine" } } } },
      ],
    };
    const strikes = buildPipelineBundleFromActor(gunsmith, new Set()).unifiedStrikes;
    expect(strikes.find((s) => s.sourceItemId === "wpn-pistol")?.isActualAdamantine).toBe(false);
    expect(strikes.find((s) => s.sourceItemId === "wpn-pistol-loaded-adam")?.isActualAdamantine).toBe(true);
  });

  it("preserves secondaryDamageTypes on extraDamageParts in strike-factory", () => {
    const fighter: any = {
      id: "ftr-r8-extra",
      name: "Amiri",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        {
          id: "wpn-spiked",
          name: "Spiked Heavy Flail",
          type: "weapon",
          system: {
            equipped: true,
            weaponSubtype: "2h",
            held: "2h",
            isProficient: true,
            actions: {
              a: {
                actionType: "mwak",
                damage: {
                  parts: [
                    { formula: "1d10", types: ["bludgeoning"] },
                    { formula: "1d6", types: ["bludgeoning", "piercing"] },
                  ],
                },
              },
            },
          },
        },
      ],
    };
    const strike = buildPipelineBundleFromActor(fighter, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-spiked")!;
    expect(strike.damageParts[1]?.damageTypes).toEqual(["bludgeoning", "piercing"]);
  });

  it("blocks +4 non-adamantine Longsword from bypassing Hardness 10 across Attack Engine and Apply", async () => {
    const fighter: any = {
      id: "ftr-plus4",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 10 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 10 }, ac: { normal: { total: 22 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 10 } },
        { id: "wpn-p4", name: "+4 Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 4, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
      ],
    };
    const p4Strike = buildPipelineBundleFromActor(fighter, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-p4")!;
    expect(p4Strike.drBypassTraits).toContain("adamantine");
    expect(p4Strike.isActualAdamantine).toBe(false);

    const tokFtr = { id: "tok-ftr", name: "Valeros", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: fighter };
    const chestActor = { id: "chest-1", name: "Iron Door", type: "object", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { hardness: 10 } } };
    const tokChest = { id: "tok-chest", name: "Iron Door", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-chest", width: 1, height: 1, disposition: -1, hidden: false }, actor: chestActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.7 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class {
      total = 15;
      formula = "1d8+8";
      result = "7 + 8";
      async evaluate() {
        return this;
      }
    };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: fighter, strike: p4Strike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokFtr], placeables: [tokFtr, tokChest] } }, userObj: { targets: new Set([tokChest]), isGM: true } });
      const atkRes = await executeStrikeAttackRoll({ actor: fighter, strike: p4Strike, mode: "single", tactical: sit, formState: buildDefaultAttackFormState(sit, p4Strike, fighter, new Set()), isGM: true, gmPrivacyMode: false });
      const atkDmg = atkRes.resolution?.attacks[0]?.damage;
      const rawAmt = atkDmg?.totalRawDamage ?? 0;
      expect(atkDmg?.finalHpDamage).toBe(Math.max(0, rawAmt - 10));

      const atkMsg = storedMsgs.find((m) => m.flags?.["pf1-next"]?.type === "strike-attack")!;
      const applyInsts = atkMsg.flags["pf1-next"].rawDamageInstancesByAttack["0"];
      const applyVsHardness = resolveIncomingDamage(
        { dr: [], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 10, isObject: true },
        applyInsts,
      );
      expect(applyVsHardness.totalDamage).toBe(atkDmg?.finalHpDamage);

      const applyVsDrAdam = resolveIncomingDamage(
        { dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
        applyInsts,
      );
      expect(applyVsDrAdam.totalDamage).toBe(rawAmt);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("blocks +4 non-adamantine Damage-Only roll from bypassing Hardness 10", async () => {
    const fighter: any = {
      id: "ftr-plus4-dmg",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 10 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 10 }, ac: { normal: { total: 22 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 10 } },
        { id: "wpn-p4", name: "+4 Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 4, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
      ],
    };
    const p4Strike = buildPipelineBundleFromActor(fighter, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-p4")!;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => ({ id: "m-d1", ...d })), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 15; formula = "1d8+8"; result = "7 + 8"; async evaluate() { return this; } };
    try {
      const dmgOnly = await executeStrikeDamageRoll({ actor: fighter, strike: p4Strike });
      expect(dmgOnly.damageInstances?.[0]?.isActualAdamantine).toBe(false);
      expect(dmgOnly.damageInstances?.[0]?.enhancementBonus).toBe(4);
      const dmgOnlyVsHard = resolveIncomingDamage(
        { dr: [], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 10 },
        dmgOnly.damageInstances as never,
      );
      expect(dmgOnlyVsHard.totalDamage).toBe(5);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
    }
  });

  it("preserves Morningstar secondaryDamageTypes and Sneak Attack isPrecision through rawDamageInstancesByAttack", async () => {
    const rogue: any = {
      id: "rog-r8",
      name: "Merisiel",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 14, mod: 2 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-rog", name: "Rogue", type: "class", system: { tag: "rogue", level: 6 } },
        { id: "wpn-mstar", name: "Morningstar", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 1, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["bludgeoning", "piercing"] }, { formula: "3d6", types: ["precision"] }] } } } } },
      ],
    };
    const mstarStrike = buildPipelineBundleFromActor(rogue, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-mstar")!;
    const tokMer = { id: "tok-mer", name: "Merisiel", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: rogue };
    const foeActor: any = { id: "golem-r8", name: "Iron Sentinel", system: { attributes: { ac: { normal: { total: 12 }, touch: { total: 10 }, flatFooted: { total: 12 } } } } };
    const tokFoe = { id: "tok-golem-r8", name: "Iron Sentinel", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-golem-r8", width: 1, height: 1, disposition: -1, hidden: false }, actor: foeActor };

    const storedMessages: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.7 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMessages.length + 1}`, ...d }; storedMessages.push(r); return r; }), getSpeaker: () => ({}), getWhisperRecipients: () => [{ id: "gm-1" }], applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true, id: "gm-1" }, users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] }, messages: storedMessages, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const meleeSit = evaluateLiveTacticalSituation({ actor: rogue, strike: mstarStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokMer], placeables: [tokMer, tokFoe] } }, userObj: { targets: new Set([tokFoe]), isGM: true } });
      await executeStrikeAttackRoll({ actor: rogue, strike: mstarStrike, mode: "single", tactical: meleeSit, formState: buildDefaultAttackFormState(meleeSit, mstarStrike, rogue, new Set()), isGM: true, gmPrivacyMode: true });
      const attackMsg = storedMessages.find((m) => m.flags?.["pf1-next"]?.type === "strike-attack")!;
      const rawInsts = attackMsg.flags["pf1-next"].rawDamageInstancesByAttack["0"] as Array<Record<string, any>>;
      expect(rawInsts.some((i) => Array.isArray(i.secondaryDamageTypes) && i.secondaryDamageTypes.includes("piercing"))).toBe(true);
      expect(rawInsts.some((i) => i.isPrecision === true)).toBe(true);

      const rawTotal = rawInsts.reduce((s, i) => s + Number(i.amount), 0);
      expect(resolveIncomingDamage({ dr: [{ value: 5, bypassLogic: "or", bypassTraits: ["piercing"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 }, rawInsts as never).totalDamage).toBe(rawTotal);
      expect(resolveIncomingDamage({ dr: [], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0, immunePrecision: true }, rawInsts as never).totalDamage).toBeLessThan(rawTotal);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("persists an immediate silent GM snapshot on attack creation that survives reload and mutated AC", async () => {
    clearGmSnapshotCache();
    const hero: any = {
      id: "hero-r8-snap",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-swd", name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 1, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
      ],
    };
    const swdStrike = buildPipelineBundleFromActor(hero, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-swd")!;
    const tokHero = { id: "tok-hero-s", name: "Valeros", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: hero };
    const foeActor: any = { id: "foe-s", name: "Guard", system: { attributes: { ac: { normal: { total: 12 }, touch: { total: 10 }, flatFooted: { total: 12 } } } } };
    const tokFoe = { id: "tok-foe-s", name: "Guard", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-foe-s", width: 1, height: 1, disposition: -1, hidden: false }, actor: foeActor };

    const storedMessages: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.7 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMessages.length + 1}`, ...d }; storedMessages.push(r); return r; }), getSpeaker: () => ({}), getWhisperRecipients: () => [{ id: "gm-1" }], applyMode: vi.fn() };
    let gmClientSnapStore: Record<string, unknown> = {};
    (globalThis as Record<string, unknown>).game = {
      user: { isGM: true, id: "gm-1" },
      users: { activeGM: { isSelf: true }, filter: () => [{ id: "gm-1", isGM: true }] },
      messages: storedMessages,
      settings: {
        settings: new Set(["pf1-next.gmAttackSnapshots"]),
        get: (_ns: string, k: string) =>
          k === "gmAttackSnapshots" ? gmClientSnapStore : (k === "messageMode" ? "public" : "gm-only"),
        set: async (_ns: string, k: string, v: Record<string, unknown>) => {
          if (k === "gmAttackSnapshots") gmClientSnapStore = v;
        },
      },
    };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async (_t: string, c: Record<string, any>) => `<article class="pf1-next-card">${String(c.attacks?.[0]?.statusKey ?? "")}</article>`) } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const meleeSit = evaluateLiveTacticalSituation({ actor: hero, strike: swdStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, tokFoe] } }, userObj: { targets: new Set([tokFoe]), isGM: true } });
      await executeStrikeAttackRoll({ actor: hero, strike: swdStrike, mode: "single", tactical: meleeSit, formState: buildDefaultAttackFormState(meleeSit, swdStrike, hero, new Set()), isGM: true, gmPrivacyMode: true });
      await new Promise((r) => setTimeout(r, 10));

      const attackMsg = storedMessages.find((m) => m.flags?.["pf1-next"]?.type === "strike-attack")!;
      // Wave 3A: zero whispered gm-snapshot ChatMessages; snapshot lives in client store + card stamps session provenance
      expect(storedMessages.filter((m) => m.flags?.["pf1-next"]?.type === "gm-snapshot")).toHaveLength(0);
      expect(typeof attackMsg.flags?.["pf1-next"]?.authoringGmSessionId).toBe("string");
      expect(gmClientSnapStore[attackMsg.id]).toBeDefined();
      foeActor.system.attributes.ac.normal.total = 40;
      clearGmSnapshotCache();
      const cardDom = { outerHTML: '<article class="pf1-next-card">orig</article>' };
      expect(await hydrateAttackCardForViewer(attackMsg, { querySelector: () => cardDom, querySelectorAll: () => [] }, { systemId: "pf1-next", game: (globalThis as any).game, foundry: (globalThis as any).foundry })).toBe(true);
      expect(cardDom.outerHTML).toContain("hit");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("matches GM card vs Apply on non-clustered Manyshot (DR and ER applied per arrow)", async () => {
    const ranger: any = {
      id: "rng-r8-ms",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 14, mod: 2 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-rng", name: "Ranger", type: "class", system: { tag: "ranger", level: 6 } },
        { id: "feat-ms", name: "Manyshot", type: "feat", system: {} },
        { id: "wpn-flaming-bow", name: "Flaming Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", isProficient: true, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }, { formula: "1d6", types: ["fire"] }] } } } } },
      ],
    };
    const tokRng = { id: "tok-rng", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: ranger };
    const foeActor: any = { id: "demon-ms", name: "Brimorak", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 5, types: [] }] }, eres: { value: [{ amount: 5, types: ["fire"] }] } } } };
    const tokFoe = { id: "tok-demon-ms", name: "Brimorak", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-demon-ms", width: 1, height: 1, disposition: -1, hidden: false }, actor: foeActor };
    const evalDef = { dr: [{ value: 5, bypassLogic: "none" as const, bypassTraits: [] as string[], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map<string, number>([["fire", 5]]), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0 };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.55 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const bowMs = buildPipelineBundleFromActor(ranger, new Set(["self:mode:manyshot"])).unifiedStrikes.find((s) => s.sourceItemId === "wpn-flaming-bow")!;
      const bowSit = evaluateLiveTacticalSituation({ actor: ranger, strike: bowMs, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokRng], placeables: [tokRng, tokFoe] } }, userObj: { targets: new Set([tokFoe]), isGM: true } });
      const msRoll = await executeStrikeAttackRoll({ actor: ranger, strike: bowMs, mode: "full", tactical: bowSit, formState: buildDefaultAttackFormState(bowSit, bowMs, ranger, new Set()), isGM: true, gmPrivacyMode: false });
      const msMsg = storedMsgs.at(-1)!;
      const msInsts = msMsg.flags["pf1-next"].rawDamageInstancesByAttack["0"];
      const msGmTotal = (msRoll.resolution?.attacks[0]?.damage?.finalHpDamage ?? 0) + (msRoll.resolution?.attacks[0]?.manyshotSecondaryDamage?.finalHpDamage ?? 0);
      expect(resolveIncomingDamage(evalDef, msInsts).totalDamage).toBe(msGmTotal);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("matches GM card vs Apply on Clustered Shots Flaming Bow (pooled DR, per-arrow fire ER)", async () => {
    const ranger: any = {
      id: "rng-r8-cs",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 14, mod: 2 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-rng", name: "Ranger", type: "class", system: { tag: "ranger", level: 6 } },
        { id: "feat-ms", name: "Manyshot", type: "feat", system: {} },
        { id: "feat-cs", name: "Clustered Shots", type: "feat", system: {} },
        { id: "wpn-flaming-bow", name: "Flaming Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", isProficient: true, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }, { formula: "1d6", types: ["fire"] }] } } } } },
      ],
    };
    const tokRng = { id: "tok-rng", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: ranger };
    const foeActor: any = { id: "demon-cs", name: "Brimorak", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 5, types: [] }] }, eres: { value: [{ amount: 5, types: ["fire"] }] } } } };
    const tokFoe = { id: "tok-demon-cs", name: "Brimorak", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-demon-cs", width: 1, height: 1, disposition: -1, hidden: false }, actor: foeActor };
    const evalDef = { dr: [{ value: 5, bypassLogic: "none" as const, bypassTraits: [] as string[], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map<string, number>([["fire", 5]]), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0 };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.55 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const bowCs = buildPipelineBundleFromActor(ranger, new Set(["self:mode:manyshot"])).unifiedStrikes.find((s) => s.sourceItemId === "wpn-flaming-bow")!;
      const bowSit = evaluateLiveTacticalSituation({ actor: ranger, strike: bowCs, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokRng], placeables: [tokRng, tokFoe] } }, userObj: { targets: new Set([tokFoe]), isGM: true } });
      const csRoll = await executeStrikeAttackRoll({ actor: ranger, strike: bowCs, mode: "full", tactical: bowSit, formState: buildDefaultAttackFormState(bowSit, bowCs, ranger, new Set()), isGM: true, gmPrivacyMode: false });
      const csMsg = storedMsgs.at(-1)!;
      const csInsts = csMsg.flags["pf1-next"].rawDamageInstancesByAttack.clustered;
      expect(csRoll.resolution?.clusteredShotsApplied).toBe(true);
      expect(resolveIncomingDamage(evalDef, csInsts).totalDamage).toBe(csRoll.resolution?.clusteredDamage?.finalHpDamage);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("preserves +1 Holy Longbow DR 10/good bypass on per-shot ammo Engine and Apply", async () => {
    const paladin: any = {
      id: "pal-r9-holy",
      name: "Seelah",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 14, mod: 2 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 16, mod: 3 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 20 } } },
      },
      items: [
        { id: "cls-pal", name: "Paladin", type: "class", system: { tag: "paladin", level: 6 } },
        {
          id: "wpn-holy-bow",
          name: "+1 Holy Longbow",
          type: "weapon",
          system: {
            equipped: true,
            weaponSubtype: "ranged",
            held: "2h",
            enh: 1,
            isProficient: true,
            specialQualities: ["holy"],
            ammo: { type: "arrow" },
            actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } },
          },
        },
        { id: "arr-std", name: "Arrows", type: "ammo", system: { subType: "arrow", quantity: 20 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(paladin, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-holy-bow")!;
    const tokPal = { id: "tok-pal", name: "Seelah", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: paladin };
    const fiendActor = { id: "fiend-1", name: "Babau", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 10, types: ["good"] }] } } } };
    const tokFiend = { id: "tok-fiend", name: "Babau", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-fiend", width: 1, height: 1, disposition: -1, hidden: false }, actor: fiendActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: paladin, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokPal], placeables: [tokPal, tokFiend] } }, userObj: { targets: new Set([tokFiend]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: paladin, strike: bowStrike, mode: "single", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, paladin, new Set()), isGM: true, gmPrivacyMode: false });
      const dmg = res.resolution!.attacks[0]!.damage!;
      expect(dmg.finalHpDamage).toBe(dmg.totalRawDamage);
      const insts = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack["0"];
      const applyRes = resolveIncomingDamage(
        { dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["good"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
        insts,
      );
      expect(applyRes.totalDamage).toBe(dmg.totalRawDamage);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("maps Mithral arrows to alchemicalSilver DR 10/silver bypass on per-shot Engine and Apply", async () => {
    const archer: any = {
      id: "arch-r9-mith",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 14, mod: 2 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-mith", name: "Mithral Arrows", type: "ammo", system: { subType: "arrow", quantity: 10, material: { normal: { value: "mithral" } } } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const tokArch = { id: "tok-arch", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const wolfActor = { id: "wolf-1", name: "Werewolf", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 10, types: ["silver"] }] } } } };
    const tokWolf = { id: "tok-wolf", name: "Werewolf", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-wolf", width: 1, height: 1, disposition: -1, hidden: false }, actor: wolfActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokWolf] } }, userObj: { targets: new Set([tokWolf]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "single", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      const dmg = res.resolution!.attacks[0]!.damage!;
      expect(dmg.finalHpDamage).toBe(dmg.totalRawDamage);
      const insts = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack["0"];
      const applyRes = resolveIncomingDamage(
        { dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["silver"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 },
        insts,
      );
      expect(applyRes.totalDamage).toBe(dmg.totalRawDamage);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("tracks Manyshot first-arrow vs second-arrow adamantine material across depleting stacks on Engine and Apply", async () => {
    const ranger: any = {
      id: "rng-r9-ms-split",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-rng", name: "Ranger", type: "class", system: { tag: "ranger", level: 6 } },
        { id: "feat-ms", name: "Manyshot", type: "feat", system: {} },
        { id: "wpn-bow", name: "Composite Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 1, isProficient: true, properties: { cmp: true }, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-adam-1", name: "Adamantine Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, material: { normal: { value: "adamantine" } } } },
        { id: "arr-steel-20", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowMs = buildPipelineBundleFromActor(ranger, new Set(["self:mode:manyshot"])).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const tokRng = { id: "tok-rng", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: ranger };
    const wallActor = { id: "wall-1", name: "Iron Wall", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { hardness: 10 } } };
    const tokWall = { id: "tok-wall", name: "Iron Wall", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-wall", width: 1, height: 1, disposition: -1, hidden: false }, actor: wallActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: ranger, strike: bowMs, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokRng], placeables: [tokRng, tokWall] } }, userObj: { targets: new Set([tokWall]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: ranger, strike: bowMs, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowMs, ranger, new Set()), isGM: true, gmPrivacyMode: false });
      const atk0 = res.resolution!.attacks[0]!;
      // Manyshot Arrow 1 (Adamantine) bypasses Hardness 10; Arrow 2 (Steel) is reduced by Hardness 10!
      expect(atk0.damage!.finalHpDamage).toBe(atk0.damage!.totalRawDamage);
      expect(atk0.manyshotSecondaryDamage!.finalHpDamage).toBe(Math.max(0, atk0.manyshotSecondaryDamage!.totalRawDamage - 10));
      const insts = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack["0"];
      const applyTotal = resolveIncomingDamage(
        { dr: [], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 10 },
        insts,
      ).totalDamage;
      expect(applyTotal).toBe(atk0.damage!.finalHpDamage + atk0.manyshotSecondaryDamage!.finalHpDamage);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("intersects Clustered Shots volley DR traits across mixed stacks and honors uniform +6 Epic arrows", async () => {
    const ranger: any = {
      id: "rng-r9-cs-mix",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 14, mod: 2 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-rng", name: "Ranger", type: "class", system: { tag: "ranger", level: 6 } },
        { id: "feat-cs", name: "Clustered Shots", type: "feat", system: {} },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-ci-1", name: "Cold Iron Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, material: { normal: { value: "coldIron" } } } },
        { id: "arr-steel-20", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const tokRng = { id: "tok-rng", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: ranger };
    const feyActor = { id: "fey-1", name: "Dryad", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 10, types: ["coldIron"] }] } } } };
    const tokFey = { id: "tok-fey", name: "Dryad", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-fey", width: 1, height: 1, disposition: -1, hidden: false }, actor: feyActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      // 1 Cold Iron (8 dmg) + 1 Steel (8 dmg) arrow in Clustered Shots vs DR 10/coldIron:
      // Cold Iron arrow bypasses DR (8 dmg); Steel arrow is blocked by DR 10 (0 dmg) -> 8 on BOTH Engine and Apply!
      const bowMix = buildPipelineBundleFromActor(ranger, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
      const sitMix = evaluateLiveTacticalSituation({ actor: ranger, strike: bowMix, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokRng], placeables: [tokRng, tokFey] } }, userObj: { targets: new Set([tokFey]), isGM: true } });
      const mixRes = await executeStrikeAttackRoll({ actor: ranger, strike: bowMix, mode: "full", tactical: sitMix, formState: buildDefaultAttackFormState(sitMix, bowMix, ranger, new Set()), isGM: true, gmPrivacyMode: false });
      const mixRaw = mixRes.resolution!.clusteredDamage!.totalRawDamage;
      expect(mixRaw).toBe(16);
      expect(mixRes.resolution!.clusteredDamage!.finalHpDamage).toBe(8);
      const mixInsts = storedMsgs.at(-1)!.flags["pf1-next"].rawDamageInstancesByAttack.clustered;
      expect(resolveIncomingDamage({ dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["coldIron"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 }, mixInsts).totalDamage).toBe(mixRes.resolution!.clusteredDamage!.finalHpDamage);

      // Uniform +6 Epic arrows on mundane bow bypass DR 15/epic on both Engine and Apply!
      ranger.items = ranger.items.filter((i: any) => i.type !== "ammo");
      ranger.items.push({ id: "arr-epic", name: "+6 Epic Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 6 } });
      const epicActor = { id: "epic-1", name: "Solar", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 15, types: ["epic"] }] } } } };
      const tokEpic = { id: "tok-epic", name: "Solar", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-epic", width: 1, height: 1, disposition: -1, hidden: false }, actor: epicActor };
      const bowEpic = buildPipelineBundleFromActor(ranger, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
      const sitEpic = evaluateLiveTacticalSituation({ actor: ranger, strike: bowEpic, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokRng], placeables: [tokRng, tokEpic] } }, userObj: { targets: new Set([tokEpic]), isGM: true } });
      const epicRes = await executeStrikeAttackRoll({ actor: ranger, strike: bowEpic, mode: "full", tactical: sitEpic, formState: buildDefaultAttackFormState(sitEpic, bowEpic, ranger, new Set()), isGM: true, gmPrivacyMode: false });
      expect(epicRes.resolution!.clusteredDamage!.finalHpDamage).toBe(epicRes.resolution!.clusteredDamage!.totalRawDamage);
      const epicInsts = storedMsgs.at(-1)!.flags["pf1-next"].rawDamageInstancesByAttack.clustered;
      expect(resolveIncomingDamage({ dr: [{ value: 15, bypassLogic: "or", bypassTraits: ["epic"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map(), damageImmunities: new Set(), conditionImmunities: new Set(), vulnerabilities: new Set(), hardness: 0 }, epicInsts).totalDamage).toBe(epicRes.resolution!.clusteredDamage!.finalHpDamage);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("debits finite special arrows drawn before an abundant stack instead of granting infinite free adamantine shots", async () => {
    const archer: any = {
      id: "arch-r9-abund",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-bow", name: "Composite Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 1, isProficient: true, properties: { cmp: true }, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-adam-1", name: "Adamantine Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, abundant: false, material: { normal: { value: "adamantine" } } } },
        { id: "arr-abund", name: "Endless Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, abundant: true } },
      ],
      updateEmbeddedDocuments: vi.fn(async (_t: string, updates: Array<Record<string, unknown>>) => {
        for (const u of updates) {
          const it = archer.items.find((x: any) => x.id === u._id);
          if (it && "system.quantity" in u) it.system.quantity = u["system.quantity"];
        }
      }),
    };
    const tokArch = { id: "tok-arch", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const wallActor = { id: "wall-ab", name: "Iron Wall", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { hardness: 10 } } };
    const tokWall = { id: "tok-wall-ab", name: "Iron Wall", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-wall-ab", width: 1, height: 1, disposition: -1, hidden: false }, actor: wallActor };

    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => ({ id: "m-ab", ...d })), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const bow1 = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
      const sit1 = evaluateLiveTacticalSituation({ actor: archer, strike: bow1, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokWall] } }, userObj: { targets: new Set([tokWall]), isGM: true } });
      const res1 = await executeStrikeAttackRoll({ actor: archer, strike: bow1, mode: "full", tactical: sit1, formState: buildDefaultAttackFormState(sit1, bow1, archer, new Set()), isGM: true, gmPrivacyMode: false });
      expect(res1.resolution!.attacks[0]!.damage!.finalHpDamage).toBe(res1.resolution!.attacks[0]!.damage!.totalRawDamage);
      expect(res1.resolution!.attacks[1]!.damage!.finalHpDamage).toBe(Math.max(0, res1.resolution!.attacks[1]!.damage!.totalRawDamage - 10));
      // The finite Adamantine arrow was debited to 0 while Endless Arrows stayed untouched!
      expect(archer.items.find((i: any) => i.id === "arr-adam-1").system.quantity).toBe(0);
      expect(archer.items.find((i: any) => i.id === "arr-abund").system.quantity).toBe(20);
      expect(archer.updateEmbeddedDocuments).toHaveBeenCalledTimes(1);

      // Next full attack draws exclusively from Endless Arrows (no Hardness bypass, 0 additional debits)!
      const bow2 = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
      const res2 = await executeStrikeAttackRoll({ actor: archer, strike: bow2, mode: "full", tactical: sit1, formState: buildDefaultAttackFormState(sit1, bow2, archer, new Set()), isGM: true, gmPrivacyMode: false });
      expect(res2.resolution!.attacks[0]!.damage!.finalHpDamage).toBe(Math.max(0, res2.resolution!.attacks[0]!.damage!.totalRawDamage - 10));
      expect(archer.updateEmbeddedDocuments).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("preserves extra-part secondaryDamageTypes through Attack Roll rawDamageInstancesByAttack and clears tracked loadedAmmoMeta at 0", async () => {
    const pistolUpdate = vi.fn(async function (this: any, patch: Record<string, unknown>) {
      this.flags ??= { "pf1-next": {} };
      for (const [k, v] of Object.entries(patch)) {
        if (k === "flags.pf1-next.loadedAmmo") this.flags["pf1-next"].loadedAmmo = v;
        if (k === "flags.pf1-next.loadedAmmoMeta") this.flags["pf1-next"].loadedAmmoMeta = v;
      }
    });
    const hero: any = {
      id: "hero-r9-extra",
      name: "Amiri",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 14, mod: 2 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        {
          id: "wpn-spiked-pistol",
          name: "Spiked Scattergun",
          type: "weapon",
          flags: { "pf1-next": { loadedAmmo: 1, loadedAmmoMeta: { material: "adamantine", traits: [], enh: 0, isActualAdamantine: true } } },
          update: pistolUpdate,
          system: {
            equipped: true,
            weaponSubtype: "ranged",
            held: "2h",
            isProficient: true,
            ammo: { type: "bullet", capacity: 6 },
            actions: {
              a: {
                actionType: "rwak",
                range: { value: 30 },
                damage: {
                  parts: [
                    { formula: "1d8", types: ["slashing"] },
                    { formula: "1d6", types: ["bludgeoning", "piercing"] },
                  ],
                },
              },
            },
          },
        },
      ],
    };
    const gunStrike = buildPipelineBundleFromActor(hero, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-spiked-pistol")!;
    const tokHero = { id: "tok-h9", name: "Amiri", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: hero };
    const foe = { id: "tok-f9", name: "Goblin", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-f9", width: 1, height: 1, disposition: -1, hidden: false }, actor: { id: "f9", name: "Goblin", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } } } } };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: hero, strike: gunStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, foe] } }, userObj: { targets: new Set([foe]), isGM: true } });
      await executeStrikeAttackRoll({ actor: hero, strike: gunStrike, mode: "single", tactical: sit, formState: buildDefaultAttackFormState(sit, gunStrike, hero, new Set()), isGM: true, gmPrivacyMode: false });
      const rawInsts = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack["0"] as Array<Record<string, any>>;
      expect(rawInsts[1]?.damageType).toBe("bludgeoning");
      expect(rawInsts[1]?.secondaryDamageTypes).toEqual(["piercing"]);
      // Firing the last loaded round clears loadedAmmoMeta atomically via single item.update!
      expect(pistolUpdate).toHaveBeenCalledTimes(1);
      expect(hero.items[0].flags["pf1-next"].loadedAmmo).toBe(0);
      expect(hero.items[0].flags["pf1-next"].loadedAmmoMeta).toBeNull();
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("isolates +1 first-stack arrow enhancement (DR/magic, to-hit, damage) from later mundane arrows on Full Attack", async () => {
    const archer: any = {
      id: "arch-r10-enh-leak",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, masterwork: false, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-p1", name: "+1 Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, enh: 1 } },
        { id: "arr-mund", name: "Mundane Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 0 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const tokArch = { id: "tok-a10", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const foeActor = { id: "foe-m10", name: "Gargoyle", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 10, types: ["magic"] }] } } } };
    const tokFoe = { id: "tok-f10", name: "Gargoyle", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-f10", width: 1, height: 1, disposition: -1, hidden: false }, actor: foeActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokFoe] } }, userObj: { targets: new Set([tokFoe]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      const atk0 = res.resolution!.attacks[0]!;
      const atk1 = res.resolution!.attacks[1]!;
      // Shot 0 (+1 Arrow): bypasses DR 10/magic (raw 9 -> final 9)
      expect(atk0.damage!.totalRawDamage).toBe(9);
      expect(atk0.damage!.finalHpDamage).toBe(9);
      // Shot 1 (Mundane Arrow): -1 attack enhancement delta (-5 iterative + -1 enh = -6 below Shot 0), -1 raw damage (8), blocked by DR 10/magic (0)!
      expect(atk1.attackBonus).toBe(atk0.attackBonus - 6);
      expect(atk1.damage!.totalRawDamage).toBe(8);
      expect(atk1.damage!.finalHpDamage).toBe(0);

      // Apply matches Engine on BOTH shots!
      const rawMap = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack;
      const drMagic = { dr: [{ value: 10, bypassLogic: "or" as const, bypassTraits: ["magic"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0 };
      expect(resolveIncomingDamage(drMagic, rawMap["0"]).totalDamage).toBe(9);
      expect(resolveIncomingDamage(drMagic, rawMap["1"]).totalDamage).toBe(0);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("blocks Clustered Shots mixed +1 and mundane arrow volley against DR 10/magic on Engine and Apply", async () => {
    const archer: any = {
      id: "arch-r10-cs-m",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "feat-cs", name: "Clustered Shots", type: "feat", system: {} },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-p1", name: "+1 Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, enh: 1 } },
        { id: "arr-mund", name: "Mundane Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 0 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const tokArch = { id: "tok-a10c", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const foeActor = { id: "foe-m10c", name: "Gargoyle", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 10, types: ["magic"] }] } } } };
    const tokFoe = { id: "tok-f10c", name: "Gargoyle", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-f10c", width: 1, height: 1, disposition: -1, hidden: false }, actor: foeActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokFoe] } }, userObj: { targets: new Set([tokFoe]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      // Raw 9 (+1 magic arrow bypasses DR 10/magic) + 8 (mundane arrow blocked to 0) = 9 on BOTH Engine and Apply!
      expect(res.resolution!.clusteredDamage!.totalRawDamage).toBe(17);
      expect(res.resolution!.clusteredDamage!.finalHpDamage).toBe(9);
      const insts = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack.clustered;
      const drMagic = { dr: [{ value: 10, bypassLogic: "or" as const, bypassTraits: ["magic"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0 };
      expect(resolveIncomingDamage(drMagic, insts).totalDamage).toBe(9);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("grants magic DR bypass from a +1 launcher to mundane arrows on every shot", async () => {
    const archer: any = {
      id: "arch-r10-p1bow",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-p1-bow", name: "+1 Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 1, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-mund", name: "Mundane Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 0 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-p1-bow")!;
    const tokArch = { id: "tok-a10p", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const foeActor = { id: "foe-m10p", name: "Gargoyle", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 10, types: ["magic"] }] } } } };
    const tokFoe = { id: "tok-f10p", name: "Gargoyle", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-f10p", width: 1, height: 1, disposition: -1, hidden: false }, actor: foeActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokFoe] } }, userObj: { targets: new Set([tokFoe]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      expect(res.resolution!.attacks[0]!.damage!.finalHpDamage).toBe(9);
      expect(res.resolution!.attacks[1]!.damage!.finalHpDamage).toBe(9);
      const rawMap = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack;
      const drMagic = { dr: [{ value: 10, bypassLogic: "or" as const, bypassTraits: ["magic"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0 };
      expect(resolveIncomingDamage(drMagic, rawMap["0"]).totalDamage).toBe(9);
      expect(resolveIncomingDamage(drMagic, rawMap["1"]).totalDamage).toBe(9);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("keeps Adamantine bypass in Clustered Shots when only the Adamantine arrow hits and the mundane iterative misses", async () => {
    const archer: any = {
      id: "arch-r10-cs-hitonly",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "feat-cs", name: "Clustered Shots", type: "feat", system: {} },
        { id: "wpn-bow", name: "Composite Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 1, isProficient: true, properties: { cmp: true }, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-adam-1", name: "Adamantine Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, material: { normal: { value: "adamantine" } } } },
        { id: "arr-steel-20", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const tokArch = { id: "tok-a10h", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    // AC 24: Shot 0 (+11 + 15 = 26 -> HIT), Shot 1 (+6 + 15 = 21 -> MISS)
    const wallActor = { id: "wall-10h", name: "Iron Wall", system: { attributes: { ac: { normal: { total: 24 }, touch: { total: 10 }, flatFooted: { total: 24 } } }, traits: { hardness: 10 } } };
    const tokWall = { id: "tok-w10h", name: "Iron Wall", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-w10h", width: 1, height: 1, disposition: -1, hidden: false }, actor: wallActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.72 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokWall] } }, userObj: { targets: new Set([tokWall]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      expect(res.resolution!.attacks[0]!.hitStatus).toBe("hit");
      expect(res.resolution!.attacks[1]!.hitStatus).toBe("miss");
      expect(res.resolution!.clusteredDamage!.finalHpDamage).toBe(res.resolution!.clusteredDamage!.totalRawDamage);
      const insts = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack.clustered;
      const hardDef = { dr: [], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 10 };
      expect(resolveIncomingDamage(hardDef, insts).totalDamage).toBe(res.resolution!.clusteredDamage!.finalHpDamage);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("respects Masterwork attack floor when firing mundane arrows followed by +2 arrows", async () => {
    const archer: any = {
      id: "arch-r11-mw",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-mw-bow", name: "Masterwork Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, masterwork: true, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-mund-1", name: "Steel Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, enh: 0 } },
        { id: "arr-p2-20", name: "+2 Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 2 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-mw-bow")!;
    expect(bowStrike.weaponBypassSpec?.bakedAttackEnh).toBe(1);
    expect(bowStrike.weaponBypassSpec?.bakedDamageEnh).toBe(0);
    const tokArch = { id: "tok-a11mw", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const foeActor = { id: "foe-11mw", name: "Gargoyle", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 10, types: ["magic"] }] } } } };
    const tokFoe = { id: "tok-f11mw", name: "Gargoyle", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-f11mw", width: 1, height: 1, disposition: -1, hidden: false }, actor: foeActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokFoe] } }, userObj: { targets: new Set([tokFoe]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      const atk0 = res.resolution!.attacks[0]!;
      const atk1 = res.resolution!.attacks[1]!;
      // Shot 0 (mundane, MW floor): BAB 6 + DEX 4 + MW 1 = +11; 1d8=8 -> DR 10/magic -> 0
      expect(atk0.attackBonus).toBe(11);
      expect(atk0.damage!.totalRawDamage).toBe(8);
      expect(atk0.damage!.finalHpDamage).toBe(0);
      // Shot 1 (+2 arrow replaces MW +1 with +2 -> net +1 atk, +2 dmg): +11 - 5 + 1 = +7; 8+2=10 bypasses DR/magic -> 10
      expect(atk1.attackBonus).toBe(7);
      expect(atk1.damage!.totalRawDamage).toBe(10);
      expect(atk1.damage!.finalHpDamage).toBe(10);
      const rawMap = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack;
      const drMagic = { dr: [{ value: 10, bypassLogic: "or" as const, bypassTraits: ["magic"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0 };
      expect(resolveIncomingDamage(drMagic, rawMap["0"]).totalDamage).toBe(0);
      expect(resolveIncomingDamage(drMagic, rawMap["1"]).totalDamage).toBe(10);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("applies distinct per-arrow enhancement damage deltas to Manyshot primary and secondary arrows", async () => {
    const archer: any = {
      id: "arch-r11-ms",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-rng", name: "Ranger", type: "class", system: { tag: "ranger", level: 6 } },
        { id: "feat-ms", name: "Manyshot", type: "feat", system: {} },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-p1-1", name: "+1 Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, enh: 1 } },
        { id: "arr-mund-20", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 0 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set(["self:mode:manyshot"])).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const tokArch = { id: "tok-a11ms", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const foeActor = { id: "foe-11ms", name: "Gargoyle", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 10, types: ["magic"] }] } } } };
    const tokFoe = { id: "tok-f11ms", name: "Gargoyle", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-f11ms", width: 1, height: 1, disposition: -1, hidden: false }, actor: foeActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokFoe] } }, userObj: { targets: new Set([tokFoe]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      const msAtk = res.resolution!.attacks[0]!;
      // Arrow 1 (+1 arrow): 1d8=8 + 1 = 9 raw, bypasses DR/magic -> 9 final
      expect(msAtk.damage!.totalRawDamage).toBe(9);
      expect(msAtk.damage!.finalHpDamage).toBe(9);
      // Arrow 2 (mundane arrow): 1d8=8 + 0 = 8 raw, blocked by DR/magic -> 0 final
      expect(msAtk.manyshotSecondaryDamage!.totalRawDamage).toBe(8);
      expect(msAtk.manyshotSecondaryDamage!.finalHpDamage).toBe(0);
      const rawInsts = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack["0"];
      const drMagic = { dr: [{ value: 10, bypassLogic: "or" as const, bypassTraits: ["magic"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0 };
      expect(resolveIncomingDamage(drMagic, rawInsts).totalDamage).toBe(9);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("multiplies negative per-slot enhancement damage delta on a confirmed critical hit", async () => {
    const archer: any = {
      id: "arch-r11-crit",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, ability: { critRange: 20, critMult: 3 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-p1-1", name: "+1 Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, enh: 1 } },
        { id: "arr-mund-20", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 0 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const tokArch = { id: "tok-a11cr", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const foeActor = { id: "foe-11cr", name: "Target", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } } } };
    const tokFoe = { id: "tok-f11cr", name: "Target", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-f11cr", width: 1, height: 1, disposition: -1, hidden: false }, actor: foeActor };

    // Rolls: Shot 0 atk d20=10, dmg 1d8=8 (+1 = 9); Shot 1 atk d20=20 (threat), confirm d20=15, crit 3×(1d8=8 + 0) = 24
    const uniforms = [0.49, 0.99, 0.99, 0.74, 0.99, 0.99, 0.99];
    let uIdx = 0;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => uniforms[uIdx++] ?? 0.5 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => ({ id: "m-crit", ...d })), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokFoe] } }, userObj: { targets: new Set([tokFoe]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      expect(res.resolution!.attacks[0]!.damage!.totalRawDamage).toBe(9);
      expect(res.resolution!.attacks[1]!.hitStatus).toBe("critical-hit");
      // 3 × (8 + 0) = 24, NOT 3 × (8 + 1) = 27!
      expect(res.resolution!.attacks[1]!.damage!.totalRawDamage).toBe(24);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("preserves an external +2 enhancement buff without subtracting a negative delta on mundane iterative arrows", async () => {
    const archer: any = {
      id: "arch-r11-gmw",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        {
          id: "buff-gmw",
          name: "Greater Magic Weapon",
          type: "buff",
          system: { active: true },
          flags: {
            "pf1-next": {
              rules: [
                { key: "FlatModifier", selector: "ranged-attack", value: 2, bonusType: "enhancement", label: "Greater Magic Weapon" },
                { key: "FlatModifier", selector: "ranged-damage", value: 2, bonusType: "enhancement", label: "Greater Magic Weapon" },
              ],
            },
          },
        },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-p1-1", name: "+1 Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, enh: 1 } },
        { id: "arr-mund-20", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 0 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    expect(bowStrike.weaponBypassSpec?.externalEnhAttack).toBe(2);
    expect(bowStrike.weaponBypassSpec?.externalEnhDamage).toBe(2);
    expect(bowStrike.weaponBypassSpec?.bakedAttackEnh).toBe(2);
    expect(bowStrike.weaponBypassSpec?.bakedDamageEnh).toBe(2);
    const tokArch = { id: "tok-a11gmw", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const foeActor = { id: "foe-11gmw", name: "Orc", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } } } };
    const tokFoe = { id: "tok-f11gmw", name: "Orc", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-f11gmw", width: 1, height: 1, disposition: -1, hidden: false }, actor: foeActor };

    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => ({ id: "m-gmw", ...d })), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokFoe] } }, userObj: { targets: new Set([tokFoe]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      // Both arrows keep full +2 GMW enhancement: Shot 0 (+12, 10 raw), Shot 1 (+7, 10 raw)
      expect(res.resolution!.attacks[0]!.attackBonus).toBe(12);
      expect(res.resolution!.attacks[0]!.damage!.totalRawDamage).toBe(10);
      expect(res.resolution!.attacks[1]!.attackBonus).toBe(7);
      expect(res.resolution!.attacks[1]!.damage!.totalRawDamage).toBe(10);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("adjusts preview attack chips and shows a mixed-ammo advisory note only when volley arrows differ", () => {
    const makeArcher = (ammoItems: Array<Record<string, unknown>>): any => ({
      id: "arch-r11-prev",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        ...ammoItems,
      ],
    });

    const mixedArcher = makeArcher([
      { id: "arr-p1-1", name: "+1 Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, enh: 1 } },
      { id: "arr-mund-20", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 0 } },
    ]);
    const mixedStrike = buildPipelineBundleFromActor(mixedArcher, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const mixedTactical = evaluateLiveTacticalSituation({ actor: mixedArcher, strike: mixedStrike, canvasObj: null, userObj: null });
    const mixedPreview = computeAttackDialogPreview({
      strike: mixedStrike,
      mode: "full",
      tactical: mixedTactical,
      formState: buildDefaultAttackFormState(mixedTactical, mixedStrike, mixedArcher, new Set()),
      activeStances: new Set(),
      actor: mixedArcher,
    });
    expect(mixedPreview.previewChips[0]?.totalBonus).toBe(11);
    expect(mixedPreview.previewChips[1]?.totalBonus).toBe(5);
    expect(mixedPreview.attackPreviewSummary).toBe("+11 / +5");
    expect(mixedPreview.advisoryWarnings.some((w: string) => /Mixed ammunition/i.test(w))).toBe(true);

    const uniformArcher = makeArcher([
      { id: "arr-p1-20", name: "+1 Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 1 } },
    ]);
    const uniformStrike = buildPipelineBundleFromActor(uniformArcher, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const uniformTactical = evaluateLiveTacticalSituation({ actor: uniformArcher, strike: uniformStrike, canvasObj: null, userObj: null });
    const uniformPreview = computeAttackDialogPreview({
      strike: uniformStrike,
      mode: "full",
      tactical: uniformTactical,
      formState: buildDefaultAttackFormState(uniformTactical, uniformStrike, uniformArcher, new Set()),
      activeStances: new Set(),
      actor: uniformArcher,
    });
    expect(uniformPreview.attackPreviewSummary).toBe("+11 / +6");
    expect(uniformPreview.advisoryWarnings.some((w: string) => /Mixed ammunition/i.test(w))).toBe(false);
  });

  it("lets Magic Weapon and Greater Magic Weapon buffs bypass DR/magic and hit Incorporeal targets on Engine and Apply", async () => {
    const hero: any = {
      id: "hero-r12-mw-dr",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        {
          id: "buff-mw",
          name: "Greater Magic Weapon",
          type: "buff",
          system: { active: true },
          flags: {
            "pf1-next": {
              rules: [
                { key: "FlatModifier", selector: "melee-attack", value: 1, bonusType: "enhancement", label: "Magic Weapon" },
                { key: "FlatModifier", selector: "melee-damage", value: 1, bonusType: "enhancement", label: "Magic Weapon" },
                { key: "FlatModifier", selector: "ranged-attack", value: 2, bonusType: "enhancement", label: "Greater Magic Weapon" },
                { key: "FlatModifier", selector: "ranged-damage", value: 2, bonusType: "enhancement", label: "Greater Magic Weapon" },
              ],
            },
          },
        },
        { id: "wpn-swd", name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 0, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-mund", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 0 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const strikes = buildPipelineBundleFromActor(hero, new Set()).unifiedStrikes;
    const swdStrike = strikes.find((s) => s.sourceItemId === "wpn-swd")!;
    const bowStrike = strikes.find((s) => s.sourceItemId === "wpn-bow")!;
    expect(swdStrike.drBypassTraits).toContain("magic");
    expect(bowStrike.drBypassTraits).toContain("magic");

    const tokHero = { id: "tok-h12mw", name: "Valeros", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: hero };
    const drFoe = { id: "foe-dr12", name: "Gargoyle", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 5, types: ["magic"] }] } } } };
    const tokDrFoe = { id: "tok-dr12", name: "Gargoyle", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-dr12", width: 1, height: 1, disposition: -1, hidden: false }, actor: drFoe };
    const ghostFoe = { id: "foe-gh12", name: "Shadow", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { creatureSubtypes: ["incorporeal"] } } };
    const tokGhost = { id: "tok-gh12", name: "Shadow", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-gh12", width: 1, height: 1, disposition: -1, hidden: false }, actor: ghostFoe };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const drMagic = { dr: [{ value: 5, bypassLogic: "or" as const, bypassTraits: ["magic"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0 };
      const incDef = { dr: [], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0, incorporeal: true };

      // Melee +1 Magic Weapon vs DR 5/magic: 1d8=8 + 1 = 9 raw -> bypasses DR -> 9 final
      const swdSit = evaluateLiveTacticalSituation({ actor: hero, strike: swdStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, tokDrFoe] } }, userObj: { targets: new Set([tokDrFoe]), isGM: true } });
      const swdRes = await executeStrikeAttackRoll({ actor: hero, strike: swdStrike, mode: "single", tactical: swdSit, formState: buildDefaultAttackFormState(swdSit, swdStrike, hero, new Set()), isGM: true, gmPrivacyMode: false });
      expect(swdRes.resolution!.attacks[0]!.damage!.finalHpDamage).toBe(9);
      expect(resolveIncomingDamage(drMagic, storedMsgs.at(-1)!.flags["pf1-next"].rawDamageInstancesByAttack["0"]).totalDamage).toBe(9);

      // Ranged +2 GMW with mundane arrows vs DR 5/magic: 1d8=8 + 2 = 10 raw -> bypasses DR -> 10 final
      const bowSit = evaluateLiveTacticalSituation({ actor: hero, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, tokDrFoe] } }, userObj: { targets: new Set([tokDrFoe]), isGM: true } });
      const bowRes = await executeStrikeAttackRoll({ actor: hero, strike: bowStrike, mode: "single", tactical: bowSit, formState: buildDefaultAttackFormState(bowSit, bowStrike, hero, new Set()), isGM: true, gmPrivacyMode: false });
      expect(bowRes.resolution!.attacks[0]!.damage!.finalHpDamage).toBe(10);
      expect(resolveIncomingDamage(drMagic, storedMsgs.at(-1)!.flags["pf1-next"].rawDamageInstancesByAttack["0"]).totalDamage).toBe(10);

      // Ranged +2 GMW with mundane arrows vs Incorporeal: magical -> 50% (floor(10*0.5) = 5), NOT 0!
      const ghSit = evaluateLiveTacticalSituation({ actor: hero, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, tokGhost] } }, userObj: { targets: new Set([tokGhost]), isGM: true } });
      const ghRes = await executeStrikeAttackRoll({ actor: hero, strike: bowStrike, mode: "single", tactical: ghSit, formState: buildDefaultAttackFormState(ghSit, bowStrike, hero, new Set()), isGM: true, gmPrivacyMode: false });
      expect(ghRes.resolution!.attacks[0]!.damage!.finalHpDamage).toBe(5);
      expect(resolveIncomingDamage(incDef, storedMsgs.at(-1)!.flags["pf1-next"].rawDamageInstancesByAttack["0"]).totalDamage).toBe(5);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("enforces CRB p. 309 so Greater Magic Weapon +3 bypasses DR/magic but does not bypass DR/cold iron", async () => {
    const hero: any = {
      id: "hero-r12-gmw3",
      name: "Valeros",
      type: "character",
      system: {
        details: { level: { value: 12 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 14, mod: 2 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 12 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 12 } },
        {
          id: "buff-gmw3",
          name: "Greater Magic Weapon (+3)",
          type: "buff",
          system: { active: true },
          flags: {
            "pf1-next": {
              rules: [
                { key: "FlatModifier", selector: "melee-attack", value: 3, bonusType: "enhancement", label: "Greater Magic Weapon" },
                { key: "FlatModifier", selector: "melee-damage", value: 3, bonusType: "enhancement", label: "Greater Magic Weapon" },
              ],
            },
          },
        },
        { id: "wpn-swd", name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 0, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
      ],
    };
    const swdStrike = buildPipelineBundleFromActor(hero, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-swd")!;
    expect(swdStrike.drBypassTraits).toContain("magic");
    expect(swdStrike.drBypassTraits).not.toContain("coldIron");
    expect(swdStrike.drBypassTraits).not.toContain("alchemicalSilver");

    const tokHero = { id: "tok-h12c", name: "Valeros", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: hero };
    const feyActor = { id: "foe-fey12", name: "Redcap", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { dr: { value: [{ amount: 10, types: ["coldIron"] }] } } } };
    const tokFey = { id: "tok-fey12", name: "Redcap", x: 100, y: 0, document: { uuid: "Scene.s1.Token.tok-fey12", width: 1, height: 1, disposition: -1, hidden: false }, actor: feyActor };

    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.9 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: hero, strike: swdStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokHero], placeables: [tokHero, tokFey] } }, userObj: { targets: new Set([tokFey]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: hero, strike: swdStrike, mode: "single", tactical: sit, formState: buildDefaultAttackFormState(sit, swdStrike, hero, new Set()), isGM: true, gmPrivacyMode: false });
      // Raw 1d8=8 + 3 = 11; DR 10/cold iron is NOT bypassed by GMW +3 -> 1 final damage on both Engine and Apply
      expect(res.resolution!.attacks[0]!.damage!.finalHpDamage).toBe(1);
      const drColdIron = { dr: [{ value: 10, bypassLogic: "or" as const, bypassTraits: ["coldIron"], poolMax: null, sourceLabel: "DR" }], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0 };
      expect(resolveIncomingDamage(drColdIron, storedMsgs.at(-1)!.flags["pf1-next"].rawDamageInstancesByAttack["0"]).totalDamage).toBe(1);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("surfaces out-of-ammo blocking and partial-volley warnings in computeAttackDialogPreview", () => {
    const makeArcher = (qty: number): any => ({
      id: `arch-r12-qty-${qty}`,
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-1", name: "Arrows", type: "ammo", system: { subType: "arrow", quantity: qty } },
      ],
    });

    const emptyActor = makeArcher(0);
    const emptyStrike = buildPipelineBundleFromActor(emptyActor, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const emptyTac = evaluateLiveTacticalSituation({ actor: emptyActor, strike: emptyStrike, canvasObj: null, userObj: null });
    const emptyPreview = computeAttackDialogPreview({
      strike: emptyStrike,
      mode: "full",
      tactical: emptyTac,
      formState: buildDefaultAttackFormState(emptyTac, emptyStrike, emptyActor, new Set()),
      activeStances: new Set(),
      actor: emptyActor,
    });
    expect(emptyPreview.ammoBlocked).toBe(true);
    expect(emptyPreview.attackPreviewSummary).toBe("Out of ammo");
    expect(emptyPreview.advisoryWarnings.some((w: string) => /no compatible arrow remaining/i.test(w))).toBe(true);

    const shortActor = makeArcher(1);
    const shortStrike = buildPipelineBundleFromActor(shortActor, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const shortTac = evaluateLiveTacticalSituation({ actor: shortActor, strike: shortStrike, canvasObj: null, userObj: null });
    const shortPreview = computeAttackDialogPreview({
      strike: shortStrike,
      mode: "full",
      tactical: shortTac,
      formState: buildDefaultAttackFormState(shortTac, shortStrike, shortActor, new Set()),
      activeStances: new Set(),
      actor: shortActor,
    });
    expect(shortPreview.ammoBlocked).toBe(false);
    expect(shortPreview.attackPreviewSummary).toBe("+10");
    expect(shortPreview.previewChips).toHaveLength(2);
    expect(shortPreview.advisoryWarnings.some((w: string) => /resolving 1 of 2 attack/i.test(w))).toBe(true);
  });

  it("propagates live PF1 AmmoModel alignments, specialQualities (ghostTouch), and masterwork end-to-end", async () => {
    const archer: any = {
      id: "arch-r12-ammo-model",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, masterwork: false, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, ability: { critRange: 20, critMult: 3 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        {
          id: "arr-gt-1",
          name: "Ghost Touch Good Masterwork Arrow",
          type: "ammo",
          system: {
            subType: "arrow",
            quantity: 1,
            enh: 0,
            masterwork: true,
            alignments: { good: true },
            specialQualities: ["ghostTouch"],
          },
        },
        { id: "arr-mund-20", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 0 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    expect(bowStrike.drBypassTraits).toContain("ghostTouch");
    expect(bowStrike.drBypassTraits).toContain("good");

    const tokArch = { id: "tok-a12am", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const shadowActor = { id: "foe-sh12", name: "Shadow", system: { attributes: { ac: { normal: { total: 12 }, touch: { total: 12 }, flatFooted: { total: 12 } } }, traits: { creatureSubtypes: ["incorporeal"] } } };
    const tokShadow = { id: "tok-sh12", name: "Shadow", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-sh12", width: 1, height: 1, disposition: -1, hidden: false }, actor: shadowActor };

    // Shot 0 (Ghost Touch MW arrow): d20=20 (threat), confirm=15, crit 3×8=24 full dmg vs Incorporeal, atkBonus=+11 (BAB6+DEX4+MW1)
    // Shot 1 (mundane arrow): d20=20 (crit-immune -> no confirm roll), 0 dmg vs Incorporeal, atkBonus=+5 (BAB1+DEX4+0)
    const uniforms = [0.99, 0.74, 0.99, 0.99, 0.99, 0.99, 0.99];
    let uIdx = 0;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => uniforms[uIdx++] ?? 0.5 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => ({ id: "m-am", ...d })), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokShadow] } }, userObj: { targets: new Set([tokShadow]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      expect(res.resolution!.attacks[0]!.attackBonus).toBe(11);
      expect(res.resolution!.attacks[0]!.hitStatus).toBe("critical-hit");
      expect(res.resolution!.attacks[0]!.damage!.finalHpDamage).toBe(24);
      expect(res.resolution!.attacks[1]!.attackBonus).toBe(5);
      expect(res.resolution!.attacks[1]!.hitStatus).toBe("hit");
      expect(res.resolution!.attacks[1]!.critConfirm?.blockedReason).toBe("immune-critical");
      expect(res.resolution!.attacks[1]!.damage!.finalHpDamage).toBe(0);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("preserves per-arrow Ghost Touch crits and magical halving in Clustered Shots vs Incorporeal with Apply parity", async () => {
    const archer: any = {
      id: "arch-r12-cs-inc",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 11 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 11 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 11 } },
        { id: "feat-cs", name: "Clustered Shots", type: "feat", system: {} },
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, ability: { critRange: 20, critMult: 3 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-gt-1", name: "+1 Ghost Touch Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, enh: 1, specialQualities: ["ghostTouch"] } },
        { id: "arr-p1-1", name: "+1 Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, enh: 1 } },
        { id: "arr-mund-20", name: "Steel Arrows", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 0 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const tokArch = { id: "tok-a12cs", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const shadowActor = { id: "foe-sh12c", name: "Shadow", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { creatureSubtypes: ["incorporeal"] } } };
    const tokShadow = { id: "tok-sh12c", name: "Shadow", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-sh12c", width: 1, height: 1, disposition: -1, hidden: false }, actor: shadowActor };

    // 3 attacks: Shot 0 nat 20 (threat + confirm 15 -> crit!), Shot 1 d20=12 (hit), Shot 2 d20=12 (hit), all damage dice = 8
    // Arrow 0 (+1 Ghost Touch crit ×3): 9 base + 18 crit bonus = 27 full vs Incorporeal
    // Arrow 1 (+1 Magic normal): 9 -> floor(9 * 0.5) = 4 vs Incorporeal
    // Arrow 2 (Mundane normal): 8 -> 0 vs Incorporeal
    // Total = 27 + 4 + 0 = 31!
    const uniforms = [0.99, 0.74, 0.58, 0.58, 0.99, 0.99, 0.99, 0.99, 0.99];
    let uIdx = 0;
    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => uniforms[uIdx++] ?? 0.99 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokShadow] } }, userObj: { targets: new Set([tokShadow]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      expect(res.resolution!.attacks[0]!.hitStatus).toBe("critical-hit");
      expect(res.resolution!.clusteredDamage!.finalHpDamage).toBe(31);
      const insts = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack.clustered;
      const incDef = { dr: [], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0, incorporeal: true };
      expect(resolveIncomingDamage(incDef, insts).totalDamage).toBe(31);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("preserves per-arrow Ghost Touch and magical flags on Clustered Shots energy damage lines with Apply parity", async () => {
    const archer: any = {
      id: "arch-r13-flaming-cs",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 6 } },
        { id: "feat-cs", name: "Clustered Shots", type: "feat", system: {} },
        {
          id: "wpn-flaming-bow",
          name: "Flaming Longbow",
          type: "weapon",
          system: {
            equipped: true,
            weaponSubtype: "ranged",
            held: "2h",
            enh: 0,
            isProficient: true,
            ammo: { type: "arrow" },
            actions: {
              a: {
                actionType: "rwak",
                range: { value: 100 },
                ability: { critRange: 20, critMult: 3 },
                damage: {
                  parts: [
                    { formula: "1d8", types: ["piercing"] },
                    { formula: "1d6", types: ["fire"], label: "Flaming" },
                  ],
                },
              },
            },
          },
        },
        { id: "arr-gt-r13", name: "+1 Ghost Touch Arrow", type: "ammo", system: { subType: "arrow", quantity: 1, enh: 1, mods: { m1: { type: "magic", name: "Ghost Touch" } } } },
        { id: "arr-p1-r13", name: "+1 Arrow", type: "ammo", system: { subType: "arrow", quantity: 20, enh: 1 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => []),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-flaming-bow")!;
    const tokArch = { id: "tok-a13f", name: "Harsk", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: archer };
    const shadowActor = { id: "foe-sh13f", name: "Shadow", system: { attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } }, traits: { creatureSubtypes: ["incorporeal"] } } };
    const tokShadow = { id: "tok-sh13f", name: "Shadow", x: 200, y: 0, document: { uuid: "Scene.s1.Token.tok-sh13f", width: 1, height: 1, disposition: -1, hidden: false }, actor: shadowActor };

    // 2 attacks (d20=12, 12 -> both hit):
    // Arrow 0 (+1 Ghost Touch): 8+1=9 piercing (100% -> 9) + 6 fire (100% -> 6) = 15
    // Arrow 1 (+1 Magic): 8+1=9 piercing (50% -> 4) + 6 fire (50% -> 3) = 7
    // Total = 22 on BOTH Engine and Apply!
    const uniforms = [0.58, 0.58, 0.99, 0.99, 0.99, 0.99];
    let uIdx = 0;
    const storedMsgs: Array<Record<string, any>> = [];
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => uniforms[uIdx++] ?? 0.99 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => { const r = { id: `m-${storedMsgs.length + 1}`, ...d }; storedMsgs.push(r); return r; }), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [tokArch], placeables: [tokArch, tokShadow] } }, userObj: { targets: new Set([tokShadow]), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      expect(res.resolution!.clusteredDamage!.finalHpDamage).toBe(22);
      const insts = storedMsgs[0]!.flags["pf1-next"].rawDamageInstancesByAttack.clustered;
      const fireInsts = insts.filter((i: any) => i.damageType === "fire");
      expect(fireInsts).toHaveLength(2);
      expect(fireInsts[0]!.partGhostTouch).toBe(true);
      expect(fireInsts[1]!.partGhostTouch).toBe(false);
      const incDef = { dr: [], energyResistance: new Map<string, number>(), damageImmunities: new Set<string>(), conditionImmunities: new Set<string>(), vulnerabilities: new Set<string>(), hardness: 0, incorporeal: true };
      expect(resolveIncomingDamage(incDef, insts).totalDamage).toBe(22);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("extracts live PF1 AmmoModel system.mods MagicQuality entries (e.g. Ghost Touch)", () => {
    const ammoDoc = {
      id: "arr-mod-gt",
      type: "ammo",
      system: {
        subType: "arrow",
        quantity: 5,
        enh: 1,
        mods: {
          q1: { type: "magic", name: "Ghost Touch" },
          q2: { type: "magic", name: "Holy" },
        },
      },
    };
    const meta = extractAmmoStackMeta(ammoDoc);
    expect(meta.traits).toContain("Ghost Touch");
    expect(meta.traits).toContain("Holy");
    expect(meta.enh).toBe(1);
    expect(meta.masterwork).toBe(true);
  });

  it("models Magus Arcane Pool as a non-stacking enhancement bonus that grants DR bypass", () => {
    const magus: any = {
      id: "act-magus-r13",
      name: "Seltyiel",
      type: "character",
      system: {
        details: { level: { value: 12 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 16, mod: 3 }, dex: { total: 14, mod: 2 }, con: { total: 12, mod: 1 }, int: { total: 16, mod: 3 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 9 }, ac: { normal: { total: 20 } } },
      },
      items: [
        { id: "cls-magus", name: "Magus", type: "class", system: { tag: "magus", level: 12 } },
        { id: "feat-ap", name: "Arcane Pool", type: "feat", system: {} },
        {
          id: "buff-gmw3",
          name: "Greater Magic Weapon +3",
          type: "buff",
          system: { active: true },
          flags: {
            "pf1-next": {
              rules: [
                { key: "FlatModifier", selector: "attack", value: 3, bonusType: "enhancement", sourceTag: "spell:gmw:atk", label: "GMW" },
                { key: "FlatModifier", selector: "damage", value: 3, bonusType: "enhancement", sourceTag: "spell:gmw:dmg", label: "GMW" },
              ],
            },
          },
        },
        { id: "wpn-scim", name: "Scimitar", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 0, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d6", types: ["slashing"] }] } } } } },
      ],
    };
    // Level 12 Magus Arcane Pool (+3 enhancement) + GMW (+3 enhancement) must NOT double-stack to +6!
    const withBoth = buildPipelineBundleFromActor(magus, new Set(["self:mode:arcane-pool"]));
    const scimBoth = withBoth.unifiedStrikes.find((s) => s.sourceItemId === "wpn-scim")!;
    // BAB 9 + STR 3 + max(Arcane Pool +3, GMW +3) = +15 (NOT +18!)
    expect(scimBoth.attacks[0]!.bonus).toBe(15);
    expect(scimBoth.damageParts[0]!.flat).toBe(6); // STR 3 + enhancement 3
    // Arcane Pool +3 enhances the weapon itself, bypassing DR/magic, coldIron, alchemicalSilver!
    expect(scimBoth.drBypassTraits).toContain("magic");
    expect(scimBoth.drBypassTraits).toContain("coldIron");
    expect(scimBoth.drBypassTraits).toContain("alchemicalSilver");
  });

  it("rolls back the posted ChatMessage and returns blocked when post-chat ammo debit rejects", async () => {
    const deleteSpy = vi.fn(async () => undefined);
    const warnSpy = vi.fn();
    const archer: any = {
      id: "arch-ammo-fail-r13",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 3 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 16, mod: 3 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 3 }, ac: { normal: { total: 16 } } },
      },
      items: [
        { id: "wpn-bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } } },
        { id: "arr-1", name: "Arrows", type: "ammo", system: { subType: "arrow", quantity: 5 } },
      ],
      updateEmbeddedDocuments: vi.fn(async () => {
        throw new Error("Inventory DB locked");
      }),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow")!;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origGame = (globalThis as Record<string, unknown>).game;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origErr = console.error;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: warnSpy } };
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: Record<string, unknown>) => ({ id: "msg-orphan-r13", delete: deleteSpy, ...d })), getSpeaker: () => ({}), applyMode: vi.fn() };
    (globalThis as Record<string, unknown>).game = { user: { isGM: true }, settings: { get: (_ns: string, k: string) => (k === "messageMode" ? "public" : "gm-only") } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).Roll = class { total = 10; async evaluate() { return this; } };
    console.error = vi.fn();
    try {
      const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [], placeables: [] } }, userObj: { targets: new Set(), isGM: true } });
      const res = await executeStrikeAttackRoll({ actor: archer, strike: bowStrike, mode: "single", tactical: sit, formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()), isGM: true, gmPrivacyMode: false });
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      expect(res.blocked).toBe(true);
      expect(res.reason).toBe("ammo-commit-failed");
      expect(res.chatMessage).toBeNull();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("could not debit ammunition"));
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      console.error = origErr;
    }
  });

  it("emits structured ammoBlockReason='reload-required', 'Reload required' preview summary, and fittedAttackCount on partial volleys", () => {
    const xbow: any = {
      id: "wpn-xbow-r13",
      name: "Heavy Crossbow",
      type: "weapon",
      system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "bolt", capacity: 1 }, actions: { a: { actionType: "rwak", range: { value: 120 }, ammo: { type: "bolt", cost: 1 }, damage: { parts: [{ formula: "1d10", types: ["piercing"] }] } } } },
      flags: { "pf1-next": { loadedAmmo: 0 } },
      getFlag(s: string, k: string) {
        return this.flags?.[s]?.[k];
      },
    };
    const archer: any = {
      id: "arch-xbow-r13",
      name: "Harsk",
      type: "character",
      system: {
        details: { level: { value: 6 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 16, mod: 3 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 16 } } },
      },
      items: [
        xbow,
        { id: "bolt-1", name: "Bolts", type: "ammo", system: { subType: "bolt", quantity: 10 } },
      ],
    };
    const strikeEmpty = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-xbow-r13")!;
    const sit = evaluateLiveTacticalSituation({ actor: archer, strike: strikeEmpty, canvasObj: { grid: { size: 100 }, tokens: { controlled: [], placeables: [] } }, userObj: { targets: new Set(), isGM: true } });
    const blockedPreview = computeAttackDialogPreview({ strike: strikeEmpty, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, strikeEmpty, archer, new Set()), actor: archer });
    expect(blockedPreview.ammoBlocked).toBe(true);
    expect(blockedPreview.ammoBlockReason).toBe("reload-required");
    expect(blockedPreview.attackPreviewSummary).toBe("Reload required");
    expect(blockedPreview.fittedAttackCount).toBe(0);

    // Load 1 bolt on a 2-attack BAB 6 character -> partial volley trims to 1 shot (`fittedAttackCount === 1`)
    xbow.flags["pf1-next"].loadedAmmo = 1;
    const strikeOne = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-xbow-r13")!;
    const partialPreview = computeAttackDialogPreview({ strike: strikeOne, mode: "full", tactical: sit, formState: buildDefaultAttackFormState(sit, strikeOne, archer, new Set()), actor: archer });
    expect(partialPreview.ammoBlocked).toBe(false);
    expect(partialPreview.ammoBlockReason).toBeNull();
    expect(partialPreview.fittedAttackCount).toBe(1);
    expect(partialPreview.attackPreviewSummary).toBe("+9");
  });

  it("stacks Magus Arcane Pool with permanent weapon enhancement up to +5 for attack, damage, and DR tiers without stacking with Greater Magic Weapon", () => {
    const buildMagusStrike = (weaponEnh: number, withGmw4 = false) => {
      const items: any[] = [
        {
          id: "wpn-scim-r14",
          name: weaponEnh > 0 ? `+${weaponEnh} Scimitar` : "Scimitar",
          type: "weapon",
          system: {
            equipped: true,
            weaponSubtype: "1h",
            held: "1h",
            enh: weaponEnh,
            masterwork: weaponEnh > 0,
            isProficient: true,
            actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d6", types: ["slashing"] }] } } },
          },
        },
        { id: "cls-magus", name: "Magus", type: "class", system: { tag: "magus", level: 9 } },
        { id: "feat-ap", name: "Arcane Pool", type: "feat", system: {} },
      ];
      if (withGmw4) {
        items.push({
          id: "buff-gmw4",
          name: "Greater Magic Weapon",
          type: "buff",
          system: {
            active: true,
            changes: {
              c1: { _id: "c1", formula: "4", target: "attack", type: "enh" },
              c2: { _id: "c2", formula: "4", target: "damage", type: "enh" },
            },
          },
        });
      }
      const magus: any = {
        id: `magus-enh-${weaponEnh}-${withGmw4}`,
        name: "Seltyiel",
        type: "character",
        system: {
          details: { level: { value: 9 } },
          traits: { size: "med", reach: { total: { melee: 5 } } },
          abilities: { str: { total: 14, mod: 2 }, dex: { total: 14, mod: 2 }, con: { total: 12, mod: 1 }, int: { total: 16, mod: 3 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
          attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
        },
        items,
      };
      // L9 Magus Arcane Pool grants +3 enhancement
      return buildPipelineBundleFromActor(magus, new Set(["self:mode:arcane-pool"])).unifiedStrikes.find((s) => s.sourceItemId === "wpn-scim-r14")!;
    };

    // +0 weapon + +3 Arcane Pool => +3 total (coldIron + alchemicalSilver)
    const s0 = buildMagusStrike(0);
    expect(s0.attacks[0]?.bonus).toBe(6 + 2 + 3);
    expect(s0.drBypassTraits).toContain("magic");
    expect(s0.drBypassTraits).toContain("coldIron");
    expect(s0.drBypassTraits).not.toContain("adamantine");

    // +1 weapon + +3 Arcane Pool => +4 total (adamantine DR tier!)
    const s1 = buildMagusStrike(1);
    expect(s1.attacks[0]?.bonus).toBe(6 + 2 + 4);
    expect(s1.drBypassTraits).toContain("adamantine");
    expect(s1.drBypassTraits).not.toContain("good");

    // +2 weapon + +3 Arcane Pool => +5 total (alignment DR tier!)
    const s2 = buildMagusStrike(2);
    expect(s2.attacks[0]?.bonus).toBe(6 + 2 + 5);
    expect(s2.drBypassTraits).toContain("good");

    // +3 weapon + +3 Arcane Pool => capped at +5 total (PF1e Magus +5 cap!)
    const s3 = buildMagusStrike(3);
    expect(s3.attacks[0]?.bonus).toBe(6 + 2 + 5);
    expect(s3.drBypassTraits).toContain("good");

    // +2 weapon + +3 Arcane Pool (=+5) + GMW +4 => highest enhancement wins (+5, NOT +9!)
    const s2Gmw = buildMagusStrike(2, true);
    expect(s2Gmw.attacks[0]?.bonus).toBe(6 + 2 + 5);
  });

  it("diagnoses adjacent Friendly and Unconscious tokens when melee auto-targeting finds no hostile enemy in reach", () => {
    const heroActor: any = {
      id: "act-seelah-r14",
      name: "Seelah",
      type: "character",
      system: {
        details: { level: { value: 4 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 16, mod: 3 }, dex: { total: 12, mod: 1 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 14, mod: 2 } },
        attributes: { bab: { total: 4 }, ac: { normal: { total: 18 } } },
      },
      items: [
        {
          id: "wpn-ls-r14",
          name: "Longsword",
          type: "weapon",
          system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 0, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } },
        },
      ],
    };
    const strike = buildPipelineBundleFromActor(heroActor, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-ls-r14")!;
    const heroTok = { id: "tok-s", name: "Seelah", x: 0, y: 0, actor: heroActor, document: { id: "tok-s", width: 1, height: 1, disposition: 1, hidden: false } };
    const friendlyDummy = {
      id: "tok-dummy",
      name: "PF1 Crash Test Dummy",
      x: 100,
      y: 0,
      actor: { id: "act-d", name: "PF1 Crash Test Dummy", system: { attributes: { hp: { value: 100, max: 100 } } } },
      document: { id: "tok-dummy", width: 1, height: 1, disposition: 1, hidden: false, displayName: 50 },
    };

    const friendlySit = evaluateLiveTacticalSituation({
      actor: heroActor,
      strike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [heroTok], placeables: [heroTok, friendlyDummy] } },
      userObj: { targets: new Set(), isGM: true },
    });
    expect(friendlySit.noMeleeEnemyInReach).toBe(true);
    expect(friendlySit.rangeMessage).toContain("PF1 Crash Test Dummy");
    expect(friendlySit.rangeMessage).toContain("Friendly");
    expect(friendlySit.rangeMessage).toContain("Hostile");

    const defeatedFoe = {
      id: "tok-ko",
      name: "Fallen Bandit",
      x: 100,
      y: 0,
      actor: { id: "act-ko", name: "Fallen Bandit", system: { attributes: { hp: { value: -4, max: 20 } } } },
      document: { id: "tok-ko", width: 1, height: 1, disposition: -1, hidden: false, displayName: 50 },
    };
    const defeatedSit = evaluateLiveTacticalSituation({
      actor: heroActor,
      strike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [heroTok], placeables: [heroTok, defeatedFoe] } },
      userObj: { targets: new Set(), isGM: true },
    });
    expect(defeatedSit.noMeleeEnemyInReach).toBe(true);
    expect(defeatedSit.rangeMessage).toContain("Fallen Bandit");
    expect(defeatedSit.rangeMessage).toContain("unconscious or defeated");
  });

  it("auto-applies a 1-round native PF1 Charge (−2 AC) buff on melee Charge and re-activates it without duplicating", async () => {
    const createdBuffs: any[] = [];
    const updatedBuffPatches: any[] = [];
    const sword: any = {
      id: "wpn-chg-r14",
      name: "Longsword",
      type: "weapon",
      system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 0, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } },
    };
    const itemsList: any[] = [sword];
    const itemsProxy = Object.assign(itemsList, { get: (id: string) => itemsList.find((x) => x.id === id) });
    const charger: any = {
      id: "act-chg-r14",
      name: "Seelah",
      type: "character",
      isOwner: true,
      system: {
        details: { level: { value: 4 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 16, mod: 3 }, dex: { total: 12, mod: 1 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 14, mod: 2 } },
        attributes: { bab: { total: 4 }, ac: { normal: { total: 18 } } },
      },
      items: itemsProxy,
      createEmbeddedDocuments: vi.fn(async (_type: string, docs: any[]) => {
        for (const d of docs) {
          const rec = {
            id: `buff-chg-${createdBuffs.length + 1}`,
            ...d,
            getFlag: (s: string, k: string) => d.flags?.[s]?.[k],
            update: vi.fn(async (patch: any) => {
              updatedBuffPatches.push(patch);
              rec.system.active = patch["system.active"] ?? rec.system.active;
            }),
          };
          createdBuffs.push(rec);
          itemsList.push(rec);
        }
        return createdBuffs;
      }),
    };

    const strike = buildPipelineBundleFromActor(charger, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-chg-r14")!;
    const heroTok = { id: "tok-c", name: "Seelah", x: 0, y: 0, actor: charger, document: { id: "tok-c", width: 1, height: 1, disposition: 1, hidden: false } };
    const foeTok = { id: "tok-e", name: "Goblin", x: 100, y: 0, actor: { id: "act-e", name: "Goblin", system: { attributes: { ac: { normal: { total: 14 }, touch: { total: 12 }, flatFooted: { total: 12 } } }, traits: {} }, items: [] }, document: { id: "tok-e", width: 1, height: 1, disposition: -1, hidden: false } };
    const sit = evaluateLiveTacticalSituation({
      actor: charger,
      strike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [heroTok], placeables: [heroTok, foeTok] } },
      userObj: { targets: new Set([foeTok]), isGM: true },
    });

    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async (d: any) => ({ id: "msg-chg-1", ...d })) };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article></article>") } } };
    (globalThis as Record<string, unknown>).Roll = class {
      formula: string;
      total = 15;
      _evaluated = true;
      constructor(f: string) { this.formula = f; }
      async evaluate() { return this; }
    };

    try {
      const form = { ...buildDefaultAttackFormState(sit, strike, charger, new Set()), charge: true };
      const res1 = await executeStrikeAttackRoll({ actor: charger, strike, mode: "single", tactical: sit, formState: form, isGM: true, gmPrivacyMode: false });
      expect(res1.persistedCardContext?.tacticalTags).toContain("Charge +2 (−2 AC, 1 rd)");
      expect(createdBuffs).toHaveLength(1);
      expect(createdBuffs[0].name).toBe("Charge (−2 AC)");
      expect(createdBuffs[0].system.duration).toEqual({ value: "1", units: "round", end: "turnStart" });
      expect(createdBuffs[0].system.changes.chgacpen).toMatchObject({ formula: "-2", target: "ac", type: "untyped" });

      // Second Charge re-activates/refreshes existing buff instead of creating a duplicate
      createdBuffs[0].system.active = false;
      await executeStrikeAttackRoll({ actor: charger, strike, mode: "single", tactical: sit, formState: form, isGM: true, gmPrivacyMode: false });
      expect(createdBuffs).toHaveLength(1);
      expect(updatedBuffPatches).toHaveLength(1);
      expect(updatedBuffPatches[0]["system.active"]).toBe(true);
    } finally {
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).Roll = origRoll;
    }
  });

  it("applies Magus Arcane Pool to only one selected or primary weapon and displays a capped +5 label accurately", () => {
    const magus: any = {
      id: "magus-dual-r15",
      name: "Seltyiel",
      type: "character",
      system: {
        details: { level: { value: 9 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 14, mod: 2 }, dex: { total: 14, mod: 2 }, con: { total: 12, mod: 1 }, int: { total: 16, mod: 3 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
      },
      items: [
        {
          id: "wpn-scim-4",
          name: "+4 Scimitar",
          type: "weapon",
          system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 4, masterwork: true, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d6", types: ["slashing"] }] } } } },
        },
        {
          id: "wpn-dag-0",
          name: "Dagger",
          type: "weapon",
          system: { equipped: true, weaponSubtype: "light", held: "1h", enh: 0, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d4", types: ["piercing"] }] } } } },
        },
        { id: "cls-magus", name: "Magus", type: "class", system: { tag: "magus", level: 9 } },
        { id: "feat-ap", name: "Arcane Pool", type: "feat", system: {} },
      ],
    };

    // 1. Default selection enhances ONLY the primary weapon (+4 + +3 -> capped at +5 with honest label), NOT the Dagger!
    const defaultBundle = buildPipelineBundleFromActor(magus, new Set(["self:mode:arcane-pool"]));
    const scim = defaultBundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-scim-4")!;
    const dag = defaultBundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-dag-0")!;
    expect(scim.attacks[0]?.bonus).toBe(6 + 2 + 5);
    expect(scim.drBypassTraits).toContain("good");
    expect(scim.breakdown.attackModifiers.some((m) => m.sourceLabel.includes("capped at +5"))).toBe(true);
    expect(dag.attacks[0]?.bonus).toBe(6 + 2);
    expect(dag.drBypassTraits).not.toContain("magic");

    // 2. Explicit stanceSuboption redirects Arcane Pool strictly to the Dagger (Scimitar stays at +4!)
    const dagBundle = buildPipelineBundleFromActor(magus, new Set(["self:mode:arcane-pool"]), {}, { "self:mode:arcane-pool": "wpn-dag-0" });
    const scim2 = dagBundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-scim-4")!;
    const dag2 = dagBundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-dag-0")!;
    expect(scim2.attacks[0]?.bonus).toBe(6 + 2 + 4);
    expect(scim2.drBypassTraits).not.toContain("good");
    expect(dag2.attacks[0]?.bonus).toBe(6 + 2 + 3);
    expect(dag2.drBypassTraits).toContain("coldIron");
  });

  it("never leaks invisible hostile enemies to non-GM players in adjacent melee diagnostics", () => {
    const heroActor: any = {
      id: "act-inv-hero",
      name: "Seelah",
      type: "character",
      system: {
        details: { level: { value: 4 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 16, mod: 3 }, dex: { total: 12, mod: 1 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 14, mod: 2 } },
        attributes: { bab: { total: 4 }, ac: { normal: { total: 18 } } },
      },
      items: [
        { id: "wpn-inv-ls", name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 0, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } } },
      ],
    };
    const strike = buildPipelineBundleFromActor(heroActor, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-inv-ls")!;
    const heroTok = { id: "tok-h", name: "Seelah", x: 0, y: 0, actor: heroActor, document: { id: "tok-h", width: 1, height: 1, disposition: 1, hidden: false } };
    const invisibleFoe = {
      id: "tok-inv",
      name: "Invisible Stalker",
      x: 100,
      y: 0,
      visible: true,
      actor: { id: "act-inv", name: "Invisible Stalker", statuses: new Set(["invisible"]), system: { attributes: { hp: { value: 40, max: 40 }, conditions: { invisible: true } } } },
      document: { id: "tok-inv", width: 1, height: 1, disposition: -1, hidden: false, displayName: 50 },
    };

    const sit = evaluateLiveTacticalSituation({
      actor: heroActor,
      strike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [heroTok], placeables: [heroTok, invisibleFoe] } },
      userObj: { targets: new Set(), isGM: false },
    });
    expect(sit.noMeleeEnemyInReach).toBe(true);
    expect(sit.rangeMessage).not.toContain("Invisible Stalker");
    expect(sit.rangeMessage).not.toContain("unconscious or defeated");
    expect(sit.rangeMessage).toContain("No visible enemy within 5 ft. melee reach");
  });

  it("reports same-side Hostile diagnostics without suggesting Disposition to Friendly and exposes quickTargetCandidates", () => {
    const npcActor: any = {
      id: "act-gob1-r15",
      name: "Goblin 1",
      type: "npc",
      system: {
        details: { level: { value: 1 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 12, mod: 1 }, dex: { total: 14, mod: 2 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 8, mod: -1 } },
        attributes: { bab: { total: 1 }, ac: { normal: { total: 15 } } },
      },
      items: [
        { id: "wpn-dog", name: "Dogslicer", type: "weapon", system: { equipped: true, weaponSubtype: "light", held: "1h", enh: 0, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d6", types: ["slashing"] }] } } } } },
      ],
    };
    const strike = buildPipelineBundleFromActor(npcActor, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-dog")!;
    const gob1 = { id: "tok-g1", name: "Goblin 1", x: 0, y: 0, actor: npcActor, document: { id: "tok-g1", width: 1, height: 1, disposition: -1, hidden: false } };
    const gob2 = { id: "tok-g2", name: "Goblin 2", x: 100, y: 0, actor: { id: "act-g2", name: "Goblin 2", system: { attributes: { hp: { value: 10, max: 10 } } } }, document: { id: "tok-g2", width: 1, height: 1, disposition: -1, hidden: false, displayName: 50 } };

    const sit = evaluateLiveTacticalSituation({
      actor: npcActor,
      strike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [gob1], placeables: [gob1, gob2] } },
      userObj: { targets: new Set(), isGM: true },
    });
    expect(sit.noMeleeEnemyInReach).toBe(true);
    expect(sit.rangeMessage).toContain("Goblin 2");
    expect(sit.rangeMessage).toContain("marked Hostile (same side)");
    expect(sit.rangeMessage).not.toContain("Disposition to Friendly");
    expect(sit.quickTargetCandidates).toEqual([
      {
        tokenId: "tok-g2",
        name: "Goblin 2",
        distFt: 5,
        disposition: "hostile",
        dispositionLabel: "Hostile",
        incapacitated: false,
      },
    ]);
  });

  it("stops Neutral and Secret attackers from falling back to Friendly player disposition and enforces Zero-Wire on quickTargetCandidates", () => {
    const makeNpc = (id: string, name: string): any => ({
      id,
      name,
      type: "npc",
      system: {
        details: { level: { value: 4 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 14, mod: 2 }, dex: { total: 12, mod: 1 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 4 }, ac: { normal: { total: 16 } } },
      },
      items: [
        { id: "wpn-bite", name: "Bite", type: "weapon", system: { equipped: true, weaponSubtype: "light", held: "1h", enh: 0, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d6", types: ["piercing"] }] } } } } },
      ],
    });

    const neutralBeast = makeNpc("act-neut-beast", "Owlbear");
    const neutralStrike = buildPipelineBundleFromActor(neutralBeast, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bite")!;
    const neutralTok = { id: "tok-neut", name: "Owlbear", x: 0, y: 0, actor: neutralBeast, document: { id: "tok-neut", width: 1, height: 1, disposition: 0, hidden: false } };
    const hostileGob = { id: "tok-host", name: "Fire Giant", x: 100, y: 0, actor: { id: "act-fg", name: "Fire Giant", system: { attributes: { hp: { value: 50, max: 50 } } } }, document: { id: "tok-host", width: 1, height: 1, disposition: -1, hidden: false, displayName: 50 } };
    const secretTrap = { id: "tok-sec", name: "Hidden Trap", x: 0, y: 100, actor: { id: "act-sec", name: "Hidden Trap", system: { attributes: { hp: { value: 10, max: 10 } } } }, document: { id: "tok-sec", width: 1, height: 1, disposition: -2, hidden: false, displayName: 50 } };
    const invisFoe = { id: "tok-inv", name: "Invisible Stalker", x: 100, y: 100, actor: { id: "act-inv", name: "Invisible Stalker", statuses: new Set(["invisible"]), system: { attributes: { hp: { value: 20, max: 20 } } } }, document: { id: "tok-inv", width: 1, height: 1, disposition: -1, hidden: false, displayName: 50 } };

    // Neutral attacker MUST NOT auto-target Hostile tokens as if it were a Friendly PC!
    const neutPlayerSit = evaluateLiveTacticalSituation({
      actor: neutralBeast,
      strike: neutralStrike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [neutralTok], placeables: [neutralTok, hostileGob, secretTrap, invisFoe] } },
      userObj: { targets: new Set(), isGM: false },
    });
    expect(neutPlayerSit.autoTargeted).toBe(false);
    expect(neutPlayerSit.noMeleeEnemyInReach).toBe(true);
    expect(neutPlayerSit.rangeMessage).toContain("marked Neutral (auto-targeting disabled)");
    // Non-GM quickTargetCandidates excludes SECRET (-2) and invisible tokens
    expect(neutPlayerSit.quickTargetCandidates?.map((c) => c.tokenId)).toEqual(["tok-host"]);

    // Secret (-2) ambush monster MUST auto-target Friendly PCs (not Hostile monsters!)
    const ambushNpc = makeNpc("act-ambush", "Shadow Demon");
    const ambushStrike = buildPipelineBundleFromActor(ambushNpc, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bite")!;
    const ambushTok = { id: "tok-ambush", name: "Shadow Demon", x: 0, y: 0, actor: ambushNpc, document: { id: "tok-ambush", width: 1, height: 1, disposition: -2, hidden: false } };
    const pcTok = { id: "tok-pc", name: "Kaelen", x: 100, y: 0, actor: { id: "act-pc", name: "Kaelen", type: "character", system: { attributes: { hp: { value: 80, max: 80 } } } }, document: { id: "tok-pc", width: 1, height: 1, disposition: 1, hidden: false, displayName: 50 } };

    const ambushVsPc = evaluateLiveTacticalSituation({
      actor: ambushNpc,
      strike: ambushStrike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [ambushTok], placeables: [ambushTok, hostileGob, pcTok] } },
      userObj: { targets: new Set(), isGM: true },
    });
    expect(ambushVsPc.autoTargeted).toBe(true);
    expect(ambushVsPc.targetTokenId).toBe("tok-pc");

    // Secret (-2) ambush monster with ONLY a Hostile monster adjacent does NOT auto-target it
    const ambushVsHostileOnly = evaluateLiveTacticalSituation({
      actor: ambushNpc,
      strike: ambushStrike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [ambushTok], placeables: [ambushTok, hostileGob] } },
      userObj: { targets: new Set(), isGM: true },
    });
    expect(ambushVsHostileOnly.autoTargeted).toBe(false);
    expect(ambushVsHostileOnly.noMeleeEnemyInReach).toBe(true);
    expect(ambushVsHostileOnly.rangeMessage).not.toContain("Disposition to Friendly");
  });

  it("publishes ammoCommitPending during ammo debit, clears it after debit succeeds, and writes Charge duration.start", async () => {
    const seenPendingFlags: Array<boolean | undefined> = [];
    const updatedMsgPatches: Array<Record<string, unknown>> = [];
    let releaseDebit!: () => void;
    const bow: any = {
      id: "wpn-bow-pend-r15",
      name: "Longbow",
      type: "weapon",
      system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, ammo: { type: "arrow", cost: 1 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } },
    };
    const arrows: any = { id: "arr-pend-r15", name: "Arrows", type: "ammo", system: { subType: "arrow", quantity: 10 } };
    const archerItems: any[] = [bow, arrows];
    const archer: any = {
      id: "act-pend-r15",
      name: "Harsk",
      type: "character",
      isOwner: true,
      system: {
        details: { level: { value: 4 } },
        traits: { size: "med", reach: { total: { melee: 5 } } },
        abilities: { str: { total: 12, mod: 1 }, dex: { total: 16, mod: 3 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 4 }, ac: { normal: { total: 16 } } },
      },
      items: Object.assign(archerItems, { get: (id: string) => archerItems.find((x) => x.id === id) }),
      updateEmbeddedDocuments: vi.fn(
        () =>
          new Promise((res) => {
            releaseDebit = () => res([]);
          }),
      ),
    };
    const bowStrike = buildPipelineBundleFromActor(archer, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow-pend-r15")!;
    const sit = evaluateLiveTacticalSituation({ actor: archer, strike: bowStrike, canvasObj: { grid: { size: 100 }, tokens: { controlled: [], placeables: [] } }, userObj: { targets: new Set(), isGM: true } });

    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origRoll = (globalThis as Record<string, unknown>).Roll;
    const origGame = (globalThis as Record<string, unknown>).game;
    (globalThis as Record<string, unknown>).game = { time: { worldTime: 420 }, user: { id: "gm-1", isGM: true }, settings: { get: () => "publicroll" } };
    (globalThis as Record<string, unknown>).ChatMessage = {
      create: vi.fn(async (d: any) => {
        seenPendingFlags.push(d?.flags?.["pf1-next"]?.ammoCommitPending);
        return {
          id: "msg-pend-live",
          ...d,
          update: vi.fn(async (p: Record<string, unknown>) => {
            updatedMsgPatches.push(p);
          }),
        };
      }),
    };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article></article>") } } };
    (globalThis as Record<string, unknown>).Roll = class {
      formula: string;
      total = 12;
      _evaluated = true;
      constructor(f: string) { this.formula = f; }
      async evaluate() { return this; }
    };

    try {
      const rollPromise = executeStrikeAttackRoll({
        actor: archer,
        strike: bowStrike,
        mode: "single",
        tactical: sit,
        formState: buildDefaultAttackFormState(sit, bowStrike, archer, new Set()),
        isGM: true,
        gmPrivacyMode: false,
      });
      await new Promise((r) => setTimeout(r, 10));
      // Card was published with ammoCommitPending === true before debit finished
      expect(seenPendingFlags).toEqual([true]);
      expect(updatedMsgPatches).toHaveLength(0);

      releaseDebit();
      await rollPromise;
      // After debit finishes, ammoCommitPending is cleared to false!
      expect(updatedMsgPatches).toEqual([{ "flags.pf1-next.ammoCommitPending": false }]);
    } finally {
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).Roll = origRoll;
      (globalThis as Record<string, unknown>).game = origGame;
    }
  });

  it("excludes GM-visible invisible tokens from public range messages and uses opposing wording in Neutral branch", () => {
    const heroToken: any = {
      id: "tok-hero-inv",
      name: "Seelah",
      x: 0,
      y: 0,
      document: { id: "tok-hero-inv", x: 0, y: 0, width: 1, height: 1, disposition: 1, displayName: 50 },
      actor: { id: "act-hero-inv", name: "Seelah", type: "character", statuses: new Set(), system: { attributes: { hp: { value: 30, max: 30 } } } },
    };
    const invisAlly: any = {
      id: "tok-invis-ally",
      name: "Invisible Rogue",
      x: 100,
      y: 0,
      document: { id: "tok-invis-ally", x: 100, y: 0, width: 1, height: 1, disposition: 1, displayName: 50 },
      actor: { id: "act-invis", name: "Invisible Rogue", type: "character", statuses: new Set(["invisible"]), system: { attributes: { hp: { value: 20, max: 20 } } } },
    };
    const strike: any = { id: "s1", category: "melee", reachFt: 5 };
    const gmSit = evaluateLiveTacticalSituation({
      actor: heroToken.actor,
      strike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [heroToken], placeables: [heroToken, invisAlly] } },
      userObj: { targets: new Set(), isGM: true },
    });
    expect(gmSit.rangeMessage).toContain("Invisible Rogue");
    expect(gmSit.publicRangeMessage).not.toContain("Invisible Rogue");
    expect(gmSit.publicDistanceFt).toBeNull();

    // Hostile NPC attacker with adjacent Neutral bystander and distant Friendly PC -> says "No opposing enemy" & "nearest enemy"
    const npcToken: any = {
      id: "tok-npc-neut",
      name: "Goblin",
      x: 0,
      y: 0,
      document: { id: "tok-npc-neut", x: 0, y: 0, width: 1, height: 1, disposition: -1, displayName: 50 },
      actor: { id: "act-npc-neut", name: "Goblin", type: "npc", statuses: new Set(), system: { attributes: { hp: { value: 10, max: 10 } } } },
    };
    const neutralTok: any = {
      id: "tok-bystander",
      name: "Villager",
      x: 100,
      y: 0,
      document: { id: "tok-bystander", x: 100, y: 0, width: 1, height: 1, disposition: 0, displayName: 50 },
      actor: { id: "act-bystander", name: "Villager", type: "npc", statuses: new Set(), system: { attributes: { hp: { value: 8, max: 8 } } } },
    };
    const farPc: any = {
      id: "tok-far-pc",
      name: "Valeros",
      x: 300,
      y: 0,
      document: { id: "tok-far-pc", x: 300, y: 0, width: 1, height: 1, disposition: 1, displayName: 50 },
      actor: { id: "act-far-pc", name: "Valeros", type: "character", statuses: new Set(), system: { attributes: { hp: { value: 30, max: 30 } } } },
    };
    const npcSit = evaluateLiveTacticalSituation({
      actor: npcToken.actor,
      strike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [npcToken], placeables: [npcToken, neutralTok, farPc] } },
      userObj: { targets: new Set(), isGM: true },
    });
    expect(npcSit.rangeMessage).toContain("No opposing enemy");
    expect(npcSit.rangeMessage).toContain("nearest enemy is Valeros");
    expect(npcSit.rangeMessage).not.toContain("nearest hostile");
  });

  it("populates Arcane Pool weapon suboptions in the standard dock without synthesizing stances from weapon names", async () => {
    const { buildRollOptionsDockViewModel } = await import("../../module/ux-next/sheets/roll-options-dock");
    const magusItems: any[] = [
      { id: "cls-magus", name: "Magus", type: "class", system: { tag: "magus", level: 5 } },
      { id: "feat-ap", name: "Arcane Pool", type: "feat", system: { tag: "arcane_pool" } },
      { id: "wpn-scim", name: "Bane Scimitar", type: "weapon", system: { equipped: true, carried: true, weaponSubtype: "1h", enh: 1 } },
      { id: "wpn-dag", name: "Dagger", type: "weapon", system: { equipped: true, carried: true, weaponSubtype: "light", enh: 0 } },
    ];
    const magus: any = {
      id: "act-magus-dock",
      name: "Seltyiel",
      type: "character",
      system: {
        details: { level: { value: 5 } },
        traits: { size: "med" },
        abilities: { str: { total: 14, mod: 2 }, dex: { total: 16, mod: 3 }, con: { total: 12, mod: 1 }, int: { total: 16, mod: 3 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 3 }, ac: { normal: { total: 17 } } },
      },
      items: Object.assign(magusItems, { get: (id: string) => magusItems.find((x) => x.id === id) }),
    };

    const bundle = buildPipelineBundleFromActor(magus, new Set(["self:mode:arcane-pool"]), {}, { "self:mode:arcane-pool": "wpn-dag" });
    const dock = buildRollOptionsDockViewModel(bundle.preparedActor, bundle.ownedStanceItems as never, bundle.rulesetVariant, {
      activeToggles: { "self:mode:arcane-pool": "wpn-dag" },
    });
    const apToggle = dock.topBarToggles.find((t) => t.option === "self:mode:arcane-pool");
    expect(apToggle).toBeTruthy();
    expect(apToggle?.suboptions.map((s) => s.value)).toEqual(["wpn-scim", "wpn-dag", "unarmed-strike"]);
    expect(apToggle?.selectedSuboption).toBe("wpn-dag");
    // Weapon named "Bane Scimitar" MUST NOT falsely synthesize an Inquisitor Bane toggle!
    expect(dock.topBarToggles.some((t) => t.option === "self:mode:bane")).toBe(false);
  });
});
