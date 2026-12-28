import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";

function setup(store?: unknown) {
  const queries: unknown[][] = [];
  const native = (...args: unknown[]) => { queries.push(args); };
  const input = { QueryControllerConfigsForApp: native };
  const { registerCommunityLayouts } = loadModule("lib/communityLayouts.ts", {}, {
    window: { SteamClient: { Input: input }, controllerConfiguratorStore: store },
  }) as typeof import("../src/lib/communityLayouts.ts");
  return { input, native, queries, unregister: registerCommunityLayouts() };
}

test("only the emulated Deck controller skips Steam's compatibility filter", () => {
  const { input, native, queries, unregister } = setup({
    m_controllerList: [
      { nControllerIndex: 15, eControllerType: 100 },
      { nControllerIndex: 0, eControllerType: 32 },
    ],
  });
  input.QueryControllerConfigsForApp(620, 15, true);
  input.QueryControllerConfigsForApp(620, 15, false);
  input.QueryControllerConfigsForApp(620, 0, true);
  input.QueryControllerConfigsForApp(620, 3, true);
  assert.deepEqual(queries, [[620, 15, false], [620, 15, false], [620, 0, true], [620, 3, true]]);
  unregister();
  assert.equal(input.QueryControllerConfigsForApp, native);
});

test("queries stay unchanged without Steam's controller list", () => {
  const { input, queries } = setup();
  input.QueryControllerConfigsForApp(620, 15, true);
  assert.deepEqual(queries, [[620, 15, true]]);
});
