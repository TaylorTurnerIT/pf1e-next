import pf1v11ActionCard from "./messages/action-message-v11.json" with { type: "json" };

export function registerChatMigrationTests() {
  quench.registerBatch(
    "pf1.migration.chat.actions",
    async (context) => {
      const { describe, before, after, it, expect } = context;

      describe("v11 Card Actions", () => {
        describe("pre-migration", () => {
          /** @type {pf1.documents.ChatMessagePF} */
          let msg;
          let updateData;
          /** @type {HTMLElement} */
          let dom;

          before(async () => {
            const msg = new ChatMessage.implementation(foundry.utils.deepClone(pf1v11ActionCard));
            dom = document.createElement("div");
            dom.innerHTML = msg.content;
          });

          after(() => {
            msg = null;
            updateData = null;
            dom = null;
          });

          it("no toggle description action", () => {
            const e = dom.querySelector("header.card-header[data-action='toggleDescription']");
            expect(!!e).to.be.false;
          });
          it("gm-sensitive-uuid present", () => {
            const e = dom.querySelector(".attack-targets [data-gm-sensitive-uuid]");
            expect(!!e).to.be.true;
          });
          it("no show defenses action", () => {
            const e = dom.querySelector(".attack-targets [data-action='showDefenses']");
            expect(!!e).to.be.false;
          });
          it("no save actions", () => {
            const e = dom.querySelector(".attack-targets [data-action='save']");
            expect(!!e).to.be.false;
          });
          it("no focus token action", () => {
            const e = dom.querySelector(".attack-targets [data-action='focusToken']");
            expect(!!e).to.be.false;
          });
        });

        describe("post-migration", () => {
          let dom;

          before(async () => {
            const msg = new ChatMessage.implementation(foundry.utils.deepClone(pf1v11ActionCard));
            const updateData = await pf1.migrations.chat._migrateMessage(msg, { commit: false });
            const msgData = foundry.utils.mergeObject(msg.toObject(), updateData);

            dom = document.createElement("div");
            dom.innerHTML = msgData.content;
          });

          after(() => {
            dom = null;
          });

          it("toggle description action found", () => {
            const e = dom.querySelector("header.card-header[data-action='toggleDescription']");
            expect(!!e).to.be.true;
          });
          it("no gm-sensitive-uuid data", () => {
            const e = dom.querySelector(".attack-targets [data-gm-sensitive-uuid]");
            expect(!!e).to.be.false;
          });
          it("show defenses action found", () => {
            const e = dom.querySelector(".attack-targets [data-action='showDefenses']");
            expect(!!e).to.be.true;
          });
          it("target save actions found", () => {
            const e = dom.querySelector(".attack-targets [data-action='save']");
            expect(!!e).to.be.true;
          });
          it("focus token actions found", () => {
            const e = dom.querySelector(".attack-targets [data-action='focusToken']");
            expect(!!e).to.be.true;
          });
        });
      });
    },
    {
      displayName: "PF1: Migrations: Chat",
    },
  );
}
