import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { describe, expect, it } from "vitest";
import {
  assertProductionDist,
  bumpVersion,
  collectNextChangelogFragments,
  formatChangelogSection,
  isPf1NextFragment,
  packageRelease,
  parseSemver,
  stampManifestUrls,
// @ts-expect-error .mjs CLI script intentionally has no sibling .d.mts file.
} from "../../tools/release.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("public/system.json release manifest", () => {
  const manifestPath = path.join(ROOT, "public/system.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  it("parses cleanly and has required Foundry release metadata", () => {
    expect(manifest.id).toBe("pf1-next");
    expect(manifest.version).not.toBe("12.0.0-next.0");
    expect(() => parseSemver(manifest.version)).not.toThrow();
    expect(manifest.license).toBe("LICENSE.txt");
    expect(fs.existsSync(path.join(ROOT, manifest.license))).toBe(true);
    expect(manifest.compatibility?.minimum).toBe("14.370");
    expect(typeof manifest.url).toBe("string");
    expect(manifest.url).toMatch(/^https:\/\/github\.com\//);
    expect(typeof manifest.manifest).toBe("string");
    expect(manifest.manifest).toMatch(/\/system\.json$/);
    expect(typeof manifest.download).toBe("string");
    const escapedVersion = manifest.version.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
    expect(manifest.download).toMatch(new RegExp(`pf1-next-${escapedVersion}\\.zip$`));
    expect(typeof manifest.bugs).toBe("string");
    expect(typeof manifest.changelog).toBe("string");
    expect(manifest.description).toContain("Community Use Policy");
  });

  it("credits upstream authors without ambiguous Discord contacts", () => {
    expect(Array.isArray(manifest.authors)).toBe(true);
    for (const author of manifest.authors) {
      expect(author.discord).toBeUndefined();
    }
    const upstream = manifest.authors.filter((a: { name?: string }) => a.name?.includes("upstream"));
    expect(upstream.length).toBeGreaterThanOrEqual(4);
  });

  it("does not recommend incompatible pf1-only modules", () => {
    const recommends = manifest.relationships?.recommends ?? [];
    expect(recommends).toEqual([]);
  });
});

describe("README.md legal & migration docs", () => {
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");

  it("includes the Paizo Community Use Policy notice and provenance flag", () => {
    expect(readme).toContain("Paizo's Community Use Policy");
    expect(readme).toContain("paizo.com/communityuse");
    expect(readme).toContain("not published, endorsed, or specifically approved by Paizo Inc.");
    expect(readme).toContain('"original_book_verified": false');
  });

  it("uses the pf1-next.rulesetVariant namespace and documents pf1eNext.compat macro", () => {
    expect(readme).toContain("pf1-next.rulesetVariant");
    expect(readme).not.toContain("pf1.rulesetVariant");
    expect(readme).toContain("pf1eNext.compat.previewImportMigration");
    expect(readme).toContain("pf1eNext.compat.importPf1Actor");
  });
});

describe("tools/release.mjs helpers", () => {
  it("handles prerelease, patch, minor, and major semver bumps", () => {
    expect(bumpVersion("0.1.0-alpha.1", "prerelease")).toBe("0.1.0-alpha.2");
    expect(bumpVersion("0.1.0-alpha.2", "patch")).toBe("0.1.0");
    expect(bumpVersion("0.1.0-alpha.2", "prerelease", { preid: "beta" })).toBe("0.1.0-beta.1");
    expect(bumpVersion("0.1.0", "prerelease")).toBe("0.1.1-alpha.1");
    expect(bumpVersion("0.1.0", "patch")).toBe("0.1.1");
    expect(bumpVersion("0.1.0-alpha.2", "minor")).toBe("0.2.0");
    expect(bumpVersion("0.1.2", "major")).toBe("1.0.0");
    expect(() => bumpVersion("not-a-version", "patch")).toThrow(/Invalid semver/);
  });

  it("stamps GitHub release URLs cleanly without mutating input", () => {
    const base = {
      id: "pf1-next",
      version: "0.1.0-alpha.1",
      url: "https://github.com/OWNER/pf1e-next",
    };
    const stamped = stampManifestUrls(base, {
      repoUrl: "https://github.com/example/pf1e-next.git/",
      version: "0.1.0-alpha.2",
      tag: "v0.1.0-alpha.2",
    });

    expect(base.version).toBe("0.1.0-alpha.1");
    expect(stamped.version).toBe("0.1.0-alpha.2");
    expect(stamped.url).toBe("https://github.com/example/pf1e-next");
    expect(stamped.manifest).toBe("https://github.com/example/pf1e-next/releases/latest/download/system.json");
    expect(stamped.download).toBe(
      "https://github.com/example/pf1e-next/releases/download/v0.1.0-alpha.2/pf1-next-0.1.0-alpha.2.zip",
    );
    expect(stamped.bugs).toBe("https://github.com/example/pf1e-next/issues");
    expect(stamped.changelog).toBe("https://github.com/example/pf1e-next/blob/main/CHANGELOG.md");
  });

  it("skips upstream pf1 changelog fragments in changelogs/unreleased/", async () => {
    expect(isPf1NextFragment("1361-spellbooks_1.json", { type: "Bug Fixes", message: "legacy" })).toBe(false);
    expect(isPf1NextFragment("pf1-next_turn-fix.json", { type: "Bug Fixes", message: "next" })).toBe(true);
    expect(isPf1NextFragment("custom.json", { system: "pf1-next", type: "Changelog", message: "next" })).toBe(true);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pf1-next-cl-test-"));
    try {
      const upstreamDir = path.join(tmp, "unreleased");
      const nextDir = path.join(tmp, "pf1-next-unreleased");
      fs.mkdirSync(upstreamDir, { recursive: true });
      fs.mkdirSync(nextDir, { recursive: true });
      fs.writeFileSync(
        path.join(upstreamDir, "1361-spellbooks_1.json"),
        JSON.stringify({ type: "Bug Fixes", message: "Upstream legacy bug" }),
      );
      fs.writeFileSync(
        path.join(nextDir, "alpha-1.json"),
        JSON.stringify({ type: "Changelog", message: "Initial PF1e-Next alpha release", issue: "12" }),
      );

      const collected = await collectNextChangelogFragments({ upstreamDir, nextDir });
      expect(collected.skippedUpstreamCount).toBe(1);
      expect(collected.fragments).toHaveLength(1);
      expect(collected.fragments[0].content.message).toBe("Initial PF1e-Next alpha release");

      const section = formatChangelogSection("0.1.0-alpha.1", collected.fragments, {
        date: "2026-12-20",
        repoUrl: "https://github.com/example/pf1e-next",
      });
      expect(section).toContain("Initial PF1e-Next alpha release");
      expect(section).toContain("https://github.com/example/pf1e-next/issues/12");
      expect(section).not.toContain("Upstream legacy bug");
      expect(section).not.toContain("gitlab.com");
    }
    finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects dev builds and accepts clean production dist/ outputs", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pf1-next-dist-test-"));
    try {
      fs.mkdirSync(path.join(tmp, "packs"), { recursive: true });
      fs.mkdirSync(path.join(tmp, "next-overrides"), { recursive: true });
      fs.writeFileSync(path.join(tmp, "next-overrides/manifest.json"), JSON.stringify({ schemaVersion: "1.0.0", files: {} }));
      fs.writeFileSync(path.join(tmp, "CREDITS.md"), "Credits");
      fs.writeFileSync(path.join(tmp, "LICENSE.txt"), "GPL");
      fs.writeFileSync(path.join(tmp, "OGL.txt"), "OGL");
      fs.writeFileSync(
        path.join(tmp, "system.json"),
        JSON.stringify({ id: "pf1-next", version: "0.1.0-alpha.1" }),
      );
      fs.writeFileSync(path.join(tmp, "pf1.mjs"), 'console.debug("%cPF1 - Development Mode%c");');

      await expect(assertProductionDist(tmp, "0.1.0-alpha.1")).rejects.toThrow(/dev marker/i);

      fs.writeFileSync(path.join(tmp, "pf1.mjs"), "export const ready = true;");
      await expect(assertProductionDist(tmp, "0.1.0-alpha.1")).resolves.toMatchObject({
        manifest: { id: "pf1-next", version: "0.1.0-alpha.1" },
      });
      await expect(assertProductionDist(tmp, "0.2.0")).rejects.toThrow(/does not match expected version/);

      // Wave 14 (#56.W14.10): reject missing CREDITS.md or next-overrides/manifest.json
      fs.unlinkSync(path.join(tmp, "CREDITS.md"));
      await expect(assertProductionDist(tmp, "0.1.0-alpha.1")).rejects.toThrow(/CREDITS\.md/);
      fs.writeFileSync(path.join(tmp, "CREDITS.md"), "Credits");
      fs.unlinkSync(path.join(tmp, "next-overrides/manifest.json"));
      await expect(assertProductionDist(tmp, "0.1.0-alpha.1")).rejects.toThrow(/next-overrides\/manifest\.json/);
    }
    finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("packages clean root-level zip entries without leading ./ prefixes", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pf1-next-pkg-test-"));
    try {
      const distDir = path.join(tmp, "dist");
      const outDir = path.join(tmp, "release");
      fs.mkdirSync(path.join(distDir, "packs"), { recursive: true });
      fs.mkdirSync(path.join(distDir, "next-overrides"), { recursive: true });
      fs.writeFileSync(path.join(distDir, "next-overrides/manifest.json"), JSON.stringify({ schemaVersion: "1.0.0", files: {} }));
      fs.writeFileSync(path.join(distDir, "CREDITS.md"), "Credits");
      fs.writeFileSync(path.join(distDir, "LICENSE.txt"), "GPL");
      fs.writeFileSync(path.join(distDir, "OGL.txt"), "OGL");
      fs.writeFileSync(path.join(distDir, "pf1.mjs"), "export const ready = true;");
      fs.writeFileSync(
        path.join(distDir, "system.json"),
        JSON.stringify({ id: "pf1-next", version: "0.1.0-alpha.1" }),
      );

      const result = await packageRelease({
        distDir,
        outDir,
        repoUrl: "https://github.com/example/pf1e-next",
        version: "0.1.0-alpha.1",
        tag: "v0.1.0-alpha.1",
      });
      const entries = execFileSync("unzip", ["-Z1", result.zipPath], { encoding: "utf8" })
        .trim()
        .split("\n")
        .filter(Boolean);
      expect(entries).toContain("system.json");
      expect(entries).toContain("pf1.mjs");
      expect(entries.some((entry) => entry.startsWith("./"))).toBe(false);
    }
    finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
