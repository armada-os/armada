import assert from "node:assert/strict";
import test from "node:test";
import * as protonPolicy from "../src/lib/protonPolicy.ts";
import * as settingsQueue from "../src/lib/gameSettingsQueue.ts";
import { createSteamFixture as setup, experimental, stable } from "./helpers/steam.ts";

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
  assert.equal(protonPolicy.appliedDefaultTransition(api.FOLLOW_STEAM_COMPAT, true, { protonDefault: stable }, api.FOLLOW_STEAM_COMPAT), null);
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

test("resetting a shortcut to the default keeps its compatibility tool", async () => {
  const { api, game, writes } = setup();
  game(1, "lepton_armada", 250, 1073741824);
  api.configureCompatPolicy(stable, true, [], [stable]);
  assert.equal(await api.resetCompatToolToDefault("1"), "");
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

test("consecutive default changes read live Steam state rather than its stale details snapshot", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const app = setup([stable, experimental, "another-proton"]);
  app.game(1, stable, 250);
  app.staleCache.set(1, { strCompatToolName: stable, nCompatToolPriority: 250, strLaunchOptions: "" });
  app.api.configureCompatPolicy(stable, true, ["1"], [stable]);
  await app.api.migrateWindowsCompatTool(["1"], stable, experimental);
  // Default changes are minutes apart, well past the write grace period.
  t.mock.timers.tick(60000);
  await app.api.migrateWindowsCompatTool(["1"], experimental, "another-proton");
  assert.deepEqual(app.writes, [[1, experimental], [1, "another-proton"]]);
});

test("a default change also moves pinned games that are not installed", async () => {
  const app = setup();
  app.game(1, stable, 250);
  app.game(7, stable, 250);
  app.game(8, "external-proton", 250);
  app.api.setCompatPinsLoader(async () => ({ "7": stable, "8": "external-proton" }));
  app.api.configureCompatPolicy(stable, true, ["1"], [stable]);
  await app.api.migrateWindowsCompatTool(["1"], stable, experimental);
  assert.deepEqual(app.writes.sort(), [[1, experimental], [7, experimental]]);
  app.api.setCompatPinsLoader(null);
});

test("replacing a removed default moves its dangling pins and the fallback's pins", async () => {
  const app = setup();
  app.game(8, "", 0);
  app.game(9, stable, 250);
  app.game(10, "", 0);
  app.game(11, "", 0);
  app.api.setCompatPinsLoader(async () => ({ "8": "removed-proton", "9": stable, "11": "removed-proton" }));
  app.api.configureCompatPolicy("removed-proton", true, ["8", "9", "10", "11"], [stable]);
  await app.api.migrateWindowsCompatTool(["8", "9", "10", "11"], ["removed-proton", stable], experimental, ["8"]);
  assert.deepEqual(app.writes.sort(), [[11, experimental], [8, experimental], [9, experimental]]);
  app.api.setCompatPinsLoader(null);
});

test("installing a game pinned to a removed tool follows Steam's route once the pin is cleared", async () => {
  const app = setup();
  app.api.setCompatPinsLoader(async () => ({ "10": "removed-proton", "11": "steamlinuxruntime_sniper", "12": "removed-proton" }));
  app.api.configureCompatPolicy(stable, true, [], [stable]);
  app.api.initializeHandledGames([]);
  app.clearedTools.set(12, "steamlinuxruntime");
  await app.api.sweepInstalledGames([app.game(10, "", 0), app.game(11, "", 0), app.game(12, "", 0)]);
  assert.deepEqual(app.writes.sort(), [[10, ""], [10, stable], [12, ""]]);
  app.api.setCompatPinsLoader(null);
});

test("a default change restores handled games whose pin Steam lost, leaving Linux routes and user pins", async () => {
  const app = setup();
  const games = [app.game(11, stable, 85), app.game(12, "steamlinuxruntime", 85), app.game(13, "external-proton", 250), app.game(14, stable, 85)];
  app.api.configureCompatPolicy(stable, true, ["11", "12", "13"], [stable]);
  await app.api.migrateWindowsCompatTool(games.map((game) => game.appid), stable, experimental);
  assert.deepEqual(app.writes, [[11, experimental]]);
});

test("profiles get back the pin Steam lost even when the game was already handled", async () => {
  const app = setup();
  app.api.configureCompatPolicy(stable, false, ["13", "14", "15", "16"], [stable], {
    "13": { enabled: true, steamCompatTool: app.api.USE_DEFAULT_COMPAT },
    "14": { enabled: true, steamCompatTool: experimental },
    "15": { enabled: true, steamCompatTool: "removed-proton" },
    "16": { enabled: true, steamCompatTool: experimental },
  });
  app.api.initializeHandledGames([]);
  await app.api.sweepInstalledGames([app.game(13, experimental, 85), app.game(14, stable, 85), app.game(15, stable, 85), app.game(16, stable, 250)]);
  assert.deepEqual(app.writes.sort(), [[13, stable], [14, experimental]]);
});

test("startup restores a handled game's lost pin only while Armada applies its default", async () => {
  for (const [tool, autoApply, expected] of [
    [stable, true, [[11, stable], [14, ""], [14, stable]]],
    [stable, false, []],
    ["__steam_default__", true, []],
  ] as const) {
    const app = setup();
    app.api.setCompatPinsLoader(async () => ({ "14": "removed-proton" }));
    app.api.configureCompatPolicy(tool, autoApply, ["11", "12", "13", "14"], [stable]);
    app.api.initializeHandledGames(["11", "12", "13", "14"]);
    await app.api.sweepInstalledGames([
      app.game(11, experimental, 85), app.game(12, "steamlinuxruntime", 85), app.game(13, experimental, 250), app.game(14, "", 0),
    ]);
    assert.deepEqual(app.writes.sort(), expected);
    app.api.setCompatPinsLoader(null);
  }
});

test("resetting a game pinned to a removed tool follows Steam's route", async () => {
  const app = setup();
  app.game(1, "", 0);
  app.game(2, "", 0);
  app.clearedTools.set(2, "steamlinuxruntime");
  app.api.configureCompatPolicy(stable, true, [], [stable]);
  assert.equal(await app.api.resetCompatToolToDefault("1", ["1", "2"]), stable);
  assert.equal(await app.api.resetCompatToolToDefault("2", ["1", "2"]), "");
  assert.deepEqual(app.writes, [[1, ""], [1, stable], [2, ""]]);
});

test("moving from a removed default to Follow Steam clears its pins without a caller's list", async () => {
  const app = setup();
  app.game(1, "", 0);
  app.game(2, stable, 250);
  app.api.setCompatPinsLoader(async () => ({ "1": "removed-proton", "2": stable }));
  app.api.configureCompatPolicy("removed-proton", true, ["1", "2"], [stable]);
  await app.api.migrateWindowsCompatTool([], "removed-proton", app.api.FOLLOW_STEAM_COMPAT);
  assert.deepEqual(app.writes, [[1, ""]]);
  app.api.setCompatPinsLoader(null);
});

test("a route Steam reports late after clearing a pin is still a Windows route", async () => {
  const app = setup();
  app.game(1, "", 0);
  app.clearedTools.set(1, "");
  app.api.configureCompatPolicy(stable, true, [], [stable]);
  setTimeout(() => app.publish(1, stable, 85), 700);
  assert.equal(await app.api.resetCompatToolToDefault("1", []), stable);
  assert.deepEqual(app.writes, [[1, ""], [1, stable]]);
});

test("startup repairs pins to a missing tool, installed or not, except a profile's own tool", async () => {
  const app = setup();
  app.game(1, "", 0);
  app.game(2, "", 0);
  app.game(3, stable, 250);
  app.game(4, "", 0);
  app.clearedTools.set(2, "steamlinuxruntime");
  app.api.setCompatPinsLoader(async () => ({ "1": "droiddeck-proton", "2": "droiddeck-proton", "3": stable, "4": "droiddeck-proton" }));
  app.api.configureCompatPolicy(stable, true, [], [stable], { "4": { enabled: true, steamCompatTool: "droiddeck-proton" } });
  app.api.initializeHandledGames([]);
  assert.equal(await app.api.repairDanglingPins(), true);
  assert.deepEqual(app.writes.sort(), [[1, ""], [1, stable], [2, ""]]);
  app.api.setCompatPinsLoader(null);
});

test("startup leaves pins to a missing tool alone while Armada does not apply its default", async () => {
  const app = setup();
  app.game(1, "", 0);
  app.api.setCompatPinsLoader(async () => ({ "1": "droiddeck-proton" }));
  app.api.configureCompatPolicy(stable, false, [], [stable]);
  app.api.initializeHandledGames([]);
  assert.equal(await app.api.repairDanglingPins(), false);
  assert.deepEqual(app.writes, []);
  app.api.setCompatPinsLoader(null);
});

test("a tool Armada Store removed this session leaves the tool lists and moves its games", async () => {
  const cachy = "proton-cachyos";
  const app = setup([experimental, stable, cachy]);
  app.game(1, stable, 250);
  app.game(2, cachy, 250);
  app.game(3, "steamlinuxruntime", 85);
  app.api.setCompatPinsLoader(async () => ({ "1": stable, "2": cachy }));
  app.api.configureCompatPolicy(stable, true, ["1", "2", "3"], [stable]);
  app.api.initializeHandledGames(["1", "2", "3"]);
  app.removed.proton.add(stable);
  app.removed.proton.add(cachy);
  app.api.invalidateProtonTools();
  assert.deepEqual((await app.api.getProtonTools()).map((tool) => tool.id), [experimental]);
  assert.equal(JSON.stringify(await app.api.resolveCompatState("1")), JSON.stringify({ tool: "", priority: 0 }));
  await app.api.migrateWindowsCompatTool(["1", "2", "3"], stable, experimental);
  assert.deepEqual(app.writes, [[1, experimental]]);
  assert.equal(await app.api.repairDanglingPins(), true);
  assert.deepEqual(app.writes, [[1, experimental], [2, ""], [2, experimental]]);
  app.api.setCompatPinsLoader(null);
});
