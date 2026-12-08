# PF1e-Next

An independent, next-generation **Pathfinder 1e** FoundryVTT system (`pf1-next`) and unified tabletop ecosystem built on top of `pf1-core` (`v11.11`, Foundry v14 `ApplicationV2` + `TypeDataModel`).

> **Provenance:** `"original_book_verified": false` across imported rule data until verified directly against physical or official Paizo sourcebooks.

## Core Philosophy

- **Strict Paizo 1PP RAW (plus optional Elephant in the Room 2021):** Zero Owlcat *Wrath of the Righteous* house-rule changes. Stacking, opposite-sides flanking, `DR/good and silver`, `10 + damage + SL` Concentration, Polymorph gear melding, and Shadow Magic reality stay strictly faithful to PF1e RAW.
- ***Wrath of the Righteous* UI/UX + Foundry PF2e Automation:** Numerical math runs automatically with WotR-grade hoverable bonus/shadowed-duplicate tooltips, a persistent glowing stance/ability bar, a guided prerequisite-filtered level-up & archetype diff matrix, battlefield AoO/flank/cover previews, token duration-ring buff badges, and a PF2e-style declarative Rule-Element engine (`14` REs + pure-TS algebraic `BonusLedger`).
- **Independent Distribution & License Compliance:** Published independently via self-hosted GitHub Releases `system.json` manifest URLs outside the official FoundryVTT package directory (respecting upstream's AI policy). Distinct Foundry system ID **`pf1-next`** supports side-by-side installation with official `pf1` plus a one-click `pf1` world/actor/pack importer.
  - **Code License:** GNU General Public License v3 ([LICENSE.txt](LICENSE.txt)) with upstream `pf1-core` / `pf1-content` copyright and attribution preserved in [CREDITS.md](CREDITS.md).
  - **Game Content License:** Open Game License v1.0a ([OGL.txt](OGL.txt)) with the full Section 15 chain preserved and Paizo Product Identity excluded.

## Unified Ecosystem Pillars

1. **`pf1-next` Core FoundryVTT System:** Pure-TS algebraic `BonusLedger`, `14` PF1e Rule Elements, 5-stage acyclic `prepareDerivedData`, Unified Strikes, Target-Aware Attack/Save/DR/Vulnerability/Evasion/Condition Chat Cards, Automated Compendium Compiler (`54.5%+` text-only backlog auto-compiled), and Tier-C Creative Magic UX.
2. **Integrated Player Builder & Power Analyzer:** Guided automated character builder (prerequisites, archetypes, choice sets, metamagic drawer) paired with a live **Power Level & Standard-30 Band Meter**, `BonusLedger` overlap/errata linter, and upgrade advisor.
3. **Party-Aware GM Encounter & Campaign Tuner:** Measure any encounter or multi-fight day directly against your Foundry party (TPK/cakewalk rates, weak-save audit, spotlight Gini) with minimal monster/template/pacing adjustment prescriptions.
4. **Playable Roguelike Mode:** Multi-Act tactical PF1e roguelike sharing the `pf1-next` algebraic engine and character sheets (delivered as either a Foundry companion module or standalone game).
5. **Encounter-by-Encounter Adventure Path Automation (Long-Term North Star):** Agent-driven workflow to convert an Adventure Path encounter by encounter into ready-to-play Foundry scenes: fully automated RAW monsters/NPCs, official or superior community battlemaps (with walls, lighting, and elevation), and encounter-themed audio/music playlists.

## Key Starting Documents

- [AGENTS.md](AGENTS.md) — Engineering rules, licensing guardrails, and verification invariants.
- [docs/VISION_AND_ECOSYSTEM.md](docs/VISION_AND_ECOSYSTEM.md) — Complete product vision, UX inspiration, and ecosystem integration map.
- [docs/audit/FOUNDRY_PF1E_ADVERSARIAL_REVIEW_AND_PF1E_NEXT_BLUEPRINT.md](docs/audit/FOUNDRY_PF1E_ADVERSARIAL_REVIEW_AND_PF1E_NEXT_BLUEPRINT.md) — Master adversarial audit of `pf1-core` v11.11 + `pf1-content` v11.4.0.
- [docs/audit/pf1e_next_architecture.md](docs/audit/pf1e_next_architecture.md) & [docs/audit/pf1e_next_roadmap.json](docs/audit/pf1e_next_roadmap.json) — 6-layer architecture spec, `14` Rule-Element TypeScript schemas, and 4-phase roadmap.
- Upstream formal/research engine tracked folder: `pf1e-algebraic-engine` (`dataset/pf1_ir_v1/`, `formal/PF1e/`, `pf1_sys/`, `engine/`, `builds/`).
