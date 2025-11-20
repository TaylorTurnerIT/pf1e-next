export {};

declare module "./item-ammunition.mjs" {
  interface ItemAmmunitionPF extends pf1.documents.item.ItemPhysicalPF {
    system: pf1.models.item.AmmunitionModel;
  }
}
