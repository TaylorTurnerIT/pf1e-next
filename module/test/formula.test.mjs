const simplificationTestFormulas = [
  ["if(eq(1, 1), 1d6)", "1d6"],
  ["sizeRoll(1, 12)[test]", "1d12"],
  ["sizeRoll(2, 6, @size+1) + 5 + 2", "3d6 + 7"],
  ["sizeRoll(1,12,@size)+1d8+6+2+1-2-6+2", "1d12 + 1d8 + 3"],
  ["max(1d6, 4)[test]", "max(1d6,4)"],
  ["4d6-0+2", "4d6 + 2"],
  ["4d6-2+2", "4d6"],
  ["1d8-1+32+3-2*2", "1d8 + 30"],
  ["ifelse(lte(2, 4), 1, (floor(2 / 11 + 1))d6)", "1"],
  ["ifelse(gte(4,10), 0, ifelse(gte(4,5), -2, -4))", "-4"],
  ["sizeRoll(2, 6, 5) + 5 + 2", "3d6 + 7"],
  ["1d8+min(2,@attributes.dex.mod)", "1d8 + 2"],
  //["-.5", "-0.5"], // Hacky support for this removed
  ["(ceil(@attributes.hd.total / 5))d6", "2d6"],
  ["3d6x>=5", "3d6x>=5"], // bug#2175
  //["(ceil(@classes.alchemist.level / 2) - 1)d6", "(-1)d6"], // This is expected to fail since Foundry breaks on this, omitted from system testing
  ["4 + (max(0, (ceil(@classes.alchemist.level / 2) - 1)))d6", "4"], // incorrectly produces 4d6
  ["floor(((min(5, 23))d4) / 2)", "floor(5d4 / 2)"], // This is expected to forever fail
  ["@item.level * (1d4)", "5 * 1d4"],
  ["@item.level * (1d4 + 2)", "5 * (1d4 + 2)"],
];

const generalTestFormulas = [
  ["3 % 2", 1], // missing modulo?
  ["ifelse(gt(4,3), 2, 1)", 2],
  ["ifelse(gt(1, 2), 3, 4)", 4],
];

/**
 * Formula parsing tests
 */
export function registerFormulaParsingTests() {
  quench.registerBatch(
    "pf1.roll.formula",
    async (context) => {
      const { describe, it, expect } = context;

      const rollData = {
        size: 4,
        item: { level: 5 },
        attributes: {
          dex: {
            mod: 3,
          },
          hd: {
            total: 7,
          },
        },
      };

      describe("generic", function () {
        for (const [formula, result] of generalTestFormulas) {
          it(formula, async function () {
            const roll = await new Roll.defaultImplementation(formula).evaluate();
            expect(roll.total).to.equal(result);
          });
        }
      });

      describe("simplifyFormula", function () {
        for (const [formula, expected] of simplificationTestFormulas) {
          it(formula, function () {
            expect(pf1.utils.formula.simplify(formula, rollData)).to.equal(expected);
          });
        }
      });
    },
    {
      displayName: "PF1: Roll – Formula Parsing",
    }
  );
}
