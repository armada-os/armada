import assert from "node:assert/strict";
import test from "node:test";
import { elements } from "./helpers/elements.ts";
import { loadModule } from "./helpers/loadModule.ts";

test("charging controls stay mounted while stick lighting loads or fails", () => {
  const { RGB } = loadModule("tabs/RGB.tsx", {
    "@decky/ui": { PanelSection: "PanelSection" },
    "../components/ChargingLed": { ChargingLed: "ChargingLed" },
    "../components/LoadingState": { LoadingState: "LoadingState" },
    "../components/widgets": { ButtonRow: "ButtonRow", SupportingText: "SupportingText" },
    "../components/RgbLighting": { RgbLighting: "RgbLighting" },
    "../i18n": { t: (key: string) => key },
  });

  const loading = elements(RGB({ state: { loading: true, error: "", value: null } }));
  assert.ok(loading.some((node) => node.type === "ChargingLed"));
  const failed = elements(RGB({ state: { loading: false, error: "unavailable", value: null } }));
  assert.ok(failed.some((node) => node.type === "ChargingLed"));
});
