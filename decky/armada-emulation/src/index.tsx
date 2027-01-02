import { definePlugin, routerHook } from "@decky/api";
import { detectLocaleFromEnvironment, setCurrentLocale } from "./armada-apps/i18n";
import { stopWatchingJobs } from "./armada-apps/lib/jobWatcher";
import { Content } from "./Content";
import { patchLibraryContextMenu } from "./emulators/contextMenu";
import { SettingsApp } from "./app/SettingsApp";
import { SETTINGS_ROUTE_PATTERN, SETUP_ROUTE } from "./emulators/routes";
import { GuidedSetupPage } from "./setup/GuidedSetupPage";

export default definePlugin(() => {
  // The library context menu renders before any panel has looked up the language.
  setCurrentLocale(detectLocaleFromEnvironment());
  routerHook.addRoute(SETUP_ROUTE, GuidedSetupPage);
  routerHook.addRoute(SETTINGS_ROUTE_PATTERN, SettingsApp);
  const unpatchContextMenu = patchLibraryContextMenu();
  return {
    name: "Armada Emulation",
    content: <Content />,
    icon: (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="2" y="7" width="20" height="10" rx="5" />
        <path d="M7 10v4" />
        <path d="M5 12h4" />
        <circle cx="16" cy="11" r="0.5" />
        <circle cx="18" cy="13" r="0.5" />
      </svg>
    ),
    onDismount() {
      stopWatchingJobs();
      unpatchContextMenu();
      routerHook.removeRoute(SETUP_ROUTE);
      routerHook.removeRoute(SETTINGS_ROUTE_PATTERN);
    },
  };
});
