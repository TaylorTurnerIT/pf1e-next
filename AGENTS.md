# PF1e-Next — Repository Guidelines

These guidelines govern all engineering, UX design, compendium compilation, licensing compliance, and testing work in `pf1e-next`.

## 1. Distribution, Licensing & Provenance (Non-Negotiable)

- **Independent distribution only:** `pf1-next` is distributed via self-hosted GitHub Releases (`system.json` manifest URL) and is **never** submitted to the official FoundryVTT package directory, respecting upstream's AI policy.
- **Distinct system ID:** Always use system ID `"pf1-next"` so users can install it side-by-side with official `pf1` without clobbering existing worlds. Support migration via a clean, reversible `pf1` world/actor/pack importer.
- **GPL-3.0 code compliance:** Preserve [LICENSE.txt](LICENSE.txt) (GPL-3.0), upstream copyright headers, and [CREDITS.md](CREDITS.md) for all derivative code adapted from `pf1-core` or `pf1-content`. Document modified files and dates clearly.
- **OGL v1.0a content compliance:** Preserve [OGL.txt](OGL.txt) and its complete Section 15 Copyright Notice chain. Never distribute Paizo Product Identity (setting lore, copyrighted map art, proprietary Adventure Path text) inside public compendiums or releases.
- **Honest provenance:** Keep `"original_book_verified": false` on all rule data unless verified directly against physical or official Paizo sourcebooks.

## 2. Rules Fidelity vs. UX Philosophy

- **Strict Paizo 1PP RAW by default:** Never adopt Owlcat *Wrath of the Righteous* (WotR) mechanical rule changes (such as loose 2-melee flanking, non-RAW bonus stacking, or altered spell mechanics). Preserve exact PF1e RAW: opposite-sides flanking, 23-type bonus stacking algebra, same-source non-stacking, Paizo June 2013 FAQ double-ability-mod bans, `DR/X and Y` conjunction bypasses, `+1/+3/+4/+5` enhancement DR bypass, `10 + damage + SL` Concentration, polymorph melded-gear rules, and exact Shadow Magic reality scaling.
- **Optional EitR 2021 world setting:** Gate *The Elephant in the Room* (2021) overrides cleanly behind an explicit world setting (`rulesetVariant: "paizo_1pp" | "eitr_2021"`), keeping 1PP untouched when off.
- **Non-Negotiable UX Rule — Progressive Disclosure & Zero Clutter (PF2e Standard):**
  - **Never clutter the screen** with pointless tooltips, arbitrary counts (`"14 rules loaded"`, `"37 modifiers"`), unsolicited warning banners, or unused toggles.
  - **Keep complexity out of the user's face unless they explicitly ask for it** (like FoundryVTT PF2e).
  - Show only clean final totals and actions relevant to *this* character on the default sheet (never display `Smite Evil` or `Rage` toggles on a character who does not have them, and never put red/orange/blue Bench-Pressing badges on the active play sheet).
  - Put modifier/stacking breakdowns, shadowed-bonus notes, DR/ER/Vulnerability math, and Bench-Pressing/Defense-Imbalance advice behind **explicit click-to-expand disclosures, collapsed chat-card chevrons, or the dedicated Level-Up / Inspector drawer**.
  - Make canvas visual helpers (AoO/Flanking/Cover/Reach) subtle and opt-in rather than permanent screen noise.
- **WotR Ergonomics + PF2e Rule Elements:** Let the engine handle numerical math silently in the background via declarative Rule Elements (`system.rules`) rather than plain-text `contextNotes` or fragile `scriptCalls`.

## 3. Architectural & Quality Invariants

- **Pure-TypeScript Algebraic Core (`module/engine/`):** Keep `BonusLedger`, `PredicateEvaluator`, `ResistanceDRResolver`, `PolymorphEngine`, `MetamagicResolver`, `PrerequisiteDAG`, and `ShadowDisbeliefResolver` 100% free of Foundry globals so headless Vitest tests execute in seconds.
- **Deterministic 5-Stage Acyclic `prepareDerivedData`:** Never mutate actor stats sequentially inside per-change loops or overwrite derived fields (`reach.total`, `cmd`) after change resolution.
- **Cross-Check Against Z3/Lean Golden Vectors:** Export and run golden test vectors from the linked `pf1e-algebraic-engine` repository (`135` adversarial traps, `20` legal anchors, `14` EitR checks, `215` Lean 4 theorem witnesses, plus `BonusLedger` permutation fuzzing) in CI on every rules-engine PR.
- **Generalize Rule Shapes Before Hand-Coding One-Offs:** When automating text-only feats, spells, traits, or class features, compile recurring rule shapes into validated Rule Elements before writing special-case handlers.
- **Fix Every Audited `pf1-core` Critical Defect on Day One:** Never ship UI-coupled DR/ER/Vulnerability math (`RE-001`/`RE-002`), order-dependent typed penalties (`RE-003`), `reach` clobbering (`RE-005`), AC-penalty CMD omission (`RE-006`), DR `AND`-as-`OR` (`RE-008`), `+5`-wrong Concentration DC (`RE-010`), or multi-token `@Apply` early return (`text-enrichers.mjs:1037`).

## 4. Linked Research Workspace

- The sibling research engine (`pf1e-algebraic-engine`) is attached as a tracked folder and provides:
  - Local mirrors of `pf1-core` v11.11, `pf1-content` v11.4.0, and `pf1-statblock-library` v0.8.0 (`data/pf1_repos/`).
  - Canonical `dataset/pf1_ir_v1/` (`20,484` records, `2,929`-feat DAG, `3,069` spells, `54` classes, `41` archetypes).
  - Formal oracle (`pf1_sys/z3_legality_prover.py`, `formal/PF1e/`), `41` verified builds (`builds/`), Build Auditor (`pf1_sys/build_auditor.py`), GM Encounter Tuner (`pf1_sys/gm_encounter_tuner.py`), Career Curves (`pf1_sys/career_curves.py`), and Roguelike engine (`pf1_sys/roguelike/`).
