export {};

declare module "./skill-sheet.mjs" {
  interface SkillSheetPF {
    constructor: typeof SkillSheetPF;

    document: pf1.documents.ItemPF<pf1.models.item.SkillModel>;
  }
}
