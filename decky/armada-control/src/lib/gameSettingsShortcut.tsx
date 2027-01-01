import { MenuItem, Navigation, QuickAccessTab, afterPatch, fakeRenderComponent, findModuleChild } from "@decky/ui";
import { t } from "../i18n";
import type { Config } from "../types";
import { libraryGame, libraryPath } from "./games";

const MENU_KEY = "armada-game-settings";

type LibraryGame = NonNullable<Config["viewedGame"]>;

let showGame: ((game: LibraryGame) => void) | null = null;

export function onGameSettingsRequest(handler: (game: LibraryGame) => void) {
  showGame = handler;
  return () => {
    if (showGame === handler) showGame = null;
  };
}

export function openGameSettings(game: LibraryGame) {
  const path = `/library/app/${game.appid}`;
  // The panel follows the library page, so a menu opened from the grid moves to the game first.
  if (libraryPath() !== path) Navigation.Navigate(path);
  showGame?.(game);
  // Decky has no public way to pick the open plugin; without it the Decky tab shows its plugin list.
  (window as any).DeckyPluginLoader?.deckyState?.setActivePlugin?.("Armada Control");
  Navigation.OpenQuickAccessMenu(QuickAccessTab.Decky);
}

function isLibraryMenu(value: any): boolean {
  return typeof value === "function" && !!value.prototype?.BuildManageSubmenu;
}

function libraryContextMenu() {
  // Decky 4 only reaches the menu class through findVar, which Decky 3 and its types lack.
  const findVar = (window as any).DFL?.findVar;
  return findVar ? findVar(isLibraryMenu) : exportedLibraryMenu();
}

// Decky 3: the class is private, but Steam exports a component that renders it.
function exportedLibraryMenu() {
  const owner = findModuleChild((module: any) => {
    if (!module || typeof module !== "object") return undefined;
    for (const key in module) {
      try {
        if (module[key]?.toString?.().includes("().LibraryContextMenu")) return module;
      } catch {
      }
    }
    return undefined;
  });
  const wrapper = owner && Object.values(owner).find((member: any) => {
    try {
      return typeof member === "function" && member.toString().includes("navigator:");
    } catch {
      return false;
    }
  });
  const menu = wrapper && fakeRenderComponent(wrapper as any)?.type;
  return isLibraryMenu(menu) ? menu : null;
}

// Steam's library menu is internal and unversioned: if any lookup fails, the item is simply missing.
export function registerGameSettingsShortcut(): () => void {
  try {
    // Decky resolves MenuItem from Steam's code at runtime, despite its type. Left unresolved, it
    // would throw while Steam renders its own menu, outside this guard.
    const menuItem: unknown = MenuItem;
    const menu = menuItem && libraryContextMenu();
    if (!menu) return () => {};
    const patch = afterPatch(menu.prototype, "BuildManageSubmenu", function (this: any, _args: any[], ret: any) {
      try {
        const appid = this.props?.overview?.appid;
        const game = appid && libraryGame(String(Number(appid) >>> 0));
        const items = Array.isArray(ret) ? ret : ret?.props?.children;
        if (!game || !Array.isArray(items) || items.some((item: any) => item?.key === MENU_KEY)) return ret;
        items.unshift(<MenuItem key={MENU_KEY} onSelected={() => openGameSettings(game)}>{t("gameLibrary.openFromMenu")}</MenuItem>);
      } catch {
      }
      return ret;
    });
    return () => patch.unpatch();
  } catch {
    return () => {};
  }
}
