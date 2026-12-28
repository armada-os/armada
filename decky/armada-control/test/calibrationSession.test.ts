import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";

test("a calibration dialog closed while its session starts ends the session after the start", async () => {
  const calls: string[] = [];
  const effects: Array<() => void | (() => void)> = [];
  let modal: any;
  let started!: () => void;
  const { openCalibration } = loadModule("components/Calibration.tsx", (id: string) => {
    if (id === "react") return {
      useState: (initial: any) => [initial, () => {}],
      useRef: (initial: any) => ({ current: initial }),
      useEffect: (effect: () => void) => { effects.push(effect); },
    };
    if (id === "./modalFocusView") return { showArmadaModal: (view: any) => { modal = view; } };
    if (id === "../backend") return {
      beginCalibrationSession: () => new Promise<void>((resolve) => { started = () => { calls.push("begin"); resolve(); }; }),
      endCalibrationSession: async () => { calls.push("end"); },
      getControllerState: () => new Promise(() => {}),
    };
    if (id === "../i18n") return { t: (key: string) => key };
    return {};
  }, { window: { setInterval: () => 0, clearInterval: () => {} } });
  openCalibration();
  modal.type({});
  const cleanups = effects.map((effect) => effect());
  for (const cleanup of cleanups) cleanup?.();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  started();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["begin", "end"]);
});
