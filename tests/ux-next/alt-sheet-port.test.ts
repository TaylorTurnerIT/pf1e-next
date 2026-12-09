import { describe, expect, it } from "vitest";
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
  buildPipelineBundleFromActor,
  computeAttackDialogPreview,
  evaluateLiveTacticalSituation,
  executeStrikeAttackRoll,
  extractStrikeItemInput,
  resolveWeaponDamageFormula,
} from "../../module/applications/actor/alt-tactical-bridge.mjs";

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

    const combinedHandlersSrc = `${mixinSrc}\n${baseCharSrc}\n${actorSheetSrc}\n${settingsSrc}`;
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
    const makeActor = (id: string, name: string, feats: string[] = []) => ({
      id,
      name,
      system: {
        traits: { size: { base: "med", value: 4 }, stature: "tall", reach: { total: { melee: 5 } } },
        attributes: { ac: { normal: { total: 18 }, touch: { total: 12 }, flatFooted: { total: 16 } }, cmd: { total: 20, flatFootedTotal: 18 }, hp: { value: 60 } },
      },
      items: feats.map((f, idx) => ({ id: `${id}-f-${idx}`, name: f, type: "feat", system: {} })),
      statuses: new Set(),
    });

    const seelahActor = makeActor("seelah", "Seelah");
    const dummyActor = makeActor("dummy", "Test Dummy");
    const allyActor = makeActor("valeros", "Valeros");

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
    expect(execResult.resolution.attacks).toHaveLength(3);
    expect(execResult.cardContext.attacks).toHaveLength(3);
    expect(execResult.cardContext.targetName).toBe("Test Dummy");
  });
});
