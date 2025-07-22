import { AbstractDocumentSelector } from "@app/abstract-document-selector.mjs";

/**
 * A specialized form application for selecting an Actor from a list of available choices
 */
export class ActorSelector extends AbstractDocumentSelector {
  static DEFAULT_OPTIONS = {
    actors: undefined,
    ownership: undefined,
    selected: null,
    window: {
      title: "PF1.Application.ActorSelector.Title",
      icon: "fa-solid fa-people-group",
    },
  };

  /* -------------------------------------------- */

  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);
    options.ownership ||= CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED;
    options.actors ||= [...game.actors];
    return options;
  }

  /* -------------------------------------------- */

  async _getSections() {
    let actorList = this.options.filterFunc ? this.options.actors.filter(this.filterFunc) : [...this.options.actors];

    actorList = actorList.filter((actor) => actor.testUserPermission(game.user, this.options.ownership));

    if (this.options.search.value) {
      actorList = actorList.filter((actor) =>
        actor.name.toLowerCase().includes(this.options.search.value.toLowerCase())
      );
    }

    actorList.sort((a, b) => a.name.localeCompare(b.name));

    const inSceneIds = game.scenes.viewed?.tokens.map((t) => t.actor?.id).filter((id) => !!id) ?? [];

    actorList = actorList.map((actor) => {
      const owners = game.users.players.filter((user) =>
        actor.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER)
      );

      return {
        id: actor.id,
        name: actor.name,
        img: actor.img,
        isOwner: !game.user.isGM && actor.isOwner,
        inScene: inSceneIds.includes(actor.id),
        owners,
        extras: [
          {
            label: "PF1.Application.ActorSelector.Owner",
            value: pf1.utils.i18n.join(
              owners.map((user) =>
                user.id === game.user.id ? game.i18n.localize("PF1.Application.ActorSelector.You") : user.name
              )
            ),
          },
        ],
      };
    });

    let owned, players;
    [actorList, owned] = actorList.partition((actor) => !!actor.isOwner);
    [actorList, players] = actorList.partition((actor) => !!actor.owners.length);
    const [unowned, inScene] = actorList.partition((actor) => !!actor.inScene);

    return [
      {
        id: "owned",
        label: "PF1.Application.ActorSelector.OwnedActors",
        documents: owned,
      },
      {
        id: "players",
        label: "PF1.Application.ActorSelector.PlayerActors",
        documents: players,
      },
      {
        id: "inScene",
        label: "PF1.Application.ActorSelector.InSceneActors",
        documents: inScene,
      },
      {
        id: "unowned",
        label: "PF1.Application.ActorSelector.UnownedActors",
        documents: unowned,
      },
    ];
  }

  /** @inheritDoc */
  _resolveResult() {
    let result = this.selected;

    if (this.selected && this.options.document) {
      result = this.options.actors.find((i) => i.id === result);
    }

    this.resolve?.(result || null);
  }
}
