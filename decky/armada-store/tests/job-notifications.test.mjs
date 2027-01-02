import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../src/armada-apps/useAppManager.tsx", import.meta.url), "utf8");
const file = ts.createSourceFile("useAppManager.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set(["report", "reportEnded", "reportJobs", "showPendingRestart"]);
const code = ts.transpileModule(file.statements
  .filter((node) => ts.isFunctionDeclaration(node) && names.has(node.name?.text))
  .map((node) => node.getText(file)).join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;

function harness() {
  const steam = { registered: new Set(), fails: false, gate: null };
  const out = { toasts: [], flags: new Map(), prompts: 0 };
  const context = vm.createContext({
    reportedThrough: null, openPanels: 1, taskNames: {}, INSTALL_ACTIONS: ["install", "uninstall", "replace"], restartPending: new Set(), restartCheck: false, toasts: Promise.resolve(),
    notify: (...args) => out.toasts.push(args),
    flagComponent: (kind, id, removed) => out.flags.set(id, removed),
    promptSteamRestart: () => { out.prompts++; },
    registeredCompatTools: async () => {
      if (steam.gate) await steam.gate;
      if (steam.fails) throw new Error("discovery unavailable");
      return new Set(steam.registered);
    },
    catalogText: (name, locale) => typeof name === "string" ? name : name[locale] || name.en,
    getCurrentLocale: () => "pt-BR",
    t: (key) => key,
  });
  vm.runInContext(code, context);
  return { context, steam, out };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
let nextCompletionId = 1;
const ended = (appId, installType, action, phase = "done", id = nextCompletionId) =>
  ({ id, completionId: nextCompletionId++, appId, name: appId.toUpperCase(), installType, action, phase, percent: null, error: "" });

// An ended job is reported once however often it comes back, and the removal flags follow it.
{
  const { context, out } = harness();
  context.reportJobs({ ended: [] });
  const log = [ended("p", "compattool", "uninstall"), ended("t", "turnip", "install"), ended("f", "flatpak", "install", "error")];
  context.reportJobs({ ended: log.slice(0, 2) });
  context.reportJobs({ ended: log });
  context.reportJobs({ ended: log.slice(0, 1) });
  await flush();
  assert.equal(out.toasts.length, 3);
  assert.deepEqual(out.flags, new Map([["p", true], ["t", false]]));
}

{
  const { context, out } = harness();
  const cancelled = ended("f", "flatpak", "install", "cancelled", 2);
  const uninstalled = ended("p", "compattool", "uninstall", "done", 1);
  context.reportJobs({ ended: [] });
  context.reportJobs({ ended: [cancelled] });
  context.reportJobs({ ended: [cancelled, uninstalled] });
  context.reportJobs({ ended: [cancelled, uninstalled] });
  await flush();
  assert.deepEqual(out.toasts, [["P", "common.uninstalled"]]);
  assert.equal(out.flags.get("p"), true);
}

// Jobs that ended before the first status are not reported again.
{
  const { context, out } = harness();
  context.reportJobs({ ended: [ended("f", "flatpak", "install")] });
  context.reportJobs({ ended: [] });
  assert.deepEqual(out.toasts, []);
  context.reportJobs({ ended: [{ ...ended("f", "flatpak", "install"), name: { en: "F", "pt-BR": "Aplicativo" } }] });
  await flush();
  assert.deepEqual(out.toasts, [["Aplicativo", "common.installed"]]);
}

// A Proton install Steam has not registered asks for a restart once the panel is shown,
// unless it was removed meanwhile; one Steam knows needs nothing.
{
  const { context, steam, out } = harness();
  const ask = async () => { context.showPendingRestart(); await flush(); };
  context.reportJobs({ ended: [] });
  context.openPanels = 0;
  context.reportJobs({ ended: [ended("p", "compattool", "install")] });
  await flush();
  assert.deepEqual(out.toasts.at(-1), ["P", "notifications.restartSteamToUse"]);
  await ask();
  assert.equal(out.prompts, 0, "a closed panel waits");
  context.openPanels = 1;
  steam.fails = true;
  await ask();
  assert.equal(out.prompts, 0, "an unreadable tool list waits for a later status");
  steam.fails = false;
  await ask();
  await ask();
  assert.equal(out.prompts, 1, "asked once");

  context.reportJobs({ ended: [ended("p", "compattool", "install")] });
  let reply;
  steam.gate = new Promise((resolve) => { reply = resolve; });
  context.showPendingRestart();
  context.reportJobs({ ended: [ended("p", "compattool", "uninstall")] });
  reply();
  steam.gate = null;
  await flush();
  assert.equal(out.prompts, 1, "a tool removed while Steam replies is not asked about");

  steam.registered.add("p");
  context.reportJobs({ ended: [ended("p", "compattool", "install")] });
  await flush();
  assert.deepEqual(out.toasts.at(-1), ["P", "common.installed"]);
  assert.equal(context.restartPending.size, 0);
}
// An install with a task left says nothing; the task reports under its own name.
{
  const { context, out } = harness();
  context.taskNames = { taskLabel: () => "Cores", taskDone: () => "Downloaded" };
  context.reportJobs({ ended: [] });
  context.reportJobs({ ended: [{ ...ended("r", "flatpak", "install"), followUp: true }] });
  context.reportJobs({ ended: [ended("r", "flatpak", "download")] });
  await flush();
  assert.deepEqual(out.toasts, [["Cores", "Downloaded"]]);
}
console.log("job notification tests passed: each ended job once, removal flags, jobs before load, restart prompt, follow-up tasks");
