import { SkillModel } from "../components/skill-model.mjs";
import { Trait } from "@root/components/trait.mjs";

export {};

type AbilityInfo = {
  value: number;
  mod: number;
  total: number;
  damage: number;
  drain: number;
  userPenalty: number;
  penalty: number;
  undrained: number;
  checkMod: number;
};

type SaveData = {
  base: number;
  ability: string;
};

declare module "./base-character-model.mjs" {
  interface BaseCharacterModel {
    /**
     * @hidden
     */
    constructor: typeof BaseCharacterModel;

    abilities: Record<AbilityId, AbilityInfo>;
    attributes: {
      hd: {
        total: number;
      };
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
        formula: Formula;
      };
      // @deprecated
      saveNotes: FreeText;
      // @deprecated
      acNotes: FreeText;
      // @deprecated
      cmdNotes: FreeText;
      // @deprecated
      srNotes: FreeText;
      attack: {
        meleeAbility: "" | AbilityId;
        rangedAbility: "" | AbilityId;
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
        ability: "" | AbilityId;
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
        acp: number;
        maxDex: number | null;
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
    spells: Record<string, pf1.models.item.SpellcastingModel>;
    details: {
      notes: {
        value: HTML;
      };
      biography: {
        value: HTML;
      };
      xp: {
        value: number;
      };
      height: FreeText;
      weight: FreeText;
      gender: FreeText;
      deity: FreeText;
      age: FreeText;
      alignment: Alignment;
      bonusFeatFormula: Formula;
      bonusSkillRankFormula: Formula;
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
        custom: FreeText;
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
        custom: FreeText;
      };
      hardness: number;
      // TODO: ...pf1.models.fields.factory.resistances(),
      cres: FreeText;
      regen: FreeText;
      eres: Array<ParsedResistanceEntry>;
      dr: Array<ParsedResistanceEntry>;
      fastHealing: FreeText;
      languages: Trait<Language>;
      di: Trait<DamageTypes>;
      dv: Trait<DamageTypes>;
      ci: Trait<Conditions>;
      weaponProf: Trait<WeaponType>;
      armorProf: Trait<ArmorType>;
      creatureTypes: Trait<CreatureTypes>;
      creatureSubtypes: Trait<CreatureSubtypes>;
      stature: keyof typeof pf1.config.actorStatures;
    };
    currency: Record<string, number>;
    altCurrency: Record<string, number>;
    config: {
      noManeuvers: boolean;
    };

    classSkills: Set<string>;

    parent: pf1.documents.ActorPF<BaseCharacterModel>;
  }
}
