import { PF1ActorSheetTour } from "./actor-sheet-tour.mjs";

async function registerTours() {
  const TOURS = [
    {
      class: PF1ActorSheetTour,
      id: "actorSheet",
      json: "systems/pf1-next/tours/actor-sheet-tour.json",
    },
  ];

  for (const tour of TOURS) {
    game.tours.register("pf1", tour.id, await tour.class.fromJSON(tour.json));
  }
}

Hooks.once("ready", registerTours);
