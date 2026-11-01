/**
 * Create and evaluate D20RollPF instance
 *
 * @param {string} formula - Formula
 * @param {Partial<RollTerm.EvaluationOptions> & pf1.dice.D20RollConstructorOptions & {rollData?: object}} [options] - Roll options
 * @returns {Promise<D20RollPF>} - Resulting roll
 */
async function rollD20(formula, options = {}) {
  const { rollData = {}, ...rollOptions } = options;
  const roll = new pf1.dice.D20RollPF(formula, rollData ?? {}, rollOptions);
  await roll.evaluate();
  return roll;
}

/**
 * D20RollPF tests
 */
export function registerD20RollTests() {
  quench.registerBatch(
    "pf1.dice.d20roll",
    async (context) => {
      const { describe, it, expect, after, assert } = context;

      describe("D20RollPF", () => {
        describe("#evaluate", () => {
          it("should roll a d20", async () => {
            const roll = await rollD20("1d20");
            expect(roll.total).to.be.a("number");
            expect(roll.total).to.be.within(1, 20);
            expect(roll.terms[0].formula).to.equal("1d20");
          });

          it("should roll a d20 with a modifier", async () => {
            const roll = await rollD20("1d20+2");
            expect(roll.total).to.be.a("number");
            expect(roll.total).to.be.within(3, 22);
            expect(roll.terms[0].formula).to.equal("1d20");
            expect(roll.terms[2].formula).to.equal("2");
          });

          it("should coerce a numeric first term into a static roll when none is given", async () => {
            const roll = await rollD20("20+2");
            expect(roll.total).to.equal(22);
            expect(roll.terms[0].formula).to.equal("1d20");
            expect(roll.terms[2].formula).to.equal("2");
          });

          it("should resolve data", async () => {
            const roll = await rollD20("1d20+@mod", { rollData: { mod: 2 } });
            expect(roll.total).to.be.a("number");
            expect(roll.total).to.be.within(3, 22);
            expect(roll.terms[0].formula).to.equal("1d20");
            expect(roll.terms[2].formula).to.equal("2");
          });

          /*
          // BUG?: This is valid, it converts the initial number into the static roll
          it("should reject a formula beginning with a number when a static roll is given", async function () {
            const formula = "20 + 2";
            try {
              await rollD20(formula, { staticRoll: 10 });
            } catch (err) {
              expect(err instanceof Error).to.be.true;
              expect(err.message).to.equal(`Invalid D20RollPF formula provided: ${formula}`);
              return;
            }
            assert.fail();
          });
          */

          /*
          // BUG: Foundry strips + from the formula and the remaining 2 is treated as static roll
          it("should reject a formula beginning with neither a roll nor a number", async function () {
            const formula = " + 2";
            try {
              await rollD20(formula);
            } catch (err) {
              expect(err instanceof Error).to.be.true;
              expect(err.message).to.equal(`Invalid D20RollPF formula provided: ${formula}`);
              return;
            }
            console.log(Roll.defaultImplementation.parse(formula));
            assert.fail(`${formula} was incorrectly accepted`);
          });
          */

          it("should not replace a non-rollable first term with a static roll", async () => {
            const formula = "+";
            try {
              await rollD20(formula);
            }
            catch (err) {
              expect(err instanceof Error).to.be.true;
              // expect(err.message).to.equal(`Invalid D20RollPF formula provided: ${formula} `);
              return;
            }
            console.log(Roll.defaultImplementation.parse(formula));
            assert.fail(`${formula} was incorrectly accepted`);
          });

          it("should replace an active result with the static roll", async () => {
            const roll = await rollD20("3d20kh", { staticRoll: 10 });
            expect(roll.total).to.equal(10);
            expect(roll.terms[0].results.find((r) => r.active).result).to.equal(10);
          });

          it("should recognize a static roll of 20 as crit", async () => {
            const roll = await rollD20("1d20", { staticRoll: 20 });
            expect(roll.total).to.equal(20);
            expect(roll.isCrit).to.be.true;
          });

          it("should recognize a static roll of 1 as nat 1", async () => {
            const roll = await rollD20("1");
            expect(roll.total).to.equal(1);
            expect(roll.isNat1).to.be.true;
          });
        });

        describe("#formula", () => {
          it("should return a correct basic formula", () => {
            const roll = new pf1.dice.D20RollPF("1d20+2");
            expect(roll.formula).to.equal("1d20 + 2");
          });

          it("should return a correct formula with a static roll", () => {
            const roll = new pf1.dice.D20RollPF("1d20+2", {}, { staticRoll: 10 });
            expect(roll.formula).to.equal("1d20 + 2");
            expect(roll.options.staticRoll).to.equal(10);
          });
        });

        describe("#toMessage", () => {
          const messages = [];
          after(async () => {
            await ChatMessage.deleteDocuments(messages.map((m) => m.id));
          });

          /** @type {pf1.documents.ChatMessagePF} */
          let msg;
          it("should create a chat message", async () => {
            const roll = new pf1.dice.D20RollPF("1d20");
            msg = await roll.toMessage();
            messages.push(msg);
            expect(msg).to.be.an.instanceof(ChatMessage);
          });

          it("message main roll should be 1d20", () => {
            expect(msg.rolls[0].formula).to.equal("1d20[Check]");
          });

          // BUG: Foundry masks message.sound in v12 and onward for some reason. It exists in source data however.
          it("message sound should be the default sound", () => {
            expect(msg.sound, "message sound").to.equal(CONFIG.sounds.dice);
          });

          it("should create a chat message with options", async () => {
            const roll = new pf1.dice.D20RollPF("1d20+@mod", { mod: 3 }, { staticRoll: 12, flavor: "Test" });
            const message = await roll.toMessage(
              {},
              {
                messageMode: "self",
                subject: { test: true },
                noSound: true,
              },
            );
            messages.push(message);
            console.log(message);
            expect(message).to.be.an.instanceof(pf1.documents.ChatMessagePF);
            expect(message.rolls[0].formula).to.equal("1d20[Check] + 3");
            expect(message.rolls[0].total).to.equal(15);
            expect(message.whisper).to.include(game.user.id);
            expect(message.system.subject).to.deep.equal({ test: true });
            expect(message.sound, "message sound").to.equal(null);

            // HTML
            await quench.utils.pause(200); // Wait for message to render
            const element = document.querySelector(`#chat .chat-message[data-message-id="${message.id}"]`);
            expect(element.querySelector(".flavor-text").textContent).to.include("Test");
            expect(element.querySelector(".flavor-text i.abnormal.take-x")).to.exist;
            expect(element.querySelector(".flavor-text i.abnormal.take-x").ariaLabel)
              .to.equal(_loc("PF1.TakeX", { number: 12 }));
            // expect(element.querySelector(".tag-list .tag").textContent).to.include("proptest");
          });
        });
      });

      describe("pf1.dice.d20Roll", () => {
        const messages = [];
        after(async () => {
          await ChatMessage.deleteDocuments(messages.map((m) => m.id));
        });

        it("should roll a d20 with only skipDialog set", async () => {
          const result = await pf1.dice.d20Roll({ skipDialog: true });
          const { message, roll } = result;
          messages.push(message);
          expect(roll).to.be.an.instanceof(pf1.dice.D20RollPF);
          expect(roll.total).to.be.within(1, 20);
          expect(roll.terms[0].formula).to.equal("1d20");
        });

        it("should render a dialog", async () => {
          async function onRender(app, event) {
            await quench.utils.pause(200);
            app.window.content.querySelector("[data-action='take10']").click();
          }

          const formData = await pf1.dice.dialog.prompt({ title: "Test", classes: ["test-roll"], onRender, subject: { test: "test" } });
          const { message, roll } = await pf1.dice.d20Roll({ formData });
          messages.push(message);
          expect(message).to.be.an.instanceof(pf1.documents.ChatMessagePF);
          expect(roll.formula).to.equal("1d20");
        });

        it("should render a dialog with options set", async () => {
          const { promise: renderPromise, resolve } = Promise.withResolvers();

          function onRender(app, event) {
            resolve(app);
          }

          const dialogPromise = pf1.dice.dialog.prompt({ classes: ["test-roll"], onRender, title: "Test", staticRoll: 12, bonus: "2", subject: { test: "test" } });
          const app = await renderPromise;

          expect(app.title).to.equal("Test");

          const d20 = app.window.content.querySelector('input[name="d20"]');
          expect(d20.value).to.equal("12");
          d20.value = 13;

          const bonus = app.window.content.querySelector('input[name="bonus"]');
          expect(bonus.value).to.equal("2");
          bonus.value = 3;

          app.window.content.querySelector("[data-action='normal']").click();
          const formData = await dialogPromise;

          const messagePromise = pf1.dice.d20Roll({ staticRoll: 12, flavor: "Test", formData });
          const { message } = await messagePromise;
          messages.push(message);

          expect(message).to.be.an.instanceof(pf1.documents.ChatMessagePF);
          expect(message.rolls[0].formula).to.equal("1d20[Check] + 3");
          expect(message.rolls[0].total).to.equal(16);

          // Message HTML
          await quench.utils.pause(200); // Wait for message to render
          const element = document.querySelector(`#chat .chat-message[data-message-id="${message.id}"]`);
          expect(element.querySelector(".flavor-text").textContent).to.include("Test");
          expect(element.querySelector(".flavor-text i.abnormal.take-x")).to.exist;
          expect(element.querySelector(".flavor-text i.abnormal.take-x").ariaLabel)
            .to.equal(_loc("PF1.TakeX", { number: 13 }));
        });
      });
    },
    {
      displayName: "PF1: Roll – D20RollPF",
    },
  );
}
