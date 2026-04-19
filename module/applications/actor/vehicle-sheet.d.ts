export {};

declare module "./vehicle-sheet.mjs" {
  interface VehicleSheetPF {
    actor: pf1.documents.actor.ActorPF<pf1.models.actor.VehicleModel>;
  }
}
