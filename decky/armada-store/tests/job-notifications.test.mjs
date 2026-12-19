import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../src/armada-apps/useAppManager.tsx", import.meta.url), "utf8");
const file = ts.createSourceFile("useAppManager.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set(["reportEnded", "reportJobs", "showPendingRestart"]);
const code = ts.transpileModule(file.statements
  .filter((node) => ts.isFunctionDeclaration(node) && names.has(node.name?.text))
  .map((node) => node.getText(file)).join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;

function harness() {
  const steam = { registered: new Set(), fails: false, gate: null };
  const out = { toasts: [], flags: new Map(), prompts: 0 };
  const context = vm.createContext({
    reportedThrough: null, panelOpen: true, restartPending: new Set(), restartCheck: false,
    notify: (...args) => out.toasts.push(args),
    flagComponent: (kind, id, removed) => out.flags.set(id, removed),
    promptSteamRestart: () => { out.prompts++; },
    registeredCompatTools: async () => {
      if (steam.gate) await steam.gate;
      if (steam.fails) throw new Error("discovery unavailable");
      return new Set(steam.registered);
    },
    t: (key) => key,
  });
  vm.runInContext(code, context);
  return { context, steam, out };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
let nextId = 1;
const ended = (appId, installType, action, phase = "done") =>
  ({ id: nextId++, appId, name: appId.toUpperCase(), installType, action, phase, percent: null, error: "" });

// Statuses from the panel and the watcher, late, repeated or skipped, report each ended
// job once, and the flags follow each tool's last finished job.
{
  const { context, out } = harness();
  let seed = 7;
  const random = (n) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
  const apps = [["p", "compattool"], ["t", "turnip"], ["f", "flatpak"]];
  const log = [ended("p", "compattool", "uninstall")];
  const expected = { toasts: 0, flags: new Map([["p", true]]) };
  context.reportJobs({ ended: [...log] });
  const sent = [];
  for (let step = 0; step < 400; step++) {
    if (random(2)) {
      const [appId, kind] = apps[random(3)];
      const job = ended(appId, kind, random(2) ? "install" : "uninstall", ["done", "done", "error", "cancelled"][random(4)]);
      log.push(job);
      if (log.length > 50) log.shift();
      if (job.phase !== "cancelled") expected.toasts++;
      if (job.phase === "done" && kind !== "flatpak") expected.flags.set(appId, job.action === "uninstall");
    }
    sent.push({ ended: [...log] });
    // Mostly the newest status, sometimes an older one arriving late.
    context.reportJobs(random(4) ? sent.at(-1) : sent[random(sent.length)]);
  }
  context.reportJobs({ ended: [...log] });
  await flush();
  assert.equal(out.toasts.length, expected.toasts);
  assert.deepEqual(out.flags, expected.flags);
}

// Jobs that ended before the first status are not reported again.
{
  const { context, out } = harness();
  context.reportJobs({ ended: [ended("f", "flatpak", "install")] });
  context.reportJobs({ ended: [] });
  assert.deepEqual(out.toasts, []);
  assert.equal(context.reportJobs({ ended: [ended("f", "flatpak", "install")] }), true);
  assert.deepEqual(out.toasts, [["F", "common.installed"]]);
}

// A Proton install Steam has not registered asks for a restart once the panel is shown,
// unless it was removed meanwhile; one Steam knows needs nothing.
{
  const { context, steam, out } = harness();
  const installed = (value) => ({ installed: { p: { installed: value } } });
  context.reportJobs({ ended: [] });
  context.panelOpen = false;
  context.reportJobs({ ended: [ended("p", "compattool", "install")] });
  await flush();
  assert.deepEqual(out.toasts.at(-1), ["P", "notifications.restartSteamToUse"]);
  context.showPendingRestart(installed(true));
  await flush();
  assert.equal(out.prompts, 0, "a closed panel waits");
  context.panelOpen = true;
  steam.fails = true;
  context.showPendingRestart(installed(true));
  await flush();
  assert.equal(out.prompts, 0, "an unreadable tool list waits for a later status");
  steam.fails = false;
  context.showPendingRestart(installed(true));
  await flush();
  assert.equal(out.prompts, 1);
  context.showPendingRestart(installed(true));
  await flush();
  assert.equal(out.prompts, 1, "asked once");
  // An install ending while Steam is asked waits for its own check.
  let open;
  steam.gate = new Promise((resolve) => { open = resolve; });
  context.restartPending.add("p");
  context.showPendingRestart(installed(true));
  context.reportJobs({ ended: [ended("q", "compattool", "install")] });
  steam.gate = null;
  open();
  await flush();
  assert.deepEqual([...context.restartPending], ["q"]);
  assert.equal(out.prompts, 2);
  context.restartPending.clear();

  context.reportJobs({ ended: [ended("p", "compattool", "install")] });
  context.reportJobs({ ended: [ended("p", "compattool", "uninstall")] });
  await flush();
  context.showPendingRestart(installed(false));
  await flush();
  assert.equal(out.prompts, 2, "a removed tool is not asked about");

  steam.registered.add("p");
  context.reportJobs({ ended: [ended("p", "compattool", "install")] });
  await flush();
  assert.deepEqual(out.toasts.at(-1), ["P", "common.installed"]);
  assert.equal(context.restartPending.size, 0);
}
console.log("job notification tests passed: each ended job once, removal flags, jobs before load, restart prompt");
