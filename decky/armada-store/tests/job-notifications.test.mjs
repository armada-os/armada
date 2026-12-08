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
let prompts = 0;
let registered = false;
const context = vm.createContext({
  observedJobs: new Map(), panelOpen: true,
  isActive: (job) => !!job && !["done", "error", "cancelled"].includes(job.phase),
  notify: (...args) => notifications.push(args),
  registeredCompatTools: async () => new Set(registered ? ["proton"] : []),
  promptSteamRestart: () => { prompts++; },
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
console.log("job notification tests passed: closed panel, open panel, registered tool and deduplication");
