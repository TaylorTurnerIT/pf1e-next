/**
 * Keep any value
 */
export const KEEP = Symbol("KEEP");
/**
 * Delete any value
 */
export const DELETE = Symbol("DELETE");

export function getDefaultData(entry, type) {
  switch (type) {
    case "pf1Action":
      return action;
    case "pf1Change":
      return change;
    case "Token":
      return token;
    case "Actor":
      if (["character", "npc"].includes(entry.type))
        return character;
      break;
  }
}

/**
 * Return the default data for an `Action` component, akin to the template data used for documents like `Item` and `Actor`.
 *
 * @returns {object}}
 */
const action = {
  uses: {
    perAttack: false,
  },
  damage: {
    parts: [],
    critParts: [],
    nonCritParts: [],
  },
  extraAttacks: {
    manual: [],
  },
  ability: {
    critRange: 20,
    critMult: 2,
  },
  save: {
    harmless: false,
  },
  notes: {
    effect: [],
    footer: [],
  },
  soundEffect: "",
  powerAttack: {
    damageBonus: 2,
    critMultiplier: 1,
  },
  naturalAttack: {
    primary: true,
    secondary: {
      damageMult: 0.5,
    },
  },
  nonlethal: false,
  splash: false,
  touch: false,
  alwaysUsable: false,
  usesAmmo: false,
  conditionals: [],
  enh: {
    value: null,
  },
  material: {
    addon: [],
    normal: {
      custom: false,
    },
  },
};

/**
 * Return the default data for an `Change` component, akin to the template data used for documents like `Item` and `Actor`.
 *
 * @returns {object} - Default change data
 */
const change = {
  operator: "add",
  priority: 0,
};

/**
 * Token Default Data
 *
 * @returns {object} - Token default data
 */
const token = {
  actorLink: false,
  disposition: -1,
  height: 1,
  width: 1,
  sight: {
    enabled: false,
  },
  light: {
    dim: 0,
    bright: 0,
    color: null,
  },
  texture: {
    offsetX: DELETE,
    offsetY: DELETE,
    rotation: DELETE,
    scaleY: KEEP,
    scaleX: KEEP,
    src: KEEP,
  },
  flags: {
    pf1: {
      staticSize: false,
    },
  },
};

const character = {
  system: {
    abilities: {
      str: { value: KEEP },
      dex: { value: KEEP },
      con: { value: KEEP },
      int: { value: KEEP },
      wis: { value: KEEP },
      cha: { value: KEEP },
    },
    attributes: {
      savingThrows: {
        fort: {
          ability: "con",
        },
        ref: {
          ability: "dex",
        },
        will: {
          ability: "wis",
        },
      },
      ac: {
        normal: {
          ability: "dex",
        },
        touch: {
          ability: "dex",
        },
      },
      attack: {
        meleeAbility: "str",
        rangedAbility: "dex",
      },
      cmbAbility: "str",
      cmd: {
        dexAbility: "dex",
        strAbility: "str",
      },
      hpAbility: "con",
      init: {
        ability: "dex",
      },
    },
    traits: {
      hardness: null,
      carryCapacity: {
        bonus: {
          user: 0,
        },
        multiplier: {
          base: 1,
          user: 0,
        },
      },
    },
  },
};
