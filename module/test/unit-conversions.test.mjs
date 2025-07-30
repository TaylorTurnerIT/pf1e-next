// Metric-Imperial equivalencies
const conversions = [
  [
    [9, "m"],
    [30, "ft"],
  ],
  [
    [250, "cm"], // 250 for rounded values, we aren't dealing with actual 2.54 cm inch
    [100, "in"],
  ],
  [
    [150, "km"], // rounded 1.5 km mile
    [100, "mi"],
  ],
  [
    [120, "m"],
    [400, "ft"],
  ],
];

// Base distance conversions, and swapped to the other unit system
const bases = [
  [1, "mi", 5_280, 1_584],
  [60, "in", 5, 1.5],
  [15, "ft", 15, 4.5],
  [30, "m", 30, 100],
  [300, "cm", 3, 10],
  [0.03, "km", 30, 100],
];

/**
 * Unit Conversion tests
 */
export function registerUnitConversionTests() {
  quench.registerBatch(
    "pf1.units.conversion",
    async (context) => {
      const { describe, it, expect, before, after } = context;

      const origDistance = game.settings.get("pf1", "distanceUnits");

      describe("distance", function () {
        describe("imperial", function () {
          before(async () => {
            console.debug("Set Distance System: imperial");
            await game.settings.set("pf1", "distanceUnits", "imperial");
          });

          it("typeless (30 = 30 ft)", () => {
            const [rvVal, rvType] = pf1.utils.convertDistance(30);
            expect(rvVal).to.equal(30);
            expect(rvType).to.equal("ft");
          });

          describe("convertDistance() – metric to imperial", function () {
            for (const [metric, imperial] of conversions) {
              const [mVal, mType] = metric;
              const [iVal, iType] = imperial;
              it(`${mVal} ${mType} -> ${iVal} ${iType}`, function () {
                const [rvVal, rvType] = pf1.utils.convertDistance(mVal, mType);
                expect(rvVal).to.equal(iVal);
                expect(rvType).to.equal(iType);
              });
            }
          });

          describe("convertDistance() – imperial to imperial", function () {
            for (const [_, imperial] of conversions) {
              const [iVal, iType] = imperial;
              it(`${iVal} ${iType} -> ${iVal} ${iType}`, function () {
                const [rvVal, rvType] = pf1.utils.convertDistance(iVal, iType);
                expect(rvVal).to.equal(iVal);
                expect(rvType).to.equal(iType);
              });
            }
          });

          describe("getStandardDistance()", function () {
            for (const [metric, imperial] of conversions) {
              const [mVal, mType] = metric;
              const [iVal, iType] = imperial;
              it(`${iVal} ${iType} -> ${iVal} ${iType}`, function () {
                const [rvVal, rvType] = pf1.utils.getStandardDistance(iVal, iType);
                expect(rvVal).to.equal(iVal);
                expect(rvType).to.equal(iType);
              });
              it(`${mVal} ${mType} -> ${iVal} ${iType}`, function () {
                const [rvVal, rvType] = pf1.utils.getStandardDistance(mVal, mType);
                expect(rvVal).to.equal(iVal);
                expect(rvType).to.equal(iType);
              });
            }
          });

          describe("base distance", () => {
            for (const [inVal, inType, outVal, opVal] of bases) {
              it(`${inVal} ${inType} -> ${outVal}`, function () {
                // Convert to base ft/m unit
                const rvVal = pf1.utils.getBaseDistance(inVal, inType);
                expect(rvVal).to.equal(outVal);

                // Test swap distance also gives valid response for it
                const rvType = ["ft", "mi", "in"].includes(inType) ? "ft" : "m";
                const [swapVal] = pf1.utils.swapDistance(rvVal, rvType);
                expect(swapVal).to.equal(opVal);
              });
            }
          });
        });

        describe("metric", function () {
          before(async () => {
            console.debug("Set Distance System: metric");
            await game.settings.set("pf1", "distanceUnits", "metric");
          });

          it("typeless (30 = 9 m)", () => {
            const [rvVal, rvType] = pf1.utils.convertDistance(30);
            expect(rvVal).to.equal(9);
            expect(rvType).to.equal("m");
          });

          describe("convertDistance() - imperial to metric", function () {
            for (const [metric, imperial] of conversions) {
              const [mVal, mType] = metric;
              const [iVal, iType] = imperial;
              it(`${iVal} ${iType} -> ${mVal} ${mType}`, function () {
                const [rvVal, rvType] = pf1.utils.convertDistance(iVal, iType);
                expect(rvVal).to.equal(mVal);
                expect(rvType).to.equal(mType);
              });
            }
          });

          describe("convertDistance() - metric to metric", function () {
            for (const [metric, _] of conversions) {
              const [mVal, mType] = metric;
              it(`${mVal} ${mType} -> ${mVal} ${mType}`, function () {
                const [rvVal, rvType] = pf1.utils.convertDistance(mVal, mType);
                expect(rvVal).to.equal(mVal);
                expect(rvType).to.equal(mType);
              });
            }
          });

          describe("getStandardDistance()", function () {
            for (const [metric, imperial] of conversions) {
              const [mVal, mType] = metric;
              const [iVal, iType] = imperial;
              it(`${iVal} ${iType} -> ${iVal} ${iType}`, function () {
                const [rvVal, rvType] = pf1.utils.getStandardDistance(iVal, iType);
                expect(rvVal).to.equal(iVal);
                expect(rvType).to.equal(iType);
              });
              it(`${mVal} ${mType} -> ${iVal} ${iType}`, function () {
                const [rvVal, rvType] = pf1.utils.getStandardDistance(mVal, mType);
                expect(rvVal).to.equal(iVal);
                expect(rvType).to.equal(iType);
              });
            }
          });
        });
      });

      after(async () => {
        console.debug(`Restoring Original Distance System: ${origDistance}`);
        await game.settings.set("pf1", "distanceUnits", origDistance);
      });
    },
    {
      displayName: "PF1: Units – Conversions",
    }
  );
}
