export {};

declare module "./implant-model.mjs" {
  interface ImplantModel {
    /**
     * Implantation cost
     */
    implant?: number;
    /**
     * Install DC
     */
    install?: number;
    /**
     * Is this implanted?
     */
    implanted?: boolean;
    /**
     * Slot
     */
    slot?: keyof typeof pf1.config.implantSlots.cybertech;
  }
}
