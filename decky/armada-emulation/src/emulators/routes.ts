import { Navigation, QuickAccessTab } from "@decky/ui";

export const SETUP_ROUTE = "/armada-emulation/setup";

export const SETTINGS_ROUTE = "/armada-emulation/settings";
export const SETTINGS_ROUTE_PATTERN = `${SETTINGS_ROUTE}/:tab?/:id?`;
export type SettingsTab = "emulators" | "data" | "backups";

export const emulatorRoute = (id: string) => `${SETTINGS_ROUTE}/emulators/${id}`;

// Set while a full page opened from the panel is showing, so leaving it brings the panel back.
let fromPanel = false;

function open(route: string, panel: boolean) {
  fromPanel = panel;
  Navigation.Navigate(route);
  Navigation.CloseSideMenus();
}

// The library context menu is not the panel, so leaving does not open the QAM.
export function openEmulatorSettings(id?: string, panel = true) {
  open(id ? emulatorRoute(id) : `${SETTINGS_ROUTE}/emulators`, panel);
  // Chosen from a context menu, the menu closes after this and hands focus
  // back to the QAM, so close it again once that has happened.
  window.setTimeout(() => Navigation.CloseSideMenus(), 150);
}

export function openGuidedSetup() {
  open(SETUP_ROUTE, true);
}

export function openSettings(tab?: SettingsTab) {
  open(tab ? `${SETTINGS_ROUTE}/${tab}` : SETTINGS_ROUTE, true);
}

// Back from a full page: to the panel when that opened it.
export function leaveFullPage() {
  const panel = fromPanel;
  fromPanel = false;
  Navigation.NavigateBack();
  if (!panel) return;
  // Decky has no public way to pick the open plugin; without it the Decky tab shows its plugin list.
  (window as any).DeckyPluginLoader?.deckyState?.setActivePlugin?.("Armada Emulation");
  // Once the page is gone: opened during the route change, the QAM can close with it.
  window.setTimeout(() => Navigation.OpenQuickAccessMenu(QuickAccessTab.Decky), 100);
}
