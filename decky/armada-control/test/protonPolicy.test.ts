import assert from "node:assert/strict";
import test from "node:test";

import {
  defaultWindowsCompatTool,
  factoryDefaultTransition,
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

const all = [tool(experimental), tool(stable), tool(cachyos)];

test("legacy factory default transitions from CachyOS", () => {
  assert.deepEqual(
    factoryDefaultTransition(undefined, true, "", defaults, all),
    { oldTool: cachyos, newTool: experimental },
  );
  assert.deepEqual(
    factoryDefaultTransition(undefined, true, "", [cachyos], all),
    { oldTool: cachyos, newTool: cachyos },
  );
});

test("a changed first choice moves games from the stored default", () => {
  assert.deepEqual(
    factoryDefaultTransition(undefined, true, stable, defaults, all),
    { oldTool: stable, newTool: experimental },
  );
});

test("an unlisted first choice waits instead of moving games to the next one", () => {
  assert.equal(factoryDefaultTransition(undefined, true, cachyos, defaults, [tool(stable), tool(cachyos)]), "wait");
  assert.equal(factoryDefaultTransition(undefined, true, cachyos, defaults, []), "wait");
});

test("tools coming and going never move games", () => {
  assert.equal(factoryDefaultTransition(undefined, true, experimental, defaults, [tool(stable)]), null);
  assert.equal(factoryDefaultTransition(undefined, true, experimental, defaults, all), null);
});

test("factory transition requires trusted state and a configured default", () => {
  assert.equal(factoryDefaultTransition(cachyos, true, stable, defaults, all), null);
  assert.equal(factoryDefaultTransition(undefined, false, stable, defaults, all), null);
  assert.equal(factoryDefaultTransition(undefined, true, stable, [], all), null);
});
