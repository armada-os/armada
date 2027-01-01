import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";

function setup() {
  const settings: Record<string, boolean> = {
    system_enable_low_power_downloads: false,
    system_allow_battery_low_power_downloads: false,
  };
  const listeners = new Set<() => void>();
  const writes: Array<[string, boolean]> = [];
  let cleanups = 0;
  let response = Promise.resolve();

  const nativeSettings = {
    RegisterForSettingsArrayChanges: (callback: () => void) => {
      listeners.add(callback);
      return { unregister: () => { cleanups++; listeners.delete(callback); } };
    },
  };
  const exports = loadModule("lib/lowPowerDownloads.ts", {}, {
    queueMicrotask,
    window: {
      SteamClient: { Settings: nativeSettings },
      settingsStore: {
        GetClientSetting: (key: string) => [settings[key], (value: boolean) => { writes.push([key, value]); return response; }],
      },
    } });
  return {
    wait: (promise: Promise<void>) => { response = promise; },
    api: exports as typeof import("../src/lib/lowPowerDownloads.ts"), writes,
    notify: (next: Partial<typeof settings>) => {
      for (const listener of listeners) listener();
      Object.assign(settings, next);
    },
    get cleanups() { return cleanups; },
  };
}

test("download subscriptions publish Steam's settled state and stop after cleanup", async () => {
  const app = setup();
  const seen: Array<{ enabled: boolean; onBattery: boolean }> = [];
  const stop = app.api.subscribeLowPowerDownloadSettings(() => { seen.push({ ...app.api.getLowPowerDownloadSettings() }); });
  app.notify({ system_enable_low_power_downloads: true });
  assert.deepEqual(seen, []);
  await Promise.resolve();
  assert.deepEqual(seen, [{ enabled: true, onBattery: false }]);
  await app.api.setLowPowerDownloadsOnBattery(true);
  assert.equal(app.api.getLowPowerDownloadSettings().onBattery, false);
  app.notify({ system_allow_battery_low_power_downloads: true });
  await Promise.resolve();
  assert.deepEqual(seen.at(-1), { enabled: true, onBattery: true });
  const before = seen.length;
  app.notify({ system_enable_low_power_downloads: false });
  stop();
  await Promise.resolve();
  assert.equal(seen.length, before);
  assert.equal(app.cleanups, 1);
});

test("download writes retain the latest intent across subscribers and permit retry after failure", async () => {
  const app = setup();
  let finish!: () => void;
  app.wait(new Promise<void>((resolve) => { finish = resolve; }));
  const first = app.api.setLowPowerDownloadsEnabled(true);
  const latest = app.api.setLowPowerDownloadsEnabled(false);
  await Promise.resolve();
  assert.equal(app.writes.length, 1);
  assert.equal(app.api.getLowPowerDownloadSettings().enabled, false);
  let observed: any;
  const stop = app.api.subscribeLowPowerDownloadSettings(() => { observed = app.api.getLowPowerDownloadSettings(); });
  finish();
  await Promise.all([first, latest]);
  assert.equal(app.writes.length, 2);
  assert.equal(observed.enabled, false);
  app.wait(Promise.reject(new Error("native failure")));
  await assert.rejects(app.api.setLowPowerDownloadsEnabled(true), /native failure/);
  assert.equal(app.api.getLowPowerDownloadSettings().enabled, false);
  app.wait(Promise.resolve());
  const retry = app.api.setLowPowerDownloadsEnabled(true);
  app.notify({ system_enable_low_power_downloads: true });
  await retry;
  assert.equal(app.api.getLowPowerDownloadSettings().enabled, true);
  stop();
});

test("sleep offers to continue active local transfers and respects pause and battery limits", () => {
  const calls: string[] = [];
  const store = {
    InitiateSleep: () => { calls.push("sleep"); },
    SetShowConfirmSleepModal: (show: boolean) => { assert.equal(show, true); calls.push("prompt"); },
  };
  const local = { update_state: "Downloading", paused: false };
  const overview = new Map([["0", local], ["42", { ...local }]]);
  const battery = { bHasBattery: true, eACState: 2, flLevel: 0.2 };
  const api = loadModule("lib/lowPowerDownloads.ts", {}, { window: {
    SuspendResumeStore: store,
    downloadsStore: { m_DownloadOverview: overview },
    settingsStore: { GetClientSetting: () => [true] },
    SystemPowerStore: { batteryState: battery },
    clearInterval() {},
  } });
  const stop = api.registerLowPowerDownloadEntry();
  for (const state of ["Downloading", "Updating", "Preloading", "Transferring"]) {
    local.update_state = state;
    store.InitiateSleep();
    assert.equal(calls.pop(), "prompt", state);
  }
  local.paused = true;
  store.InitiateSleep();
  assert.equal(calls.pop(), "sleep", "paused transfer");
  local.paused = false;
  battery.eACState = 1;
  store.InitiateSleep();
  assert.equal(calls.pop(), "sleep", "battery at 20%");
  battery.flLevel = 0.8;
  local.update_state = "Verifying";
  store.InitiateSleep();
  assert.equal(calls.pop(), "sleep", "verification");
  overview.delete("0");
  store.InitiateSleep();
  assert.equal(calls.pop(), "sleep", "remote download only");
  stop();
});

test("cleanup preserves a sleep handler installed by another plugin", () => {
  const calls: string[] = [];
  const store = { InitiateSleep: () => { calls.push("original"); }, SetShowConfirmSleepModal: () => {} };
  const api = loadModule("lib/lowPowerDownloads.ts", {}, { window: { SuspendResumeStore: store, clearInterval() {} } });
  const stop = api.registerLowPowerDownloadEntry();
  const wrapped = store.InitiateSleep;
  const other = () => { calls.push("other"); wrapped(); };
  store.InitiateSleep = other;
  stop();
  assert.equal(store.InitiateSleep, other);
  store.InitiateSleep();
  assert.deepEqual(calls, ["other", "original"]);
});
