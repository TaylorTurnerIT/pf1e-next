import { SkillModel } from "./components/skill-model.mjs";
import { SpellbookModel } from "./components/spellbook-model.mjs";

export {};

type AbilityData = {
  value: number;
  damage: number;
  drain: number;
  userPenalty: number;
};

type SaveData = {
  base: number;
  ability: string;
};

type FlyManeuverability = keyof typeof pf1.config.flyManeuverabilities;
type Alignment = keyof typeof pf1.config.alignments;
type Size = keyof typeof pf1.config.actorSizes;
type AgeCategory = keyof typeof pf1.config.ageCategories;
type Language = keyof typeof pf1.config.languages;

declare module "./base-character-model.mjs" {
  interface BaseCharacterModel {
    abilities: Record<string, AbilityData>;
    attributes: {
      hpAbility: string;
      cmbAbility: string;
      naturalAC: number;
      bab: {
        total: number;
      };
      ac: {
        normal: {
          total: number;
          ability: string;
        };
        touch: {
          total: number;
          ability: string;
        };
        flatFooted: {
          total: number;
        };
      };
      cmd: {
        total: number;
        flatFootedTotal: number;
        strAbility: string;
        dexAbility: string;
      };
      sr: {
        formula: string;
      };
      // @deprecated
      saveNotes: string;
      // @deprecated
      acNotes: string;
      // @deprecated
      cmdNotes: string;
      // @deprecated
      srNotes: string;
      attack: {
        meleeAbility: string;
        rangedAbility: string;
      };
      energyDrain: number;
      quadruped: boolean;
      savingThrows: Record<string, SaveData>;
      hp: {
        value: number;
        max: number;
        temp: number;
        nonlethal: number;
        offset: number;
      };
      wounds: {
        value: number;
        max: number;
        offset: number;
      };
      vigor: {
        value: number;
        max: number;
        temp: number;
        offset: number;
      };
      init: {
        total: number;
        value: number;
        ability: string;
      };
      speed: {
        land: {
          base: number;
        };
        climb: {
          base: number;
        };
        swim: {
          base: number;
        };
        burrow: {
          base: number;
        };
        fly: {
          base: number;
          maneuverability: FlyManeuverability;
        };
      };
      encumbrance: {
        carriedWeight: number;
        level: number;
        levels: {
          light: number;
          medium: number;
          heavy: number;
          carry: number;
          drag: number;
          overhead: number;
        };
      };
    };
    spells: Record<string, SpellbookModel>;
    details: {
      notes: {
        value: string;
      };
      biography: {
        value: string;
      };
      xp: {
        value: number;
      };
      height: string;
      weight: string;
      gender: string;
      deity: string;
      age: string;
      alignment: Alignment;
      bonusFeatFormula: string;
      bonusSkillRankFormula: string;
      carryCapacity: {
        bonus: {
          user: number;
        };
        multiplier: {
          base: number;
          user: number;
        };
      };
    };
    skills: Record<string, SkillModel>;
    traits: {
      size: Size;
      ageCategory: AgeCategory;
      aura: {
        custom: string;
      };
      senses: {
        // Darkvision
        dv: {
          value: number;
        };
        // Tremorsense
        ts: {
          value: number;
        };
        // Blindsight
        bs: {
          value: number;
        };
        // Blindsense
        bse: {
          value: number;
        };
        // Low-light vision
        ll: {
          enabled: boolean;
          multiplier: {
            dim: number;
            bright: number;
          };
        };
        // Limited vision range
        lv: {
          value: number;
        };
        // Lifesense
        ls: {
          value: number;
        };
        // See-in-darkness
        sid: boolean;
        // Trueseeing
        tr: {
          value: number;
        };
        // See invisible
        si: boolean;
        // Scent
        sc: {
          value: number;
        };
        // Thoughtsense
        ths: {
          value: number;
        };
        custom: string;
      };
      hardness: number;
      // TODO: ...pf1.models.fields.factory.resistances(),
      cres: string;
      regen: string;
      fastHealing: string;
      languages: Set<Language>;
      di: Set<string>;
      dv: Set<string>;
      ci: Set<string>;
      weaponProf: Set<string>;
      armorProf: Set<string>;
      stature: "tall" | "long";
    };
    currency: Record<string, number>;
    altCurrency: Record<string, number>;
    config: {};

    parent: ActorPF;
  }
}
