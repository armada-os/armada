import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/armada-apps/lib/updates.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
});
const { heldByGame, listedUpdates, startableUpdates, runningUpdates } =
  await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

const ids = (apps) => apps.map((app) => app.id);
const app = (id, extra = {}) => ({ id, name: id.toUpperCase(), installType: "appimage", ...extra });
const apps = [app("z"), app("b"), app("proton", { installType: "compattool" }), app("conflict"),
  app("blocked", { canInstall: false }), app("done"), app("gone"), app("other")];
const updates = Object.fromEntries(["z", "b", "proton", "conflict", "blocked"].map((id) => [id, { latest: "2" }]));
const installed = { conflict: { installed: true, conflicts: [{ type: "flatpak" }] }, done: { installed: true } };
const status = { updates, installed, jobs: [], shortcuts: {}, pending: [] };
const job = (id, phase, action = "install") => [id, { appId: id, action, phase, percent: null, error: "" }];

assert.deepEqual(ids(listedUpdates(apps, status, new Map())), ["b", "blocked", "conflict", "proton", "z"]);
const kept = new Set(["done", "gone"]);
assert.deepEqual(ids(listedUpdates(apps, status, new Map(), kept)), ["b", "blocked", "conflict", "done", "proton", "z"]);
assert.ok(ids(listedUpdates(apps, status, new Map([job("gone", "installing")]), kept)).includes("gone"));
assert.deepEqual(listedUpdates(apps, { ...status, updates: undefined }, new Map()), []);

assert.deepEqual(ids(startableUpdates(apps, status, new Map(), false)), ["z", "b", "proton"]);
assert.deepEqual(ids(startableUpdates(apps, status, new Map(), true)), ["z", "b"]);
assert.deepEqual(ids(startableUpdates(apps, status, new Map([job("z", "queued"), job("b", "error")]), false)), ["b", "proton"]);

assert.deepEqual(ids(runningUpdates(apps, new Map([job("z", "queued"), job("b", "done"), job("done", "removing", "uninstall")]))), ["z"]);

// A running game holds Proton only, for updates and rollback alike.
assert.equal(heldByGame(app("proton", { installType: "compattool" }), true), true);
assert.equal(heldByGame(app("proton", { installType: "compattool" }), false), false);
assert.equal(heldByGame(app("z"), true), false);

console.log("updates tests passed: listed, startable and running apps, and apps a game holds");
