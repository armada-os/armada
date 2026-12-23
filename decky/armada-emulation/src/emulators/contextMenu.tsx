import { afterPatch, fakeRenderComponent, findInReactTree, findInTree, findModuleByExport, MenuItem, type Patch } from "@decky/ui";
import type { FC } from "react";
import { getEmulatorShortcuts } from "../backend";
import { emulatorDefinitions } from "./catalog";
import { t } from "../i18n";
import { openEmulatorSettings } from "./routes";

const ITEM_KEY = "armada-emulation-configure";
const SHORTCUT_APP_TYPE = 1073741824;

let recorded = new Map<number, string>();
let byName = new Map<string, string>();

// Names come from the defs once; the Store's shortcut records change, so those reload.
async function refreshEmulatorShortcuts() {
  const [emulators, shortcuts] = await Promise.all([emulatorDefinitions(), getEmulatorShortcuts()]);
  byName = new Map(emulators.map((emulator) => [emulator.name.trim().toLowerCase(), emulator.id]));
  recorded = new Map(Object.entries(shortcuts ?? {}).map(([appid, id]) => [Number(appid), id]));
}

// Shortcuts the Store added are recorded; ones the user added match by name.
function emulatorFor(appid: number): string | undefined {
  const id = recorded.get(appid);
  if (id) return id;
  const overview = (window as any).appStore?.GetAppOverviewByAppID?.(appid);
  if (overview?.app_type !== SHORTCUT_APP_TYPE) return undefined;
  return byName.get(String(overview.display_name ?? "").trim().toLowerCase());
}

function addMenuItem(items: any[], appid: number) {
  if (!Array.isArray(items)) return;
  const existing = items.findIndex((item) => item?.key === ITEM_KEY);
  if (existing !== -1) items.splice(existing, 1);

  const id = emulatorFor(appid);
  if (!id) return;
  // Submenus such as "Manage" have no "Properties...", which also keeps the item out of them.
  const properties = items.findIndex((item) =>
    findInReactTree(item, (node) => node?.onSelected && String(node.onSelected).includes("AppProperties")));
  if (properties === -1) return;
  items.splice(properties, 0, (
    <MenuItem key={ITEM_KEY} onSelected={() => openEmulatorSettings(id, false)}>
      {t("menu.configureEmulator")}
    </MenuItem>
  ));
}

// The screenshot and other menus share the component; only the app menu launches.
const isAppMenu = (items: any[]) =>
  Array.isArray(items) && !!findInReactTree(items, (node) => node?.props?.onSelected && String(node.props.onSelected).includes("launchSource"));

// The appid handed to the outer render can belong to the previously opened menu.
function menuAppId(items: any[], fallback: number): number {
  const owner = items.find((item) => item?._owner?.pendingProps?.overview?.appid)?._owner.pendingProps.overview.appid;
  if (owner) return owner;
  return findInTree(items, (node) => node?.app?.appid, { walkable: ["props", "children"] })?.app.appid ?? fallback;
}

const isLibraryMenu = (value: any) => typeof value === "function" && !!value.prototype?.BuildManageSubmenu;

function findLibraryContextMenu(): any {
  // Decky 4 only reaches the menu class through findVar, which Decky 3 and its types lack.
  const findVar = (window as any).DFL?.findVar;
  if (findVar) return findVar(isLibraryMenu);
  const module = findModuleByExport((value) => value?.toString?.().includes("().LibraryContextMenu"));
  const component = module && Object.values(module).find((sibling: any) => sibling?.toString?.().includes("navigator:"));
  return component ? fakeRenderComponent(component as FC).type : undefined;
}

// The patterns follow the Steam client build; when they stop matching, the
// menu simply goes without the item.
export function patchLibraryContextMenu(): () => void {
  const patches: Patch[] = [];
  let menu: any;
  try {
    menu = findLibraryContextMenu();
  } catch (error) {
    console.warn("Armada Emulation: library context menu lookup failed", error);
  }
  if (!menu?.prototype) {
    console.warn("Armada Emulation: library context menu not found; Configure Emulator... is unavailable");
    return () => {};
  }

  void refreshEmulatorShortcuts().catch(() => {});
  let innerPatched = false;
  let elementPatched = false;

  patches.push(afterPatch(menu.prototype, "render", (_args: any[], element: any) => {
    void refreshEmulatorShortcuts().catch(() => {});
    const appid: number = element?._owner?.pendingProps?.overview?.appid
      ?? findInTree(element?.props?.children, (node) => node?.app?.appid, { walkable: ["props", "children"] })?.app.appid;

    if (elementPatched) {
      if (appid) addMenuItem(element?.props?.children, appid);
      return element;
    }
    elementPatched = true;
    patches.push(afterPatch(element, "type", (_typeArgs: any[], rendered: any) => {
      const inner = rendered?.type?.prototype;
      if (innerPatched || !inner) return rendered;
      innerPatched = true;
      patches.push(afterPatch(inner, "render", (_renderArgs: any[], tree: any) => {
        const items = tree?.props?.children?.[0];
        if (isAppMenu(items)) addMenuItem(items, menuAppId(items, appid));
        return tree;
      }));
      patches.push(afterPatch(inner, "shouldComponentUpdate", ([nextProps]: any[], shouldUpdate: any) => {
        const items = nextProps?.children;
        if (shouldUpdate === true && isAppMenu(items)) addMenuItem(items, menuAppId(items, appid));
        return shouldUpdate;
      }));
      return rendered;
    }));
    return element;
  }));

  return () => patches.forEach((patch) => patch.unpatch());
}
