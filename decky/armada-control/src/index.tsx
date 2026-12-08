import { definePlugin } from "@decky/api";
import { getCompatApplied, getCompatMappings, getInitialConfig, getInstalledGames, getStartupConfig, getStartupInstalledGames, saveCompatApplied } from "./backend";
import { Content } from "./Content";
import {
  FOLLOW_STEAM_COMPAT,
  configureCompatPolicy,
  defaultWindowsCompatTool,
  getProtonTools,
  getCompatPolicyRevision,
  initializeHandledGames,
  invalidateProtonTools,
  migrateWindowsCompatTool,
  persistHandledGames as persistCompatHandledGames,
  registerDownloadWatcher,
  repairDanglingPins,
  setCompatPinsLoader,
  sweepInstalledGames,
} from "./lib/steamCompat";
import { appliedDefaultTransition } from "./lib/protonPolicy";
import { onComponentsChanged } from "./lib/removedComponents";
import type { CompatAppliedState } from "./types";
import { registerSteamProfileLocalization } from "./lib/steamProfileLocalization";
import { registerLockWatcher } from "./lib/lockWatcher";
import { registerLowPowerDownloadEntry } from "./lib/lowPowerDownloads";
import { registerGameSettingsShortcut } from "./lib/gameSettingsShortcut";
import { runGameSettingsMutation } from "./lib/gameSettingsQueue";

export default definePlugin(() => {
  let unregisterDownloadWatcher = () => {};
  let unregisterComponentsWatcher = () => {};
  const unregisterProfileLocalization = registerSteamProfileLocalization();
  const unregisterLockWatcher = registerLockWatcher();
  const unregisterLowPowerDownloadEntry = registerLowPowerDownloadEntry();
  const unregisterGameSettingsShortcut = registerGameSettingsShortcut();
  setCompatPinsLoader(getCompatMappings);
  const persistHandledGames = () => {
    persistCompatHandledGames(saveCompatApplied).catch(() => {});
  };
  let cancelled = false;
  const startupPolicyRevision = getCompatPolicyRevision();
  const handledRequest = getCompatApplied()
    .then((state) => {
      initializeHandledGames(state.appids);
      return { state, loaded: true };
    })
    .catch(() => {
      initializeHandledGames(null);
      return { state: { appids: [] as string[], protonDefault: "", appliedTool: "" }, loaded: false };
    });
  Promise.all([getStartupConfig(), getStartupInstalledGames(), handledRequest])
    .then(async ([config, games, handled]) => {
      await (window as any).App.WaitForServicesInitialized();
      if (cancelled) return;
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
      const initialPolicyRevision = getCompatPolicyRevision();
      const persist = handled.loaded ? persistHandledGames : () => {};
      unregisterDownloadWatcher = registerDownloadWatcher(persist);
      type Startup = [typeof config, typeof games, CompatAppliedState];
      // Moves games from the default last applied to the one now in effect; true once that is saved.
      const reconcileDefault = async ([current, installed, state]: Startup, revision: number): Promise<boolean> => {
        const explicitTool = current.tweaks?.global?.windowsCompatTool;
        const tools = await getProtonTools();
        if (cancelled) return false;
        // A removed saved tool falls back to the factory default until it is reinstalled.
        const effectiveTool = explicitTool === FOLLOW_STEAM_COMPAT
          || explicitTool && tools.some((tool) => tool.id === explicitTool)
          ? explicitTool : defaultWindowsCompatTool(tools, current.protonDefaults);
        const transition = appliedDefaultTransition(explicitTool, true, state, effectiveTool);
        if (!effectiveTool || !transition && state.appliedTool === effectiveTool) return false;
        try {
          return await runGameSettingsMutation(async () => {
            // Recheck after queued edits, including a choice changed away and back.
            if (cancelled || getCompatPolicyRevision() !== revision) return false;
            if (transition) {
              await migrateWindowsCompatTool(
                installed.filter((game) => !game.nonSteam).map((game) => game.appid),
                transition.oldTool,
                transition.newTool,
              );
            }
            if (cancelled) return false;
            await persistCompatHandledGames((appids) =>
              saveCompatApplied(appids, explicitTool ? null : effectiveTool, effectiveTool));
            return true;
          });
        } catch (error) {
          return false;
        }
      };
      const repairAndPersist = async (saved: boolean) => {
        if (cancelled) return;
        const repaired = await repairDanglingPins();
        if (!cancelled && (!saved || repaired)) persist();
      };
      let componentsQueue = Promise.resolve();
      window.setTimeout(() => {
        void (async () => {
          if (cancelled) return;
          await sweepInstalledGames(games);
          if (cancelled) return;
          const saved = handled.loaded && startupPolicyUnchanged
            && await reconcileDefault([config, games, handled.state], initialPolicyRevision);
          await repairAndPersist(saved);
        })().catch(() => {});
        if (!handled.loaded) return;
        // Armada Store flags a tool it removed or reinstalled; Steam keeps listing a removed one until it restarts.
        unregisterComponentsWatcher = onComponentsChanged(() => {
          componentsQueue = componentsQueue.then(async () => {
            if (cancelled) return;
            invalidateProtonTools();
            const revision = getCompatPolicyRevision();
            const startup = await Promise.all([getInitialConfig(), getInstalledGames(), getCompatApplied()]);
            await repairAndPersist(await reconcileDefault(startup, revision));
          }).catch(() => {});
        });
      }, 3000);
    })
    .catch(() => {});
  return {
    name: "Armada Control",
    content: <Content />,
    onDismount() {
      cancelled = true;
      unregisterDownloadWatcher();
      unregisterComponentsWatcher();
      unregisterProfileLocalization();
      unregisterLockWatcher();
      unregisterLowPowerDownloadEntry();
      unregisterGameSettingsShortcut();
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
