/**
 * Skill Preset Configuration
 *
 * @hideconstructor
 */
import * as PF1CONST from "../../const.mjs";

export class SkillPresetConfigModel extends foundry.abstract.DataModel {
  static defineSchema() {
    const { fields } = foundry.data;

    return {
      packs: new fields.SetField(new fields.StringField({ blank: false, nullable: false, required: true }), {
        initial: ["pf1-next.skills-core"],
        required: true,
      }),
      consolidated: new fields.BooleanField({ initial: false }),
      background: new fields.BooleanField({ initial: () => {
        const worldSettings = game.settings.storage.get("world");
        const bgsk = worldSettings.find((i) => i.key === `${PF1CONST.SYSTEM_ID}.allowBackgroundSkills`)
          ?? worldSettings.find((i) => i.key === `${PF1CONST.LEGACY_SYSTEM_ID}.allowBackgroundSkills`);
        return bgsk?.value ?? false;
      } }),
      sets: new fields.BooleanField({ initial: false }),
    };
  }
}

export class SkillPresetConfig extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  /** @type {keyof typeof pf1.config.skillPresets | "custom"} */
  #preset = "custom";

  /** @type {SkillPresetConfigModel} */
  #config = game.settings.get(PF1CONST.SYSTEM_ID, "skills");

  /** @type {Set<string>} */
  #packs = this.#config.packs;

  /** @type {boolean} */
  #background = this.#config.background;
  /** @type {boolean} */
  #consolidated = this.#config.consolidated;
  /** @type {boolean} */
  #sets = this.#config.sets;

  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["pf1", "skill-preset-config"],
    id: "pf1-skill-preset-configuration",
    window: {
      icon: "fa-solid fa-hands-asl-interpreting",
      title: "PF1.Application.Settings.SkillPresets.Title",
      contentClasses: ["standard-form"],
    },
    position: {
      width: 380,
    },
    form: {
      handler: this.#onSubmit,
      submitOnChange: true,
    },
    actions: {
      save: this.#onSave,
      remove: this.#onRemovePack,
    },
  };

  static PARTS = {
    config: {
      template: "systems/pf1-next/templates/settings/skill-preset-config.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  get isEditable() {
    return game.user.isGM;
  }

  #getSourceLabel(pack) {
    switch (pack.metadata.packageType) {
      case "world":
        return game.world.title;
      case "system":
        return game.system.title;
      default:
        return game.modules.get(pack.metadata.packageName).title;
    }
  }

  #preparePack(packId) {
    const pack = game.packs.get(packId);
    if (!pack) {
      console.error(`Pack "${pack}" not found!`);
      return {
        id: packId,
        label: packId,
        missing: true,
      };
    }

    return {
      ...pack.metadata,
      id: packId,
      sourceLabel: this.#getSourceLabel(pack),
    };
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    switch (partId) {
      case "config":
        this._prepareConfigContext(context, options);
        break;
      case "footer":
        context.buttons = [{
          action: "save",
          label: "SETTINGS.Save",
          icon: "fa-solid fa-save",
        }];
        break;
    }

    return context;
  }

  _prepareConfigContext(context, options) {
    if (options.isFirstRender) {
      // Figure out which preset is initially selected
      const presets = pf1.config.skillPresets;
      for (const [presetId, preset] of Object.entries(presets)) {
        const packs = preset.packs;
        if (packs.length !== this.#packs.size) continue;
        if ((preset.background ?? false) !== this.#config.background) continue;
        if ((preset.consolidated ?? false) !== this.#config.consolidated) continue;
        if ((preset.sets ?? false) !== this.#config.sets) continue;
        if (packs.every((p) => this.#packs.has(p))) {
          this.#preset = presetId;
          break;
        }
      }
    }

    const builtin = this.#preset !== "custom";
    let packOptions = [];

    if (!builtin) {
      packOptions = game.packs
        .filter(
          (p) =>
            p.metadata.type === "Item" && p.index.some((e) => e.type === "skill") && !this.#packs.has(p.metadata.id),
        )
        .map((p) => ({
          ...p.metadata,
          id: p.metadata.id,
          sourceLabel: this.#getSourceLabel(p),
        }));
    }

    Object.assign(context, {
      config: pf1.config,
      presets: pf1.config.skillPresets,
      preset: this.#preset,
      background: this.#background,
      consolidated: this.#consolidated,
      sets: this.#sets,
      builtin,
      packOptions,
      packs: this.#packs.map((pack) => this.#preparePack(pack)),
    });
  }

  /**
   * @this {SkillPresetConfig}
   * @param {Event} event
   * @param {HTMLFormElement} form
   * @param {*} formData
   */
  static #onSubmit(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    this.#preset = formData.preset;

    if (this.#preset === "custom") {
      this.#packs = new Set(Object.values(formData.packs).filter((p) => !!p));
      this.#background = formData.background ?? this.#background ?? false;
      this.#consolidated = formData.consolidated ?? this.#consolidated ?? false;
      this.#sets = formData.sets ?? this.#sets ?? false;
    }
    else {
      const preset = pf1.config.skillPresets[this.#preset];
      this.#packs = new Set(preset.packs);
      this.#background = preset.background ?? false;
      this.#consolidated = preset.consolidated ?? false;
      this.#sets = preset.sets ?? false;
    }

    this.render();
  }

  /**
   * @this {SkillPresetConfig}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onRemovePack(event, target) {
    const el = event.target.closest(".pack[data-pack]");
    const packId = el.dataset.pack;
    this.#packs = this.#packs.filter((p) => p !== packId);
    this.render();
  }

  /**
   * @this {SkillPresetConfig}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onSave(event, target) {
    game.settings.set(PF1CONST.SYSTEM_ID, "skills", {
      packs: [...this.#packs],
      background: this.#background,
      consolidated: this.#consolidated,
      sets: this.#sets,
    });
    this.close();
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onClose(options) {
    super._onClose(options);

    this.#preset = null;
    this.#config = null;
    this.#packs = null;
  }
}
