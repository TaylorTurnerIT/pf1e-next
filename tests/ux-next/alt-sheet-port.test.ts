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
  });
});
