import { useState } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { getAboutConfig, getControllerConfig, getDeviceConfig, getExperimentalConfig, getFansState, getProfilesConfig, getRgb, getSleepLogsStatus, getUpdateStatus } from "../backend";
import { aboutConfigFields, controllerConfigFields, deviceConfigFields, experimentalConfigFields, profilesConfigFields } from "../lib/configSections";
import type { Config } from "../types";
import { useBackendState } from "./useBackendState";
import { useConfigSection } from "./useConfigSection";
import { waitForPendingApplies } from "./useDebouncedApply";
import { useGameSettingsState } from "./useGameSettingsState";
import { installedGames } from "../lib/steamLibrary";

const readInstalledGames = async () => installedGames();
const readRgb = async () => { await waitForPendingApplies(); return getRgb(); };
const readLogs = async () => { await waitForPendingApplies(); return getSleepLogsStatus(); };

export function useTabData(config: Config | null, setConfig: Dispatch<SetStateAction<Config | null>>, active: string, host: RefObject<HTMLDivElement | null>) {
  const [savingLogs, setSavingLogs] = useState(false);
  const device = useConfigSection(config, setConfig, getDeviceConfig, deviceConfigFields, active === "Settings");
  const controller = useConfigSection(config, setConfig, getControllerConfig, controllerConfigFields, active === "Controller");
  const profiles = useConfigSection(config, setConfig, getProfilesConfig, profilesConfigFields, active === "Profiles");
  const experimental = useConfigSection(config, setConfig, getExperimentalConfig, experimentalConfigFields, active === "Settings");
  const about = useConfigSection(config, setConfig, getAboutConfig, aboutConfigFields, active === "About" || active === "Settings");
  const rgb = useBackendState(readRgb, 0, !config?.rgbSupported, host, active === "RGB");
  const fans = useBackendState(getFansState, 10000, !config, host, active === "Profiles");
  const logs = useBackendState(readLogs, 10000, !config || savingLogs, host, active === "Settings");
  const update = useBackendState(getUpdateStatus, 10000, !config, host, active === "Settings");
  const game = useGameSettingsState(config, host, active === "Compatibility");
  const library = useBackendState(readInstalledGames, 2000, !config, host, active === "Compatibility");
  return { library, device, controller, profiles, experimental, about, rgb, fans, logs, update, game, savingLogs, setSavingLogs };
}
