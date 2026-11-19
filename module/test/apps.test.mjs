function getApps(obj) {
  const result = [];
  for (const app of Object.values(obj)) {
    if (foundry.utils.isSubclass(app, foundry.applications.api.ApplicationV2)) {
      result.push(app);
    }
    else if (foundry.utils.getType(app) === "Object") {
      result.push(...getApps(app));
    }
  }
  return result;
}

function mergeApplicationOptions(base, opts) {
  for (const [k, v] of Object.entries(opts)) {
    const v1 = foundry.utils.deepClone(v);
    if ((k in base)) {
      const v0 = base[k];
      if (Array.isArray(v0)) base[k].push(...v1); // Concatenate arrays
      else if (foundry.utils.isPlainObject(v0)) { // Merge objects
        mergeApplicationOptions(v0, v1);
      }
      else base[k] = v1; // Replace option
    }
    else base[k] = v1; // Define option
  }
}

function getMergedOptions(app) {
  const order = [app.DEFAULT_OPTIONS];
  for (const cls of app.inheritanceChain()) {
    if (Object.hasOwn(cls, "DEFAULT_OPTIONS")) order.unshift(cls.DEFAULT_OPTIONS);
  }

  const opts = {};
  for (const inheritedOpts of order) {
    mergeApplicationOptions(opts, inheritedOpts);
  }

  return opts;
}

/**
 * Application tests
 */
export function registerAppTests() {
  quench.registerBatch(
    "pf1.apps.generic",
    async (context) => {
      const { describe, it, expect, after, assert } = context;

      const apps = new Set(getApps(pf1.applications));
      apps.add(pf1.canvas.TokenHUDPF);

      describe("DEFAULT_OPTIONS", () => {
        for (const app of apps) {
          describe(app.name, () => {
            const opts = getMergedOptions(app);

            it("has unique identifier", () => {
              expect(opts.id).to.be.a("String");
              expect(opts.id).is.not.undefined;
              expect(opts.id.length).to.be.greaterThan(0);
            });

            it("has classes", () => {
              expect(opts.classes).to.be.an("Array");
              expect(opts.classes.length).to.be.greaterThan(0);
            });
          });
        }
      });
    },
    {
      displayName: "PF1: Applications",
    },
  );
}
