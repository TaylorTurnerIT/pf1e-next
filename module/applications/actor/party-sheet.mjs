import { ActorSheetPF } from "./abstract/actor-sheet.mjs";
import {
  PARTY_EXPLORATION_SKILLS,
  normalizePartyMemberRefs,
  preparePartySheetViewModel,
} from "../../ux-next/party/party-sheet-engine.ts";

/* -------------------------------------------------------------------------- */
/*  Live Actor -> PartyMemberSnapshot Adapter                                 */
/* -------------------------------------------------------------------------- */

function toFiniteNumber(raw, fallback = 0) {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function extractActorSenses(actor) {
  const senses = actor.system?.traits?.senses;
  if (!senses || typeof senses !== "object") return [];
  const out = [];

  const dv = Number(senses.dv?.total ?? senses.dv ?? 0);
  if (Number.isFinite(dv) && dv > 0) out.push(`Darkvision ${dv} ft`);

  if (senses.ll?.enabled) {
    const mult = Number(senses.ll?.multiplier?.dim ?? 2);
    out.push(mult > 2 ? `Low-Light Vision (×${mult})` : "Low-Light Vision");
  }

  const bs = Number(senses.bs?.total ?? senses.bs ?? 0);
  if (Number.isFinite(bs) && bs > 0) out.push(`Blindsense ${bs} ft`);

  const bse = Number(senses.bse?.total ?? senses.bse ?? 0);
  if (Number.isFinite(bse) && bse > 0) out.push(`Blindsight ${bse} ft`);

  const ts = Number(senses.ts?.total ?? senses.ts ?? 0);
  if (Number.isFinite(ts) && ts > 0) out.push(`Tremorsense ${ts} ft`);

  const sc = Number(senses.sc?.total ?? senses.sc ?? 0);
  if (Number.isFinite(sc) && sc > 0) out.push(`Scent ${sc} ft`);

  if (senses.si) out.push("See Invisibility");
  if (senses.tr) out.push("True Seeing");
  if (senses.custom) {
    for (const part of String(senses.custom).split(/[;,]+/)) {
      const trimmed = part.trim();
      if (trimmed) out.push(trimmed);
    }
  }

  return out;
}

function extractActorLanguages(actor) {
  const langs = actor.system?.traits?.languages;
  if (!langs) return [];
  const out = [];
  const configLangs = pf1.config?.languages ?? {};

  const iterable = langs.total ?? langs.value ?? langs.base ?? [];
  if (iterable && typeof iterable[Symbol.iterator] === "function") {
    for (const key of iterable) {
      const clean = String(key ?? "").trim();
      if (!clean) continue;
      out.push(configLangs[clean] ?? clean);
    }
  }
  if (langs.custom) {
    for (const part of String(langs.custom).split(/[;,]+/)) {
      const trimmed = part.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return Array.from(new Set(out));
}

function extractActorConditions(actor) {
  const seen = new Set();
  const out = [];
  const add = (id, label) => {
    const cleanId = String(id ?? "").trim().toLowerCase();
    if (!cleanId || seen.has(cleanId)) return;
    seen.add(cleanId);
    const reg = pf1.registry?.conditions?.get?.(cleanId);
    const resolvedLabel = label || reg?.name || cleanId.charAt(0).toUpperCase() + cleanId.slice(1);
    out.push({ id: cleanId, label: resolvedLabel });
  };

  if (actor.statuses && typeof actor.statuses[Symbol.iterator] === "function") {
    for (const s of actor.statuses) add(s);
  }
  const condFlags = actor.system?.attributes?.conditions;
  if (condFlags && typeof condFlags === "object") {
    for (const [k, active] of Object.entries(condFlags)) {
      if (active === true) add(k);
    }
  }
  return out;
}

function extractActorSkills(actor) {
  const out = {};
  for (const def of PARTY_EXPLORATION_SKILLS) {
    let mod = 0;
    let rank = 0;
    let rt = def.trainedOnly;

    const info = typeof actor.getSkillInfo === "function" ? actor.getSkillInfo(def.key) : null;
    if (info) {
      mod = toFiniteNumber(info.mod, 0);
      rank = toFiniteNumber(info.rank, 0);
      rt = Boolean(info.rt ?? def.trainedOnly);
    }
    else {
      const sk = actor.skills?.get?.(def.key)?.system ?? actor.system?.skills?.[def.key];
      if (sk) {
        mod = toFiniteNumber(sk.mod ?? sk.total, 0);
        rank = toFiniteNumber(sk.rank, 0);
        rt = Boolean(sk.rt ?? def.trainedOnly);
      }
    }

    out[def.key] = { mod, rank, rt };
  }
  return out;
}

function extractActorClassSummary(actor) {
  const classes = actor.itemTypes?.class ?? [];
  const parts = classes
    .filter((c) => Number(c.system?.level ?? 0) > 0)
    .map((c) => `${c.name} ${c.system.level}`);
  if (parts.length > 0) return parts.join(" / ");
  const lvl = Math.trunc(toFiniteNumber(actor.system?.details?.level?.value, 0));
  return lvl > 0 ? `Level ${lvl}` : "";
}

function actorToMemberSnapshot(actor, ref, index) {
  const sys = actor.system ?? {};
  const level = Math.max(
    1,
    Math.trunc(
      toFiniteNumber(
        sys.details?.level?.value,
        (actor.itemTypes?.class ?? []).reduce((s, c) => s + Math.max(0, toFiniteNumber(c.system?.level, 0)), 0) || 1,
      ),
    ),
  );

  const raceItem = actor.race ?? (actor.itemTypes?.race ?? [])[0] ?? null;
  const raceName = raceItem?.name ? String(raceItem.name) : null;
  const rawAlignment = String(sys.details?.alignment ?? "").trim().toUpperCase();
  const alignment = rawAlignment || null;

  const hpVal = Math.round(toFiniteNumber(sys.attributes?.hp?.value, 0));
  const hpMax = Math.max(1, Math.round(toFiniteNumber(sys.attributes?.hp?.max, Math.max(1, hpVal))));
  const hpTemp = Math.max(0, Math.round(toFiniteNumber(sys.attributes?.hp?.temp, 0)));

  const speedLand = toFiniteNumber(
    sys.attributes?.speed?.land?.total ?? sys.attributes?.speed?.land?.base,
    30,
  );

  const wealthGp = typeof sys.getCurrency === "function"
    ? toFiniteNumber(sys.getCurrency({ inLowestDenomination: false, pool: "all" }), 0)
    : 0;

  return {
    id: actor.id,
    uuid: actor.uuid,
    name: actor.name,
    img: actor.img || null,
    type: actor.type,
    level,
    classSummary: extractActorClassSummary(actor),
    race: raceName,
    alignment,
    role: ref?.role ?? "",
    marchingOrder: index + 1,
    hp: { value: hpVal, max: hpMax, temp: hpTemp },
    ac: Math.round(toFiniteNumber(sys.attributes?.ac?.normal?.total, 10)),
    touchAc: Math.round(toFiniteNumber(sys.attributes?.ac?.touch?.total, 10)),
    flatFootedAc: Math.round(toFiniteNumber(sys.attributes?.ac?.flatFooted?.total, 10)),
    cmd: Math.round(toFiniteNumber(sys.attributes?.cmd?.total, 10)),
    saves: {
      fort: Math.round(toFiniteNumber(sys.attributes?.savingThrows?.fort?.total, 0)),
      ref: Math.round(toFiniteNumber(sys.attributes?.savingThrows?.ref?.total, 0)),
      will: Math.round(toFiniteNumber(sys.attributes?.savingThrows?.will?.total, 0)),
    },
    initiative: Math.round(toFiniteNumber(sys.attributes?.init?.total, 0)),
    speedFt: Math.max(0, Math.round(speedLand)),
    senses: extractActorSenses(actor),
    languages: extractActorLanguages(actor),
    conditions: extractActorConditions(actor),
    skills: extractActorSkills(actor),
    wealthGp,
    canEdit: Boolean(actor.isOwner),
  };
}

/* -------------------------------------------------------------------------- */
/*  PartySheetPF (Foundry v14 ApplicationV2 Document Sheet)                   */
/* -------------------------------------------------------------------------- */

/**
 * PF2e-inspired Party Sheet for `party` actors in PF1e-Next.
 *
 * Tabs:
 * - Overview: Member stat cards, HP/AC/Saves/CMD/Perception/Senses, shared Languages & Senses.
 * - Inventory: Shared party stash, PP/GP/SP/CP currency bar, Split Currency, Give to Member.
 * - Exploration: PF1e Skills Matrix (best-in-party & trained-only RAW), Overland Travel Pace, Marching Order & Roles.
 * - Notes: Shared Party Notes, GM-Only Secret Notes, Party Management controls.
 *
 * @hideconstructor
 */
export class PartySheetPF extends ActorSheetPF {
  static PRELOAD_TEMPLATES = ["systems/pf1-next/templates/actors/limited-sheet.hbs"];

  static SHEET_CONFIG = {
    label: "PF1.Sheet.Party",
    types: ["party"],
    makeDefault: true,
  };

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    classes: ["party", "pf1n-party-sheet"],
    window: {
      icon: "fa-solid fa-users",
      resizable: true,
    },
    position: {
      width: 840,
      height: 700,
    },
    tabs: [
      { navSelector: "nav.tabs", contentSelector: "section.primary-body", initial: "overview", group: "primary" },
    ],
    actions: {
      openMemberSheet: this._onOpenMemberSheet,
      addMember: this._onAddMember,
      removeMember: this._onRemoveMember,
      moveMemberUp: this._onMoveMemberUp,
      moveMemberDown: this._onMoveMemberDown,
      restParty: this._onRestParty,
      awardXp: this._onAwardXp,
      distributeCurrency: this._onDistributeCurrency,
      deployParty: this._onDeployParty,
      giveItemToMember: this._onGiveItemToMember,
      rollMemberSkill: this._onRollMemberSkill,
      rollGroupSkill: this._onRollGroupSkill,
      setActiveParty: this._onSetActiveParty,
      openPartyMonitor: this._onOpenPartyMonitor,
    },
  };

  static PARTS = {
    main: {
      root: true,
      template: "systems/pf1-next/templates/actors/party-sheet.hbs",
    },
    header: {
      template: "systems/pf1-next/templates/actors/party/party-header.hbs",
    },
    overview: {
      template: "systems/pf1-next/templates/actors/party/party-overview.hbs",
      scrollable: [""],
    },
    inventory: {
      template: "systems/pf1-next/templates/actors/party/party-inventory.hbs",
      scrollable: [".pf1n-party-stash__body"],
    },
    exploration: {
      template: "systems/pf1-next/templates/actors/party/party-exploration.hbs",
      scrollable: [""],
    },
    notes: {
      template: "systems/pf1-next/templates/actors/party/party-notes.hbs",
      scrollable: [""],
    },
  };

  static TABS = {
    primary: {
      initial: "overview",
      tabs: [
        { id: "overview", label: "PF1.Party.Tab.Overview" },
        { id: "inventory", label: "PF1.Party.Tab.Stash" },
        { id: "exploration", label: "PF1.Party.Tab.Exploration" },
        { id: "notes", label: "PF1.Party.Tab.Notes" },
      ],
    },
  };

  /** @inheritDoc */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    controls.findSplice((c) => c.action === "rest");
    controls.findSplice((c) => c.action === "defensesCard");
    return controls;
  }

  /** @inheritDoc */
  _configureRenderParts(options) {
    if (this.limited) {
      return {
        limited: {
          template: "systems/pf1-next/templates/actors/limited-sheet.hbs",
        },
      };
    }
    return super._configureRenderParts(options);
  }

  /** @inheritDoc */
  _configureRenderOptions(options) {
    if (this.limited) {
      options.position ??= {};
      Object.assign(options.position, { width: 480, height: "auto" });
    }
    return super._configureRenderOptions(options);
  }

  get inCharacterGeneration() {
    return false;
  }

  /* -------------------------------------------- */
  /*  Context Preparation                         */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    const refs = normalizePartyMemberRefs(this.actor.system.members);
    const refByUuid = new Map(refs.map((r) => [r.uuid, r]));
    const resolved = this.actor.system.resolvedMembers;
    const snapshots = resolved.map((member, idx) =>
      actorToMemberSnapshot(member, refByUuid.get(member.uuid), idx),
    );

    const stashItemsGp = this._computeStashItemsValueGp();
    const partyView = preparePartySheetViewModel({
      members: snapshots,
      currency: this.actor.system.currency,
      stashItemsGp,
      travelTerrain: this.actor.system.details?.travelTerrain ?? "road",
      travelPace: this.actor.system.details?.travelPace ?? "walk",
      viewerIsGm: Boolean(game.user?.isGM),
    });

    const activeParty = pf1.utils.party.getActiveParty();
    context.isActiveParty = activeParty?.id === this.actor.id;
    context.isLootSheet = true;
    context.partyView = partyView;
    context.isMetricDist = Boolean(pf1.settings?.distance?.metric);
    context.isMetricWeight = Boolean(pf1.settings?.weight?.metric);

    return context;
  }

  /** @inheritDoc */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    const enrichOptions = {
      secrets: context.isOwner,
      rollData: context.rollData,
      relativeTo: this.actor,
      evaluate: false,
    };

    switch (partId) {
      case "inventory": {
        this._prepareInventory(context);
        for (const section of context.inventory) {
          section.interface = { ...section.interface, value: true, actions: false, noEquip: true };
        }
        const baseCurrency = this.actor.system.getCurrency({ pool: "all" });
        this._addItemsValue(context, baseCurrency);

        const rawWeight = Number(this.actor.system.attributes?.encumbrance?.carriedWeight ?? 0);
        const converted = pf1.utils.convertWeight(rawWeight);
        const weightLabel = pf1.utils.i18n.numberFormat(converted);
        context.encumbrance = {
          value: converted,
          carryLabel: pf1.settings?.weight?.metric
            ? _loc("PF1.CarryLabelKg", { kg: weightLabel })
            : _loc("PF1.Carry.Label", { lbs: weightLabel }),
        };
        break;
      }
      case "notes": {
        const notes = context.system.details?.notes;
        context.notesHTML = notes
          ? await CONFIG.ux.TextEditor.enrichHTML(notes, enrichOptions)
          : `<p class="placeholder">${_loc("PF1.NoNotes")}</p>`;

        if (game.user?.isGM) {
          const gmNotes = context.system.details?.gmNotes;
          context.gmNotesHTML = gmNotes
            ? await CONFIG.ux.TextEditor.enrichHTML(gmNotes, enrichOptions)
            : `<p class="placeholder">${_loc("PF1.Party.NoGmNotes")}</p>`;
        }
        else {
          context.gmNotesHTML = "";
        }
        break;
      }
    }

    return context;
  }

  /**
   * Compute total gold value of physical items stored in the party stash.
   *
   * @internal
   * @returns {number}
   */
  _computeStashItemsValueGp() {
    let total = 0;
    for (const item of this.actor.items) {
      if (!item.isPhysical) continue;
      if (item.inContainer) continue;
      const val = typeof item.getValue === "function"
        ? Number(item.getValue({ sellValue: 1, recursive: true }))
        : Number(item.system?.price ?? 0) * Math.max(1, Number(item.system?.quantity ?? 1));
      if (Number.isFinite(val) && val > 0) total += val;
    }
    return Math.round(total * 100) / 100;
  }

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);

    // Wire member exploration role selectors cleanly
    const roleSelects = this.element?.querySelectorAll("[data-party-role-select]") ?? [];
    for (const select of roleSelects) {
      select.addEventListener("change", async (event) => {
        const el = event.currentTarget;
        const memberUuid = el.dataset.memberUuid;
        if (!memberUuid) return;
        await this.actor.system.setMemberRole(memberUuid, el.value);
      });
    }
  }

  /* -------------------------------------------- */
  /*  Drag & Drop                                 */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onDropDocument(event, doc) {
    if (!doc) return;

    // Allow dropping any non-party Actor directly onto the Party Sheet to add them as a member
    if (doc.documentName === "Actor") {
      if (!this.actor.isOwner && !game.user?.isGM) return;
      if (doc.type === "party") return;
      await this.actor.system.addMembers([doc]);
      return;
    }

    if (doc.documentName === "Item") {
      if (!doc.isPhysical) {
        ui.notifications?.warn(_loc("PF1.Party.OnlyPhysicalItemsInStash"));
        return;
      }
      return super._onDropDocument(event, doc);
    }
  }

  /** @inheritDoc */
  _focusTabByItem(item) {
    if (item?.isPhysical) {
      this.changeTab("inventory", "primary");
    }
  }

  /* -------------------------------------------- */
  /*  Sheet Actions                               */
  /* -------------------------------------------- */

  /**
   * @this {PartySheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onOpenMemberSheet(event, target) {
    event.preventDefault();
    const uuid = target.dataset.memberUuid ?? target.closest("[data-member-uuid]")?.dataset.memberUuid;
    if (!uuid) return;
    const member = await fromUuid(uuid);
    member?.sheet?.render(true);
  }

  /**
   * @this {PartySheetPF}
   */
  static async _onAddMember() {
    if (!this.actor.isOwner && !game.user?.isGM) return;
    const existingIds = this.actor.system.memberIds;
    const candidates = game.actors.filter(
      (a) =>
        a.type !== "party"
        && !existingIds.has(a.id)
        && a.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER),
    );

    if (candidates.length === 0) {
      ui.notifications?.info(_loc("PF1.Party.NoAvailableActorsToAdd"));
      return;
    }

    const picked = await pf1.utils.dialog.getActor({
      actors: candidates,
      empty: false,
      title: _loc("PF1.Party.AddMember"),
    });
    if (!picked) return;
    await this.actor.system.addMembers([picked]);
  }

  /**
   * @this {PartySheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onRemoveMember(event, target) {
    event.preventDefault();
    if (!this.actor.isOwner && !game.user?.isGM) return;
    const uuid = target.dataset.memberUuid ?? target.closest("[data-member-uuid]")?.dataset.memberUuid;
    if (!uuid) return;
    await this.actor.system.removeMembers([uuid]);
  }

  /**
   * @this {PartySheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onMoveMemberUp(event, target) {
    event.preventDefault();
    const uuid = target.dataset.memberUuid ?? target.closest("[data-member-uuid]")?.dataset.memberUuid;
    if (!uuid) return;
    await this.actor.system.reorderMember(uuid, { delta: -1 });
  }

  /**
   * @this {PartySheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onMoveMemberDown(event, target) {
    event.preventDefault();
    const uuid = target.dataset.memberUuid ?? target.closest("[data-member-uuid]")?.dataset.memberUuid;
    if (!uuid) return;
    await this.actor.system.reorderMember(uuid, { delta: 1 });
  }

  /**
   * @this {PartySheetPF}
   */
  static async _onRestParty() {
    const members = this.actor.system.resolvedMembers;
    if (members.length === 0) {
      ui.notifications?.warn(_loc("PF1.Party.NoMembersToRest"));
      return;
    }
    await pf1.utils.party.rest({ actors: members });
  }

  /**
   * @this {PartySheetPF}
   */
  static async _onAwardXp() {
    if (!game.user?.isGM) return;
    const members = this.actor.system.resolvedMembers;
    if (members.length === 0) {
      ui.notifications?.warn(_loc("PF1.Party.NoMembersToAwardXp"));
      return;
    }
    new pf1.applications.ExperienceDistributor({ actors: members }).render(true);
  }

  /**
   * @this {PartySheetPF}
   */
  static async _onDistributeCurrency() {
    if (!this.actor.isOwner && !game.user?.isGM) return;
    const members = this.actor.system.resolvedMembers;
    if (members.length === 0) {
      ui.notifications?.warn(_loc("PF1.Party.NoMembersToSplit"));
      return;
    }

    const totalCopper = this.actor.system.getCurrency({ inLowestDenomination: true, pool: "currency" });
    if (totalCopper < members.length) {
      ui.notifications?.warn(_loc("PF1.Party.InsufficientCurrencyToSplit"));
      return;
    }

    const memberCheckboxes = members
      .map(
        (m) => `<label class="pf1n-party-dialog-check">
          <input type="checkbox" name="recipients" value="${foundry.utils.escapeHTML(m.id)}" checked>
          <span>${foundry.utils.escapeHTML(m.name)}</span>
        </label>`,
      )
      .join("");

    const result = await foundry.applications.api.DialogV2.prompt({
      window: {
        title: _loc("PF1.Party.SplitCurrency"),
        icon: "fa-solid fa-coins",
      },
      content: `<div class="pf1n-party-split-dialog">
        <p>${_loc("PF1.Party.SplitCurrencyHint")}</p>
        <div class="form-group">
          <label for="pf1n-split-mode">${_loc("PF1.Party.SplitMode")}</label>
          <select id="pf1n-split-mode" name="mode">
            <option value="convert">${_loc("PF1.Party.SplitModeConvert")}</option>
            <option value="exact">${_loc("PF1.Party.SplitModeExact")}</option>
          </select>
        </div>
        <fieldset>
          <legend>${_loc("PF1.Party.Recipients")}</legend>
          <div class="pf1n-party-dialog-checks">${memberCheckboxes}</div>
        </fieldset>
      </div>`,
      ok: {
        label: _loc("PF1.Party.SplitCurrency"),
        icon: "fa-solid fa-coins",
        callback: (_event, button) => {
          const form = button.form;
          const mode = form?.elements?.mode?.value === "exact" ? "exact" : "convert";
          const checked = Array.from(
            form?.querySelectorAll("input[name='recipients']:checked") ?? [],
            (el) => el.value,
          );
          return { mode, recipientIds: checked };
        },
      },
      rejectClose: false,
    });

    if (!result || result.recipientIds.length === 0) return;
    await this.actor.system.distributeCurrency({
      recipientIds: result.recipientIds,
      mode: result.mode,
      postChat: true,
    });
  }

  /**
   * @this {PartySheetPF}
   */
  static async _onDeployParty() {
    if (!game.user?.isGM) return;
    const scene = canvas?.scene;
    if (!scene) {
      ui.notifications?.warn(_loc("PF1.Party.NoActiveScene"));
      return;
    }
    const created = await this.actor.system.deployTokensToScene(scene, { skipExisting: true });
    if (created.length > 0) {
      ui.notifications?.info(_loc("PF1.Party.DeployedTokens", { count: created.length, name: this.actor.name }));
    }
    else {
      ui.notifications?.info(_loc("PF1.Party.AllMembersAlreadyOnScene", { name: this.actor.name }));
    }
  }

  /**
   * @this {PartySheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onGiveItemToMember(event, target) {
    event.preventDefault();
    if (!this.actor.isOwner && !game.user?.isGM) return;
    const itemId = target.dataset.itemId ?? target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.actor.items.get(itemId);
    if (!item) return;

    const members = this.actor.system.resolvedMembers;
    if (members.length === 0) {
      ui.notifications?.warn(_loc("PF1.Party.NoMembersToReceiveItem"));
      return;
    }

    const maxQty = Math.max(1, Math.trunc(Number(item.system?.quantity ?? 1)));
    const optionsHtml = members
      .map((m) => `<option value="${foundry.utils.escapeHTML(m.id)}">${foundry.utils.escapeHTML(m.name)}</option>`)
      .join("");
    const qtyField = maxQty > 1
      ? `<div class="form-group">
          <label for="pf1n-give-qty">${_loc("PF1.Quantity")}</label>
          <input id="pf1n-give-qty" type="number" name="quantity" value="${maxQty}" min="1" max="${maxQty}" step="1">
        </div>`
      : "";

    const choice = await foundry.applications.api.DialogV2.prompt({
      window: {
        title: _loc("PF1.Party.GiveItemTitle", { item: item.name }),
        icon: "fa-solid fa-hand-holding-heart",
      },
      content: `<div class="pf1n-party-give-dialog">
        <div class="form-group">
          <label for="pf1n-give-recipient">${_loc("PF1.Party.Recipient")}</label>
          <select id="pf1n-give-recipient" name="recipientId">${optionsHtml}</select>
        </div>
        ${qtyField}
      </div>`,
      ok: {
        label: _loc("PF1.Party.GiveItemConfirm"),
        icon: "fa-solid fa-check",
        callback: (_event, button) => ({
          recipientId: button.form?.elements?.recipientId?.value ?? "",
          quantity: button.form?.elements?.quantity ? Number(button.form.elements.quantity.value) : maxQty,
        }),
      },
      rejectClose: false,
    });

    if (!choice?.recipientId) return;
    const targetActor = members.find((m) => m.id === choice.recipientId);
    if (!targetActor) return;

    const transferred = await this.actor.system.transferItemToMember(item, targetActor, {
      quantity: choice.quantity,
    });
    if (transferred) {
      ui.notifications?.info(
        _loc("PF1.Party.ItemGiven", { item: item.name, member: targetActor.name }),
      );
    }
  }

  /**
   * @this {PartySheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onRollMemberSkill(event, target) {
    event.preventDefault();
    const memberUuid = target.dataset.memberUuid;
    const skillKey = target.dataset.skillKey;
    if (!memberUuid || !skillKey) return;
    const member = await fromUuid(memberUuid);
    if (!member || (!member.isOwner && !game.user?.isGM)) return;
    if (typeof member.rollSkill === "function") {
      await member.rollSkill(skillKey, { event });
    }
  }

  /**
   * @this {PartySheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onRollGroupSkill(event, target) {
    event.preventDefault();
    if (!game.user?.isGM) return;
    const skillKey = target.dataset.skillKey;
    if (!skillKey) return;
    const skillLabel = target.dataset.skillLabel || skillKey;

    const members = this.actor.system.resolvedMembers;
    if (members.length === 0) return;

    const rows = [];
    for (const member of members) {
      const info = typeof member.getSkillInfo === "function" ? member.getSkillInfo(skillKey) : null;
      const mod = toFiniteNumber(info?.mod ?? member.system?.skills?.[skillKey]?.mod, 0);
      const rank = toFiniteNumber(info?.rank ?? member.system?.skills?.[skillKey]?.rank, 0);
      const rt = Boolean(info?.rt);
      if (rt && rank <= 0) {
        rows.push(`<tr><td>${foundry.utils.escapeHTML(member.name)}</td><td colspan="2"><em>${_loc("PF1.Party.Untrained")}</em></td></tr>`);
        continue;
      }
      const roll = await new Roll("1d20 + @mod", { mod }).evaluate();
      const nat = roll.dice?.[0]?.total ?? 0;
      const sign = mod >= 0 ? `+${mod}` : String(mod);
      rows.push(`<tr><td>${foundry.utils.escapeHTML(member.name)}</td><td>${nat} (${sign})</td><td><strong>${roll.total}</strong></td></tr>`);
    }

    const gmRecipients = ChatMessage.getWhisperRecipients?.("GM") ?? [];
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      whisper: gmRecipients.map((u) => (typeof u === "string" ? u : u.id)),
      blind: true,
      content: `<div class="pf1n-party-chat-card">
        <h4>${foundry.utils.escapeHTML(this.actor.name)} — ${foundry.utils.escapeHTML(skillLabel)} (${_loc("PF1.Party.SecretGroupCheck")})</h4>
        <table class="pf1n-party-chat-table">
          <thead><tr><th>${_loc("Name")}</th><th>d20</th><th>${_loc("PF1.Total")}</th></tr></thead>
          <tbody>${rows.join("")}</tbody>
        </table>
      </div>`,
    });
  }

  /**
   * @this {PartySheetPF}
   */
  static async _onSetActiveParty() {
    if (!game.user?.isGM) return;
    await pf1.utils.party.setActiveParty(this.actor);
    this.render();
  }

  /**
   * @this {PartySheetPF}
   */
  static _onOpenPartyMonitor() {
    if (!game.user?.isGM) return;
    pf1.applications?.partyMonitorUI?.open?.();
  }
}
