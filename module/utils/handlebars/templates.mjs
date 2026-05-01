/**
 * @typedef {typeof templatePaths[number]} CachedTemplatePath
 * A path to a template that has been cached as part of the partial preloading process.
 */

/**
 * A list of template paths to pre-load
 */
const templatePaths = /** @type {const} */ ([
  // Dialogs
  "systems/pf1/templates/internal/consequence-list.hbs",

  // Roll dialog
  "systems/pf1/templates/chat/roll-dialog.hbs",
  "systems/pf1/templates/apps/parts/actions.hbs",

  // Item description headers & footers
  "systems/pf1/templates/items/headers/spell-header.hbs",
  "systems/pf1/templates/items/headers/attack-header.hbs",
  "systems/pf1/templates/items/headers/equipment-header.hbs",
  "systems/pf1/templates/items/headers/effect-header.hbs",
  "systems/pf1/templates/items/headers/implant-header.hbs",
  "systems/pf1/templates/items/headers/template-header.hbs",
  "systems/pf1/templates/items/headers/spell-header.hbs",

  "systems/pf1/templates/items/footers/class-footer.hbs",

  // Chat
  "systems/pf1/templates/chat/roll-ext.hbs",
  "systems/pf1/templates/chat/damage-roll.hbs",

  "systems/pf1/templates/chat/defense-card.hbs",
  "systems/pf1/templates/chat/defense-card-vehicle.hbs",

  "systems/pf1/templates/chat/parts/gm-description.hbs",

  "systems/pf1/templates/chat/parts/item-notes.hbs",
  "systems/pf1/templates/chat/parts/message-footer.hbs",

  // Sidebar
  "systems/pf1/templates/internal/compendium-directory.hbs",
]);

/**
 * Preloads templates used by AppV2.
 *
 * Also reads additional templates in `PRELOAD_TEMPLATES` static in case apps have templates unrelated to parts.
 *
 * App can define `PRELOAD` static with value as false to prevent preloading.
 * This is mostly used for apps that users are not expected to really ever open.
 *
 * @param {foundry.applications.api.Application} app
 * @param {string[]} templates
 */
function preloadApp(app, templates) {
  if (app.PRELOAD === false) return;

  const app_templates = [];

  // Custom extra template preloading
  if (app.PRELOAD_TEMPLATES) app_templates.push(...app.PRELOAD_TEMPLATES);

  // Preload normal parts
  if (app.PARTS) {
    for (const part of Object.values(app.PARTS)) {
      app_templates.push(part.template, ...(part.templates ?? []));
    }
  }

  templates.push(...app_templates.filter(Boolean));
}

/**
 * Preload apps present in an object.
 *
 * @param {object} struct
 * @param {string[]} templates
 */
function preloadApps(struct, templates) {
  const children = [];

  for (const entry of Object.values(struct)) {
    if (!entry) continue;
    if (!foundry.utils.isSubclass(entry, foundry.applications.api.Application)) {
      // Ignore unidentified classes and already instanced classes
      if (["Function", "HelpBrowserPF"].includes(entry.constructor.name)) continue;

      children.push(entry);
      continue;
    }

    preloadApp(entry, templates);
  }

  for (const c of children) {
    preloadApps(c, templates);
  }
}

/**
 * Preload application templates
 *
 * @internal
 * @returns {void}
 */
export async function preload() {
  const templates = [...templatePaths];

  preloadApps(pf1.applications, templates);

  preloadApp(pf1.canvas.TokenHUDPF, templates);

  templates.push(...pf1.components.ActionUse.TEMPLATES);

  return foundry.applications.handlebars.loadTemplates([...new Set(templates)]);
}

/**
 * Synchronously render a cached Handlebars template using provided data.
 *
 * @see {renderTemplate}
 *
 * @internal
 * @private
 * @param {CachedTemplatePath} path - The template identifier
 * @param {object} [data={}] - The data provided to the template
 * @throws {Error} If the requested template could not be found in the cache
 * @returns {string} The rendered HTML
 */
export function renderCachedTemplate(path, data = {}) {
  /** @type {Handlebars.TemplateDelegate | undefined} */
  const template = Handlebars.partials[path];
  if (!template) throw new Error(`Template ${path} not found in cache`);

  return template(data, {
    allowProtoMethodsByDefault: true,
    allowProtoPropertiesByDefault: true,
    preventIndent: true,
  });
}
