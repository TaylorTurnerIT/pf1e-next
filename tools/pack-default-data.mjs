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
  ability: {
    critRange: KEEP,
    critMult: KEEP,
  },
  save: {
    harmless: false,
  },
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
  disposition: KEEP,
  height: KEEP,
  width: KEEP,
  sight: {
    angle: DELETE,
    attenuation: DELETE,
    enabled: false,
    brightness: DELETE,
    contrast: DELETE,
    range: DELETE,
    saturation: DELETE,
    visionMode: DELETE,
  },
  light: {
    alpha: DELETE,
    angle: DELETE,
    animation: DELETE,
    attenuation: DELETE,
    bright: 0,
    color: null,
    coloration: 1,
    contrast: 0,
    darkness: DELETE,
    dim: 0,
    luminosity: 0.5,
    negative: DELETE,
    priority: DELETE,
    saturation: 0,
    shadows: 0,
  },
  texture: {
    offsetX: DELETE,
    offsetY: DELETE,
    anchorX: DELETE,
    anchorY: DELETE,
    fit: DELETE,
    alphaThreshold: DELETE,
    tint: DELETE,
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
      hp: {
        nonlethal: 0,
        offset: 0,
        temp: 0,
      },
      vigor: {
        offset: 0,
        temp: 0,
      },
      wounds: {
        offset: 0,
      },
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
