if (import.meta.env.DEV) {
  Hooks.once("setup", () => {
    for (const [dn, types] of Object.entries(game.system.documentTypes)) {
      for (const type of Object.keys(types)) {
        if (CONFIG[dn].dataModels[type] instanceof foundry.abstract.TypeDataModel)
          console.error(`PF1 | ${dn} type ${type} is missing its data model!`);
      }
    }
  });
}
