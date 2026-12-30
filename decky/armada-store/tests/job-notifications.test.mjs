import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../src/armada-apps/useAppManager.tsx", import.meta.url), "utf8");
const file = ts.createSourceFile("useAppManager.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set(["reportEnded", "reportJobs"]);
const code = ts.transpileModule(file.statements
  .filter((node) => ts.isFunctionDeclaration(node) && names.has(node.name?.text))
  .map((node) => node.getText(file)).join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;

function harness() {
  const out = { toasts: [], flags: new Map() };
  const context = vm.createContext({
    reportedThrough: null,
    notify: (...args) => out.toasts.push(args),
    flagComponent: (kind, id, removed) => out.flags.set(id, removed),
    catalogText: (name, locale) => typeof name === "string" ? name : name[locale] || name.en,
    getCurrentLocale: () => "pt-BR",
    t: (key) => key,
  });
  vm.runInContext(code, context);
  return { context, out };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
let nextId = 1;
const ended = (appId, installType, action, phase = "done") =>
  ({ id: nextId++, appId, name: appId.toUpperCase(), installType, action, phase, percent: null, error: "" });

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

// Jobs that ended before the first status are not reported again.
{
  const { context, out } = harness();
  context.reportJobs({ ended: [ended("f", "flatpak", "install")] });
  context.reportJobs({ ended: [] });
  assert.deepEqual(out.toasts, []);
  assert.equal(context.reportJobs({ ended: [{ ...ended("f", "flatpak", "install"), name: { en: "F", "pt-BR": "Aplicativo" } }] }), true);
  assert.deepEqual(out.toasts, [["Aplicativo", "common.installed"]]);
}

// A Proton install tells the user Steam must restart; other installs do not.
{
  const { context, out } = harness();
  context.reportJobs({ ended: [] });
  context.reportJobs({ ended: [ended("p", "compattool", "install"), ended("f", "flatpak", "install")] });
  assert.deepEqual(out.toasts, [["P", "notifications.restartSteamToUse"], ["F", "common.installed"]]);
}
console.log("job notification tests passed: each ended job once, removal flags, jobs before load, restart toast");
