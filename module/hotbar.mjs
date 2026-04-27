/**
 * Create Macro
 *
 * @param {object} data
 * @param {number} slot
 * @returns {Promise<ReturnType<typeof game.user.assignHotbarMacro>>} - Upstream update return value for hotbar assignment
 */
async function invokeMacroWizard(data, slot) {
  const { type, uuid } = data;
  const doc = uuid ? await fromUuid(uuid) : null;

  const result = await pf1.applications.MacroWizard.wait({
    type,
    uuid,
    document: doc,
    dropData: data,
  });
  if (!result) return;

  const macro = await Macro.create(
    {
      name: result.name,
      type: "script",
      img: result.img,
      command: result.script,
      flags: {
        pf1: {
          macro: {
            uuid: doc.uuid,
            type: result.type || result.scriptType,
          },
        },
      },
    },
    { displaySheet: false }
  );

  return game.user.assignHotbarMacro(macro, slot);
}

// Delay hotbarDrop handler registration to allow modules to override it.
Hooks.once("ready", () => {
  Hooks.on("hotbarDrop", (bar, data, slot) => {
    const { type, uuid } = data;

    // Open macro wizard for supported types
    if (
      uuid &&
      (pf1.applications.MacroWizard.DOCUMENT_TYPES.includes(type) ||
        pf1.applications.MacroWizard.DROP_TYPES.includes(type))
    ) {
      invokeMacroWizard(data, slot);
      return false;
    }
  });
});
