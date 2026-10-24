export {};

declare module "./vehicle-sheet.mjs" {
  interface VehicleSheetPF {
    readonly actor: pf1.documents.ActorPF<pf1.models.actor.VehicleModel>;
  }
}
