import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";
import { en } from "../src/locales/en.ts";

function setup(initial: any = null) {
  const toasts: any[] = [];
  let status = initial;
  let onChange = async () => {};
  let registered = true;
  const api = loadModule("lib/updateWatcher.ts", {
    "@decky/api": { toaster: { toast: (toast: any) => toasts.push(toast) } },
    "../backend": { getUpdateStatus: async () => status },
    "../i18n": { t: (key: keyof typeof en, values?: any) => en[key].replace("{size}", values?.size) },
  }, { window: { SteamClient: { Updates: { RegisterForUpdateStateChanges: (callback: () => Promise<void>) => {
    onChange = callback;
    return { unregister: () => { registered = false; } };
  } } } } });
  const unregister = api.registerUpdateWatcher();
  return {
    toasts, unregister, message: api.updateMessage,
    get registered() { return registered; },
    report: async (next: any = status) => { status = next; await onChange(); },
  };
}

const failure = (result: string, version: string, time: number, missing = 0) => ({ result, version, time, missing });

test("a blocked update is reported once per result and version", async () => {
  const app = setup();
  await app.report();
  assert.equal(app.toasts.length, 0);
  await app.report(failure("no_space", "one", 1, 5786177446));
  assert.deepEqual({ ...app.toasts[0] }, { title: "Update Blocked", body: "Free up 5.4 GB of storage to install the next Armada update." });
  await app.report(failure("no_space", "one", 2, 5786177446));
  assert.equal(app.toasts.length, 1);
  await app.report(failure("apply_failed", "one", 3));
  await app.report(failure("no_space", "two", 4, 1));
  await app.report(null);
  await app.report(failure("no_space", "one", 5, 1));
  assert.deepEqual(app.toasts.slice(1).map((toast) => toast.body), [
    "The Armada update could not be installed.",
    "Free up 0.1 GB of storage to install the next Armada update.",
  ]);
  app.unregister();
  await app.report(failure("no_space", "three", 6, 1));
  assert.equal(app.toasts.length, 3);
  assert.equal(app.registered, false);
});

test("a result from before this session waits for the next check", async () => {
  const app = setup(failure("apply_failed", "one", 1));
  await app.report();
  assert.equal(app.toasts.length, 0);
  await app.report(failure("apply_failed", "one", 2));
  assert.equal(app.toasts.length, 1);
});

test("a network failure is only explained in Settings", async () => {
  const app = setup();
  await app.report(failure("unreachable", "", 1));
  assert.equal(app.toasts.length, 0);
  assert.equal(app.message(failure("unreachable", "", 1)), "The Armada update server could not be reached.");
  for (const result of ["check_failed", "toString"]) {
    assert.equal(app.message(failure(result, "", 1)), "The Armada update check failed.");
  }
});
