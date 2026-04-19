export {};

declare module "./haunt-sheet.mjs" {
  interface HauntSheetPF {
    actor: pf1.documents.actor.ActorPF<pf1.models.actor.HauntModel>;
  }
}
