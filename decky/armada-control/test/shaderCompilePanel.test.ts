import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";

function setup(options: { store?: boolean } = {}) {
  const calls: string[] = [];
  const skipped: string[] = [];
  const timers: (() => void)[] = [];
  const store = { AddActiveLaunch: (id: string, action: number) => calls.push(`add ${id} ${action}`),
    RemoveActiveLaunch: (id: string) => calls.push(`remove ${id}`) };
  const nativeDetails = (action: number, callback: (value: any) => void) => callback({ native: action });
  const nativeContinue = (action: number, what: string) => calls.push(`native ${action} ${what}`);
  const apps: any = { GetGameActionDetails: nativeDetails, ContinueGameAction: nativeContinue };
  const exports = loadModule("lib/shaderCompilePanel.ts", {
    "@decky/ui": { findModuleExport: () => undefined },
    "@decky/api": { toaster: { toast: () => {} } },
    "../i18n": { t: (key: string) => key },
    "../backend": { getShaderCompileProgress: async () => null, skipShaderCompile: async () => true,
      stopShaderCompile: async () => true },
  }, {});
  const panel = exports.createShaderCompilePanel({
    store: () => (options.store === false ? undefined : store),
    apps: () => apps,
    showGame: (appid: string) => calls.push(`game ${appid}`),
    showRunning: () => calls.push("running"),
    skip: (appid: string) => skipped.push(appid),
    unavailable: (appid: string) => calls.push(`unavailable ${appid}`),
    later: (run: () => void) => { timers.push(run); return () => { if (timers.includes(run)) timers.splice(timers.indexOf(run), 1); }; },
  });
  const details = () => { let value: any; apps.GetGameActionDetails(2000000001, (v: any) => { value = v; }); return value; };
  const elapse = () => timers.splice(0).forEach((run) => run());
  return { panel, calls, skipped, apps, details, nativeDetails, nativeContinue, elapse, timers };
}

test("a launch Steam never reads warns once that its screen is not shown", () => {
  const { panel, calls, elapse } = setup();
  panel.update({ appid: "10", done: 0, total: 2 });
  elapse();
  assert.deepEqual(calls, ["add 10 2000000001", "game 10", "unavailable 10"]);
});

test("a launch Steam reads, or one that ends first, gives no warning", () => {
  const { panel, calls, details, elapse, timers } = setup();
  panel.update({ appid: "10", done: 0, total: 2 });
  details();
  elapse();
  panel.update({ appid: "11", done: 0, total: 2 });
  panel.update(null);
  assert.equal(timers.length, 0);
  assert.ok(!calls.some((call) => call.startsWith("unavailable")));
});

test("a compile shows as Steam's shader processing step with its progress", () => {
  const { panel, calls, details } = setup();
  panel.update({ appid: "10", done: 3, total: 12 });
  assert.deepEqual(calls, ["add 10 2000000001", "game 10"]);
  const value = details();
  assert.equal(value.strActionName, "LaunchApp");
  assert.equal(value.strTaskName, "ProcessingShaderCache");
  assert.deepEqual([value.strNumDone, value.strNumTotal, value.gameid], ["3", "12", "10"]);
  panel.update({ appid: "10", done: 6, total: 12 });
  assert.equal(details().strNumDone, "6");
  assert.equal(calls.length, 2);
});

test("other launches keep Steam's own handling, and Skip goes to the compile", () => {
  const { panel, calls, skipped, apps, nativeContinue } = setup();
  panel.update({ appid: "10", done: 0, total: 1 });
  let seen: any;
  apps.GetGameActionDetails(7, (v: any) => { seen = v; });
  assert.deepEqual(seen, { native: 7 });
  apps.ContinueGameAction(7, "SkipShaders");
  assert.equal(calls.at(-1), "native 7 SkipShaders");
  apps.ContinueGameAction(2000000001, "SkipShaders");
  assert.deepEqual(skipped, ["10"]);
  assert.notEqual(apps.ContinueGameAction, nativeContinue);
});

test("when the compile ends Steam's functions come back and the running game is shown", () => {
  const { panel, calls, apps, nativeDetails, nativeContinue } = setup();
  panel.update({ appid: "10", done: 1, total: 2 });
  panel.update(null);
  assert.deepEqual(calls.slice(2), ["remove 10", "running"]);
  assert.equal(apps.GetGameActionDetails, nativeDetails);
  assert.equal(apps.ContinueGameAction, nativeContinue);
  panel.update(null);
  assert.equal(calls.length, 4);
});

test("nothing changes when Steam's launch store cannot be found", () => {
  const { panel, calls, apps, nativeDetails } = setup({ store: false });
  panel.update({ appid: "10", done: 1, total: 2 });
  panel.update({ appid: "10", done: 2, total: 2 });
  assert.deepEqual(calls, ["unavailable 10"]);
  assert.equal(apps.GetGameActionDetails, nativeDetails);
  assert.equal(panel.active(), false);
});

test("Force quit tells the launch to end before Steam terminates the app", () => {
  const { exports } = { exports: loadModule("lib/shaderCompilePanel.ts", {
    "@decky/ui": { findModuleExport: () => undefined },
    "@decky/api": { toaster: { toast: () => {} } },
    "../i18n": { t: (key: string) => key },
    "../backend": { getShaderCompileProgress: async () => null, skipShaderCompile: async () => true,
      stopShaderCompile: async () => true },
  }, {}) };
  const order: string[] = [];
  const native = (gameid: string, force: boolean) => { order.push(`terminate ${gameid} ${force}`); return "ok"; };
  const apps: any = { TerminateApp: native };
  const restore = exports.guardForceQuit(apps, (appid: string) => order.push(`stop ${appid}`));
  assert.equal(apps.TerminateApp("10", false), "ok");
  assert.deepEqual(order, ["stop 10", "terminate 10 false"]);
  restore();
  assert.equal(apps.TerminateApp, native);
});

test("the panel follows the backend's progress events and stops listening on unload", async () => {
  const listeners = new Map<string, (value: any) => void>();
  const added: string[] = [];
  const store = { AddActiveLaunch: (id: string) => added.push(id), RemoveActiveLaunch: () => {},
    GetActiveLaunches: () => [] };
  const apps: any = { GetGameActionDetails: () => {}, ContinueGameAction: () => {}, TerminateApp: () => {} };
  const exports = loadModule("lib/shaderCompilePanel.ts", {
    "@decky/ui": { findModuleExport: (match: (value: any) => boolean) => (match(store) ? store : undefined) },
    "@decky/api": {
      toaster: { toast: () => {} },
      addEventListener: (name: string, listener: (value: any) => void) => { listeners.set(name, listener); return listener; },
      removeEventListener: (name: string) => { listeners.delete(name); },
    },
    "../i18n": { t: (key: string) => key },
    "../backend": { getShaderCompileProgress: async () => null, skipShaderCompile: async () => true,
      stopShaderCompile: async () => true },
  }, { window: { SteamClient: { Apps: apps, URL: { ExecuteSteamURL: () => {} } },
    setTimeout: () => 1, clearTimeout: () => {} } });
  const unregister = exports.registerShaderCompilePanel();
  await Promise.resolve();
  listeners.get("shader_compile_progress")?.({ appid: "10", done: 1, total: 4 });
  assert.deepEqual(added, ["10"]);
  unregister();
  assert.equal(listeners.size, 0);
});
