export {};

declare module "./implant-model.mjs" {
  interface ImplantModel {
    /**
     * @hidden
     */
    constructor: typeof ImplantModel;

    subType: keyof typeof pf1.config.implantTypes;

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
    implanted: boolean;
    /**
     * Disabled?
     */
    disabled: boolean;
    nonlethal: boolean;
    /**
     * Slot
     */
    slot: keyof typeof pf1.config.implantSlots.cybertech;
  }
}
