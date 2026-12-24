import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("PF1e-Next UI Design System & Visual Showcase Integrity", () => {
  it("bundles every CSS sheet listed in css/next/_index.css without missing imports", () => {
    const indexPath = path.join(ROOT, "css/next/_index.css");
    const content = fs.readFileSync(indexPath, "utf8");
    const imports = [...content.matchAll(/@import\s+"([^"]+)"(?:\s+layer\([^)]+\))?;/g)]
      .map((m) => m[1])
      .filter((rel): rel is string => typeof rel === "string");

    expect(imports.length).toBeGreaterThanOrEqual(9);
    expect(imports).toContain("reset.css");
    expect(imports).toContain("tokens.css");
    expect(imports).toContain("foundry-theme.css");
    expect(imports.indexOf("reset.css")).toBeLessThan(imports.indexOf("tokens.css"));
    expect(imports).not.toContain("character-sheet.css");
    expect(imports).toContain("builder.css");
    expect(imports).toContain("gm-cockpit.css");
    expect(imports).toContain("creative-magic.css");
    expect(imports).toContain("inspector.css");

    for (const rel of imports) {
      const full = path.join(ROOT, "css/next", rel);
      expect(fs.existsSync(full), `Missing CSS stylesheet: ${rel}`).toBe(true);
    }

    const tokensCss = fs.readFileSync(path.join(ROOT, "css/next/tokens.css"), "utf8");
    expect(tokensCss).toContain("--pf1n-rollable: #6eb8cc");
    expect(tokensCss).toContain("--pf1n-charname: #193f48");
    expect(tokensCss).not.toContain("#efe9dc");
    expect(tokensCss).not.toContain("#dca650");
  });

  it("generates all 9 dark and light UI screens with zero clutter on the default Play Sheet", () => {
    const stdout = execFileSync(process.execPath, [path.join(ROOT, "tools/render_ui_showcase.mjs")], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(stdout).toContain("9 screens");
    expect(fs.existsSync(path.join(ROOT, "sandbox/ui-showcase.html"))).toBe(true);

    const previewsDir = path.join(ROOT, "sandbox/previews");
    const expectedScreens = [
      "01_play_sheet",
      "02_chat_cards",
      "03_npc_compact",
      "04_gm_cockpit",
      "05_metamagic_and_inspector",
      "06_creative_magic",
      "07_builder_archetypes",
      "08_builder_feats_advisor",
      "09_sheet_buffs_spells",
    ];

    for (const id of expectedScreens) {
      for (const theme of ["dark", "light"]) {
        const htmlPath = path.join(previewsDir, `${id}.${theme}.html`);
        expect(fs.existsSync(htmlPath), `Missing preview: ${id}.${theme}.html`).toBe(true);
        const html = fs.readFileSync(htmlPath, "utf8");
        expect(html).toContain(`class="theme-${theme}"`);
        expect(html).toContain("--pf1n-bg-surface");
      }
    }

    // Strict Zero-Clutter invariant on the active Play Sheet screen:
    // No hover title tooltips, no Bench-Pressing badges, no arbitrary modifier counts.
    const playSheetHtml = fs.readFileSync(
      path.join(previewsDir, "01_play_sheet.dark.html"),
      "utf8",
    );
    const playSheetBody = playSheetHtml.slice(playSheetHtml.indexOf("<main"));
    expect(playSheetBody).not.toContain("pf1-next-grade-dot");
    expect(playSheetBody).not.toContain("NOT RECOMMENDED");
    expect(playSheetBody).not.toMatch(/\btitle="/);
    expect(playSheetBody).not.toMatch(/\d+\s+active\s+(rules|modifiers|buffs)/i);
  });

  it("preserves independent system ID, licenses, and original_book_verified provenance", () => {
    const systemJson = JSON.parse(
      fs.readFileSync(path.join(ROOT, "public/system.json"), "utf8"),
    ) as { id: string; title: string };
    expect(systemJson.id).toBe("pf1-next");
    expect(fs.existsSync(path.join(ROOT, "LICENSE.txt"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "OGL.txt"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "CREDITS.md"))).toBe(true);

    const compilerReport = JSON.parse(
      fs.readFileSync(path.join(ROOT, "out/compiler_coverage_report.json"), "utf8"),
    ) as { original_book_verified: boolean };
    expect(compilerReport.original_book_verified).toBe(false);
  });
});
