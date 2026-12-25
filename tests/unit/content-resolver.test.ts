import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  auditCompendiumAvailability,
  planActorItemMaterialization,
  resolveBuilderContentBatch,
  resolveBuilderContentItem,
  type CompendiumPackLike,
  type ExistingActorItemLike,
} from "../../module/ux-next/apps/content-resolver";
import {
  createCompiledRuleIndex,
  type CompiledFeatsPrereqsPack,
  type CompiledItemRulesPack,
  type CompiledRuleIndex,
  type CompiledSpellEffectLinksPack,
  type CompiledTraitRulesPack,
} from "../../module/rules/compiled-index";
import type { PF1RuleElementSource } from "../../module/engine/types";

let fullIndex: CompiledRuleIndex;

beforeAll(() => {
  const dir = path.resolve(process.cwd(), "packs/next-overrides");
  const featsPrereqs = JSON.parse(
    fs.readFileSync(path.join(dir, "compiled_feats_prereqs.json"), "utf8"),
  ) as CompiledFeatsPrereqsPack;
  const traitRules = JSON.parse(
    fs.readFileSync(path.join(dir, "compiled_trait_rules.json"), "utf8"),
  ) as CompiledTraitRulesPack;
  const itemRules = JSON.parse(
    fs.readFileSync(path.join(dir, "compiled_item_rules.json"), "utf8"),
  ) as CompiledItemRulesPack;
  const spellEffectLinks = JSON.parse(
    fs.readFileSync(path.join(dir, "compiled_spell_effect_links.json"), "utf8"),
  ) as CompiledSpellEffectLinksPack;

  fullIndex = createCompiledRuleIndex({
    featsPrereqs,
    traitRules,
    itemRules,
    spellEffectLinks,
  });
});

function createMockPack(params: {
  collection: string;
  packageName?: string;
  name?: string;
  documentName?: string;
  docs: Array<{
    _id: string;
    name: string;
    type: string;
    system?: Record<string, unknown>;
    flags?: Record<string, Record<string, unknown>>;
    throwOnGet?: boolean;
  }>;
}): CompendiumPackLike {
  const [pkgFromColl, ...rest] = params.collection.split(".");
  const shortName = params.name ?? rest.join(".");
  const packageName = params.packageName ?? pkgFromColl;
  const docMap = new Map(params.docs.map((d) => [d._id, d]));

  return {
    collection: params.collection,
    documentName: params.documentName ?? "Item",
    metadata: {
      id: params.collection,
      packageName,
      name: shortName,
      type: params.documentName ?? "Item",
    },
    index: params.docs.map((d) => ({
      _id: d._id,
      uuid: `Compendium.${params.collection}.Item.${d._id}`,
      name: d.name,
      type: d.type,
      system: {
        tag: typeof d.system?.tag === "string" ? d.system.tag : undefined,
        subType: typeof d.system?.subType === "string" ? d.system.subType : undefined,
      },
    })),
    async getDocument(id: string) {
      const found = docMap.get(id);
      if (!found) return null;
      if (found.throwOnGet) {
        throw new Error(`Simulated DB error loading ${id}`);
      }
      return {
        _id: found._id,
        uuid: `Compendium.${params.collection}.Item.${found._id}`,
        name: found.name,
        type: found.type,
        system: found.system ?? {},
        flags: found.flags ?? {},
        toObject() {
          return {
            _id: found._id,
            name: found.name,
            type: found.type,
            system: structuredClone(found.system ?? {}),
            flags: structuredClone(found.flags ?? {}),
          };
        },
      };
    },
  };
}

describe("content-resolver 3-tier pipeline", () => {
  it("resolves Tier 1 native pf1-next pack docs by UUID (including legacy pf1 UUID rewrite), strips _id, and merges compiled rules", async () => {
    const nativeSpellsPack = createMockPack({
      collection: "pf1-next.spells",
      docs: [
        {
          _id: "iwkrfp38hdgovoj7",
          name: "Abeyance",
          type: "spell",
          system: {
            level: 2,
            school: "abj",
          },
        },
      ],
    });

    const result = await resolveBuilderContentItem(
      {
        kind: "spell",
        id: "spell:abeyance",
        name: "Abeyance",
        uuid: "Compendium.pf1.spells.Item.iwkrfp38hdgovoj7",
      },
      {
        compiledIndex: fullIndex,
        packs: [nativeSpellsPack],
      },
    );

    expect(result.tier).toBe(1);
    expect(result.contentSource).toBe("pf1-next-pack");
    expect(result.syntheticFallback).toBe(false);
    expect(result.sourcePack).toBe("pf1-next.spells");
    expect(result.sourceUuid).toBe("Compendium.pf1-next.spells.Item.iwkrfp38hdgovoj7");
    expect(result.itemData._id).toBeUndefined();
    expect(result.itemData.type).toBe("spell");
    // CB-02: SpellModel deletes system.subType and system.tag in PF1e v14
    expect("tag" in result.itemData.system).toBe(false);
    expect("subType" in result.itemData.system).toBe(false);
    expect(Array.isArray(result.itemData.system.rules)).toBe(true);
    expect(result.attachedRulesCount).toBeGreaterThanOrEqual(1);
    expect(result.itemData.flags["pf1-next"].contentSource).toBe("pf1-next-pack");
    expect(result.itemData.flags["pf1-next"].compiledId).toBe("spell:abeyance");
    expect(result.itemData.flags["pf1-next"].original_book_verified).toBe(false);
    expect(result.original_book_verified).toBe(false);
  });

  it("does not cross-match a spell named 'Abeyance' when resolving feat 'Abeyance'", async () => {
    const nativeSpellsPack = createMockPack({
      collection: "pf1-next.spells",
      docs: [
        {
          _id: "iwkrfp38hdgovoj7",
          name: "Abeyance",
          type: "spell",
          system: { level: 2, school: "abj" },
        },
      ],
    });

    const result = await resolveBuilderContentItem(
      {
        kind: "feat",
        id: "feat:abeyance",
        name: "Abeyance",
      },
      {
        compiledIndex: fullIndex,
        packs: [nativeSpellsPack],
      },
    );

    expect(result.tier).toBe(3);
    expect(result.contentSource).toBe("synthetic-compiled-index");
    expect(result.itemData.type).toBe("feat");
    expect(result.itemData.system.subType).toBe("feat");
    expect(result.original_book_verified).toBe(false);
  });

  it("resolves Tier 2 companion pack (pf-content) when loaded and active, and skips Tier 2 under strictNativeOnly", async () => {
    const companionTraitsPack = createMockPack({
      collection: "pf-content.pf-traits",
      docs: [
        {
          _id: "HL6FH76UoieVqP1H",
          name: "A Sure Thing (Silver Crusade)",
          type: "feat",
          system: {
            subType: "trait",
            tag: "aSureThingSilverCrusade",
            description: { value: "<p>Companion trait text</p>" },
          },
        },
      ],
    });

    const resolvedTier2 = await resolveBuilderContentItem(
      {
        kind: "trait",
        name: "A Sure Thing (Silver Crusade)",
      },
      {
        compiledIndex: fullIndex,
        packs: [companionTraitsPack],
      },
    );

    expect(resolvedTier2.tier).toBe(2);
    expect(resolvedTier2.contentSource).toBe("companion-pack");
    expect(resolvedTier2.sourcePack).toBe("pf-content.pf-traits");
    expect(resolvedTier2.syntheticFallback).toBe(false);
    expect(resolvedTier2.itemData.flags["pf1-next"].contentSource).toBe("companion-pack");
    expect(resolvedTier2.itemData.flags["pf1-next"].compiledId).toBe(
      "trait:a_sure_thing_silver_crusade",
    );
    expect(resolvedTier2.itemData.flags["pf1-next"].original_book_verified).toBe(false);
    expect(resolvedTier2.attachedRulesCount).toBe(2);

    const strictResult = await resolveBuilderContentItem(
      {
        kind: "trait",
        name: "A Sure Thing (Silver Crusade)",
      },
      {
        compiledIndex: fullIndex,
        packs: [companionTraitsPack],
        strictNativeOnly: true,
      },
    );

    expect(strictResult.tier).toBe(3);
    expect(strictResult.contentSource).toBe("synthetic-compiled-index");
    expect(strictResult.syntheticFallback).toBe(true);
  });

  it("synthesizes Tier 3 Foundry v14 PF1e items for feat, trait, racial-trait, item, buff, spell, class, and race when pf-content is absent", async () => {
    const batch = await resolveBuilderContentBatch(
      [
        { kind: "feat", id: "feat:abeyance" },
        { kind: "trait", id: "trait:a_sure_thing_silver_crusade" },
        {
          kind: "racial-trait",
          id: "racial_trait:aasimar:crusading_magic:lf3okr",
          raceSlug: "aasimar",
        },
        { kind: "item", id: "buff:acute_senses" },
        { kind: "item", slug: "cloak_of_resistance", name: "Cloak of Resistance +1" },
        { kind: "spell", id: "spell:abeyance" },
        { kind: "class", slug: "fighter", name: "Fighter", level: 5 },
        { kind: "race", slug: "human", name: "Human" },
      ],
      {
        compiledIndex: fullIndex,
        packs: [],
      },
    );

    expect(batch.summary).toEqual({
      total: 8,
      nativeCount: 0,
      companionCount: 0,
      syntheticCount: 8,
      invalidRulesDropped: 0,
      original_book_verified: false,
    });

    const [feat, trait, racialTrait, buffItem, equipItem, spell, cls, race] = batch.items;

    expect(feat?.itemData.type).toBe("feat");
    expect(feat?.itemData.system.subType).toBe("feat");
    expect(feat?.itemData.system.tag).toBe("abeyance");
    expect(feat?.itemData.flags["pf1-next"].contentSource).toBe("synthetic-compiled-index");
    expect(feat?.itemData.flags["pf1-next"].original_book_verified).toBe(false);

    expect(trait?.itemData.type).toBe("feat");
    expect(trait?.itemData.system.subType).toBe("trait");
    // CB-01: BaseItemModel.contextNotes is a TypedObjectField, never an Array
    expect("contextNotes" in (trait?.itemData.system ?? {})).toBe(false);
    expect(trait?.attachedRulesCount).toBe(2);
    expect(trait?.itemData.flags["pf1-next"].traitCategory).toBe("faction");

    expect(racialTrait?.itemData.type).toBe("feat");
    expect(racialTrait?.itemData.system.subType).toBe("racial");
    expect(racialTrait?.attachedRulesCount).toBe(1);
    expect(racialTrait?.itemData.flags["pf1-next"].raceSlug).toBe("aasimar");
    expect(racialTrait?.itemData.flags["pf1-next"].isAlternate).toBe(true);
    expect(racialTrait?.itemData.flags["pf1-next"].replacesTraits).toEqual([
      "skilled",
      "spell_like_ability",
    ]);

    expect(buffItem?.itemData.type).toBe("buff");
    expect(buffItem?.itemData.system.subType).toBe("temp");
    // CompiledRuleIndex prefers pf1-core/buffs entry for Acute Senses, which ships 2 validated FlatModifier rules
    expect(buffItem?.attachedRulesCount).toBe(2);

    expect(equipItem?.itemData.type).toBe("equipment");
    expect(equipItem?.itemData.system.subType).toBe("wondrous");

    expect(spell?.itemData.type).toBe("spell");
    expect(spell?.itemData.system.level).toBe(2);
    expect(spell?.itemData.system.school).toBe("abj");
    // CB-02: SpellModel deletes subType & tag
    expect("subType" in (spell?.itemData.system ?? {})).toBe(false);
    expect("tag" in (spell?.itemData.system ?? {})).toBe(false);
    expect(spell?.attachedRulesCount).toBe(1);

    expect(cls?.itemData.type).toBe("class");
    expect(cls?.itemData.system.subType).toBe("base");
    expect(cls?.itemData.system.level).toBe(5);

    expect(race?.itemData.type).toBe("race");
    // CB-02: RaceModel deletes subType
    expect("subType" in (race?.itemData.system ?? {})).toBe(false);

    for (const item of batch.items) {
      expect(item.tier).toBe(3);
      expect(item.syntheticFallback).toBe(true);
      expect(item.original_book_verified).toBe(false);
      expect(item.itemData.flags["pf1-next"].original_book_verified).toBe(false);
    }
  });

  it("never calls fromUuid for missing pf-content packs and degrades gracefully when loaded pack throws", async () => {
    const fromUuidSpy = vi.fn(async () => {
      throw new Error("Should not be called for unloaded pack!");
    });

    const missingPfContentResult = await resolveBuilderContentItem(
      {
        kind: "feat",
        id: "feat:aberrant_tumor",
        uuid: "Compendium.pf-content.pf-feats.Item.ilbaNfzWRIhpuE9v",
      },
      {
        compiledIndex: fullIndex,
        packs: [],
        fromUuid: fromUuidSpy,
      },
    );

    expect(fromUuidSpy).not.toHaveBeenCalled();
    expect(missingPfContentResult.tier).toBe(3);
    expect(missingPfContentResult.syntheticFallback).toBe(true);
    expect(missingPfContentResult.fallbackReason).toContain("pf-content.pf-feats");

    const brokenNativePack = createMockPack({
      collection: "pf1-next.feats",
      docs: [
        {
          _id: "broken123",
          name: "Aberrant Tumor",
          type: "feat",
          throwOnGet: true,
        },
      ],
    });
    const rejectingFromUuid = vi.fn(async () => {
      throw new Error("Simulated UUID failure");
    });

    const brokenFallback = await resolveBuilderContentItem(
      {
        kind: "feat",
        id: "feat:aberrant_tumor",
        uuid: "Compendium.pf1-next.feats.Item.broken123",
      },
      {
        compiledIndex: fullIndex,
        packs: [brokenNativePack],
        fromUuid: rejectingFromUuid,
      },
    );

    expect(rejectingFromUuid).toHaveBeenCalledTimes(1);
    expect(brokenFallback.tier).toBe(3);
    expect(brokenFallback.contentSource).toBe("synthetic-compiled-index");
    expect(brokenFallback.original_book_verified).toBe(false);
  });

  it("drops invalid extra rule elements with explicit warnings during synthesis", async () => {
    const invalidRule = { key: "BogusRuleKey", selector: "ac" } as unknown as PF1RuleElementSource;
    const result = await resolveBuilderContentItem(
      {
        kind: "feat",
        id: "feat:abeyance",
        extraRules: [invalidRule],
      },
      {
        compiledIndex: fullIndex,
        packs: [],
      },
    );

    expect(result.invalidRulesDropped).toBe(1);
    expect(result.warnings.length).toBeGreaterThanOrEqual(1);
    // Valid compiled RollOption for feat:abeyance is preserved while the bogus extra rule is dropped
    const rules = result.itemData.system.rules as PF1RuleElementSource[];
    expect(rules.some((r) => r.key === "RollOption")).toBe(true);
    expect(rules.some((r) => (r as { key: string }).key === "BogusRuleKey")).toBe(false);
  });

  it("CB-02/CB-03/CB-04 regressions: enforces schema deletions, doc re-validation, getIndex fields, candidate scanning, and rule/field sanitization", async () => {
    // 1. CB-02: Hydrated race strips stale subType; hydrated spell strips stale subType and tag
    const nativeRacePack = createMockPack({
      collection: "pf1-next.races",
      docs: [
        {
          _id: "raceHuman",
          name: "Human",
          type: "race",
          system: { subType: "base", tag: "human" },
        },
      ],
    });
    const hydratedRace = await resolveBuilderContentItem(
      { kind: "race", name: "Human", uuid: "Compendium.pf1-next.races.Item.raceHuman" },
      { compiledIndex: fullIndex, packs: [nativeRacePack] },
    );
    expect(hydratedRace.tier).toBe(1);
    expect("subType" in hydratedRace.itemData.system).toBe(false);

    // 2. CB-03: Direct UUID with wrong document type is rejected (falls back to Tier 3)
    const wrongTypePack = createMockPack({
      collection: "pf1-next.feats",
      docs: [
        {
          _id: "staleSpellId",
          name: "Abeyance",
          type: "spell",
          system: { level: 2, school: "abj" },
        },
      ],
    });
    const wrongUuidResult = await resolveBuilderContentItem(
      { kind: "feat", id: "feat:abeyance", uuid: "Compendium.pf1-next.feats.Item.staleSpellId" },
      { compiledIndex: fullIndex, packs: [wrongTypePack] },
    );
    expect(wrongUuidResult.tier).toBe(3);

    // 3. CB-03: getIndex requests system.tag & system.subType, scans past incompatible candidate, and re-validates fetched doc
    const getIndexSpy = vi.fn(async () => [
      { _id: "featKeen", name: "Keen Senses", type: "feat" },
      { _id: "racialKeen", name: "Keen Senses", type: "feat" },
    ]);
    const multiCandidatePack: CompendiumPackLike = {
      collection: "pf-content.pf-feats",
      documentName: "Item",
      metadata: { packageName: "pf-content", name: "pf-feats", type: "Item" },
      getIndex: getIndexSpy,
      async getDocument(id: string) {
        if (id === "featKeen") {
          return {
            _id: "featKeen",
            name: "Keen Senses",
            type: "feat",
            system: { subType: "feat" },
          };
        }
        if (id === "racialKeen") {
          return {
            _id: "racialKeen",
            name: "Keen Senses",
            type: "feat",
            system: { subType: "racial", tag: "keen_senses" },
          };
        }
        return null;
      },
    };
    const racialResolved = await resolveBuilderContentItem(
      { kind: "racial-trait", name: "Keen Senses" },
      { compiledIndex: fullIndex, packs: [multiCandidatePack] },
    );
    expect(getIndexSpy).toHaveBeenCalledWith({ fields: ["system.tag", "system.subType"] });
    expect(racialResolved.tier).toBe(2);
    expect(racialResolved.sourceUuid).toBe("Compendium.pf-content.pf-feats.Item.racialKeen");
    expect(racialResolved.itemData.system.subType).toBe("racial");

    // 4. CB-03: kind="item" (non-feat item) rejects docType === "feat"
    const featPackWithSameName = createMockPack({
      collection: "pf1-next.feats",
      docs: [
        {
          _id: "featCloak",
          name: "Custom Cloak",
          type: "feat",
          system: { subType: "feat" },
        },
      ],
    });
    const equipResult = await resolveBuilderContentItem(
      { kind: "item", slug: "custom_cloak", name: "Custom Cloak" },
      { compiledIndex: fullIndex, packs: [featPackWithSameName] },
    );
    expect(equipResult.tier).toBe(3);
    expect(equipResult.itemData.type).toBe("equipment");

    // 5. CB-04: hydratePackDocument drops invalid existing rules on companion doc
    const dirtyCompanionPack = createMockPack({
      collection: "pf-content.pf-items",
      docs: [
        {
          _id: "dirtyItem1",
          name: "Dirty Wand",
          type: "equipment",
          system: {
            subType: "wondrous",
            rules: [{ key: "NotARealRule", selector: "ac" }],
          },
        },
      ],
    });
    const cleanedItem = await resolveBuilderContentItem(
      { kind: "item", name: "Dirty Wand", uuid: "Compendium.pf-content.pf-items.Item.dirtyItem1" },
      { compiledIndex: fullIndex, packs: [dirtyCompanionPack] },
    );
    expect(cleanedItem.tier).toBe(2);
    expect(cleanedItem.invalidRulesDropped).toBe(1);
    expect(cleanedItem.itemData.system.rules).toEqual([]);

    // 6. CB-04: Synthetic level/school/subType/tags guards
    const sanitizedClass = await resolveBuilderContentItem(
      { kind: "class", slug: "mystery_class", name: "Mystery Class", level: Number.NaN, subType: "   " },
      { compiledIndex: fullIndex, packs: [] },
    );
    expect(sanitizedClass.itemData.system.level).toBe(1);
    expect(sanitizedClass.itemData.system.subType).toBe("base");

    const sanitizedSpell = await resolveBuilderContentItem(
      { kind: "spell", slug: "custom_cantrip", name: "Custom Cantrip", level: Number.POSITIVE_INFINITY, school: "  " },
      { compiledIndex: fullIndex, packs: [] },
    );
    expect(sanitizedSpell.itemData.system.level).toBe(1);
    expect(sanitizedSpell.itemData.system.school).toBe("uni");
    expect("subType" in sanitizedSpell.itemData.system).toBe(false);
    expect("tag" in sanitizedSpell.itemData.system).toBe(false);

    const blankTagIndex = createCompiledRuleIndex({
      featsPrereqs: {
        schemaVersion: "1.0.0",
        original_book_verified: false,
        base1ppCount: 1,
        eitrNewCount: 0,
        totalCount: 1,
        feats: [
          {
            featId: "feat:blank_tag_test",
            name: "Blank Tag Test",
            types: ["", "  ", "combat"],
            prerequisites: [],
            eitrStatus: "retained",
          },
        ],
      },
    });
    const sanitizedFeat = await resolveBuilderContentItem(
      { kind: "feat", id: "feat:blank_tag_test" },
      { compiledIndex: blankTagIndex, packs: [] },
    );
    expect(sanitizedFeat.itemData.system.tags).toEqual(["combat"]);
  });
});

describe("planActorItemMaterialization deduplication", () => {
  it("skips existing actor items by compiledId, system.tag, and normalized name+type, deduplicates in-batch, and respects subType and allowDuplicate", async () => {
    const existing: ExistingActorItemLike[] = [
      {
        id: "item-1",
        name: "Custom Display Name",
        type: "feat",
        system: { subType: "feat", tag: "custom_tag" },
        flags: { "pf1-next": { compiledId: "feat:aberrant_tumor" } },
      },
      {
        id: "item-2",
        name: "Different Label",
        type: "feat",
        system: { subType: "trait", tag: "a_sure_thing_silver_crusade" },
      },
      {
        id: "item-3",
        name: "Fighter",
        type: "class",
      },
      {
        id: "item-4",
        name: "Abeyance",
        type: "spell",
      },
    ];

    const plan = await planActorItemMaterialization(
      existing,
      [
        { kind: "feat", id: "feat:aberrant_tumor" },
        { kind: "trait", id: "trait:a_sure_thing_silver_crusade" },
        { kind: "class", slug: "fighter", name: "Fighter", level: 3 },
        { kind: "spell", id: "spell:abeyance" },
        // Same name as spell "Abeyance" but different type ("feat") -> must CREATE
        { kind: "feat", id: "feat:abeyance" },
        // Duplicate of previous in-batch request -> must SKIP as inBatchDuplicate
        { kind: "feat", id: "feat:abeyance" },
        // Explicit repeatable pick -> must CREATE
        { kind: "feat", id: "feat:abeyance", allowDuplicate: true },
      ],
      {
        compiledIndex: fullIndex,
        packs: [],
      },
    );

    expect(plan.summary.requestedCount).toBe(7);
    expect(plan.summary.createCount).toBe(2);
    expect(plan.summary.skippedDuplicateCount).toBe(5);
    expect(plan.summary.original_book_verified).toBe(false);

    const byReason = new Map(
      plan.skippedDuplicates.map((d) => [d.compiledId + (d.inBatchDuplicate ? "#batch" : ""), d]),
    );
    expect(byReason.get("feat:aberrant_tumor")?.reason).toBe("compiled-id");
    expect(byReason.get("feat:aberrant_tumor")?.matchedExistingItemId).toBe("item-1");
    expect(byReason.get("trait:a_sure_thing_silver_crusade")?.reason).toBe("system-tag");
    expect(byReason.get("trait:a_sure_thing_silver_crusade")?.matchedExistingItemId).toBe("item-2");
    expect(byReason.get("class:fighter")?.reason).toBe("name-and-type");
    expect(byReason.get("class:fighter")?.matchedExistingItemId).toBe("item-3");
    expect(byReason.get("spell:abeyance")?.reason).toBe("name-and-type");
    expect(byReason.get("spell:abeyance")?.matchedExistingItemId).toBe("item-4");
    expect(byReason.get("feat:abeyance#batch")?.inBatchDuplicate).toBe(true);
    expect(plan.itemsDataToCreate).toHaveLength(2);
  });

  it("CB-05 regression: matches subType-compatible duplicate even when actor owns another item with same name and type", async () => {
    const existing: ExistingActorItemLike[] = [
      {
        id: "feat-keen",
        name: "Keen Senses",
        type: "feat",
        system: { subType: "feat", tag: "keen_senses" },
      },
      {
        id: "racial-keen",
        name: "Keen Senses",
        type: "feat",
        system: { subType: "racial", tag: "keen_senses" },
      },
    ];

    const plan = await planActorItemMaterialization(
      existing,
      [{ kind: "racial-trait", name: "Keen Senses" }],
      { compiledIndex: fullIndex, packs: [] },
    );

    expect(plan.summary.createCount).toBe(0);
    expect(plan.summary.skippedDuplicateCount).toBe(1);
    expect(plan.skippedDuplicates[0]?.matchedExistingItemId).toBe("racial-keen");
    expect(plan.skippedDuplicates[0]?.reason).toBe("system-tag");
  });
});

describe("auditCompendiumAvailability diagnostics", () => {
  it("reports all 10,248 missing pf-content bindings when runtime packs are empty", () => {
    const audit = auditCompendiumAvailability([], fullIndex);

    expect(audit.pfContentActive).toBe(false);
    expect(audit.status).toBe("synthetic-fallback-active");
    expect(audit.nativeCount).toBe(0);
    expect(audit.companionCount).toBe(0);
    expect(audit.syntheticCount).toBe(audit.totalBindings);
    expect(audit.missingPfContentBindings).toBe(10248);
    expect(audit.original_book_verified).toBe(false);
    expect(audit.summary).toContain("10248 missing pf-content bindings");
  });

  it("classifies native packs accurately without cross-category name leakage", () => {
    const nativeSpellsPack = createMockPack({
      collection: "pf1-next.spells",
      docs: [
        {
          _id: "iwkrfp38hdgovoj7",
          name: "Abeyance",
          type: "spell",
        },
      ],
    });

    const audit = auditCompendiumAvailability([nativeSpellsPack], fullIndex);

    expect(audit.byCategory.spells.native).toBe(1);
    expect(audit.byCategory.feats.native).toBe(0);
    expect(audit.loadedNativePacks).toEqual(["pf1-next.spells"]);
    expect(audit.original_book_verified).toBe(false);
  });

  it("reports companion packs cleanly when pf-content is active", () => {
    const companionFeatsPack: CompendiumPackLike = {
      collection: "pf-content.pf-feats",
      documentName: "Item",
      metadata: { packageName: "pf-content", name: "pf-feats", type: "Item" },
    };
    const companionTraitsPack: CompendiumPackLike = {
      collection: "pf-content.pf-traits",
      documentName: "Item",
      metadata: { packageName: "pf-content", name: "pf-traits", type: "Item" },
    };
    const companionRacialPack: CompendiumPackLike = {
      collection: "pf-content.pf-racial-traits",
      documentName: "Item",
      metadata: { packageName: "pf-content", name: "pf-racial-traits", type: "Item" },
    };
    const companionBuffsPack: CompendiumPackLike = {
      collection: "pf-content.pf-buffs",
      documentName: "Item",
      metadata: { packageName: "pf-content", name: "pf-buffs", type: "Item" },
    };

    const audit = auditCompendiumAvailability(
      [companionFeatsPack, companionTraitsPack, companionRacialPack, companionBuffsPack],
      fullIndex,
    );

    expect(audit.pfContentActive).toBe(true);
    expect(audit.companionCount).toBeGreaterThan(5000);
    expect(audit.missingPfContentBindings).toBeLessThan(9266);
    expect(audit.loadedCompanionPacks).toEqual([
      "pf-content.pf-buffs",
      "pf-content.pf-feats",
      "pf-content.pf-racial-traits",
      "pf-content.pf-traits",
    ]);
    expect(audit.original_book_verified).toBe(false);
  });
});
