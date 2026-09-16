export async function migrate() {
  // Migrate pf1.allowBackgroundSkills to pf1.skills.background
  // Since PF1 vNEXT
  const bgsk = game.settings.storage.get("world").find((i) => i.key === "pf1.allowBackgroundSkills");
  if (bgsk) {
    if (bgsk.value) {
      const cfg = game.settings.get("pf1", "skills").toObject();
      cfg.background = true;
      await game.settings.set("pf1", "skills", cfg);
    }
    bgsk.delete();
  }
}
