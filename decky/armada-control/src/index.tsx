import { definePlugin } from "@decky/api";
import { getCompatApplied, getCompatMappings, getInitialConfig, getStartupConfig, saveCompatApplied } from "./backend";
import { Content } from "./Content";
import type { CompatAppliedState, InstalledGame } from "./types";
import {
  configureCompatPolicy,
  getProtonTools,
  getCompatPolicyRevision,
  initializeHandledGames,
  migrateWindowsCompatTool,
  persistHandledGames as persistCompatHandledGames,
  registerLibraryWatcher,
  reconcileToolPins,
  setPluginLaunchWrappers,
} from "./lib/steamCompat";
import { factoryDefaultTransition } from "./lib/protonPolicy";
import { onComponentsChanged } from "./lib/removedComponents";
import { registerSteamProfileLocalization } from "./lib/steamProfileLocalization";
import { registerUpdateWatcher } from "./lib/updateWatcher";
import { registerLowPowerDownloadEntry } from "./lib/lowPowerDownloads";
import { registerCommunityLayouts } from "./lib/communityLayouts";
import { registerGameSettingsShortcut } from "./lib/gameSettingsShortcut";
import { runGameSettingsMutation } from "./lib/gameSettingsQueue";
import { registerDeviceDrawings } from "./glyphs/register";

export default definePlugin(() => {
  let unregisterLibraryWatcher = () => {};
  let unregisterComponentsWatcher = () => {};
  const unregisterProfileLocalization = registerSteamProfileLocalization();
  const unregisterUpdateWatcher = registerUpdateWatcher();
  const unregisterLowPowerDownloadEntry = registerLowPowerDownloadEntry();
  const unregisterCommunityLayouts = registerCommunityLayouts();
  const unregisterGameSettingsShortcut = registerGameSettingsShortcut();
  const services = (window as any).App?.WaitForServicesInitialized?.();
  const unregisterDeviceDrawings = registerDeviceDrawings(services);
  const persistHandledGames = () => {
    persistCompatHandledGames(saveCompatApplied).catch(() => {});
  };
  let cancelled = false;
  // Internal to Decky. Without this event, newly declared wrappers wait for the next start.
  const decky = (window as any).DeckyBackend;
  const onPluginLoaded = decky?.addEventListener?.("loader/import_plugin", () => {
    getInitialConfig()
      .then((config) => { if (!cancelled && config.launchPlugins) setPluginLaunchWrappers(config.launchPlugins); })
      .catch(() => {});
  });
  const startupPolicyRevision = getCompatPolicyRevision();
  const handledRequest = getCompatApplied()
    .then((state) => {
      initializeHandledGames(state.appids);
      return { state, loaded: true };
    })
    .catch(() => {
      initializeHandledGames(null);
      return { state: { appids: [], protonDefault: "" } as CompatAppliedState, loaded: false };
    });
  Promise.all([getStartupConfig().catch(() => null), handledRequest, services])
    .then(([config, handled]) => {
      if (cancelled) return;
      if (!config) {
        unregisterLibraryWatcher = registerLibraryWatcher();
        return;
      }
      const explicitTool = config.tweaks?.global?.windowsCompatTool;
      const startupPolicyUnchanged = getCompatPolicyRevision() === startupPolicyRevision;
      configureCompatPolicy(
        explicitTool,
        handled.loaded && config.tweaks?.global?.autoApplyCompat !== false,
        [...handled.state.appids, ...Object.entries(config.tweaks.games)
          .filter(([, game]) => game.enabled !== false && !!game.steamCompatTool)
          .map(([appid]) => appid)],
        config.protonDefaults,
        config.tweaks.games,
      );
      setPluginLaunchWrappers(config.launchPlugins || []);
      const initialPolicyRevision = getCompatPolicyRevision();
      const persist = handled.loaded ? persistHandledGames : () => {};
      window.setTimeout(() => {
        if (cancelled) return;
        const applyFactoryDefault = async (games: InstalledGame[]) => {
          if (!handled.loaded || explicitTool || !startupPolicyUnchanged || getCompatPolicyRevision() !== initialPolicyRevision) {
            return persist();
          }
          const tools = await getProtonTools();
          if (cancelled) return;
          const transition = factoryDefaultTransition(
            explicitTool, handled.loaded, handled.state.protonDefault, config.protonDefaults, tools);
          if (transition === "wait") return "retry";
          if (!transition) return persist();
          try {
            return await runGameSettingsMutation(async () => {
              if (cancelled) return;
              if (getCompatPolicyRevision() !== initialPolicyRevision) return persist();
              await migrateWindowsCompatTool(
                games.filter(game => !game.nonSteam).map(game => game.appid),
                transition.oldTool,
                transition.newTool,
              );
              if (cancelled) return;
              await persistCompatHandledGames(appids => saveCompatApplied(appids, transition.newTool));
              if (transition.oldTool !== transition.newTool) return transition;
            }, "background");
          } catch {
            if (!cancelled) persist();
          }
        };
        const standIns = { ...handled.state.standIns };
        const saveStandIns = handled.loaded
          ? () => persistCompatHandledGames(appids => saveCompatApplied(appids, undefined, standIns))
          : undefined;
        const reconcilePins = () => reconcileToolPins(getCompatMappings, standIns, saveStandIns).catch(() => false);
        // A retry for the pin check must not run the migration again and lose its result.
        let migration: { result: Awaited<ReturnType<typeof applyFactoryDefault>> } | undefined;
        // The watcher polls every 2 s; after a minute the migration result must not wait any longer.
        let pinChecks = 30;
        unregisterLibraryWatcher = registerLibraryWatcher(async (games) => {
          const result = migration ? migration.result : await applyFactoryDefault(games);
          if (result === "retry" || cancelled) return result;
          migration = { result };
          if (await reconcilePins()) return result;
          return --pinChecks > 0 ? "retry" : result;
        }, persist);
        const repairPins = async () => {
          for (let attempt = 0; attempt < 30 && !cancelled; attempt++) {
            await getProtonTools(true);
            if (await reconcilePins()) return;
            await new Promise((resolve) => window.setTimeout(resolve, 2000));
          }
        };
        // Armada Store removes or reinstalls a tool while Steam keeps its old list until it restarts.
        unregisterComponentsWatcher = onComponentsChanged(() => {
          if (migration) void repairPins();
        });
      }, 3000);
    })
    .catch(() => {});
  return {
    name: "Armada Control",
    content: <Content />,
    onDismount() {
      cancelled = true;
      decky?.removeEventListener?.("loader/import_plugin", onPluginLoaded);
      unregisterLibraryWatcher();
      unregisterComponentsWatcher();
      unregisterProfileLocalization();
      unregisterUpdateWatcher();
      unregisterLowPowerDownloadEntry();
      unregisterCommunityLayouts();
      unregisterGameSettingsShortcut();
      unregisterDeviceDrawings();
    },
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
        <path d="M14 17H5" />
        <path d="M19 7h-9" />
        <circle cx="17" cy="17" r="3" />
        <circle cx="7" cy="7" r="3" />
      </svg>
    ),
    alwaysRender: true,
  };
});
