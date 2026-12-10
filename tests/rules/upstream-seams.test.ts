import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { validateRuleElement } from "../../module/rules/index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

describe("Upstream Integration Seams (RE-005, RE-006, RE-014, RE-015, RE-025, BaseItemModel, ActorPF)", () => {
  it("BaseItemModel defines validated optional rules array field defaulting to []", () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, "module/models/item/abstract/base-item-model.mjs"),
      "utf8",
    );

    expect(src).toContain('import { validateRuleElement } from "@root/rules/index.ts"');
    expect(src).toContain("rules: new fields.ArrayField(");
    expect(src).toContain("validate: (value) => validateRuleElement(value).valid");
    expect(src).toContain("initial: () => []");
    expect(src).toContain("if (!source.rules?.length) delete source.rules;");
    expect(src).toContain('if ("rules" in this.schema.fields)');

    // Verify validator callback accepts valid rules and rejects malformed rules
    expect(validateRuleElement({ key: "FlatModifier", selector: "ac", value: 2, bonusType: "deflection" }).valid).toBe(true);
    expect(validateRuleElement({ key: "FlatModifier", selector: "ac", value: 2, bonusType: "bogus" }).valid).toBe(false);
  });

  it("BaseCharacterModel fixes RE-005, RE-006, RE-014, RE-015, and RE-025 in-place", () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, "module/models/actor/abstract/base-character-model.mjs"),
      "utf8",
    );

    // RE-005: _prepareNaturalReach preserves reach modifiers instead of overwriting reach.total
    expect(src).toContain("const meleeDelta = prevMelee - prevBaseMelee;");
    expect(src).toContain("reach.base.melee + meleeDelta");
    expect(src).not.toContain("reach.total = { ...reach.base };");

    // RE-014: Reflex save checks refAbl (not abl)
    expect(src).toContain("const refAbl = this.attributes.savingThrows.ref.ability;\n    if (refAbl) {");
    expect(src).not.toContain("const refAbl = this.attributes.savingThrows.ref.ability;\n    if (abl) {");

    // RE-025: Single highest-total armor/shield per target (no max(base)+max(enh) mixing)
    expect(src).toContain("const bestArmorByTarget = { aac: null, sac: null };");
    expect(src).toContain("for (const best of Object.values(bestArmorByTarget))");

    // RE-006: _propagateAcPenaltiesToCmd + getChangeTargets penalty handling
    expect(src).toContain("_propagateAcPenaltiesToCmd()");
    expect(src).toContain("this._propagateAcPenaltiesToCmd();");

    // RE-015: loseDexToAC clamps cmdDexAblMod and strips positive dodge bonuses targeting cmd
    expect(src).toContain("cmdDexAblMod = Math.min(cmdDexAblMod, 0);");
    expect(src).toContain('ch.target === "cmd"');
    expect(src).toContain('ch.type === "dodge"');
  });

  it("ActorPF wires non-breaking pf1eNext preparation hook and server-side damage defense seam without class fields", () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, "module/documents/actor.mjs"),
      "utf8",
    );

    expect(src).toContain('from "@root/rules/index.ts"');
    expect(src).toContain("this._preparePf1eNext();");
    expect(src).toContain("resolveDamageDefenses(instances = [], options = {})");
    expect(src).toContain("options.defenseBreakdown = breakdown;");
    expect(src).toContain("options.amplification");
    expect(src).toContain('Hooks?.callAll?.("pf1.actor.preparePf1eNext"');
    // Must define pf1eNext via Object.defineProperties (never instance class field on ActorPF)
    expect(src).toContain("pf1eNext: {");
    expect(src).not.toMatch(/^\s*pf1eNext\s*=/m);
  });
});
