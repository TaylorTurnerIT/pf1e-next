export {};

declare module "./container-model.mjs" {
  interface ContainerModel {
    items: Collection<pf1.documents.item.ItemPhysicalPF>;
  }
}
