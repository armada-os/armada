import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { loadModule } from "./helpers/loadModule.ts";
import * as protonPolicy from "../src/lib/protonPolicy.ts";
import * as settingsQueue from "../src/lib/gameSettingsQueue.ts";
import { createSteamFixture as setup, experimental, stable } from "./helpers/steam.ts";

function bootstrap(t: TestContext, app: ReturnType<typeof setup>, config: any, previousTool = experimental,
  record: { appliedTool?: string; pins?: Record<string, string>; standIns?: { for: string; appids: string[] };
    decky?: any; reread?: () => Promise<any> } = {}) {
  const ready = Promise.withResolvers<void>(), finished = Promise.withResolvers<void>();
  const saved: Array<string | undefined> = [];
  const applied: Array<string | null | undefined> = [];
  const standIns: unknown[] = [];
  let current: any = { appids: [], protonDefault: previousTool, appliedTool: record.appliedTool, standIns: record.standIns };
  // Run the delayed startup task without waiting on a real timer.
  let start!: () => void;
  const plugin = loadModule("index.tsx", (id: string) => {
    if (id === "@decky/api") return { definePlugin: (create: () => any) => create() };
    if (id === "./Content") return { Content: "Content" };
    if (id === "./backend") return {
      getStartupConfig: async () => config,
      getInitialConfig: record.reread ?? (async () => config),
      getCompatApplied: async () => ({ ...current }),
      // Steam saves each write to its config, so the mapping follows the writes made so far.
      getCompatMappings: async () => {
        const pins: Record<string, string> = { ...record.pins };
        for (const [id, tool] of app.writes) {
          if (app.failedWrites.has(id)) continue;
          if (tool) pins[id] = tool;
          else delete pins[id];
        }
        return pins;
      },
      saveCompatApplied: async (_appids: string[], defaultTool?: string, appliedTool?: string | null, saved_standIns?: any) => {
        // Like the backend, null keeps the saved value.
        current = { ...current, ...defaultTool != null && { protonDefault: defaultTool },
          ...appliedTool != null && { appliedTool }, ...saved_standIns != null && { standIns: saved_standIns } };
        saved.push(defaultTool);
        applied.push(appliedTool);
        standIns.push(saved_standIns);
        if (appliedTool !== null) finished.resolve();
      },
    };
    // A real sweep outlasts the cached pins, so the reconcile reads Steam's config after the sweep's writes.
    if (id === "./lib/steamCompat") return { ...app.api, appidsPinnedTo: (tool: string) => {
      app.api.invalidateProtonTools();
      return app.api.appidsPinnedTo(tool);
    } };
    if (id === "./lib/steamLibrary") return app.library;
    if (id === "./lib/steamProfileLocalization") return { registerSteamProfileLocalization: () => () => {} };
    if (id === "./lib/lockWatcher") return { registerLockWatcher: () => () => {} };
    if (id === "./lib/lowPowerDownloads") return { registerLowPowerDownloadEntry: () => () => {} };
    if (id === "./lib/gameSettingsShortcut") return { registerGameSettingsShortcut: () => () => {} };
    if (id === "./lib/protonPolicy") return protonPolicy;
    if (id === "./lib/removedComponents") return { onComponentsChanged: () => () => {} };
    if (id === "./lib/gameSettingsQueue") return settingsQueue;
  }, { window: {
    DeckyBackend: record.decky,
    App: { WaitForServicesInitialized: async () => {} },
    // The first timer is the delayed startup task; later ones run at once.
    setTimeout: (callback: () => void) => {
      if (start) return setImmediate(callback);
      start = callback;
      ready.resolve();
    },
    clearTimeout: (handle: any) => clearImmediate(handle),
  } });
  return {
    plugin: plugin.default,
    ready: ready.promise, finished: finished.promise, saved, applied, standIns,
    start: async () => {
      await ready.promise;
      start();
      // Lets the startup task wait out an empty tool list before the watcher starts.
      await new Promise(resolve => setTimeout(resolve, 20));
      t.mock.timers.tick(2000);
    },
    // Keeps the library poll going while a first pass waits on Steam's real callbacks.
    settled: async () => {
      let done = false;
      void finished.promise.then(() => { done = true; });
      while (!done) {
        t.mock.timers.tick(2000);
        await new Promise(resolve => setTimeout(resolve, 50));
      }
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

test("startup moves games off a removed saved default and back once it returns, leaving the user's own picks", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  const { game, writes } = app;
  game(1, "", 0);
  game(2, stable, 250);
  const config = { tweaks: { global: { windowsCompatTool: "armada-proton" }, games: {} }, protonDefaults: [stable] };
  const fallback = bootstrap(t, app, config, stable, { appliedTool: "armada-proton", pins: { "1": "armada-proton", "2": stable } });
  await fallback.start();
  await fallback.settled();
  assert.deepEqual(writes, [[1, ""], [1, stable]]);
  const recorded = { for: "armada-proton", appids: ["1"] };
  assert.equal(JSON.stringify(fallback.standIns), JSON.stringify([recorded, recorded, recorded]));
  assert.deepEqual(fallback.applied, [null, null, stable]);

  const restored = setup([experimental, stable, "armada-proton"]);
  restored.game(1, stable, 250);
  restored.game(2, stable, 250);
  const back = bootstrap(t, restored, config, stable, { appliedTool: stable, standIns: recorded });
  await back.start();
  await back.settled();
  assert.deepEqual(restored.writes, [[1, "armada-proton"]]);
  assert.deepEqual(back.applied, ["armada-proton"]);
  assert.equal(JSON.stringify(back.standIns), JSON.stringify([{ for: "", appids: [] }]));
});

test("startup retries a default change whose migration did not finish", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  const { game, writes } = app;
  game(1, stable, 250);
  const startup = bootstrap(t, app, {
    tweaks: { global: { windowsCompatTool: experimental }, games: {} }, protonDefaults: [stable],
  }, stable, { appliedTool: stable });
  await startup.start();
  await startup.settled();
  assert.deepEqual(writes, [[1, experimental]]);
  assert.deepEqual(startup.applied, [experimental]);
  assert.deepEqual(startup.saved, [null]);
});

test("a failed startup migration is retried a few times and keeps the old factory marker", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  app.game(1, stable, 250);
  app.failedWrites.add(1);
  const startup = bootstrap(t, app, {
    tweaks: { global: {}, games: {} }, protonDefaults: [experimental],
  }, stable);
  await startup.start();
  await startup.finished;
  assert.ok(app.writes.length > 3 && app.writes.every(([id, tool]) => id === 1 && tool === experimental));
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
  assert.deepEqual(startup.saved, [undefined, experimental]);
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
  const startup = bootstrap(t, app, config, experimental, {
    decky, reread: async () => ({ ...config, launchPlugins: declared }),
  });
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

test("random removals, returns, user picks and failed writes leave every game where the model says", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const configured = "armada-proton";
  const config = { tweaks: { global: { windowsCompatTool: configured }, games: {} }, protonDefaults: [stable] };
  let seed = 7;
  const random = (n: number) => (seed = seed * 48271 % 2147483647) % n;
  for (let run = 0; run < 3; run++) {
    // Steam's saved pins, and the model's expected pins with the games Armada moved to the fallback.
    let steam = new Map(["1", "2", "3", "4"].map((id) => [id, configured]));
    const expected = new Map(steam);
    const standIns = new Set<string>();
    let installed = true;
    let applied = configured;
    let record: { appliedTool: string; standIns?: { for: string; appids: string[] } } = { appliedTool: configured };
    const pass = async (failing?: string) => {
      const tools = installed ? [experimental, stable, configured] : [experimental, stable];
      const app = setup(tools);
      for (const [id, tool] of steam) {
        const known = tools.includes(tool);
        app.game(Number(id), known ? tool : "", known ? 250 : 0);
      }
      // Steam's first report after a move can still name the configured tool.
      const stale = String(1 + random(4));
      if (installed && steam.get(stale) === stable && random(2)) app.game(Number(stale), configured, 250);
      if (failing) app.failedWrites.add(Number(failing));
      const startup = bootstrap(t, app, config, stable, { ...record, pins: Object.fromEntries(steam) });
      await startup.start();
      await startup.settled();
      steam = new Map(steam);
      for (const [id, tool] of app.writes) if (!app.failedWrites.has(id)) steam.set(String(id), tool);
      const appliedTool = startup.applied.filter((value) => typeof value === "string").pop();
      const saved = startup.standIns.filter(Boolean).pop() as typeof record.standIns;
      record = { appliedTool: appliedTool ?? record.appliedTool, standIns: saved ?? record.standIns };
    };
    for (let step = 0; step < 14; step++) {
      const event = random(3);
      if (event !== 1) {
        installed = !installed;
      } else if (event === 1) {
        const choices = installed ? [experimental, stable, configured] : [experimental, stable];
        const id = String(1 + random(4));
        const tool = choices[random(choices.length)];
        steam.set(id, tool);
        expected.set(id, tool);
      }
      const effective = installed ? configured : stable;
      if (effective !== applied) {
        for (const [id, tool] of expected) {
          if (!installed && tool === configured) { standIns.add(id); expected.set(id, stable); }
          if (installed && standIns.has(id) && tool === stable) expected.set(id, configured);
        }
        if (installed) standIns.clear();
        applied = effective;
      }
      // A failed write leaves the pass unfinished; the next start completes it.
      if (event === 2) await pass(String(1 + random(4)));
      await pass();
      assert.equal(JSON.stringify([...steam]), JSON.stringify([...expected]), `run ${run} step ${step}`);
    }
  }
});
