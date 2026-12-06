import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";

const load = () => loadModule("lib/shaderCompilePanel.ts", {
  "@decky/ui": { findModuleExport: () => undefined },
  "@decky/api": { toaster: { toast: () => {} } },
  "../i18n": { t: (key: string) => key },
  "../backend": {},
}, {});

function setup(options: { store?: boolean; expect?: (appid: string) => Promise<boolean>; onPage?: boolean;
  progress?: () => Promise<any> } = {}) {
  const calls: string[] = [];
  const skipped: string[] = [];
  const timers: (() => void)[] = [];
  const store = { AddActiveLaunch: (id: string, action: number) => calls.push(`add ${id} ${action}`),
    RemoveActiveLaunch: (id: string) => calls.push(`remove ${id}`) };
  const nativeDetails = (action: number, callback: (value: any) => void) => callback({ native: action });
  const nativeContinue = (action: number, what: string) => calls.push(`native ${action} ${what}`);
  const apps: any = { GetGameActionDetails: nativeDetails, ContinueGameAction: nativeContinue };
  const exports = load();
  const panel = exports.createShaderCompilePanel({
    store: () => (options.store === false ? undefined : store),
    apps: () => apps,
    showGame: (appid: string) => calls.push(`game ${appid}`),
    showRunning: (toGame: boolean) => { if (toGame) calls.push("running"); },
    skip: (appid: string) => skipped.push(appid),
    unavailable: (appid: string) => calls.push(`unavailable ${appid}`),
    expect: options.expect ?? (() => new Promise<boolean>(() => {})),
    progress: options.progress ?? (async () => null),
    onGamePage: () => options.onPage === true,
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
  const exports = load();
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

test("a launch Steam ends keeps its Starting screen and turns into the compile in place", async () => {
  let answer: (coming: boolean) => void = () => {};
  const { panel, calls, details } = setup({ expect: () => new Promise((resolve) => { answer = resolve; }) });
  assert.equal(panel.hold("10"), true);
  assert.deepEqual(calls, ["add 10 2000000001"]);
  assert.equal(details().strTaskName, "WaitingGameWindow");
  panel.update(null);
  assert.equal(panel.active(), true);
  panel.update({ appid: "10", done: 1, total: 4 });
  assert.deepEqual(calls, ["add 10 2000000001"]);
  assert.deepEqual([details().strTaskName, details().strNumDone], ["ProcessingShaderCache", "1"]);
  answer(true);
  await Promise.resolve();
  assert.equal(panel.active(), true);
});

test("a held launch that will not compile is let go without leaving the page", async () => {
  const { panel, calls, apps, nativeDetails } = setup({ expect: async () => false });
  assert.equal(panel.hold("10"), true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["add 10 2000000001", "remove 10"]);
  assert.equal(apps.GetGameActionDetails, nativeDetails);
  assert.equal(panel.hold("11"), true);
});

test("a held launch whose compile ended before any progress is let go", async () => {
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  for (const [now, held] of [[{ appid: "10", done: 0, total: 1 }, true], [null, false]] as const) {
    const { panel, calls, elapse } = setup({ expect: async () => true, progress: async () => now });
    assert.equal(panel.hold("10"), true);
    await settle();
    elapse();
    await settle();
    assert.equal(panel.active(), held);
    assert.equal(calls.includes("remove 10"), !held);
  }
});

test("a check left from an earlier hold does not let a later one go", async () => {
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const answers: ((coming: boolean) => void)[] = [];
  const { panel, elapse } = setup({ expect: () => new Promise((resolve) => { answers.push(resolve); }) });
  panel.hold("10");
  answers[0](true);
  await settle();
  panel.update({ appid: "10", done: 0, total: 1 });
  panel.update(null);
  assert.equal(panel.hold("10"), true);
  elapse();
  await settle();
  assert.equal(panel.active(), true);
});

test("nothing is held while a compile shows", () => {
  const { panel } = setup();
  panel.update({ appid: "10", done: 0, total: 1 });
  assert.equal(panel.hold("11"), false);
});

test("the game's page is not opened again when it is already open", () => {
  const { panel, calls } = setup({ onPage: true });
  panel.update({ appid: "10", done: 0, total: 1 });
  assert.deepEqual(calls, ["add 10 2000000001"]);
});

test("Steam's end of its launch is held only when asked, and put back on unload", () => {
  const removed: string[] = [];
  class Store { RemoveActiveLaunch(id: string) { removed.push(id); } }
  const store: any = new Store();
  const exports = load();
  const launches = exports.interceptLaunchEnd(store, (id: string) => id === "10");
  store.RemoveActiveLaunch("10");
  store.RemoveActiveLaunch("11");
  launches.remove("10");
  assert.deepEqual(removed, ["11", "10"]);
  launches.restore();
  assert.equal(Object.prototype.hasOwnProperty.call(store, "RemoveActiveLaunch"), false);
});

test("Steam's move to the running game waits for the launch screen to go", () => {
  const exports = load();
  const moves: unknown[] = [];
  class Ui { NavigateToRunningApp(resume?: boolean) { moves.push(resume); } }
  const ui: any = new Ui();
  let held = true;
  const running = exports.holdRunningApp(ui, () => held);
  ui.NavigateToRunningApp();
  ui.NavigateToRunningApp(true);
  assert.deepEqual(moves, [true]);
  held = false;
  running.leave(false);
  running.leave(false);
  assert.deepEqual(moves, [true, false]);
  running.leave(true);
  ui.NavigateToRunningApp();
  assert.deepEqual(moves, [true, false, false, undefined]);
  running.restore();
  assert.equal(Object.prototype.hasOwnProperty.call(ui, "NavigateToRunningApp"), false);
});

test("only the game page's sound is dropped, and only while quiet", () => {
  const exports = load();
  const played: number[] = [];
  const native = (sound: number) => { played.push(sound); };
  const audio: any = { PlayNavSound: native };
  let quiet = true;
  const restore = exports.quietNavSound(audio, 7, () => quiet);
  audio.PlayNavSound(7);
  audio.PlayNavSound(0);
  quiet = false;
  audio.PlayNavSound(7);
  assert.deepEqual(played, [0, 7]);
  restore();
  assert.equal(audio.PlayNavSound, native);
});
