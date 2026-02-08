export type TokenSize = {
  /**
   * Width, in cells
   *
   * @defaultValue 1
   */
  w: number;
  /**
   * Height, in cells
   *
   * @defaultValue 1
   */
  h: number;
  /**
   * Scale ratio
   *
   * @defaultValue 1
   */
  scale: number;
};

export type ArmorTypes = Exclude<keyof typeof pf1.config.equipmentTypes.armor, "_label">;

export type ShieldTypes = Exclude<keyof typeof pf1.config.equipmentTypes.shield, "_label">;

export type EquipmentSlots = keyof typeof pf1.config.equipmentSlots.wondrous;
