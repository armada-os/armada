const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const system = (file) => fs.readFileSync(path.join(__dirname, "../system_files/usr", file), "utf8");
const nextState = system("lib/armada/armada_steam_ui.py").match(/NEXT_STATE = """([\s\S]*?)"""/)[1];
const lock = system("libexec/armada/bottom-screen-lock").match(/LOCK = """([\s\S]*?)"""/)[1];
const LOCK_ON = { bLockOnWake: true };

function steam(settings) {
  const store = (methods) => {
    const listeners = new Set();
    return Object.assign(methods, {
      listeners,
      set(values) { Object.assign(this, values); for (const listener of [...listeners]) listener(); },
      [Symbol("mobx administration")]: {
        observe_(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      },
    });
  };
  const security = store({ settings, active: false, GetSettings() { return this.settings; }, IsLockScreenActive() { return this.active; } });
  const suspend = store({ suspending: false });
  const app = store({ ready: false, GetServicesInitialized() { return this.ready; } });
  const context = vm.createContext({ securitystore: security, SuspendResumeStore: suspend, App: app });
  context.window = context;
  return { context, security, suspend, app, next: (state) => vm.runInContext(`${nextState}(${lock}, ${JSON.stringify(state)})`, context) };
}

test("the setting alone decides whether the lock is in use", async () => {
  const { security, next } = steam({ bLockOnWake: false });
  assert.equal(await next(null), "lock off");
  let state = next("lock off");
  security.set({ settings: LOCK_ON });
  assert.equal(await state, "unlocked");
  state = next("unlocked");
  security.set({ settings: { bLockOnWake: false } });
  assert.equal(await state, "lock off");
  assert.equal(security.listeners.size, 0);
});

test("the start lock is waited for", async () => {
  const { security, next } = steam(LOCK_ON);
  assert.equal(await next(null), "starting");
  let state = next("starting");
  security.set({ active: true });
  assert.equal(await state, "locked");
  state = next("locked");
  security.set({ active: false });
  assert.equal(await state, "unlocked");
});

test("anything missing fails the read once Steam is ready", async () => {
  for (const change of [
    (page) => { delete page.context.securitystore; },
    (page) => { delete page.security.GetSettings; },
    (page) => { delete page.security.IsLockScreenActive; },
    (page) => { delete page.security[Object.getOwnPropertySymbols(page.security)[0]]; },
    (page) => { page.security.settings = undefined; },
    (page) => { page.security.settings = { renamed: true }; },
    (page) => { delete page.context.SuspendResumeStore; },
    (page) => { delete page.suspend.suspending; },
    (page) => { delete page.context.App; },
  ]) {
    const page = steam(LOCK_ON);
    change(page);
    if (page.context.App) assert.equal(await page.next(null), "not ready");
    page.app.ready = true;
    await assert.rejects(page.next(null));
    assert.equal(page.security.listeners.size, 0);
  }
});

test("with the lock on and no start lock the end of Steam's start unlocks", async () => {
  const { app, next } = steam(LOCK_ON);
  const state = next("starting");
  app.set({ ready: true });
  assert.equal(await state, "unlocked");
});

test("the screen stays locked from the sleep request until the PIN after waking", async () => {
  const { security, suspend, next } = steam(LOCK_ON);
  let state = next("unlocked");
  suspend.set({ suspending: true });
  assert.equal(await state, "locked");
  state = next("locked");
  suspend.set({ suspending: false });
  security.set({ active: true });
  await new Promise(setImmediate);
  security.set({ active: false });
  assert.equal(await state, "unlocked");
});

test("a sleep that needs no PIN afterwards does not lock", async () => {
  const { security, suspend, next } = steam({ bLockOnWake: false });
  const state = next("lock off");
  suspend.set({ suspending: true });
  await new Promise(setImmediate);
  assert.equal(security.listeners.size, 1);
  security.set({ active: true });
  assert.equal(await state, "prompt");
});

test("a store that can't be watched leaves no listener behind", async () => {
  const { context, security, app, next } = steam(LOCK_ON);
  app.set({ ready: true });
  context.SuspendResumeStore = { suspending: false };
  await assert.rejects(next(null));
  assert.equal(security.listeners.size, 0);
});
