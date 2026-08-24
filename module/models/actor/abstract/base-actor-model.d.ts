export {};

declare module "./base-actor-model.mjs" {
  interface BaseActorModel {
    /**
     * @hidden
     */
    constructor: typeof BaseActorModel;

    resources: Record<string, pf1.components.Resource>;

    /**
     * @hidden
     */
    parent: pf1.documents.ActorPF;
  }
}
