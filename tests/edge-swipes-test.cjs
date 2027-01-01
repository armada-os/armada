const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const system = (file) => fs.readFileSync(path.join(__dirname, "../system_files/usr", file), "utf8");
const nextState = system("lib/armada/armada_steam_ui.py").match(/NEXT_STATE = """([\s\S]*?)"""/)[1];
const sideMenu = system("libexec/armada/edge-swipes").match(/SIDE_MENU = """([\s\S]*?)"""/)[1];

function steam() {
  const listeners = new Set();
  const menus = {
    open: 0,
    listeners,
    GetOpenSideMenu() { return this.open; },
    set(open) { this.open = open; for (const listener of [...listeners]) listener(); },
    [Symbol("mobx administration")]: {
      observe_(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    },
  };
  const app = { ready: true, GetServicesInitialized() { return this.ready; } };
  const context = vm.createContext({
    SteamUIStore: { WindowStore: { GamepadUIMainWindowInstance: { MenuStore: menus } } },
    App: app,
  });
  context.window = context;
  return { context, menus, app, next: (state) => vm.runInContext(`${nextState}(${sideMenu}, ${JSON.stringify(state)})`, context) };
}

test("either side menu counts as open", async () => {
  const { menus, next } = steam();
  assert.equal(await next(null), "closed");
  for (const menu of [1, 2]) {
    let state = next("closed");
    menus.set(menu);
    assert.equal(await state, "open");
    state = next("open");
    menus.set(0);
    assert.equal(await state, "closed");
  }
  assert.equal(menus.listeners.size, 0);
});

test("going from one menu to the other stays open", async () => {
  const { menus, next } = steam();
  menus.set(1);
  const state = next("open");
  menus.set(2);
  await new Promise(setImmediate);
  assert.equal(menus.listeners.size, 1);
  menus.set(0);
  assert.equal(await state, "closed");
});

test("anything missing fails the read once Steam is ready", async () => {
  for (const change of [
    (page) => { delete page.context.SteamUIStore; },
    (page) => { delete page.context.SteamUIStore.WindowStore.GamepadUIMainWindowInstance; },
    (page) => { delete page.menus.GetOpenSideMenu; },
    (page) => { page.menus.open = undefined; },
    (page) => { delete page.menus[Object.getOwnPropertySymbols(page.menus)[0]]; },
  ]) {
    const page = steam();
    change(page);
    page.app.ready = false;
    assert.equal(await page.next(null), "not ready");
    page.app.ready = true;
    await assert.rejects(page.next(null));
    assert.equal(page.menus.listeners.size, 0);
  }
});
