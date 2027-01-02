import assert from "node:assert/strict";
import test from "node:test";
import { elements } from "./helpers/elements.ts";
import { createHookFixture } from "./helpers/hookFixture.ts";
import { loadModule } from "./helpers/loadModule.ts";

const i18n = {
  isTranslationKey: (key: string) => key.startsWith("remapping."),
  t: (key: string, vars?: any) => vars?.value ? "Default (" + vars.value + ")" : key,
};
const mapping = loadModule("lib/controllerRemapping.ts", { "../i18n": i18n });
const qam = "Gamepad:Button:QuickAccess";
const south = "Gamepad:Button:South";
const paddle = "Gamepad:Button:LeftPaddle1";
const up = "Gamepad:Button:DPadUp";
const left = mapping.leftStick, right = "Gamepad:Axis:RightStick";

test("stages base changes, protects QAM and retries saves without double submission", async () => {
  const fixture = createHookFixture();
  const pad = { name: "Pad", inputs: [south, up, left, right, qam], bindings: {} };
  const profiles = {
    xb360: [{ ...pad, outputs: [south, up, left, right, right + ":left"] }],
    "deck-uhid": [{ ...pad, outputs: [south, paddle, qam], requiredOutput: qam, bindings: { [south]: paddle } }],
  };
  const calls: any[] = [];
  const notifications: string[] = [];
  const focus: number[] = [];
  let closed = 0, loadFailed = true;
  const shown: any[] = [];
  const components = (names: string[]) => Object.fromEntries(names.map((name) => [name, name]));
  const { openControllerRemapping } = loadModule("components/ControllerRemapping.tsx", {
    "@decky/api": { toaster: { toast: ({ body }: { body: string }) => notifications.push(body) } },
    "../lib/controller": loadModule("lib/controller.ts", { "../i18n": i18n }),
    "../lib/controllerRemapping": mapping,
    "./SteamNavigation": { SteamNavigation: "Navigation" },
    "@decky/ui": { GamepadButton: { DIR_DOWN: 1 }, NavEntryPositionPreferences: { FIRST: 0 }, ...components(["DialogButton", "DialogButtonPrimary", "DialogControlsSection", "DialogControlsSectionHeader"]) },
    "./ArmadaModalRoot": components(["ArmadaModalRoot", "ArmadaDialogBody", "ArmadaDialogHeader", "ArmadaDialogFooter", "ArmadaConfirmModal"]),
    "./widgets": components(["ButtonRow", "SelectEdit", "SupportingText", "ToggleRow"]),
    "./modalFocusView": { showArmadaModal: (view: any) => shown.push(view) },
    "../i18n": i18n,
    "../hooks/useBackendState": loadModule("hooks/useBackendState.ts", { react: fixture.react }),
    "../backend": {
      controllerRemapping: async () => {
        if (loadFailed) throw new Error("remapping.attachFailed");
        return { profiles, defaults: {}, base: "xb360", defaultBase: "deck-uhid" };
      },
      saveControllerRemapping: async (change: any) => {
        if (change.bindings[south] === qam) throw new Error("remapping.qamRequired");
        calls.push(change);
        if (calls.length === 1) throw new Error("remapping.attachFailed");
      },
    },
    react: { ...fixture.react, useLayoutEffect: fixture.react.useEffect, useMemo: (compute: () => unknown) => compute() },
  });
  openControllerRemapping([{ data: "xb360", label: "Xbox 360" }, { data: "deck-uhid", label: "Steam Deck" }]);
  const render = () => {
    fixture.begin();
    const rows = elements(shown[0].type({ ...shown[0].props, closeModal: () => closed++ }));
    rows.find((row) => row.type === "Navigation")!.props.navRef.current = {
      TakeFocus: (direction: number) => focus.push(direction),
    };
    fixture.flush();
    return rows;
  };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  render();
  await settle();
  const row = (key: string) => render().find((item) => item.props.label === key || item.props.children === key)!.props;
  assert.ok(!render().some((item) => item.props.role === "alert"));
  assert.deepEqual(notifications, ["remapping.attachFailed"]);
  loadFailed = false;
  row("common.retry").onClick();
  await settle();
  focus.length = 0;
  render();
  assert.deepEqual(focus, [1]);
  const save = () => row("common.saveChanges");
  assert.equal(row("A").options[0].label, "Default (A)");
  row("remapping.base").onChange("deck-uhid");
  assert.equal(save().disabled, false);
  assert.equal(row("A").value, paddle);
  row("remapping.qam").onChange("None");
  const warning = render();
  const alertIndex = warning.findIndex((item) => item.props.role === "alert");
  assert.ok(alertIndex >= 0 && alertIndex < warning.findIndex((item) => item.type === "ArmadaDialogBody"));
  assert.equal(notifications.length, 1);
  row("A").onChange("None");
  assert.ok(row("remapping.qamRequired"));
  assert.equal(save().disabled, true);
  await save().onClick();
  row("A").onChange(qam);
  assert.equal(save().disabled, false);
  assert.ok(!render().some((item) => item.props.role === "alert"));
  assert.deepEqual(calls, []);
  await save().onClick();
  row("remapping.dpadUp").onChange("None");
  assert.ok(row("remapping.qamRequired"));
  assert.equal(save().disabled, true);
  row("remapping.dpadUp").onChange("");
  row("A").onChange(paddle);
  row("remapping.qam").onChange("");
  assert.equal(save().disabled, false);
  assert.equal(row("remapping.base").disabled, false);
  row("remapping.base").onChange("xb360");
  assert.equal(save().disabled, true);
  row("remapping.swapSticks").onChange(true);
  const direction = right + ":left";
  const offersDirection = (key: string) => row(key).options.some((g: any) => g.options?.some((o: any) => o.data === direction));
  assert.equal(offersDirection("A"), false);
  assert.equal(offersDirection("remapping.dpadUp"), true);
  row("remapping.dpadUp").onChange(direction);
  assert.equal(row("remapping.base").disabled, true);
  save().onClick();
  save().onClick();
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].bindings[right], left);
  assert.equal(calls[0].bindings[up], right + ":left");
  assert.equal(closed, 0);
  assert.deepEqual(notifications, ["remapping.attachFailed", "remapping.attachFailed"]);
  row("calibration.resetDefaults").onClick();
  shown[1].props.onConfirm();
  assert.equal(row("remapping.base").value, "deck-uhid");
  assert.equal(row("remapping.base").disabled, false);
  assert.equal(row("remapping.swapSticks").value, false);
  assert.equal(row("A").value, "");
  assert.equal(save().disabled, false);
  assert.equal(calls.length, 1);
  await save().onClick();
  assert.equal(closed, 1);
  assert.equal(calls[1].previous, "xb360");
  assert.equal(calls[1].base, "deck-uhid");
  assert.deepEqual(Object.keys(calls[1].bindings), []);
});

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
