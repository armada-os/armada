import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";

function setup() {
  class Menu {
    props = { overview: { appid: 620 } };
    BuildManageSubmenu() {
      return { props: { children: ["Properties"] as any[] } };
    }
  }
  const wrapper = new Function("Menu", "return function W(){return {type:Menu,props:{navigator:1}}}")(Menu);
  const classes = new Function("return function c(){return x().LibraryContextMenu}")();

  function register({ exported = [], DFL = {} }: { exported?: any[]; DFL?: any }): () => void {
    const ui = {
      MenuItem: "MenuItem",
      findModuleChild: (filter: (module: any) => any) => exported.map(filter).find(Boolean),
      fakeRenderComponent: (component: () => any) => component(),
      afterPatch: (target: any, name: string, handler: (this: any, args: any[], ret: any) => any) => {
        const original = target[name];
        target[name] = function (...args: any[]) {
          return handler.call(this, args, original.apply(this, args));
        };
        return { unpatch: () => { target[name] = original; } };
      },
    };
    return loadModule<any>("lib/gameSettingsShortcut.tsx", {
      "@decky/ui": ui,
      "../i18n": { t: (key: string) => key },
      "./games": { libraryGame: (appid: string) => ({ appid }), libraryPath: () => undefined },
    }, { window: { DFL } }).registerGameSettingsShortcut();
  }

  const manageItems = () => new Menu().BuildManageSubmenu().props.children.map((item) => item.key ?? item);
  return { Menu, wrapper, classes, register, manageItems };
}

const findVarIn = (scope: any[]) => ({ findVar: (filter: (value: any) => boolean) => scope.find(filter) });

test("finds the library menu through Steam's exports on Decky 3", () => {
  const { wrapper, classes, register, manageItems } = setup();
  const unregister = register({ exported: [{ other: () => {} }, { classes, wrapper }] });
  assert.deepEqual(manageItems(), ["armada-game-settings", "Properties"]);
  unregister();
  assert.deepEqual(manageItems(), ["Properties"]);
});

test("finds the library menu in module scopes on Decky 4", () => {
  const { Menu, register, manageItems } = setup();
  const unregister = register({ DFL: findVarIn(["text", () => {}, Menu]) });
  assert.deepEqual(manageItems(), ["armada-game-settings", "Properties"]);
  unregister();
  assert.deepEqual(manageItems(), ["Properties"]);
});

test("leaves Steam's menu alone when the library menu is missing", () => {
  const { register, manageItems } = setup();
  for (const DFL of [{}, findVarIn([() => {}])]) {
    const unregister = register({ DFL });
    assert.deepEqual(manageItems(), ["Properties"]);
    unregister();
  }
});
