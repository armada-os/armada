import assert from "node:assert/strict";
import test from "node:test";

import {
  appliedDefaultTransition,
  defaultWindowsCompatTool,
} from "../src/lib/protonPolicy.ts";

const tool = (id: string) => ({ id, label: id });
const experimental = "proton-experimental-arm64";
const stable = "proton_11-arm64";
const cachyos = "proton-cachyos-11.0-arm64";
const defaults = [experimental, stable, cachyos];

test("candidate order wins over Steam-reported tool order", () => {
  assert.equal(defaultWindowsCompatTool([
    tool(cachyos),
    tool(stable),
    tool(experimental),
  ], defaults), experimental);
});

test("missing candidates are skipped", () => {
  assert.equal(defaultWindowsCompatTool([
    tool(stable),
    tool(cachyos),
  ], defaults), stable);
});

test("a device-specific list can require CachyOS", () => {
  assert.equal(defaultWindowsCompatTool([
    tool(experimental),
    tool(cachyos),
  ], [cachyos]), cachyos);
});

test("no unavailable candidate is selected", () => {
  assert.equal(defaultWindowsCompatTool([
    tool("proton_experimental"),
    tool("proton-stable"),
  ], defaults), "");
});

test("legacy factory default transitions from CachyOS", () => {
  assert.deepEqual(
    appliedDefaultTransition(undefined, true, { protonDefault: "" }, experimental),
    { oldTool: cachyos, newTool: experimental },
  );
  assert.equal(appliedDefaultTransition(undefined, true, { protonDefault: "" }, cachyos), null);
});

test("stored factory default is used for later transitions", () => {
  assert.deepEqual(
    appliedDefaultTransition(undefined, true, { protonDefault: stable }, experimental),
    { oldTool: stable, newTool: experimental },
  );
});

test("the applied default wins over the saved choice and the factory record", () => {
  assert.equal(appliedDefaultTransition(cachyos, true, { protonDefault: stable }, cachyos), null);
  assert.deepEqual(
    appliedDefaultTransition(cachyos, true, { protonDefault: stable, appliedTool: experimental }, cachyos),
    { oldTool: experimental, newTool: cachyos },
  );
  assert.deepEqual(
    appliedDefaultTransition("removed-proton", true, { protonDefault: stable }, stable),
    { oldTool: "removed-proton", newTool: stable },
  );
});

test("transitions require trusted state and a resolved default", () => {
  assert.equal(appliedDefaultTransition(undefined, false, { protonDefault: stable }, experimental), null);
  assert.equal(appliedDefaultTransition(undefined, true, { protonDefault: stable }, ""), null);
  assert.equal(appliedDefaultTransition(undefined, true, { protonDefault: experimental }, experimental), null);
});
