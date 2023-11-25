export {};

declare module "./spellcasting-sheet.mjs" {
  interface SpellcastingSheetPF {
    constructor: typeof SpellcastingSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.SpellcastingModel>;
    actor: pf1.documents.ActorPF<pf1.models.actor.abstract.BaseCharacterModel>;
  }
}
