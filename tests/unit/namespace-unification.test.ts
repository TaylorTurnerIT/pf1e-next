import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const MODULE_DIR = path.join(REPO_ROOT, "module");

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.(mjs|js|ts)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function toRel(fullPath: string): string {
  return path.relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
}

function stripLineAndBlockComments(src: string): string {
  // Replace block and line comments while preserving line structure for readable failure messages.
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, (match) => match.replace(/[^\n]/g, " "));
}

/**
 * Explicit allowlist for legacy read-only compatibility or migration-only code paths.
 * Keep this list minimal — active runtime writes and settings registrations MUST use `"pf1-next"`.
 */
const SETTINGS_LEGACY_ALLOWLIST = new Set<string>([
  "module/migration/setting-migration.mjs",
]);

const FLAG_WRITE_LEGACY_ALLOWLIST = new Set<string>([
  // Migration modules intentionally operate on legacy `flags.pf1.*` data being migrated into `flags.pf1-next.*`.
  "module/migration/ae-migration.mjs",
  "module/migration/item-migration.mjs",
  "module/migration/token-migration.mjs",
  "module/migration/actor-migration.mjs",
  "module/migration/chat-migration.mjs",
  // Quench test explicitly exercises legacy `flags.pf1` migration fixtures.
  "module/test/migration.test.mjs",
]);

describe("PF1e-Next Option A Namespace Unification (\"pf1-next\")", () => {
  const sourceFiles = walkSourceFiles(MODULE_DIR);

  it("has zero stray game.settings.(register|registerMenu|get|set|has)(\"pf1\", ...) calls in module/", () => {
    const reSettingsCall =
      /settings\??\.(register|registerMenu|get|set|has)(?:\?\.)?\(\s*["']pf1["']/g;
    const reSettingsDotLookup =
      /settings\??\.settings\??\.(get|has)(?:\?\.)?\(\s*[`"']pf1\./g;

    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const rel = toRel(file);
      if (SETTINGS_LEGACY_ALLOWLIST.has(rel)) continue;
      const code = stripLineAndBlockComments(fs.readFileSync(file, "utf8"));
      const m1 = code.match(reSettingsCall);
      const m2 = code.match(reSettingsDotLookup);
      if (m1 || m2) {
        offenders.push(`${rel}: ${[...(m1 ?? []), ...(m2 ?? [])].join(", ")}`);
      }
    }

    expect(offenders).toEqual([]);
  });

  it("has zero active writes to the legacy \"pf1\" flag namespace in module/", () => {
    const reSetFlag = /setFlag(?:\?\.)?\(\s*["']pf1["']/g;
    const reSetProperty =
      /setProperty\([^,]+,\s*["']flags\.pf1\.[^"']+["']\s*,(?!\s*_del\b)/g;
    const reObjFlagWrite =
      /flags\s*:\s*\{\s*pf1\s*:\s*\{(?!\s*[a-zA-Z0-9_]+\s*:\s*_del\s*\})/gs;
    const reDotFlagAssign =
      /["']flags\.pf1\.[^"']+["']\s*:(?!\s*(?:_del|null)\b)/g;

    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const rel = toRel(file);
      if (FLAG_WRITE_LEGACY_ALLOWLIST.has(rel)) continue;
      const code = stripLineAndBlockComments(fs.readFileSync(file, "utf8"));
      const matches = [
        ...(code.match(reSetFlag) ?? []),
        ...(code.match(reSetProperty) ?? []),
        ...(code.match(reObjFlagWrite) ?? []),
        ...(code.match(reDotFlagAssign) ?? []),
      ];
      if (matches.length > 0) {
        offenders.push(`${rel}: ${matches.map((m) => m.replace(/\s+/g, " ")).join(" | ")}`);
      }
    }

    expect(offenders).toEqual([]);
  });

  it("prefers \"pf1-next\" with safe legacy \"pf1\" read fallback on active actor/item/container paths", () => {
    const actorSrc = fs.readFileSync(path.join(REPO_ROOT, "module/documents/actor.mjs"), "utf8");
    expect(actorSrc).toContain('this.flags?.["pf1-next"]?.rollOptions ?? this.flags?.pf1?.rollOptions ?? {}');
    expect(actorSrc).toContain('this.flags?.["pf1-next"]?.choices ?? this.flags?.pf1?.choices ?? {}');
    expect(actorSrc).toContain('this.prototypeToken.flags?.["pf1-next"]?.staticSize ?? this.prototypeToken.flags?.pf1?.staticSize ?? false');

    const itemSrc = fs.readFileSync(path.join(REPO_ROOT, "module/documents/item.mjs"), "utf8");
    expect(itemSrc).toContain('this.flags?.["pf1-next"]?.container ?? this.flags?.pf1?.container');
    expect(itemSrc).toContain('entry.flags?.["pf1-next"]?.container ?? entry.flags?.pf1?.container');

    const containersSrc = fs.readFileSync(path.join(REPO_ROOT, "module/utils/containers.mjs"), "utf8");
    expect(containersSrc).toContain('entry.flags?.["pf1-next"]?.container ?? entry.flags?.pf1?.container');
    expect(containersSrc).toContain('foundry.utils.setProperty(itemData, "flags.pf1-next.container", parentId)');
    expect(containersSrc).toContain('foundry.utils.setProperty(updateData, "flags.pf1-next.container", target.id)');
    expect(containersSrc).toContain('foundry.utils.setProperty(itemData, "flags.pf1-next.container", parent.id)');

    const formulaSrc = fs.readFileSync(path.join(REPO_ROOT, "module/rules/formula.ts"), "utf8");
    expect(formulaSrc).toContain("flags\\.pf1(?:-next)?\\.choices\\.");
  });

  it("interpolates both flags.pf1-next.choices and legacy flags.pf1.choices templates", async () => {
    const { interpolateChoiceTemplate } = await import("../../module/rules/formula");
    const choices = { combatStyle: "archery", bonusFeat: "power-attack" };
    expect(interpolateChoiceTemplate("Compendium.pf1-next.feats.Item.{item|flags.pf1-next.choices.combatStyle}", choices))
      .toBe("Compendium.pf1-next.feats.Item.archery");
    expect(interpolateChoiceTemplate("Compendium.pf1.feats.Item.{item|flags.pf1.choices.bonusFeat}", choices))
      .toBe("Compendium.pf1.feats.Item.power-attack");
  });

  it("reads active rulesetVariant from \"pf1-next\" first with legacy fallback", async () => {
    const { resolveActiveRulesetVariant } = await import("../../module/applications/actor/alt-tactical-bridge.mjs");
    const origGame = (globalThis as Record<string, unknown>).game;
    try {
      (globalThis as Record<string, unknown>).game = {
        settings: {
          get: (ns: string, key: string) => {
            if (ns === "pf1-next" && key === "rulesetVariant") return "eitr_2021";
            if (ns === "pf1" && key === "rulesetVariant") return "paizo_1pp";
            throw new Error(`Unexpected setting ${ns}.${key}`);
          },
        },
      };
      expect(resolveActiveRulesetVariant()).toBe("eitr_2021");
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
    }
  });

  it("closes pf1-interaction-blocker when systemMigrationVersion matches MIGRATION_SCHEMA_VERSION", () => {
    const settingsSrc = fs.readFileSync(path.join(REPO_ROOT, "module/settings.mjs"), "utf8");
    const blockMatch = settingsSrc.match(/register\(PF1CONST\.SYSTEM_ID,\s*"systemMigrationVersion",\s*\{[\s\S]*?\}\);/);
    expect(blockMatch).not.toBeNull();
    expect(blockMatch![0]).toContain("if (value === PF1CONST.MIGRATION_SCHEMA_VERSION)");
    expect(blockMatch![0]).not.toContain("value === game.system.version");
  });

  it("clears legacy flags.pf1 boolean flags when unchecked in TokenDocumentPF#_preUpdate", async () => {
    const prevDel = (globalThis as Record<string, unknown>)._del;
    const prevFoundry = (globalThis as Record<string, unknown>).foundry;
    const delSentinel = Symbol("_del");
    (globalThis as Record<string, unknown>)._del = delSentinel;
    (globalThis as Record<string, unknown>).foundry = {
      documents: {
        TokenDocument: class BaseTokenDoc {
          async _preUpdate() {
            return true;
          }
        },
      },
    };
    try {
      // @ts-expect-error -- PF1 document .mjs module
      const { TokenDocumentPF } = await import("../../module/documents/token.mjs");
      const tokenLike = {
        flags: {
          "pf1-next": { staticSize: true },
          pf1: { staticSize: true, disableLowLight: true },
        },
      };
      const changed: Record<string, unknown> = {
        flags: {
          "pf1-next": { staticSize: false, disableLowLight: false, customVisionRules: false },
        },
      };
      await TokenDocumentPF.prototype._preUpdate.call(tokenLike, changed, {}, {});
      const changedFlags = changed.flags as Record<string, Record<string, unknown>>;
      expect(changedFlags["pf1-next"]).toEqual({
        staticSize: delSentinel,
        disableLowLight: delSentinel,
        customVisionRules: delSentinel,
      });
      // Legacy backup entries present on the token are also deleted to avoid resurrecting `true` on fallback reads.
      expect(changedFlags.pf1).toEqual({
        staticSize: delSentinel,
        disableLowLight: delSentinel,
      });
    } finally {
      (globalThis as Record<string, unknown>)._del = prevDel;
      (globalThis as Record<string, unknown>).foundry = prevFoundry;
    }
  });
});
