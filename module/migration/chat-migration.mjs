/**
 * Convert old chat actions to current ones
 *
 * @param {pf1.documents.ChatMessagePF} msg
 * @returns {object | null} - Update data
 * @since PF1 vNEXT
 */
export function handleChatActions(msg) {
  const updateData = {};

  const dom = document.createElement("div");
  dom.innerHTML = msg.content;

  // Do not trust innerHTML to be good measure of actual changes
  let modified = false;

  // Primary save button; unchanged
  // const save = dom.querySelector(".card-button-group [data-action='save']");

  const content = dom.querySelector(".pf1.chat-card");
  if (!content) return null;

  // Add missing toggleDescription action to header
  const header = content.querySelector("header.card-header");
  if (header) {
    const description = content.querySelector(".card-content .item-description");
    if (description && !header.dataset.action) {
      header.dataset.action = "toggleDescription";
      modified = true;
    }
  }

  const targets = content.querySelector(".attack-targets");
  if (targets) {
    // Save action
    for (const el of targets.querySelectorAll(".saving-throws .click[data-save]")) {
      // <el data-save="ref"> -> <el data-action="save" data-save="ref">
      if (!el.dataset.action) {
        el.dataset.action = "save";
        modified = true;
      }
    }

    // Show defenses
    // <el class="ac"> -> <el class="ac" data-action="showDefenses">
    for (const el of targets.querySelectorAll(".target > :is(.ac,.cmd)")) {
      if (!el.dataset.action) {
        el.dataset.action = "showDefenses";
        modified = true;
      }
    }

    // Redundant data
    // Scrub redundant <el data-gm-sensitive-uuid="..."> repeating parent <el class="target" data-uuid="...">
    for (const el of targets.querySelectorAll("[data-gm-sensitive-uuid]")) {
      const parent = el.closest(".target");
      if (parent) {
        parent.dataset.uuid ??= el.dataset.gmSensitiveUuid;
      }
      delete el.dataset.gmSensitiveUuid;
      modified = true;
    }

    // Focus target
    // <img class="target-image"> -> <img class="target-image" data-action="focusToken">
    for (const el of targets.querySelectorAll(".target-image")) {
      if (!el.dataset.action) {
        el.dataset.action = "focusToken";
      }
    }
  }

  if (modified) {
    return {
      content: dom.innerHTML,
    };
  }

  return null;
}
