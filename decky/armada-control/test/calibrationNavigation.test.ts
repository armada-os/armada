import assert from "node:assert/strict";
import test from "node:test";
import { adjacentButton, navigationPresses } from "../src/lib/calibration.ts";

test("only newly held gamepad buttons count as presses", () => {
  assert.deepEqual(navigationPresses([], ["a"]), ["a"]);
  assert.deepEqual(navigationPresses(["a"], ["a"]), []);
  assert.deepEqual(navigationPresses(["a"], ["a", "right"]), ["right"]);
  assert.deepEqual(navigationPresses(["right"], []), []);
});

test("the D-pad steps through the footer buttons and stops at either end", () => {
  const buttons = ["start", "reset", "close"];
  assert.equal(adjacentButton(buttons, "start", 1), "reset");
  assert.equal(adjacentButton(buttons, "reset", -1), "start");
  assert.equal(adjacentButton(buttons, "close", 1), "close");
  assert.equal(adjacentButton(buttons, "start", -1), "start");
});

test("the D-pad focuses the first button when focus is outside the footer", () => {
  assert.equal(adjacentButton(["save", "close"], null, 1), "save");
  assert.equal(adjacentButton(["save", "close"], "start", -1), "save");
  assert.equal(adjacentButton([], null, 1), undefined);
});
