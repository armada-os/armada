import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";
import * as protonPolicy from "../src/lib/protonPolicy.ts";
import * as settingsQueue from "../src/lib/gameSettingsQueue.ts";
import { createSteamFixture as setup, experimental, stable } from "./helpers/steam.ts";

function bootstrap(api: ReturnType<typeof setup>["api"], installed: Promise<any[]>, config: any, previousTool = experimental,
  record: { appliedTool?: string; pins?: Record<string, string> } = {}) {
  const ready = Promise.withResolvers<void>(), finished = Promise.withResolvers<void>();
  const saved: Array<string | undefined> = [];
  const applied: Array<string | null | undefined> = [];
  // Run the delayed startup task without waiting on a real timer.
  let start!: () => void;
  loadModule("index.tsx", (id: string) => {
    if (id === "@decky/api") return { definePlugin: (create: () => any) => create() };
    if (id === "./Content") return { Content: "Content" };
    if (id === "./backend") return {
      getStartupConfig: async () => config, getStartupInstalledGames: () => installed,
      getCompatApplied: async () => ({ appids: [], protonDefault: previousTool, appliedTool: record.appliedTool }),
      getCompatMappings: async () => record.pins || {},
      saveCompatApplied: async (_appids: string[], defaultTool?: string, appliedTool?: string | null) => {
        saved.push(defaultTool);
        applied.push(appliedTool);
        finished.resolve();
      },
    };
    if (id === "./lib/steamCompat") return api;
    if (id === "./lib/steamProfileLocalization") return { registerSteamProfileLocalization: () => () => {} };
    if (id === "./lib/lockWatcher") return { registerLockWatcher: () => () => {} };
    if (id === "./lib/lowPowerDownloads") return { registerLowPowerDownloadEntry: () => () => {} };
    if (id === "./lib/gameSettingsShortcut") return { registerGameSettingsShortcut: () => () => {} };
    if (id === "./lib/protonPolicy") return protonPolicy;
    if (id === "./lib/removedComponents") return { onComponentsChanged: () => () => {} };
    if (id === "./lib/gameSettingsQueue") return settingsQueue;
  }, { window: {
    App: { WaitForServicesInitialized: async () => {} },
    setTimeout: (callback: () => void) => { start = callback; ready.resolve(); },
  } });
  return { ready: ready.promise, finished: finished.promise, saved, applied, start: async () => { await ready.promise; start(); } };
}

test("delayed startup preserves a new Follow Steam choice and untouched saved policies", async () => {
  const { api, game, writes } = setup();
  const games = [game(1), game(2), game(3)];
  const installed = Promise.withResolvers<any[]>();
  const startup = bootstrap(api, installed.promise, {
    tweaks: {
      global: { windowsCompatTool: experimental },
      games: { "2": { enabled: true, steamCompatTool: api.FOLLOW_STEAM_COMPAT } },
    },
    protonDefaults: [experimental],
  });
  await settingsQueue.runGameSettingsMutation(async () => {
    await api.specifyCompatTool("1", api.FOLLOW_STEAM_COMPAT);
    api.updateGameCompatProfile("1", { enabled: true, steamCompatTool: api.FOLLOW_STEAM_COMPAT });
    api.markCompatHandled("1");
  });
  installed.resolve(games);
  await startup.start();
  await startup.finished;
  assert.deepEqual(writes, [[1, ""], [3, experimental]]);
  assert.deepEqual(Array.from(api.handledGameAppids()), ["1", "2", "3"]);
});

test("bootstrap factory migration still runs when the global policy is unchanged", async () => {
  const { api, game, writes } = setup();
  const startup = bootstrap(api, Promise.resolve([game(1, stable, 250)]), {
    tweaks: { global: {}, games: {} }, protonDefaults: [experimental],
  }, stable);
  await startup.start();
  await startup.finished;
  assert.deepEqual(writes, [[1, experimental]]);
  assert.deepEqual(startup.saved, [experimental]);
});

test("bootstrap checks the revision inside its queue even when a choice changes away and back", async () => {
  const { api } = setup();
  const startup = bootstrap(api, Promise.resolve([]), {
    tweaks: { global: {}, games: {} }, protonDefaults: [experimental],
  }, stable);
  await startup.ready;
  const gate = Promise.withResolvers<void>();
  const blocked = settingsQueue.runGameSettingsMutation(() => gate.promise);
  await startup.start();
  await new Promise((resolve) => setImmediate(resolve));
  api.setWindowsCompatTool(stable);
  api.setWindowsCompatTool(undefined);
  gate.resolve();
  await blocked;
  await startup.finished;
  assert.deepEqual(startup.saved, [undefined]);
});

test("startup moves games off a removed saved default and back once it returns", async () => {
  const { api, game, writes } = setup();
  const pinned = game(1, "", 0);
  const fallback = bootstrap(api, Promise.resolve([pinned]), {
    tweaks: { global: { windowsCompatTool: "removed-proton" }, games: {} }, protonDefaults: [stable],
  }, stable, { appliedTool: "removed-proton", pins: { "1": "removed-proton" } });
  await fallback.start();
  await fallback.finished;
  assert.deepEqual(writes, [[1, ""], [1, stable]]);
  assert.deepEqual(fallback.applied, [stable]);

  const restored = setup([experimental, stable, "returned-proton"]);
  const game2 = restored.game(2, stable, 250);
  const back = bootstrap(restored.api, Promise.resolve([game2]), {
    tweaks: { global: { windowsCompatTool: "returned-proton" }, games: {} }, protonDefaults: [stable],
  }, stable, { appliedTool: stable });
  await back.start();
  await back.finished;
  assert.deepEqual(restored.writes, [[2, "returned-proton"]]);
  assert.deepEqual(back.applied, ["returned-proton"]);
});

test("startup retries a default change whose migration did not finish", async () => {
  const { api, game, writes } = setup();
  const startup = bootstrap(api, Promise.resolve([game(1, stable, 250)]), {
    tweaks: { global: { windowsCompatTool: experimental }, games: {} }, protonDefaults: [stable],
  }, stable, { appliedTool: stable });
  await startup.start();
  await startup.finished;
  assert.deepEqual(writes, [[1, experimental]]);
  assert.deepEqual(startup.applied, [experimental]);
  assert.deepEqual(startup.saved, [null]);
});
