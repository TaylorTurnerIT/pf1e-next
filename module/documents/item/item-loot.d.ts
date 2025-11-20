export {};

declare module "./item-loot.mjs" {
  interface ItemLootPF extends pf1.documents.item.ItemPhysicalPF {
    system: pf1.models.item.LootModel;
  }
}
