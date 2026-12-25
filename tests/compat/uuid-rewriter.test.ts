import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import * as yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { assertFuzz } from "../fuzz/_fuzz-config";

import {
  UuidRewriter,
  rewriteDocumentUuids,
  rewriteStringReferences,
} from "../../module/compat/index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

function loadPackYaml<T = Record<string, unknown>>(relativePath: string): T {
  const fullPath = path.join(REPO_ROOT, relativePath);
  return yaml.load(fs.readFileSync(fullPath, "utf8")) as T;
}

describe("UuidRewriter", () => {
  it("rewrites Compendium.pf1.*, systems/pf1/, and legacy @Compendium[pf1.*] without mutating input", () => {
    const input = {
      name: "Test Item",
      img: "systems/pf1/icons/feats/power-attack.jpg",
      _stats: {
        compendiumSource: "Compendium.pf1.feats.Item.FUW5mIXHNBBIQ1Sq",
      },
      system: {
        description: {
          value:
            '<p><img src="systems/pf1/icons/skills/red_28.jpg">Cast @UUID[Compendium.pf1.spells.Item.s9amdo5398alb5p0]{Haste} or @Compendium[pf1.spells.e4v1uv8hexeu9sxj]{Fireball}.</p>',
        },
        links: {
          supplements: [
            { uuid: "Compendium.pf1.buffs.Item.NWImcWGTjCtw1Zf0" },
          ],
        },
      },
    };
    const originalCopy = structuredClone(input);

    const result = rewriteDocumentUuids(input);

    // Input is never mutated
    expect(input).toEqual(originalCopy);

    expect(result.value.img).toBe("systems/pf1-next/icons/feats/power-attack.jpg");
    expect(result.value._stats.compendiumSource).toBe(
      "Compendium.pf1-next.feats.Item.FUW5mIXHNBBIQ1Sq",
    );
    expect(result.value.system.description.value).toContain(
      'src="systems/pf1-next/icons/skills/red_28.jpg"',
    );
    expect(result.value.system.description.value).toContain(
      "@UUID[Compendium.pf1-next.spells.Item.s9amdo5398alb5p0]{Haste}",
    );
    expect(result.value.system.description.value).toContain(
      "@UUID[Compendium.pf1-next.spells.Item.e4v1uv8hexeu9sxj]{Fireball}",
    );
    expect(result.value.system.links.supplements[0]?.uuid).toBe(
      "Compendium.pf1-next.buffs.Item.NWImcWGTjCtw1Zf0",
    );

    expect(result.rewrittenCount).toBe(6);
    expect(result.brokenCount).toBe(0);

    // Strictly idempotent on second pass
    const secondPass = rewriteDocumentUuids(result.value);
    expect(secondPass.rewrittenCount).toBe(0);
    expect(secondPass.brokenCount).toBe(0);
    expect(secondPass.value).toEqual(result.value);
  });

  it("flags and repairs real broken Compendium.pf1.commonbuffs.* links from audited packs YAML", () => {
    const feyBoon = loadPackYaml<Record<string, unknown>>(
      "packs/spells/transmutation/fey-boon.JYgzYISWlo5CQQg3.yaml",
    );
    const plainsDomain = loadPackYaml<Record<string, unknown>>(
      "packs/class-abilities/domains/druid-domains/terrain-domains/plains-domain.EaEChcxSrf891q0P.yaml",
    );

    const feyRes = rewriteDocumentUuids(feyBoon);
    expect(feyRes.brokenLinks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pack: "commonbuffs",
          reason: "legacy-renamed-pack",
          repaired: true,
          suggestedPack: "buffs",
          original: "Compendium.pf1.commonbuffs.NWImcWGTjCtw1Zf0",
          suggestedReplacement: "Compendium.pf1-next.buffs.NWImcWGTjCtw1Zf0",
        }),
      ]),
    );
    expect(JSON.stringify(feyRes.value)).toContain(
      "Compendium.pf1-next.buffs.NWImcWGTjCtw1Zf0",
    );
    expect(JSON.stringify(feyRes.value)).not.toContain("Compendium.pf1.commonbuffs");

    const plainsRes = rewriteDocumentUuids(plainsDomain, {
      remapLegacyPackNames: false,
    });
    expect(plainsRes.brokenLinks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pack: "commonbuffs",
          reason: "legacy-renamed-pack",
          repaired: false,
          suggestedPack: "buffs",
        }),
      ]),
    );
  });

  it("rewrites real Goblin Alchemist actor and Ultimate Equipment @Compendium scroll table cleanly", () => {
    const goblinAlchemist = loadPackYaml<Record<string, unknown>>(
      "packs/basic-monsters/goblin-alchemist.VTkTFJcOG7KjXxIH.yaml",
    );
    const scrolls = loadPackYaml<Record<string, unknown>>(
      "packs/ultimate-equipment/common-level-4-divine-scrolls.RNrVll5rxHRbCQR3.yaml",
    );

    const goblinRes = rewriteDocumentUuids(goblinAlchemist);
    expect(goblinRes.rewrittenCount).toBeGreaterThan(20);
    // Goblin Alchemist embeds pf1e-rules links, which get flagged & repaired to rules
    expect(
      goblinRes.brokenLinks.some(
        (b) => b.pack === "pf1e-rules" && b.suggestedPack === "rules" && b.repaired,
      ),
    ).toBe(true);
    expect(JSON.stringify(goblinRes.value)).not.toContain("systems/pf1/");
    expect(JSON.stringify(goblinRes.value)).not.toContain("Compendium.pf1.");

    const scrollsRes = rewriteDocumentUuids(scrolls);
    expect(scrollsRes.rewrittenCount).toBeGreaterThan(10);
    expect(JSON.stringify(scrollsRes.value)).not.toContain("@Compendium[pf1.");
    expect(JSON.stringify(scrollsRes.value)).toContain(
      "@UUID[Compendium.pf1-next.spells.Item.",
    );
  });

  it("preserves pf-content / pf1-content by default and supports optional remapping", () => {
    const sample = {
      desc:
        "@UUID[Compendium.pf-content.pf-feats.Item.HdLIUDhskAwWcRBZ]{Cleaving Finish} " +
        "and @UUID[Compendium.pf1-content.pf-wondrous.Item.AbCd1234]{Custom Cloak} " +
        "and @Compendium[pf1-content.pf-buffs.XyZ98765]{Heroism}",
    };

    const preserved = rewriteDocumentUuids(sample);
    expect(preserved.rewrittenCount).toBe(0);
    expect(preserved.value).toEqual(sample);
    expect(preserved.preservedExternalRefs).toHaveLength(3);

    const rewriter = new UuidRewriter({
      pfContentMode: "remap",
      pfContentTargetNamespace: "pf1-next",
      pfContentPackMap: {
        "pf-feats": "feats",
        "pf-wondrous": "items",
        "pf-buffs": "buffs",
      },
    });
    const remapped = rewriter.rewriteDocument(sample);
    expect(remapped.rewrittenCount).toBe(3);
    expect(remapped.value.desc).toContain(
      "@UUID[Compendium.pf1-next.feats.Item.HdLIUDhskAwWcRBZ]{Cleaving Finish}",
    );
    expect(remapped.value.desc).toContain(
      "@UUID[Compendium.pf1-next.items.Item.AbCd1234]{Custom Cloak}",
    );
    expect(remapped.value.desc).toContain(
      "@UUID[Compendium.pf1-next.buffs.Item.XyZ98765]{Heroism}",
    );
  });

  it("flags unknown pf1 packs and malformed UUIDs", () => {
    const res = rewriteStringReferences(
      "See Compendium.pf1.deleted-homebrew.Item.abc123 and Compendium.pf1.spells and @Compendium[pf1.feats]",
      "system.description.value",
    );
    expect(res.brokenLinks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pack: "deleted-homebrew",
          reason: "unknown-pf1-pack",
          repaired: false,
        }),
        expect.objectContaining({
          pack: "spells",
          reason: "malformed-uuid",
          repaired: false,
        }),
        expect.objectContaining({
          pack: "feats",
          reason: "malformed-uuid",
          repaired: false,
        }),
      ]),
    );
  });

  it("is strictly idempotent and non-mutating across arbitrary Compendium.pf1 and systems/pf1 strings", () => {
    const packArb = fc.constantFrom(
      "spells",
      "feats",
      "buffs",
      "items",
      "commonbuffs",
      "pf1e-rules",
    );
    const idArb = fc.stringMatching(/^[A-Za-z0-9]{8,16}$/);

    assertFuzz(
      fc.property(packArb, idArb, idArb, (pack, docId, iconName) => {
        const doc = {
          img: `systems/pf1/icons/${iconName}.webp`,
          desc: `@UUID[Compendium.pf1.${pack}.Item.${docId}] and @Compendium[pf1.${pack}.${docId}]`,
        };
        const snapshot = structuredClone(doc);

        const first = rewriteDocumentUuids(doc);
        expect(doc).toEqual(snapshot);
        expect(first.rewrittenCount).toBe(3);

        const second = rewriteDocumentUuids(first.value);
        expect(second.rewrittenCount).toBe(0);
        expect(second.brokenCount).toBe(0);
        expect(second.value).toEqual(first.value);
      }),
      { baseRuns: 100, fileHint: "tests/compat/uuid-rewriter.test.ts" },
    );
  });
});
