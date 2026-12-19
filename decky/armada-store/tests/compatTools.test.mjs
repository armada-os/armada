import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

// Two copies of compatTools.ts stand in for two plugins sharing Steam's transport.
const dir = await mkdtemp(join(tmpdir(), "armada-compat-"));
const transpile = async (name) => ts.transpileModule(
  await readFile(new URL(`../src/armada-apps/lib/${name}.ts`, import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } },
).outputText;
await writeFile(join(dir, "updates.mjs"), await transpile("updates"));
await writeFile(join(dir, "ui.mjs"), "export const findModuleExport = () => undefined;");
await writeFile(join(dir, "backend.mjs"), "export const getCatalog = () => globalThis.stub.catalog(); export const getStatus = () => globalThis.stub.status();");
await writeFile(join(dir, "i18n.mjs"), 'export const getCurrentLocale = () => "en";');
const source = (await transpile("compatTools"))
  .replace('from "@decky/ui"', 'from "./ui.mjs"')
  .replace('from "../backend"', 'from "./backend.mjs"')
  .replace('from "../i18n"', 'from "./i18n.mjs"')
  .replace('from "./updates"', 'from "./updates.mjs"');
await writeFile(join(dir, "first.mjs"), source);
await writeFile(join(dir, "second.mjs"), source);

let invalidations = 0;
let transport;
const loader = (id) => id === "transport"
  ? { factory: () => ({ GetDefaultTransport: () => transport }) }
  : { manager: { OnStateChanged: () => { invalidations++; } } };
loader.m = {
  transport: () => "Multiple attempts to set a default WebUI transport",
  manager: () => "CCompatManager_StateChanged_Notification invalidateQueries",
};
globalThis.window = { webpackChunksteamui: { push: ([, , callback]) => callback(loader) } };

const first = await import(pathToFileURL(join(dir, "first.mjs")).href);
const second = await import(pathToFileURL(join(dir, "second.mjs")).href);
await rm(dir, { recursive: true, force: true });

// Steam's transport can come up after the plugin: the labels wait for it.
assert.equal(first.setCompatToolLabels({ a: "A 1" }), false);
let gate = Promise.resolve();
const steamSend = async () => {
  await gate;
  const body = { tools: [{ name: "a" }, { name: "b" }] };
  return { Body: () => body };
};
transport = { SendMsg: steamSend };
assert.equal(first.setCompatToolLabels({ a: "A 1" }), true);
assert.equal(second.setCompatToolLabels({ b: "B 2" }), true);
const labels = async () => (await transport.SendMsg("CompatManager.GetCompatTools#1")).Body().tools.map((tool) => tool.display_name);
assert.deepEqual(await labels(), ["A 1", "B 2"]);
// Only Proton tools the Store installed get its name; one installed by hand under a catalog id keeps Steam's.
const sync = (owned) => second.syncCompatToolLabels(
  { apps: [{ id: "b", name: "B", installType: "compattool" }] }, { jobs: [], installed: { b: { installed: true, owned } } });
sync(false);
assert.deepEqual(await labels(), ["A 1", undefined]);
sync(true);
assert.deepEqual(await labels(), ["A 1", "B"]);
second.setCompatToolLabels({ b: "B 2" });

// Unloading takes back only that plugin's labels; the last one restores Steam's SendMsg.
first.stopWatchingCompatTools();
assert.deepEqual(await labels(), [undefined, "B 2"]);
assert.equal(first.setCompatToolLabels({ a: "A 3" }), true);
assert.deepEqual(await labels(), [undefined, "B 2"]);
// A request still in the wrapper when the last plugin unloads gets no withdrawn labels.
let release;
gate = new Promise((resolve) => { release = resolve; });
const pending = labels();
second.stopWatchingCompatTools();
release();
assert.deepEqual(await pending, [undefined, undefined]);
assert.equal(transport.SendMsg, steamSend);
assert.ok(invalidations >= 4);
console.log("compatTools tests passed: shared labels, late transport, unload and owned tools only");
