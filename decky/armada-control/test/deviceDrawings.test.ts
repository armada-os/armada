import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";

// Stand-ins for Steam's minified components, found by the strings they contain.
const component = (body: string) => new Function(`return function C(){return ${JSON.stringify(body)}}`)();
const chooser = component("touchpadLeftTouchPressure highlightL4Grip eControllerType");
const testDrawing = component("touchpadLeftTouchPressure highlightL4Grip viewBox");
const launchDrawing = component("ThumbstickMoveAnimation highlightAButton viewBox");

async function register(deviceId: string, services = Promise.resolve()) {
  const element = (type: any, props: any) => ({ type, props });
  const SP_JSX = { jsx: element, jsxs: element };
  const warnings: any[][] = [];
  const exported = [chooser, testDrawing, launchDrawing];
  const unregister = loadModule("glyphs/register.tsx", {
    "@decky/ui": {
      findModuleExport: (filter: (value: any) => boolean) => exported.find(filter),
      beforePatch: (target: any, name: string, handler: (args: any[]) => void) => {
        const original = target[name];
        target[name] = (...args: any[]) => { handler(args); return original(...args); };
        return { unpatch: () => { target[name] = original; } };
      },
    },
    "../backend": { getDeviceId: async () => deviceId },
    "./DeviceDrawing": { DeviceDrawing: "DeviceDrawing" },
    "./devices": { deviceDrawings: { "ayn-odin-3": "<svg/>" } },
  }, {
    window: { SP_JSX },
    document: { styleSheets: [] },
    console: { warn: (...args: any[]) => warnings.push(args) },
  }).registerDeviceDrawings(services);
  await new Promise((resolve) => setImmediate(resolve));
  return { SP_JSX, element, warnings, unregister };
}

test("replaces Steam's drawing, not the component that picks one", async () => {
  const { SP_JSX } = await register("ayn-odin-3");
  assert.notEqual(SP_JSX.jsx(testDrawing, {}).type, testDrawing);
  assert.equal(SP_JSX.jsx(chooser, {}).type, chooser);
});

test("a failing replacement leaves Steam's element in place", async () => {
  const { SP_JSX, warnings } = await register("ayn-odin-3");
  assert.equal(SP_JSX.jsx(launchDrawing, null).type, launchDrawing);
  assert.equal(SP_JSX.jsxs(launchDrawing, null).type, launchDrawing);
  assert.equal(warnings.length, 1);
});

test("devices without a drawing leave Steam unpatched", async () => {
  const { SP_JSX, element } = await register("ayn-thor");
  assert.equal(SP_JSX.jsx, element);
});

test("hooks the renderer Steam finishes loading", async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const { SP_JSX, element, unregister } = await register("ayn-odin-3", promise);
  assert.equal(SP_JSX.jsx, element);
  const renderer = (type: any, props: any) => ({ type, props });
  SP_JSX.jsx = renderer;
  resolve();
  await new Promise((done) => setImmediate(done));
  assert.notEqual(SP_JSX.jsx(testDrawing, {}).type, testDrawing);
  unregister();
  assert.equal(SP_JSX.jsx, renderer);
});

test("unregistering restores Steam's renderer", async () => {
  const { SP_JSX, element, unregister } = await register("ayn-odin-3");
  unregister();
  assert.equal(SP_JSX.jsx, element);
  assert.equal(SP_JSX.jsxs, element);
});
