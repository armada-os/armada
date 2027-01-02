import assert from "node:assert/strict";
import { dirname, join } from "node:path/posix";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";

function load(ui: Record<string, unknown>, file: string): any {
  return loadModule(file, (id) => id === "@decky/ui" ? ui : load(ui, `${join(dirname(file), id)}.ts`));
}

test("a name with several classes matches them on one element", () => {
  const { steamSelectors } = load({ gamepadDialogClasses: { Field: "one two" } }, "lib/steamClasses.ts");
  assert.equal(steamSelectors.field, ".one.two");
});

test("missing class modules leave selectors that match nothing", () => {
  const { steamSelectors } = load({}, "lib/steamClasses.ts");
  assert.equal(steamSelectors.panelSection, ":not(*)");
  assert.doesNotMatch(load({}, "styles.ts").styles, /undefined|\[object/);
});
