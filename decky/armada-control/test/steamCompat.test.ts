import assert from "node:assert/strict";
import test from "node:test";
import * as protonPolicy from "../src/lib/protonPolicy.ts";
import * as settingsQueue from "../src/lib/gameSettingsQueue.ts";
import { createSteamFixture as setup, experimental, stable } from "./helpers/steam.ts";
import { loadModule } from "./helpers/loadModule.ts";

test("failed history reads cannot replace unknown saved IDs", async () => {
  const { api } = setup();
  let writes = 0;
  api.markCompatHandled("1");
  const pending = api.persistHandledGames(async () => { writes++; });
  api.initializeHandledGames(null);
  await pending;
  await api.persistHandledGames(async () => { writes++; });
  assert.equal(writes, 0);
});

test("handled history saves finish in order and snapshot IDs when their turn starts", async () => {
  const { api } = setup();
  api.initializeHandledGames([]);
  api.markCompatHandled("1");
  const { promise: pending, resolve: release } = Promise.withResolvers<void>();
  const writes: string[][] = [];
  const first = api.persistHandledGames(async (appids) => {
    await pending;
    writes.push([...appids]);
  });
  await new Promise<void>((resolve) => { setImmediate(resolve); });
  const latest = api.persistHandledGames(async (appids) => { writes.push([...appids]); });
  api.markCompatHandled("2");
  await new Promise<void>((resolve) => { setImmediate(resolve); });
  assert.deepEqual(writes, []);
  release();
  await Promise.all([first, latest]);
  assert.deepEqual(writes, [["1"], ["1", "2"]]);
});

test("global Follow Steam leaves new games and existing overrides alone, while adding the launch wrapper", async () => {
  const { api, game, writes, launchWrites } = setup();
  api.configureCompatPolicy(api.FOLLOW_STEAM_COMPAT, true, [], [experimental]);
  await api.sweepInstalledGames([game(1), game(2, experimental, 250), game(3, "steamlinuxruntime")]);
  assert.deepEqual(writes, []);
  assert.deepEqual(launchWrites.sort(), [1, 2, 3]);
  assert.deepEqual(Array.from(api.handledGameAppids()), ["1", "2", "3"]);
  assert.equal(protonPolicy.factoryDefaultTransition(api.FOLLOW_STEAM_COMPAT, true, stable, experimental), null);
});

test("changing a named default to Follow Steam clears only matching game pins", async () => {
  const { api, game, writes } = setup();
  game(1, experimental, 250);
  game(2, stable, 250);
  game(3, experimental, 0);
  game(4, experimental, 250, 4);
  api.configureCompatPolicy(experimental, true, [], [experimental]);
  await api.migrateWindowsCompatTool(["1", "2", "3", "4"], experimental, api.FOLLOW_STEAM_COMPAT);
  assert.deepEqual(writes, [[1, ""]]);
});

test("Follow Steam can clear known pins to a missing default without tool discovery", async () => {
  const { api, game, writes } = setup([]);
  game(1, "", 0);
  game(2, stable, 250);
  game(3, "", 0);
  await api.migrateWindowsCompatTool(["1", "2", "3"], "removed-proton", api.FOLLOW_STEAM_COMPAT, ["1", "2"]);
  assert.deepEqual(writes, [[1, ""]]);
});

test("Use Default clears the mapping when the global choice is Follow Steam", async () => {
  const { api, game, writes } = setup();
  game(1, experimental, 250);
  await api.specifyCompatTool("1", api.FOLLOW_STEAM_COMPAT);
  assert.deepEqual(writes, [[1, ""]]);
  assert.equal(api.compatSelection({ tool: stable, priority: 0 }, api.FOLLOW_STEAM_COMPAT), api.FOLLOW_STEAM_COMPAT);
});

test("current profile policy protects restored explicit choices from queued global migrations", async () => {
  const { api, game, writes } = setup();
  game(1, stable, 250);
  api.configureCompatPolicy(stable, true, ["1"], [stable], { "1": { enabled: false, steamCompatTool: stable } });
  const { promise: pending, resolve: release } = Promise.withResolvers<void>();
  const restoring = settingsQueue.runGameSettingsMutation(async () => {
    await pending;
    await api.specifyCompatTool("1", stable);
    api.setGameCompatProfiles({ "1": { enabled: true, steamCompatTool: stable } });
  });
  const migration = settingsQueue.runGameSettingsMutation(() => api.migrateWindowsCompatTool(["1"], stable, experimental));
  release();
  await Promise.all([restoring, migration]);
  assert.deepEqual(writes, [[1, stable]]);
});

test("games pinned to a missing tool move to the default, and a profile keeps naming its tool", async () => {
  const { api, game, writes } = setup();
  game(1, "", 0);
  game(2, "", 0);
  game(3, stable, 250);
  game(4, "", 0);
  game(5, "", 0, null);
  const profiles = { "4": { enabled: true, steamCompatTool: "removed-proton" } };
  api.configureCompatPolicy(experimental, true, [], [stable], profiles);
  api.initializeHandledGames([]);
  const pins = { "1": "removed-proton", "2": "steamlinuxruntime", "3": stable, "4": "removed-proton", "5": "removed-proton" };
  assert.equal(await api.reconcileToolPins(async () => pins, {}, async () => {}), true);
  assert.deepEqual(writes, [[1, experimental], [4, experimental]]);
  assert.deepEqual(profiles["4"], { enabled: true, steamCompatTool: "removed-proton" });
});

test("games on a tool Armada Store removed move to the default and back, unless they moved on", async () => {
  const gone = "gone-proton";
  const { api, game, writes, removed, publish } = setup([experimental, stable, gone]);
  for (const id of [1, 2, 3, 4]) game(id, id === 3 ? stable : gone, 250);
  api.configureCompatPolicy(experimental, true, [], [stable]);
  api.initializeHandledGames([]);
  const pins: Record<string, string> = { "1": gone, "2": gone, "3": stable, "4": gone };
  const standIns: Record<string, { tool: string; fallback: string }> = {};
  const saved: string[] = [];
  let clearedAfterLoad = "";
  const loadPins = async () => {
    const snapshot = { ...pins };
    delete pins[clearedAfterLoad];
    return snapshot;
  };
  const reconcile = () => api.reconcileToolPins(loadPins, standIns, async () => { saved.push(JSON.stringify(standIns)); });
  removed.proton.add(gone);
  assert.equal(await reconcile(), true);
  assert.deepEqual(writes, [[1, experimental], [2, experimental], [4, experimental]]);
  // Each move is recorded first, then the pass is saved.
  assert.deepEqual(saved.map((entry) => Object.keys(JSON.parse(entry))), [["1"], ["1", "2"], ["1", "2", "4"], ["1", "2", "4"]]);
  Object.assign(pins, { "1": experimental, "2": experimental, "4": experimental });
  removed.proton.delete(gone);
  publish(2, stable, 250);
  // Game 4's pin is cleared after the pass has read the mappings.
  clearedAfterLoad = "4";
  publish(4, "", 0);
  assert.equal(await reconcile(), true);
  assert.deepEqual(writes, [[1, experimental], [2, experimental], [4, experimental], [1, gone]]);
  assert.deepEqual(standIns, {});
});

test("games move back when the removed tool is the global default", async () => {
  const gone = "gone-proton";
  const { api, game, writes, removed } = setup([experimental, stable, gone]);
  game(1, gone, 250);
  api.configureCompatPolicy(gone, true, [], [stable]);
  api.initializeHandledGames([]);
  const standIns: Record<string, { tool: string; fallback: string }> = {};
  const reconcile = (pin: string) => api.reconcileToolPins(async () => ({ "1": pin }), standIns, async () => {});
  removed.proton.add(gone);
  await reconcile(gone);
  removed.proton.delete(gone);
  // The default can change in between; the recorded fallback still identifies the move.
  api.setWindowsCompatTool(experimental);
  await reconcile(stable);
  assert.deepEqual(writes, [[1, stable], [1, gone]]);
});

test("a game stays put when its stand-in record cannot be saved", async () => {
  const gone = "gone-proton";
  const { api, game, writes, removed } = setup([experimental, stable, gone]);
  game(1, gone, 250);
  api.configureCompatPolicy(experimental, true, [], [stable]);
  api.initializeHandledGames([]);
  removed.proton.add(gone);
  const standIns = {};
  assert.equal(await api.reconcileToolPins(async () => ({ "1": gone }), standIns, async () => { throw new Error("disk"); }), false);
  assert.deepEqual([writes, standIns], [[], {}]);
});

test("a profile gets its tool back once installed, unless the game moved to another tool", async () => {
  const returned = "returned-proton";
  const { api, game, writes } = setup([experimental, stable, returned]);
  game(1, experimental, 250);
  game(2, stable, 250);
  game(3, returned, 250);
  game(4, experimental, 250);
  game(5, "", 0);
  const profile = { enabled: true, steamCompatTool: returned };
  api.configureCompatPolicy(experimental, true, [], [stable], { "1": profile, "2": profile, "3": profile, "5": profile });
  api.initializeHandledGames([]);
  const pins = { "1": experimental, "2": stable, "3": returned, "4": experimental, "5": "removed-proton" };
  assert.equal(await api.reconcileToolPins(async () => pins, {}, async () => {}), true);
  assert.deepEqual(writes.sort(), [[1, returned], [5, returned]]);
});

test("pins to a missing tool are repaired whatever the new-game setting, and cleared under Follow Steam", async () => {
  for (const [tool, autoApply, expected] of [
    ["__steam_default__", true, [[1, ""]]],
    [stable, false, [[1, stable]]],
  ] as const) {
    const { api, game, writes } = setup();
    game(1, "", 0);
    api.configureCompatPolicy(tool, autoApply, [], [stable]);
    api.initializeHandledGames([]);
    assert.equal(await api.reconcileToolPins(async () => ({ "1": "removed-proton" }), {}, async () => {}), true);
    assert.deepEqual(writes, expected);
  }
});

test("Steam's own default naming a missing tool moves to the image default before games follow it", async () => {
  const { api, game, writes } = setup();
  game(1, "", 0);
  api.configureCompatPolicy(api.FOLLOW_STEAM_COMPAT, true, [], [stable, experimental]);
  api.initializeHandledGames([]);
  assert.equal(await api.reconcileToolPins(async () => ({ "0": "removed-proton", "1": "removed-proton" }), {}, async () => {}), true);
  assert.deepEqual(writes, [[0, stable], [1, ""]]);
  writes.length = 0;
  assert.equal(await api.reconcileToolPins(async () => ({ "0": experimental })), true);
  assert.deepEqual(writes, []);
});

test("pins wait while Steam lists only some tools", async () => {
  const { api, game, writes } = setup([experimental]);
  game(1, "", 0);
  api.configureCompatPolicy("", true, [], [stable, experimental]);
  api.initializeHandledGames([]);
  assert.equal(await api.reconcileToolPins(async () => ({ "1": stable })), false);
  assert.deepEqual(writes, []);
});

test("the game page keeps a profile's missing tool while the game runs on the default", () => {
  const { api } = setup();
  const settings = loadModule("lib/gameSettings.ts", { "./steamCompat": api, "./steamSettings": {} });
  const installed = (tool: string) => tool !== "removed-proton";
  const profile = { steamCompatTool: "removed-proton" };
  assert.equal(settings.steamCompatSelection(profile, { tool: stable, priority: 250 }, stable, installed), "removed-proton");
  assert.equal(settings.steamCompatSelection(profile, { tool: stable, priority: 0 }, stable, installed), "removed-proton");
  assert.equal(settings.steamCompatSelection(profile, { tool: experimental, priority: 250 }, stable, installed), experimental);
  const unknown = () => undefined;
  assert.equal(settings.steamCompatSelection({ steamCompatTool: experimental }, { tool: stable, priority: 250 }, stable, unknown), experimental);
  assert.equal(settings.steamCompatSelection({ steamCompatTool: experimental }, { tool: stable, priority: 250 }, stable, installed),
    stable);
});

test("a new default moves games pinned to a missing saved default and games on its fallback", async () => {
  const { api, game, writes } = setup();
  game(1, "", 0);
  game(2, stable, 250);
  game(3, "external-proton", 250);
  game(4, "", 0);
  api.configureCompatPolicy("removed-proton", true, [], [stable]);
  await api.migrateWindowsCompatTool(["1", "2", "3", "4"], stable, experimental, ["1"]);
  assert.deepEqual(writes.sort(), [[1, experimental], [2, experimental]]);
});

test("resetting a shortcut to the default keeps its compatibility tool", async () => {
  const { api, game, writes } = setup();
  game(1, "lepton_armada", 250, 1073741824);
  api.configureCompatPolicy(stable, true, [], [stable]);
  const undo = await api.snapshotGameCompat("1");
  assert.equal(await api.resetCompatToolToDefault("1"), "");
  await undo();
  assert.deepEqual(writes, []);
});

test("Follow Steam writes nothing for a shortcut without a tool", async () => {
  const shortcut = 1073741824;
  const { FOLLOW_STEAM_COMPAT: follow, USE_DEFAULT_COMPAT: useDefault } = setup().api;
  for (const [type, tool, priority, saved, written] of [
    [shortcut, "", 0, undefined, false],
    [shortcut, "", 0, useDefault, false],
    [shortcut, stable, 75, follow, false],
    [shortcut, stable, 250, undefined, true],
    [shortcut, "", 0, "removed", true],
    [1, "", 0, undefined, true],
  ] as const) {
    const { api, game, writes } = setup();
    game(1, tool, priority, type);
    await api.selectCompatTool("1", follow, saved);
    assert.deepEqual(writes, written ? [[1, ""]] : []);
  }
});

test("Follow Steam fails for a shortcut while Steam's compatibility state is unavailable", async () => {
  const { api, game, writes } = setup();
  game(1, null as any, 0, 1073741824);
  await assert.rejects(api.selectCompatTool("1", api.FOLLOW_STEAM_COMPAT), /Steam compatibility settings are unavailable/);
  assert.deepEqual(writes, []);
});

test("resetting a game under Follow Steam clears its pin without discovery or a known pin state", async () => {
  const { api, game, writes } = setup([]);
  game(1, experimental, 250);
  api.configureCompatPolicy(api.FOLLOW_STEAM_COMPAT, true, [], [experimental]);
  assert.equal(await api.resetCompatToolToDefault("1", null), "");
  assert.deepEqual(writes, [[1, ""]]);
  api.setWindowsCompatTool(experimental);
  await assert.rejects(api.resetCompatToolToDefault("1", null), /Steam compatibility settings are unavailable/);
  assert.deepEqual(writes, [[1, ""]]);
});

test("bulk profile resolution excludes tools and still includes shortcuts", async () => {
  const { api, game } = setup([]);
  game(1, experimental, 250);
  game(2, stable, 250, 4);
  game(3, experimental, 250, 0x40000000);
  assert.deepEqual(Array.from(await api.resolveProfileAppids(["1", "2", "3"])).sort(), ["1", "3"]);
});

test("switching away from Follow Steam migrates handled Windows games and preserves pins and Linux routes", async () => {
  const { api, game, writes } = setup();
  const games = [game(1), game(2, stable, 250), game(3, "steamlinuxruntime"), game(4, ""), game(5, stable, 0, 4)];
  api.configureCompatPolicy(api.FOLLOW_STEAM_COMPAT, false, games.map(g => g.appid), [experimental]);
  await api.migrateWindowsCompatTool(games.map(g => g.appid), api.FOLLOW_STEAM_COMPAT, experimental);
  assert.deepEqual(writes, [[1, experimental]]);
  api.setAutoApplyCompat(true);
  await api.sweepInstalledGames([...games, game(6)]);
  assert.deepEqual(writes, [[1, experimental], [6, experimental]]);
});

test("a named default round trip through Follow Steam restores its game pins", async () => {
  const { api, game, writes } = setup();
  const games = [game(1, experimental, 250), game(2, stable, 250)];
  api.configureCompatPolicy(experimental, true, games.map(g => g.appid), [experimental]);
  await api.migrateWindowsCompatTool(["1", "2"], experimental, api.FOLLOW_STEAM_COMPAT);
  await api.migrateWindowsCompatTool(["1", "2"], api.FOLLOW_STEAM_COMPAT, experimental);
  assert.deepEqual(writes, [[1, ""], [1, experimental]]);
});

test("named defaults still migrate matching pins and honor Apply to New Games", async () => {
  const { api, game, writes } = setup();
  game(1, stable, 250);
  api.configureCompatPolicy(stable, false, [], [experimental]);
  await api.migrateWindowsCompatTool(["1"], stable, experimental);
  await api.sweepInstalledGames([game(2)]);
  assert.deepEqual(writes, [[1, experimental]]);
});

test("failed global propagation reports errors and retrying the same choice repairs only unchanged failed titles", async () => {
  const app = setup([stable, experimental, "external-proton"]);
  for (const appid of [1, 2, 3, 4]) app.game(appid, stable, 250);
  app.api.configureCompatPolicy(stable, true, [], [stable]);
  for (const appid of [2, 3, 4]) app.failedWrites.add(appid);
  await assert.rejects(app.api.migrateWindowsCompatTool(["1", "2", "3", "4"], stable, experimental), /Could not apply/);
  app.failedWrites.clear();
  app.publish(3, "external-proton", 250);
  app.api.updateGameCompatProfile("4", { enabled: true, steamCompatTool: stable });
  const before = app.writes.length;
  await app.api.migrateWindowsCompatTool(["1", "2", "3", "4"], experimental, experimental);
  assert.deepEqual(app.writes.slice(before), [[2, experimental]]);
});

test("global propagation skips apps Steam no longer knows instead of failing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = setup();
  app.game(1, stable, 250);
  app.game(9, stable, 250, null);
  app.api.configureCompatPolicy(stable, true, [], [stable]);
  const migrating = app.api.migrateWindowsCompatTool(["1", "9"], stable, experimental);
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(1000);
  }
  await migrating;
  assert.deepEqual(app.writes, [[1, experimental]]);
});

test("the startup sweep settles games concurrently rather than one at a time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const app = setup();
  app.api.configureCompatPolicy(stable, true, [], [stable]);
  app.api.initializeHandledGames([]);
  const games = [1, 2, 3].map((appid) => app.game(appid, "", 0));
  const sweeping = app.api.sweepInstalledGames(games);
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(500);
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...app.api.handledGameAppids()], ["1", "2", "3"]);
  await sweeping;
});

test("partial cached app details wait for the field being read rather than fabricating defaults", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const app = setup();
  app.game(1);
  app.details.get(1).strCompatToolName = undefined;
  const compatibility = app.api.resolveCompatState("1");
  await new Promise((resolve) => setImmediate(resolve));
  app.publish(1, experimental, 250);
  assert.equal((await compatibility)?.tool, experimental);
  app.details.get(1).strLaunchOptions = undefined;
  const wrapping = app.api.applyLaunchWrapperToGame("1");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(app.launchWrites, []);
  app.details.get(1).strLaunchOptions = "--user-option";
  app.publish(1, experimental, 250);
  assert.equal(await wrapping, true);
  assert.ok(app.launchOptionsWrites[0].endsWith("--user-option"));
  app.game(2);
  app.details.get(2).strLaunchOptions = undefined;
  const unavailable = app.api.applyLaunchWrapperToGame("2");
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(1500);
  assert.equal(await unavailable, false);
  assert.deepEqual(app.launchWrites, [1]);
});

test("late native snapshots cannot resurrect a cleared Proton pin and closed subscriptions stay silent", async () => {
  const app = setup();
  app.game(1, stable, 250);
  const seen: Array<{ tool: string; priority: number }> = [];
  const unsubscribe = app.api.subscribeCompatState("1", (state) => { if (state) seen.push(state); });
  await Promise.resolve();
  const stale = { ...app.details.get(1) };
  await app.api.specifyCompatTool("1", "");
  await app.api.resolveCompatState("1");
  seen.length = 0;
  app.notifySnapshot(1, stale);
  await Promise.resolve();
  assert.equal(seen.at(-1)?.priority, 0);
  const updated = { ...stale, strCompatToolName: experimental };
  app.notifySnapshot(1, updated);
  app.details.set(1, updated);
  await Promise.resolve();
  assert.equal(seen.at(-1)?.tool, experimental);
  const count = seen.length;
  app.notifySnapshot(1, stale);
  unsubscribe();
  await Promise.resolve();
  assert.equal(seen.length, count);
});

test("a newer Steam Proton selection wins before the previous write is observed", async () => {
  const app = setup();
  app.game(1, stable, 250);
  app.lagWrites();
  await app.api.specifyCompatTool("1", experimental);
  assert.equal((await app.api.resolveCompatState("1"))?.tool, experimental);
  await app.api.specifyCompatTool("1", "another-proton");
  assert.equal((await app.api.resolveCompatState("1"))?.tool, "another-proton");
  app.publish(1, experimental, 250);
  assert.equal((await app.api.resolveCompatState("1"))?.tool, "another-proton");
  app.publish(1, "external-proton", 250);
  assert.equal((await app.api.resolveCompatState("1"))?.tool, "external-proton");
});

const launcher = "/usr/libexec/armada/armada-game-launch";
const shortcutType = 1073741824;
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

test("repair known launcher forms and preserve ambiguous arguments", () => {
  const { api } = setup();
  for (const options of [
    `${launcher} %command%`,
    `FOO=1 ${launcher} %command% -windowed`,
    `gamemoderun ${launcher} mangohud %command%`,
    `${launcher}>/tmp/log %command%`,
    `"${launcher}" %command%`,
  ]) {
    assert.equal(api.wrapLaunchOptions(options), null, options);
  }
  assert.equal(api.wrapLaunchOptions("  %command% --label=hello\\ "), `  ${launcher} %command% --label=hello\\ `);
  assert.equal(api.wrapLaunchOptions(launcher), `${launcher} %command%`);
  assert.equal(api.wrapLaunchOptions(`FOO=1 ${launcher}`), null);
  assert.equal(api.wrapLaunchOptions(`${launcher} env X="a;b" %command%`), null);
  assert.equal(api.wrapLaunchOptions(`FOO="${launcher}" %command%`), null);
  assert.equal(api.wrapLaunchOptions(`%command% --helper ${launcher}`), `${launcher} %command% --helper ${launcher}`);
  assert.equal(api.wrapLaunchOptions("--cmd=%command%"), null);
  assert.equal(api.wrapLaunchOptions(`FOO=1 %command% ${launcher}`), `FOO=1 ${launcher} %command% ${launcher}`);
  assert.equal(api.wrapLaunchOptions(`echo ${launcher}; %command%`), null);
  assert.equal(api.wrapLaunchOptions(`${launcher}.old %command%`), null);
  assert.equal(api.wrapLaunchOptions(`FOO="a  b" %command%`), `FOO="a  b" ${launcher} %command%`);
  assert.equal(api.wrapLaunchOptions(`%command% "${launcher}"`), `${launcher} %command% "${launcher}"`);
  assert.equal(api.wrapLaunchOptions(`%command% "${launcher} arg"`), `${launcher} %command% "${launcher} arg"`);
  for (const options of ["", "-foo", "FOO=1 %command%", "(%command%)", "a && %command% | tee log", `${launcher}`, `%command% ${launcher}`]) {
    assert.equal(api.wrapLaunchOptions(api.wrapLaunchOptions(options) as string), null, options);
  }
});

test("wrapping writes nothing when Steam never reports the launch options", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const app = setup();
  app.game(1);
  app.details.get(1).strLaunchOptions = undefined;
  app.cachedDetails.set(1, { ...app.details.get(1), strLaunchOptions: "" });
  const wrapping = app.api.applyLaunchWrapperToGame("1");
  await settle();
  t.mock.timers.tick(1500);
  assert.equal(await wrapping, false);
  assert.deepEqual(app.launchWrites, []);
});

test("wrapping reads Steam's current launch options, not its stale details cache", async () => {
  const app = setup();
  app.game(1);
  app.details.get(1).strLaunchOptions = "FOO=1 %command%";
  app.cachedDetails.set(1, { ...app.details.get(1), strLaunchOptions: "" });
  assert.equal(await app.api.applyLaunchWrapperToGame("1"), true);
  assert.deepEqual(app.launchOptionsWrites, [`FOO=1 ${launcher} %command%`]);
});

test("live discovery distinguishes cold, empty, local and remote libraries", () => {
  const app = setup();
  app.appStore.m_bIsInitialized = false;
  assert.throws(() => app.library.installedGames(), /unavailable/);
  app.appStore.m_bIsInitialized = true;
  assert.equal(app.library.installedGames().length, 0);
  for (const id of [1, 2, 4, 8]) app.game(id, "", 0, id);
  app.game(5);
  app.uninstalled.add(5);
  app.game(6);
  app.remoteApps.add(6);
  app.game(2820917876, "", 0, shortcutType);
  app.game(12, "", 0, shortcutType);
  app.remoteApps.add(12);
  assert.deepEqual(Array.from(app.library.installedGames(), (game: any) => game.appid), ["1", "2", "8", "2820917876"]);
});

test("the watcher retries incomplete reads and reconciles removals and re-additions", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const app = setup();
  app.api.configureCompatPolicy(stable, false, ["99"], [stable]);
  app.appStore.m_bIsInitialized = false;
  let startups = 0;
  const stop = app.api.registerLibraryWatcher(async () => { startups++; }, () => {});
  const tick = async (ms = 2000) => { t.mock.timers.tick(ms); await settle(); };
  app.game(10, "", 0, shortcutType);
  app.game(11, "", 0, shortcutType);
  app.remoteApps.add(11);
  app.game(12);
  app.uninstalled.add(12);
  await tick();
  assert.equal(startups, 0);
  app.appStore.m_bIsInitialized = true;
  await tick();
  assert.deepEqual(app.launchWrites, [10]);
  assert.ok(app.api.handledGameAppids().includes("99"));
  app.remoteApps.add(10);
  app.remoteApps.delete(11);
  app.details.get(11).strLaunchOptions = undefined;
  await tick();
  await tick(1500);
  app.details.get(11).strLaunchOptions = "-foo";
  await tick(500);
  assert.deepEqual(app.launchWrites, [10, 11]);
  app.remoteApps.delete(10);
  app.game(10, "", 0, shortcutType);
  app.uninstalled.delete(12);
  await tick();
  assert.deepEqual(app.launchWrites, [10, 11, 10, 12]);
  assert.equal(startups, 1);
  stop();
  app.game(13);
  await tick();
  assert.equal(app.launchWrites.length, 4);
});

test("a queued discovery cannot write after dismount", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const app = setup();
  app.game(10, "", 0, shortcutType);
  const gate = Promise.withResolvers<void>();
  const blocked = settingsQueue.runGameSettingsMutation(() => gate.promise);
  const stop = app.api.registerLibraryWatcher(async () => {}, () => {});
  await settle();
  stop();
  gate.resolve();
  await blocked;
  await settle();
  assert.deepEqual(app.launchWrites, []);
});

test("only a stable, readable library can complete startup", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const app = setup();
  const snapshots: string[][] = [];
  app.game(1);
  app.game(2);
  app.uninstalled.add(2);
  const stop = app.api.registerLibraryWatcher(async games => {
    snapshots.push(Array.from(games, game => game.appid));
  }, () => {});
  await settle();
  app.uninstalled.delete(2);
  t.mock.timers.tick(2000);
  await settle();
  assert.equal(snapshots.length, 0);
  t.mock.timers.tick(2000);
  await settle();
  assert.deepEqual(snapshots, [["1", "2"]]);
  stop();
});

test("a failed settings read still allows wrapping without writing compatibility settings", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const app = setup();
  app.game(1);
  app.game(2, "", 0, shortcutType);
  const stop = app.api.registerLibraryWatcher();
  await settle();
  assert.deepEqual(app.launchWrites, [1, 2]);
  assert.deepEqual(app.writes, []);
  stop();
});

test("an unreadable overview delays migration without blocking other shortcuts", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  app.game(1, "", 0, shortcutType);
  app.game(2);
  const allApps = app.appStore.allApps;
  const broken = { appid: 2, app_type: 1, GetPerClientData() { throw new Error("loading"); } };
  Object.defineProperty(app.appStore, "allApps", { configurable: true, value: [allApps[0], broken] });
  assert.throws(() => app.library.installedGames(), /loading/);
  let starts = 0;
  const stop = app.api.registerLibraryWatcher(async () => { starts++; }, () => {});
  await settle();
  t.mock.timers.tick(2000);
  await settle();
  assert.deepEqual(app.launchWrites, [1]);
  assert.equal(starts, 0);
  Object.defineProperty(app.appStore, "allApps", { value: allApps });
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(2000);
    await settle();
  }
  assert.equal(starts, 1);
  assert.deepEqual(app.launchWrites, [1, 2]);
  stop();
});

test("reset replaces Steam options and keeps all shortcut arguments, with rollback", async () => {
  const app = setup();
  app.game(1);
  app.game(2, "", 0, shortcutType);
  const original = 'LANG=fr %command% --rom "with spaces.iso"';
  for (const id of [1, 2]) {
    app.details.get(id).strLaunchOptions = original;
    app.cachedDetails.set(id, { strLaunchOptions: "" });
    const undo = await app.api.resetLaunchOptionsForGame(String(id), "reset");
    assert.equal(app.details.get(id).strLaunchOptions, id === 1
      ? `${launcher} %command%` : `LANG=fr ${launcher} %command% --rom "with spaces.iso"`);
    await undo();
    assert.equal(app.details.get(id).strLaunchOptions, original);
  }
  app.details.get(2).strLaunchOptions = `%command% "${launcher}"`;
  await app.api.resetLaunchOptionsForGame("2", "reset");
  assert.equal(app.details.get(2).strLaunchOptions, `${launcher} %command% "${launcher}"`);
  app.details.get(2).strLaunchOptions = '--rom "/games/One Two.iso"';
  await app.api.resetLaunchOptionsForGame("2", "reset");
  assert.equal(app.details.get(2).strLaunchOptions, `${launcher} %command% --rom "/games/One Two.iso"`);
  const count = app.launchWrites.length;
  await app.api.resetLaunchOptionsForGame("2", "reset");
  await app.api.resetLaunchOptionsForGame("2", "delete");
  assert.equal(app.launchWrites.length, count);
});

test("library polling leaves manual edits alone after discovery until reload", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  app.game(1);
  app.game(2, "", 0, shortcutType);
  const stop = app.api.registerLibraryWatcher();
  await settle();
  for (const id of [1, 2]) app.details.get(id).strLaunchOptions = "--manual";
  t.mock.timers.tick(2000);
  await settle();
  stop();
  assert.deepEqual(app.launchWrites, [1, 2]);
  const reload = app.api.registerLibraryWatcher();
  await settle();
  reload();
  for (const id of [1, 2]) assert.equal(app.details.get(id).strLaunchOptions, `${launcher} %command% --manual`);
});

test("retrying a failed Proton write does not reinstall a manually removed wrapper", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  app.api.configureCompatPolicy(stable, true, [], [stable]);
  app.game(1, experimental, 0);
  app.failedWrites.add(1);
  const stop = app.api.registerLibraryWatcher(async () => {});
  await settle();
  assert.deepEqual(app.writes, [[1, stable]]);
  app.details.get(1).strLaunchOptions = "--manual";
  app.failedWrites.clear();
  t.mock.timers.tick(2000);
  await settle();
  stop();
  assert.deepEqual(app.writes, [[1, stable], [1, stable]]);
  assert.equal(app.details.get(1).strLaunchOptions, "--manual");
});

test("declared plugin wrappers are taken out of the launch options", () => {
  const { api } = setup();
  const lsfg = ["/home/armada/.lsfg", "/var/home/armada/.lsfg", "~/.lsfg"];
  const opti = "/var/home/armada/.local/share/optiscaler/optiscaler-launch.sh";
  assert.equal(api.wrapLaunchOptions(`${launcher} ~/.lsfg %command%`), null);
  api.setPluginLaunchWrappers([lsfg, [opti]].map((wrappers) => ({ wrappers })));
  for (const [options, expected] of [
    [`${launcher} ~/.lsfg %command%`, `${launcher} %command%`],
    [`~/.lsfg ${launcher} %command%`, `${launcher} %command%`],
    [`${launcher} ~/.lsfg %command% --label=hello\\ `, `${launcher} %command% --label=hello\\ `],
    ["~/.lsfg %command%", `${launcher} %command%`],
    [`FOO=1 ${launcher} ${opti} "/home/armada/.lsfg" mangohud %command% -x`, `FOO=1 ${launcher} mangohud %command% -x`],
    [`ls ~/.lsfg; ~/.lsfg ${launcher} %command%`, `ls ~/.lsfg; ${launcher} %command%`],
    [`~/.lsfg ${launcher} env LABEL="a; ~/.lsfg b" %command%`, `${launcher} env LABEL="a; ~/.lsfg b" %command%`],
    [`FOO="a  b" ~/.lsfg ~/.lsfg %command%`, `FOO="a  b" ${launcher} %command%`],
  ]) {
    assert.equal(api.wrapLaunchOptions(options), expected, options);
    assert.equal(api.wrapLaunchOptions(expected), null, expected);
  }
  for (const options of [`${launcher} ~/.lsfg-other %command%`, `${launcher} %command% ~/.lsfg`, `LOG=~/.lsfg ${launcher} %command%`,
    `LABEL="keep ~/.lsfg here" ${launcher} %command%`, `ls ~/.lsfg; ${launcher} %command%`]) {
    assert.equal(api.wrapLaunchOptions(options), null, options);
  }
});

test("a wrapper declared after discovery is removed without a reload, and an unchanged list rescans nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = setup();
  app.game(1);
  app.game(2);
  app.details.get(1).strLaunchOptions = "~/lsfg %command%";
  const stop = app.api.registerLibraryWatcher();
  await settle();
  assert.equal(app.details.get(1).strLaunchOptions, `~/lsfg ${launcher} %command%`);
  app.details.get(2).strLaunchOptions = "--manual";
  const declared = [{ wrappers: ["~/.lsfg", "~/lsfg"] }];
  app.api.setPluginLaunchWrappers(declared);
  t.mock.timers.tick(2000);
  await settle();
  assert.equal(app.details.get(1).strLaunchOptions, `${launcher} %command%`);
  assert.equal(app.details.get(2).strLaunchOptions, `${launcher} %command% --manual`);
  const count = app.launchWrites.length;
  app.details.get(2).strLaunchOptions = "--manual";
  app.api.setPluginLaunchWrappers(declared);
  app.api.setPluginLaunchWrappers([]);
  t.mock.timers.tick(2000);
  await settle();
  stop();
  assert.equal(app.launchWrites.length, count);
});
