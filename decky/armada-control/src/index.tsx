import { definePlugin } from "@decky/api";
import { getCompatApplied, getCompatMappings, getInitialConfig, getStartupConfig, saveCompatApplied } from "./backend";
import { Content } from "./Content";
import {
  FOLLOW_STEAM_COMPAT,
  appidsPinnedTo,
  configureCompatPolicy,
  defaultWindowsCompatTool,
  getProtonTools,
  getCompatPolicyRevision,
  initializeHandledGames,
  invalidateProtonTools,
  migrateWindowsCompatTool,
  persistHandledGames as persistCompatHandledGames,
  registerLibraryWatcher,
  repairDanglingPins,
  setCompatPinsLoader,
  setPluginLaunchWrappers,
} from "./lib/steamCompat";
import { appliedDefaultTransition } from "./lib/protonPolicy";
import { onComponentsChanged } from "./lib/removedComponents";
import { readLibrary } from "./lib/steamLibrary";
import type { CompatAppliedState, CompatStandIns, InstalledGame } from "./types";
import { registerSteamProfileLocalization } from "./lib/steamProfileLocalization";
import { registerLockWatcher } from "./lib/lockWatcher";
import { registerLowPowerDownloadEntry } from "./lib/lowPowerDownloads";
import { registerGameSettingsShortcut } from "./lib/gameSettingsShortcut";
import { runGameSettingsMutation } from "./lib/gameSettingsQueue";

export default definePlugin(() => {
  let unregisterLibraryWatcher = () => {};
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
      return { state: { appids: [] as string[], protonDefault: "" } as CompatAppliedState, loaded: false };
    });
  const services = (window as any).App?.WaitForServicesInitialized?.();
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
      type Reconciled = boolean | "retry" | { oldTool: string };
      const noStandIns: CompatStandIns = { for: "", appids: [] };
      // The default Armada last applied and the one now in effect; a removed saved tool falls back to the factory default.
      const planDefault = async (current: typeof config, state: CompatAppliedState) => {
        const explicitTool = current.tweaks?.global?.windowsCompatTool;
        const tools = await getProtonTools();
        const effectiveTool = explicitTool === FOLLOW_STEAM_COMPAT
          || explicitTool && tools.some((tool) => tool.id === explicitTool)
          ? explicitTool : defaultWindowsCompatTool(tools, current.protonDefaults);
        const transition = appliedDefaultTransition(explicitTool, state, effectiveTool);
        const removed = !!transition && transition.oldTool !== FOLLOW_STEAM_COMPAT
          && !tools.some((tool) => tool.id === transition.oldTool);
        return { explicitTool, effectiveTool, transition, removed };
      };
      // Games pinned to a removed default go back when it returns. Saved before anything moves them,
      // including the startup sweep, so an interrupted pass still knows them.
      const recordStandIns = async (state: CompatAppliedState, removedTool: string): Promise<CompatStandIns | null> => {
        const pinned = await appidsPinnedTo(removedTool);
        if (!pinned) return null;
        const saved = state.standIns?.for ? state.standIns : noStandIns;
        const standIns = { for: saved.for || removedTool, appids: [...new Set([...saved.appids, ...pinned])] };
        await persistCompatHandledGames((appids) => saveCompatApplied(appids, null, null, standIns));
        return standIns;
      };
      // Moves games from the default last applied to the one now in effect; true once that is saved,
      // with the old tool when it changed so games whose local record arrives late move too.
      const reconcileDefault = async (
        current: typeof config, installed: InstalledGame[], state: CompatAppliedState, revision: number,
      ): Promise<Reconciled> => {
        const { explicitTool, effectiveTool, transition, removed } = await planDefault(current, state);
        if (cancelled) return false;
        if (!effectiveTool && current.protonDefaults.length) return "retry";
        if (!effectiveTool || !transition && state.appliedTool === effectiveTool) return false;
        try {
          return await runGameSettingsMutation(async (): Promise<Reconciled> => {
            // Recheck after queued edits, including a choice changed away and back.
            if (cancelled || getCompatPolicyRevision() !== revision) return false;
            let standIns = state.standIns?.for ? state.standIns : noStandIns;
            if (transition) {
              if (removed) {
                const recorded = await recordStandIns(state, transition.oldTool);
                if (!recorded) return "retry";
                standIns = recorded;
              }
              const restore = !removed && standIns.for === transition.newTool ? standIns.appids : undefined;
              await migrateWindowsCompatTool(
                installed.filter((game) => !game.nonSteam).map((game) => game.appid),
                transition.oldTool,
                transition.newTool,
                undefined,
                restore,
              );
              if (!removed || standIns.for === transition.newTool) standIns = noStandIns;
            }
            if (cancelled) return false;
            await persistCompatHandledGames((appids) =>
              saveCompatApplied(appids, explicitTool ? null : effectiveTool, effectiveTool, standIns));
            return transition ? { oldTool: transition.oldTool } : true;
          }, "background");
        } catch (error) {
          return "retry";
        }
      };
      const repairAndPersist = async (saved: boolean) => {
        if (cancelled) return;
        const repaired = await repairDanglingPins();
        if (!cancelled && (!saved || repaired)) persist();
      };
      let componentsQueue = Promise.resolve();
      window.setTimeout(async () => {
        if (cancelled) return;
        let startupState = handled.state;
        if (handled.loaded && startupPolicyUnchanged) {
          // The sweep repairs dangling pins once Steam lists its tools, so a removed default's games are recorded first.
          for (let wait = 0; wait < 10 && !cancelled && !(await getProtonTools()).length; wait++) {
            await new Promise((resolve) => window.setTimeout(resolve, 1000));
          }
          const { transition, removed } = await planDefault(config, handled.state);
          const standIns = removed && transition ? await recordStandIns(handled.state, transition.oldTool).catch(() => null) : null;
          if (standIns) startupState = { ...handled.state, standIns };
        }
        if (cancelled) return;
        let retries = 0;
        let retryTimer = 0;
        // Reads settings and Steam again on every attempt; a pass that did not finish is retried a few times,
        // and dangling pins wait for it, so a removed default's games are recorded before they move.
        const reconcileAgain = () => {
          componentsQueue = componentsQueue.then(async () => {
            if (cancelled) return;
            invalidateProtonTools();
            let result: Reconciled = "retry";
            try {
              const revision = getCompatPolicyRevision();
              const [current, state] = await Promise.all([getInitialConfig(), getCompatApplied()]);
              const library = readLibrary();
              if (library.complete) result = await reconcileDefault(current, library.games, state, revision);
            } catch (error) {
            }
            if (result === "retry" && ++retries < 15) {
              window.clearTimeout(retryTimer);
              retryTimer = window.setTimeout(reconcileAgain, 2000);
              return;
            }
            retries = 0;
            await repairAndPersist(result !== "retry" && !!result);
          }).catch(() => {});
        };
        let startupRetries = 0;
        unregisterLibraryWatcher = registerLibraryWatcher(async (games) => {
          if (!handled.loaded || !startupPolicyUnchanged) {
            await repairAndPersist(false);
            return;
          }
          const result = await reconcileDefault(config, games, startupState, initialPolicyRevision);
          if (result === "retry") {
            // A started migration changed the policy revision, so later attempts read everything again.
            if (getCompatPolicyRevision() === initialPolicyRevision && ++startupRetries < 15) return "retry";
            reconcileAgain();
            return;
          }
          if (cancelled) return;
          await repairAndPersist(!!result);
          return typeof result === "object" ? result : undefined;
        }, persist);
        // Armada Store flags a tool it removed or reinstalled; Steam keeps listing a removed one until it restarts.
        if (handled.loaded) unregisterComponentsWatcher = onComponentsChanged(reconcileAgain);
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
