import assert from "node:assert/strict";
import test from "node:test";
import { elements } from "./helpers/elements.ts";
import { loadModule } from "./helpers/loadModule.ts";

type State = { shaderCache: number; fexCache: number; prefix: number; busy: boolean };

const idle = { shaderCache: 1288490189, fexCache: 0, prefix: 450887680, busy: false };

function setup(read: () => Promise<State>) {
  let modal: any;
  let menu: any;
  const calls: string[] = [];
  const errors: any[] = [];
  let result: () => Promise<State> = async () => idle;
  const exports = loadModule("components/GameMaintenance.tsx", (id: string) => {
    if (id === "@decky/api") return { toaster: { toast: (error: any) => errors.push(error) } };
    if (id === "@decky/ui") return { Menu: "Menu", MenuItem: "MenuItem", showContextMenu: (view: any) => { menu = view; } };
    if (id === "./ArmadaModalRoot") return { ArmadaConfirmModal: "ArmadaConfirmModal" };
    if (id === "./widgets") return { CompactButton: "CompactButton" };
    if (id === "./modalFocusView") return { showArmadaModal: (view: any) => { modal = view; } };
    if (id === "../i18n") return {
      getCurrentLocale: () => "en",
      t: (key: string, values?: { action?: string; size?: string; game?: string }) =>
        values?.size ? `${values.action} (${values.size})` : values?.game ? `${key}|${values.game}` : key,
    };
    if (id === "../icons") return { moreIcon: "more" };
    if (id === "../backend") return {
      getGameMaintenance: () => read(),
      clearShaderCache: (appid: string) => { calls.push(`shader:${appid}`); return result(); },
      clearFexCache: (appid: string) => { calls.push(`fex:${appid}`); return result(); },
      deleteGamePrefix: (appid: string) => { calls.push(`prefix:${appid}`); return result(); },
    };
  });
  const button = exports.GameMaintenanceButton({ game: { appid: "620", name: "Portal 2" } });
  const open = async () => {
    menu = undefined;
    button.props.onClick({ currentTarget: "button" });
    await new Promise((resolve) => setImmediate(resolve));
    return menu;
  };
  const items = async () => elements(await open()).filter((node) => node.type === "MenuItem").map((node) => node.props);
  return {
    open, items, calls, errors,
    get modal() { return modal; },
    result: (next: () => Promise<State>) => { result = next; },
  };
}

const actions = (menu: any) => elements(menu).filter((node) => node.type === "MenuItem");
const open = async (state: State) => {
  const menu = await setup(async () => state).open();
  return { title: menu.props.label, items: actions(menu).map((node) => [node.props.children, node.props.disabled]) };
};

test("the menu lists all three actions with their sizes and greys out empty ones", async () => {
  assert.deepEqual(await open(idle), { title: "", items: [
    ["gameMaintenance.clearShaderCache (1.2 GB)", false],
    ["gameMaintenance.clearFexCache (0 KB)", true],
    ["gameMaintenance.deletePrefix (430 MB)", false],
  ] });
});

test("a running game is explained in the title and disables every action", async () => {
  const { title, items } = await open({ ...idle, busy: true });
  assert.equal(title, "gameMaintenance.running");
  assert.deepEqual(items.map(([, disabled]) => disabled), [true, true, true]);
});

test("the menu reads fresh state each time it opens", async () => {
  let state = { ...idle, busy: true };
  const app = setup(async () => state);
  assert.equal((await app.items())[0].disabled, true);
  state = idle;
  assert.equal((await app.items())[0].disabled, false);
});

test("actions run only after confirmation", async () => {
  const app = setup(async () => idle);
  const [shader, fex, prefix] = await app.items();
  prefix.onClick();
  assert.deepEqual(app.calls, []);
  app.modal.props.onConfirm();
  shader.onClick();
  app.modal.props.onConfirm();
  fex.onClick();
  app.modal.props.onConfirm();
  assert.deepEqual(app.calls, ["prefix:620", "shader:620", "fex:620"]);
});

test("sizes round before picking a unit", async () => {
  const labels = (await open({ ...idle, shaderCache: 1048575, fexCache: 1023, prefix: 1024 ** 3 })).items.map(([label]) => label);
  assert.deepEqual(labels, ["gameMaintenance.clearShaderCache (1 MB)", "gameMaintenance.clearFexCache (1 KB)", "gameMaintenance.deletePrefix (1 GB)"]);
});

test("a delete refused because the game started is reported", async () => {
  const app = setup(async () => idle);
  app.result(async () => ({ ...idle, busy: true }));
  (await app.items())[0].onClick();
  app.modal.props.onConfirm();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([app.errors.at(-1).title, app.errors.at(-1).body], ["gameMaintenance.error", "gameMaintenance.running"]);
});

test("failures are reported", async () => {
  const app = setup(async () => idle);
  app.result(async () => { throw new Error("Permission denied"); });
  (await app.items())[0].onClick();
  app.modal.props.onConfirm();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.errors.at(-1).title, "gameMaintenance.error");
  const broken = setup(async () => { throw new Error("gone"); });
  assert.equal(await broken.open(), undefined);
  assert.equal(broken.errors.at(-1).title, "gameMaintenance.loadError");
});
