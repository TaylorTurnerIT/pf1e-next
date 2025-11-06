/**
 * Return the default data for an `ItemAction` component, akin to the template data used for documents like `Item` and `Actor`.
 *
 * @returns {object}}
 */
export function getActionDefaultData() {
  return {
    _id: "",
    name: "",
    img: "",
    description: "",
    tag: "",
    activation: {
      cost: 1,
      type: "",
      unchained: {
        cost: 1,
        type: "",
      },
    },
    duration: {
      value: null,
      units: "",
      dismiss: false,
      concentration: false,
    },
    target: {
      value: "",
    },
    range: {
      value: null,
      units: "",
      maxIncrements: 1,
      minValue: null,
      minUnits: "",
    },
    uses: {
      autoDeductChargesCost: "",
      perAttack: false,
      self: {
        value: 0,
        maxFormula: "",
        per: "",
      },
      spellPointCost: "",
    },
    measureTemplate: {
      type: "",
      size: "",
      color: "",
      texture: "",
    },
    attackName: "",
    actionType: "other",
    attackBonus: "",
    bab: "",
    critConfirmBonus: "",
    damage: {
      parts: [],
      critParts: [],
      nonCritParts: [],
    },
    extraAttacks: {
      type: "",
      manual: [],
      formula: {
        count: "",
        bonus: "",
        label: "",
      },
    },
    ability: {
      attack: "",
      damage: "",
      max: null,
      damageMult: null,
      critRange: 20,
      critMult: 2,
    },
    save: {
      dc: "",
      type: "",
      description: "",
      harmless: false,
    },
    notes: {
      effect: [],
      footer: [],
    },
    soundEffect: "",
    powerAttack: {
      multiplier: null,
      damageBonus: 2,
      critMultiplier: 1,
    },
    naturalAttack: {
      primary: true,
      secondary: {
        attackBonus: "",
        damageMult: 0.5,
      },
    },
    nonlethal: false,
    splash: false,
    touch: false,
    alwaysUsable: false,
    usesAmmo: false,
    effect: "",
    area: "",
    conditionals: [],
    enh: {
      value: null,
    },
    ammo: {
      type: "none",
      cost: 1,
    },
    alignments: {
      chaotic: null,
      evil: null,
      good: null,
      lawful: null,
    },
    material: {
      addon: [],
      normal: {
        custom: false,
        value: "",
      },
    },
  };
}

/**
 * Return the default data for an `ItemChange` component, akin to the template data used for documents like `Item` and `Actor`.
 *
 * @returns {object} - Default change data
 */
export function getChangeDefaultData() {
  return {
    _id: "",
    formula: "",
    operator: "add",
    target: "",
    type: "",
    priority: 0,
    flavor: undefined,
  };
}

/**
 * @returns {object} - Token default data
 */
export function getTokenDefaultData() {
  return {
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
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      scaleY: 1,
      scaleX: 1,
      src: "",
    },
    flags: {
      pf1: {
        staticSize: false,
      },
    },
  };
}

export function addMissingItemData(type, data = {}) {
  data.showInCombat = false;

  switch (type) {
    case "race":
    case "container":
    case "class":
      delete data.showInCombat;
      break;
  }

  return data;
}

export function getCharacterDefaultData() {
  return {
    attributes: {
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
      sr: {
        formula: "",
      },
      acNotes: "",
      cmdNotes: "",
      srNotes: "",
      saveNotes: "",
    },
    traits: {
      aura: {
        custom: "",
      },
      fastHealing: "",
      regen: "",
      cres: "",
      bonusFeatFormula: "",
      bonusSkillRankFormula: "",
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
    details: {
      age: "",
      deity: "",
      gender: "",
      height: "",
      weight: "",
    },
  };
}
