import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { loadModule } from "./helpers/loadModule.ts";
import * as protonPolicy from "../src/lib/protonPolicy.ts";
import * as settingsQueue from "../src/lib/gameSettingsQueue.ts";
import { createSteamFixture as setup, experimental, stable } from "./helpers/steam.ts";

function bootstrap(t: TestContext, app: ReturnType<typeof setup>, config: any, previousTool = experimental, decky?: any, reread?: () => Promise<any>, pins: Record<string, string> = {}) {
  const ready = Promise.withResolvers<void>(), finished = Promise.withResolvers<void>();
  const saved: Array<string | undefined> = [];
  // Run the delayed startup task without waiting on a real timer.
  let start!: () => void;
  let componentsChanged!: () => void;
  const plugin = loadModule("index.tsx", (id: string) => {
    if (id === "@decky/api") return { definePlugin: (create: () => any) => create() };
    if (id === "./Content") return { Content: "Content" };
    if (id === "./backend") return {
      getStartupConfig: async () => config,
      getInitialConfig: reread,
      getCompatApplied: async () => ({ appids: [], protonDefault: previousTool }),
      getCompatMappings: async () => pins,
      saveCompatApplied: async (_appids: string[], defaultTool?: string) => {
        saved.push(defaultTool);
        finished.resolve();
      },
    };
    if (id === "./lib/steamCompat") return app.api;
    if (id === "./lib/removedComponents") return { onComponentsChanged: (listener: () => void) => { componentsChanged = listener; return () => {}; } };
    if (id === "./lib/steamProfileLocalization") return { registerSteamProfileLocalization: () => () => {} };
    if (id === "./lib/updateWatcher") return { registerUpdateWatcher: () => () => {} };
    if (id === "./lib/lowPowerDownloads") return { registerLowPowerDownloadEntry: () => () => {} };
    if (id === "./lib/communityLayouts") return { registerCommunityLayouts: () => () => {} };
    if (id === "./lib/gameSettingsShortcut") return { registerGameSettingsShortcut: () => () => {} };
    if (id === "./glyphs/register") return { registerDeviceDrawings: () => () => {} };
    if (id === "./lib/protonPolicy") return protonPolicy;
    if (id === "./lib/gameSettingsQueue") return settingsQueue;
  }, { window: {
    DeckyBackend: decky,
    App: { WaitForServicesInitialized: async () => {} },
    setTimeout: (callback: () => void) => { start = callback; ready.resolve(); },
  } });
  return {
    plugin: plugin.default,
    ready: ready.promise, finished: finished.promise, saved, componentsChanged: () => componentsChanged(),
    start: async () => {
      await ready.promise;
      start();
      await new Promise(resolve => setImmediate(resolve));
      t.mock.timers.tick(2000);
    },
  };
}

test("delayed startup preserves a new Follow Steam choice and untouched saved policies", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  const { api, game, writes } = app;
  for (const id of [1, 2, 3]) game(id);
  const config = Promise.withResolvers<any>();
  const startup = bootstrap(t, app, config.promise);
  const initial = {
    tweaks: {
      global: { windowsCompatTool: experimental },
      games: { "2": { enabled: true, steamCompatTool: api.FOLLOW_STEAM_COMPAT } },
    },
    protonDefaults: [experimental],
  };
  await settingsQueue.runGameSettingsMutation(async () => {
    await api.specifyCompatTool("1", api.FOLLOW_STEAM_COMPAT);
    api.updateGameCompatProfile("1", { enabled: true, steamCompatTool: api.FOLLOW_STEAM_COMPAT });
    api.markCompatHandled("1");
  });
  config.resolve(initial);
  await startup.start();
  await startup.finished;
  assert.deepEqual(writes, [[1, ""], [3, experimental]]);
  assert.deepEqual(Array.from(api.handledGameAppids()), ["1", "2", "3"]);
});

test("bootstrap factory migration still runs when the global policy is unchanged", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  const { game, writes } = app;
  game(1, stable, 250);
  const startup = bootstrap(t, app, {
    tweaks: { global: {}, games: {} }, protonDefaults: [experimental],
  }, stable);
  await startup.start();
  await startup.finished;
  assert.deepEqual(writes, [[1, experimental]]);
  assert.deepEqual(startup.saved, [experimental]);
});

test("a factory default replacing a removed tool moves the games still pinned to it", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  const { game, writes } = app;
  game(1, "", 0);
  game(2, experimental, 250);
  game(3, "", 0);
  const startup = bootstrap(t, app, {
    tweaks: { global: {}, games: {} }, protonDefaults: [stable],
  }, "removed-proton", undefined, undefined, { "1": "removed-proton", "2": experimental, "3": "steamlinuxruntime_sniper" });
  await startup.start();
  // Steam settles an unset pin after a short real delay, so the library needs more polls to look stable.
  for (let i = 0; i < 400 && !writes.length; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    t.mock.timers.tick(2000);
  }
  assert.deepEqual(writes, [[1, stable]]);
  // The moved game is recorded before it moves, then the pass is saved.
  assert.deepEqual(startup.saved, [stable, undefined, undefined]);
});

test("bootstrap checks the revision inside its queue even when a choice changes away and back", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  const { api } = app;
  const startup = bootstrap(t, app, {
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

test("a failed startup migration tries three writes and keeps the old factory marker", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  app.game(1, stable, 250);
  app.failedWrites.add(1);
  const startup = bootstrap(t, app, {
    tweaks: { global: {}, games: {} }, protonDefaults: [experimental],
  }, stable);
  await startup.start();
  await startup.finished;
  assert.deepEqual(app.writes, Array(3).fill([1, experimental]));
  assert.deepEqual(startup.saved, [undefined]);
});

test("late Proton discovery retries with an unchanged library and preserves user pins", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const tools: string[] = [];
  const app = setup(tools);
  app.game(1, stable, 250);
  app.game(2, stable, 250);
  app.game(3, "custom-proton", 250);
  const startup = bootstrap(t, app, {
    tweaks: { global: {}, games: { "2": { enabled: true, steamCompatTool: stable } } },
    protonDefaults: [experimental],
  }, stable);
  await startup.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(app.writes, []);
  tools.push(stable);
  t.mock.timers.tick(2000);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(startup.saved, [undefined]);
  tools.push(experimental);
  await app.api.getProtonTools(true);
  t.mock.timers.tick(2000);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(app.writes, [[1, experimental]]);
  assert.deepEqual(startup.saved, [undefined, experimental, undefined]);
});

test("local records arriving after migration move only matching pins while the default is unchanged", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  for (const id of [1, 2, 3, 4, 5]) {
    app.game(id, id === 2 ? "custom" : stable, 250);
    app.remoteApps.add(id);
  }
  const startup = bootstrap(t, app, {
    tweaks: { global: {}, games: { "3": { enabled: true, steamCompatTool: stable } } },
    protonDefaults: [experimental],
  }, stable);
  await startup.start();
  await startup.finished;
  const tick = async () => {
    t.mock.timers.tick(2000);
    await new Promise(resolve => setImmediate(resolve));
  };
  await tick();
  assert.deepEqual(app.writes, []);
  app.cachedDetails.set(2, { strCompatToolName: stable, nCompatToolPriority: 250 });
  for (const id of [1, 2, 3, 4]) app.remoteApps.delete(id);
  app.uninstalled.add(4);
  await tick();
  assert.deepEqual(app.writes, [[1, experimental]]);
  app.uninstalled.delete(4);
  await tick();
  app.api.setWindowsCompatTool(app.api.FOLLOW_STEAM_COMPAT);
  app.remoteApps.delete(5);
  await tick();
  assert.deepEqual(app.writes, [[1, experimental]]);
});

test("a plugin Decky loads later has its declared wrapper removed, until dismount", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  app.game(1);
  app.details.get(1).strLaunchOptions = "~/lsfg %command%";
  const listeners = new Set<() => void>();
  const decky = {
    addEventListener: (event: string, listener: () => void) => {
      if (event === "loader/import_plugin") listeners.add(listener);
      return listener;
    },
    removeEventListener: (_event: string, listener: () => void) => { listeners.delete(listener); },
  };
  let declared: any[] = [];
  const config = { tweaks: { global: {}, games: {} }, protonDefaults: [], launchPlugins: [] };
  const startup = bootstrap(t, app, config, experimental, decky, async () => ({ ...config, launchPlugins: declared }));
  await startup.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(app.details.get(1).strLaunchOptions, /^~\/lsfg .* %command%$/);
  declared = [{ wrappers: ["~/.lsfg", "~/lsfg"] }];
  for (const listener of listeners) listener();
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(2000);
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(app.details.get(1).strLaunchOptions, /lsfg/);
  startup.plugin.onDismount();
  assert.equal(listeners.size, 0);
});

test("a tool Armada Store removes after startup moves its games without a restart", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const gone = "gone-proton";
  const app = setup([experimental, stable, gone]);
  app.game(1, gone, 250);
  const pins: Record<string, string> = { "1": gone };
  const startup = bootstrap(t, app, { tweaks: { global: { windowsCompatTool: experimental }, games: {} }, protonDefaults: [experimental] },
    experimental, undefined, undefined, pins);
  await startup.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(app.writes, []);
  app.removed.proton.add(gone);
  startup.componentsChanged();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(app.writes, [[1, experimental]]);
});
