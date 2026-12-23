import { call } from "@decky/api";

export type SettingValue = string | number | boolean;

export type SetupAction =
  | "backup"
  | "backupSaves"
  | "restoreSaves"
  | "deleteBackup"
  | "createFolder"
  | "migrateData"
  | "removeEmulationHomeLink"
  | "restoreEmulatorConfigs"
  | "installEmulatorConfigs"
  | "installRetroArchConfigs"
  | "setAllControls"
  | "updateRetroArchAssets"
  | "updateRetroArchCores";

export interface SetupActionOptions {
  action: SetupAction;
  dryRun?: boolean;
  emulationRoot?: string;
  emulators?: string[];
  keep?: string[];
  archivePath?: string;
  // backupSaves: save states too.
  states?: boolean;
  // restoreSaves: the current saves the backup lacks go too.
  replace?: boolean;
}

export interface DataEmulator {
  id: string;
  name: string;
  installed: boolean;
  // none: no Emulation home; home: its config has the Emulation home's paths; waiting: data still to move in.
  mode: "home" | "own" | "waiting" | "none";
  // Has data in its own folders that the Emulation home lacks.
  toMove: boolean;
  // The folders its save backups come from.
  saves: string[];
}

export interface DataOverview {
  home: EmulationHomeState;
  space: { free: number; total: number } | null;
  emulators: DataEmulator[];
  // Emulators whose config does not point at the Emulation home, for getDataSizes.
  own: string[];
}

export interface DataSizes {
  saves: number;
  savesBytes: number;
}

export interface SaveBackup {
  name: string;
  path: string;
  created: string;
  states: boolean;
  emulators: Array<{ id: string; name: string; files: number; bytes: number }>;
  bytes: number;
}

export interface EmulatorConfigBackupArchive {
  name: string;
  path: string;
  modifiedAt: string;
  size: number;
}

export interface SetupActionJobStatus {
  jobId: string;
  action: SetupAction;
  status: "running" | "ok" | "error";
  percent: number;
  messages: string[];
  result: Record<string, unknown> | null;
  error: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface EmulationDefinitions {
  _version?: string;
  emulators?: unknown[];
  common?: unknown[];
}

export interface EmulationHomeState {
  state: "setup" | "info";
  currentPath: string | null;
  realPath: string | null;
  // Fully resolved, with no ~.
  physicalPath: string | null;
  // Where it really is: a link to a folder on a card is external.
  location: "internal" | "external" | null;
  isSymlink: boolean;
  isSymlinkValid: boolean;
  activeTarget: string | null;
  targets: Array<{
    kind: "internal" | "external";
    label: string;
    path: string;
    // A card's Emulation folder that is already there.
    existing?: boolean;
  }>;
  setUp: boolean;
  // Emulators with data to move in.
  saves: string[];
  // The same, for emulators the user chose to keep on their own folders.
  keptSaves: string[];
  oldLayout: boolean;
}

export interface MigrationPlanItem {
  id: string;
  name: string;
  bytes: number;
  files: number;
  // Goes to another drive, so it is a copy.
  copies: boolean;
  sources: string[];
}

export const readEmulatorSettings = (emulatorName: string) =>
  call<[string], Record<string, SettingValue>>("read_emulator_settings", emulatorName);
export const readAllEmulatorSettings = () =>
  call<[], Record<string, Record<string, SettingValue>>>("read_all_emulator_settings");
export const writeEmulatorSetting = (emulatorName: string, settingKey: string, value: SettingValue) =>
  call<[string, string, SettingValue], Record<string, SettingValue>>("write_emulator_setting", emulatorName, settingKey, value);
export type OptimizeSwitch = "resolution" | "quality" | "latency";
// One switch's values, or all of them, written into an emulator's config now, whatever the switches say.
export const optimizeEmulator = (appId: string, name: OptimizeSwitch | "all") =>
  call<[string, OptimizeSwitch | "all"], void>("optimize_emulator", appId, name);
export interface OptimizeAllResult {
  emulators: string[];
  changed: string[];
  failed: string[];
}
// Every switch in every emulator installed or with a config.
export const optimizeAll = () => call<[], OptimizeAllResult>("optimize_all");

export interface Prefs {
  autoApplyConfigs: boolean;
  optimizeResolution: boolean;
  optimizeQuality: boolean;
  optimizeLatency: boolean;
  backupDir: string;
  backupPath: string;
  backupMissing: boolean;
  addToCollection: boolean;
  collectionName: string;
  listBy: "name" | "system";
  onboarded: boolean;
  syncIgnore: "off" | "data" | "emulator";
}

export interface CommonSettingsResult {
  applied: Array<{ emulator: string; setting: string; option: string }>;
  failed: Array<{ emulator: string; setting: string; error: string }>;
}

export interface CommonSettingsPlan {
  emulator: string;
  changes: Array<{ setting: string; option: string }>;
}

export const getPrefs = () => call<[], Prefs>("get_prefs");
export const setPrefs = (changes: Partial<Prefs>) => call<[Partial<Prefs>], Prefs>("set_prefs", changes);
export const createBackupFolder = (parent: string, name: string) =>
  call<[string, string], Prefs>("create_backup_folder", parent, name);
export const previewCommonSettings = (choices: Record<string, string>) =>
  call<[Record<string, string>], CommonSettingsPlan[]>("preview_common_settings", choices);
export const applyCommonSettings = (choices: Record<string, string>) =>
  call<[Record<string, string>], CommonSettingsResult>("apply_common_settings", choices);
export const getEmulatorShortcuts = () =>
  call<[], Record<string, string>>("get_emulator_shortcuts");
export const getEmulatorCatalog = () =>
  call<[], { emulators: unknown[]; common: unknown[] }>("get_emulator_catalog");
export const getEmulationDefinitions = () =>
  call<[], EmulationDefinitions>("get_emulation_defs");
export const getEmulationHomeState = () =>
  call<[], EmulationHomeState>("get_emulation_home_state");
export const getEmulatorConfigBackups = () =>
  call<[], EmulatorConfigBackupArchive[]>("get_emulator_config_backups");
export const getDataOverview = () => call<[], DataOverview>("get_data_overview");
export const getDataSizes = (emulators: string[], own: string[]) => call<[string[], string[]], Record<string, DataSizes>>("get_data_sizes", emulators, own);
export const getSaveBackups = () => call<[], SaveBackup[]>("get_save_backups");
export const getMigrationPlan = () => call<[], MigrationPlanItem[]>("get_migration_plan");
export const homePathsInUse = () => call<[], string[]>("home_paths_in_use");
export const keepSaves = () => call<[], void>("keep_saves");
export const restoreStockPaths = () => call<[], { changed: string[]; failed: string[] }>("restore_stock_paths");
export const removeEmulationHomeLink = () =>
  call<[], Record<string, unknown>>("remove_emulation_home_link");
// Queued with the app's installs; progress shows on its row.
export type AppTask = "updateRetroArchCores" | "updateRetroArchAssets";
export const startAppTask = (appId: string, action: AppTask) =>
  call<[string, AppTask], unknown>("start_app_task", appId, action);
export const startSetupAction = (options: SetupActionOptions) =>
  call<[SetupActionOptions], SetupActionJobStatus>("start_setup_action", options);
export const getSetupActionStatus = (jobId: string) =>
  call<[string], SetupActionJobStatus>("get_setup_action_status", jobId);
