export {};

declare module "./level-up.mjs" {
  type LevelData = {
    skills: { value: number; bg: number };
    feats: FeatCounts;
    hd: number;
    totalHD: number;
    mythicTier: number;
    totalMythicTier: number;
    hp: number;
    bab: number;
    fort: number;
    ref: number;
    will: number;
  };

  interface LevelUpForm {
    constructor: typeof LevelUpForm;
  }
}
