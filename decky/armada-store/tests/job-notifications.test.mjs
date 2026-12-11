import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../src/armada-apps/useAppManager.tsx", import.meta.url), "utf8");
const file = ts.createSourceFile("useAppManager.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set(["observeJobs", "observeBackgroundJobs"]);
const functions = file.statements.filter((node) => ts.isFunctionDeclaration(node) && names.has(node.name?.text));
assert.equal(functions.length, 2);
const code = ts.transpileModule(functions.map((node) => node.getText(file)).join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2020 },
}).outputText;
const notifications = [];
const flags = [];
let prompts = 0;
let registered = false;
const context = vm.createContext({
  observedJobs: new Map(), missingSince: new Map(), panelOpen: true, restartPending: false,
  isActive: (job) => !!job && !["done", "error", "cancelled"].includes(job.phase),
  notify: (...args) => notifications.push(args),
  registeredCompatTools: async () => new Set(registered ? ["proton"] : []),
  promptSteamRestart: () => { prompts++; },
  flagComponent: (...args) => flags.push(args),
  t: (key) => key,
});
vm.runInContext(code, context);
const catalog = { apps: [{ id: "proton", name: "Proton", installType: "proton" }] };
const status = (phase) => ({ jobs: [{ appId: "proton", action: "install", phase }] });
const flush = () => new Promise((resolve) => setImmediate(resolve));

context.observeJobs(catalog, status("installing"));
context.panelOpen = false;
context.observeBackgroundJobs(catalog, status("done"));
await flush();
assert.deepEqual(notifications, [["Proton", "notifications.restartSteamToUse"]]);
assert.equal(prompts, 0);
assert.equal(context.restartPending, true);
context.restartPending = false;
context.panelOpen = true;
context.observeJobs(catalog, status("done"));
await flush();
assert.equal(notifications.length, 1);

context.observeJobs(catalog, status("installing"));
context.observeJobs(catalog, status("done"));
await flush();
assert.equal(prompts, 1);

registered = true;
context.observeJobs(catalog, status("installing"));
context.panelOpen = false;
context.observeBackgroundJobs(catalog, status("done"));
await flush();
assert.deepEqual(notifications.at(-1), ["Proton", "common.installed"]);
assert.equal(prompts, 1);
// A job started after a status was fetched survives that status.
context.observedJobs.clear();
context.observedJobs.set("proton", { appId: "proton", action: "install", phase: "queued" });
context.observeJobs(catalog, { jobs: [] });
assert.equal(context.observedJobs.get("proton")?.phase, "queued");
const before = notifications.length;
context.observeJobs(catalog, status("done"));
await flush();
assert.equal(notifications.length, before + 1);
context.observeJobs(catalog, { jobs: [] });
assert.equal(context.observedJobs.has("proton"), false);

// A finished Proton job flags the tool for Armada Control: removed on uninstall, back on install.
assert.deepEqual(flags.at(-1), ["proton", "proton", false]);
const uninstall = (phase) => ({ jobs: [{ appId: "proton", action: "uninstall", phase }] });
context.observeJobs(catalog, uninstall("removing"));
context.observeJobs(catalog, uninstall("done"));
assert.deepEqual(flags.at(-1), ["proton", "proton", true]);
assert.deepEqual(notifications.at(-1), ["Proton", "common.uninstalled"]);
const flagged = flags.length;

// An app the catalog does not list yet is reported once a fresher one has it.
const android = (phase) => ({ jobs: [{ appId: "android:app", action: "install", phase }] });
const later = () => Date.now() + 1000;
context.observeJobs(catalog, android("installing"), 0);
assert.equal(context.observeJobs(catalog, android("done"), 0).missing, true);
assert.equal(context.observeJobs(catalog, android("done"), 0).missing, true);
const fresher = { apps: [...catalog.apps, { id: "android:app", name: "Android App", installType: "android" }] };
const result = context.observeJobs(fresher, android("done"), later());
assert.equal(result.missing, false);
assert.equal(result.finished, true);
assert.deepEqual(notifications.at(-1), ["Android App", "common.installed"]);
assert.equal(context.missingSince.size, 0);
assert.equal(flags.length, flagged);

// A catalog fetched after the job ended that still lacks the app ends the wait.
const count = notifications.length;
context.observeJobs(catalog, android("installing"), 0);
assert.equal(context.observeJobs(catalog, android("error"), 0).missing, true);
assert.equal(context.observeJobs(catalog, android("error"), later()).missing, false);
assert.equal(context.observedJobs.get("android:app")?.phase, "error");
assert.equal(notifications.length, count);

context.panelOpen = false;
context.observeJobs(catalog, android("installing"), 0);
assert.equal(context.observeBackgroundJobs(catalog, android("done"), 0), true);
context.panelOpen = true;
assert.equal(context.observeBackgroundJobs(catalog, android("done"), 0), false);
console.log("job notification tests passed: closed panel, open panel, registered tool, deduplication, late jobs, late or missing catalog entries and removed tool flags");
