/**
 * Replace PF1 vNEXT statements with actual versions.
 */

import * as TypeDoc from "typedoc";

import manifest from "../../public/system.json" with { type: "json" };

const currentVersion = Number(manifest.version.split(".").shift());
const nextVersion = currentVersion + 1;

/**
 * Determine version
 *
 * @remarks
 * - This is incorrect for patches.
 *
 * @param {number} [offset]
 * @returns {number}
 */
function getVersion(offset = 0) {
  return nextVersion + Number(offset);
}

/**
 *  Handle page end event to replace vNEXT strings with naïve next version assumption
 *
 * @param {TypeDoc.PageEvent} page
 */
function onEndPage(page) {
  if (!page.contents) return;
  page.contents = page.contents.replaceAll(/PF1 vNEXT(?<offset>\+\d)?/g, (_match, offset) => {
    return `PF1 v${getVersion(offset)}`;
  });
}

/**
 * Initialize plugin
 *
 * @param {TypeDoc.Application} app
 */
export function load(app) {
  app.renderer.on(TypeDoc.Renderer.EVENT_END_PAGE, onEndPage);
}
