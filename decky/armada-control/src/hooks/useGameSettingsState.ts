import { useCallback } from "react";
import { waitForPendingSaves } from "../lib/configSaveQueue";
import type { RefObject } from "react";
import { getAppCompatTools, getProtonTools, resolveCompatState } from "../lib/steamCompat";
import type { CompatTool } from "../lib/steamCompat";
import { getGameResolution, getGlobalResolution } from "../lib/steamSettings";
import type { Config } from "../types";
import { useBackendState } from "./useBackendState";

const STEAM_SETTINGS_REFRESH_MS = 5000;

export interface InitialGameSettings {
  compatTools: CompatTool[];
  globalResolution: string;
  policy: {
    resolution: string | null;
    tools: CompatTool[];
    state: Awaited<ReturnType<typeof resolveCompatState>>;
    selection?: string;
  } | null;
}

export function useGameSettingsState(config: Config | null, host: RefObject<HTMLDivElement | null>, active: boolean) {
  const appid = config?.selectedGame?.appid;
  const read = useCallback(async (): Promise<InitialGameSettings> => {
    await waitForPendingSaves();
    const [compatTools, policy] = await Promise.all([
      getProtonTools(),
      appid ? Promise.all([
        getGameResolution(appid, true).catch(() => null),
        getAppCompatTools(appid),
        resolveCompatState(appid),
      ]).then(([resolution, tools, state]) => ({ resolution, tools, state })) : Promise.resolve(null),
    ]);
    return { compatTools, policy, globalResolution: getGlobalResolution() };
  }, [appid]);
  return useBackendState(read, STEAM_SETTINGS_REFRESH_MS, !config, host, active);
}
