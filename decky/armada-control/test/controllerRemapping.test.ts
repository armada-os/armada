import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";

const i18n = {
  isTranslationKey: (key: string) => key.startsWith("remapping."),
  t: (key: string, vars?: any) => vars?.value ? "Default (" + vars.value + ")" : key,
};
const mapping = loadModule("lib/controllerRemapping.ts", { "../i18n": i18n });
const qam = "Gamepad:Button:QuickAccess";
const paddle = "Gamepad:Button:LeftPaddle1";
const up = "Gamepad:Button:DPadUp";
const left = mapping.leftStick;

test("paddles use neutral identifiers and system inputs translate semantic labels", () => {
  const labels = {
    LeftPaddle1: "Left Back Paddle", RightPaddle1: "RC", LeftPaddle2: "LC", RightPaddle2: "Right Paddle 2 (R5)",
    Guide: "", QuickAccess: "back", QuickAccess2: "K",
  };
  const inputs = Object.fromEntries(Object.entries(labels).map(([id, name]) => ["Gamepad:Button:" + id, name]));
  const groups = mapping.groupControls(Object.keys(inputs), false, inputs);
  const names = groups.flatMap((group: any) => group.options.map((item: any) => item.label));
  assert.deepEqual([...names], ["remapping.home", "gameLibrary.back (remapping.qam)", "K (remapping.qam2)", "L4", "R4", "L5", "R5"]);
});

test("occupied outputs swap with the previous assignment when valid", () => {
  const inputs = ["A", "B", "X", up];
  const direction = left + ":up";
  const pad = { inputs, outputs: [...inputs, direction] };
  const change = (bindings: Record<string, string>, source: string, target: string) =>
    ({ ...mapping.resolveMappings(pad, bindings, {}).assign(source, target) });
  const swapped = change({}, "A", "B");
  const partial = mapping.resolveMappings({ inputs: [qam], outputs: [qam, paddle], requiredOutput: qam },
    { [qam]: paddle, [paddle]: qam }, {});
  assert.deepEqual([...partial.requiredInputs], [qam]);
  assert.equal(partial.field(qam).value, "");
  assert.deepEqual(swapped, { A: "B", B: "A" });
  assert.deepEqual(change({ A: "missing" }, "A", "B"), swapped);
  assert.deepEqual(change(swapped, "B", "B"), {});
  assert.deepEqual(change({ A: "B" }, "B", ""), {});
  assert.deepEqual(change(swapped, "X", "B"), { A: "X", B: "A", X: "B" });
  assert.deepEqual(change({ [up]: direction }, up, "A"), { [up]: "A" });
});
