import { Navigation } from "@decky/ui";

export const SETTINGS_ROUTE = "/armada-emulation/settings";
export const SETTINGS_ROUTE_PATTERN = `${SETTINGS_ROUTE}/:id?`;

export const emulatorRoute = (id: string) => `${SETTINGS_ROUTE}/${id}`;

export function openEmulatorSettings(id?: string) {
  Navigation.Navigate(id ? emulatorRoute(id) : SETTINGS_ROUTE);
  Navigation.CloseSideMenus();
  // Chosen from a context menu, the menu closes after this and hands focus
  // back to the QAM, so close it again once that has happened.
  window.setTimeout(() => Navigation.CloseSideMenus(), 150);
}

export const SETUP_ROUTE = "/armada-emulation/setup";

export function openGuidedSetup() {
  Navigation.Navigate(SETUP_ROUTE);
  Navigation.CloseSideMenus();
}
