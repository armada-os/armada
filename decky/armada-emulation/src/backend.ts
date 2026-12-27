import { call } from "@decky/api";

export type SettingValue = string | number | boolean;

export type SetupAction =
  | "backup"
  | "backupSaves"
  | "restoreSaves"
  | "deleteBackup"
  | "createFolder"
  | "migrateData"
  | "homeSetUp"
  | "homeMove"
  | "homeStop"
  | "emulatorLocation"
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
  // homeMove: move or link; emulatorLocation: home or own.
  mode?: "move" | "link" | "home" | "own";
  // homeStop: the data goes back to the emulators' own folders.
  moveBack?: boolean;
}

export interface DataEmulator {
  id: string;
  name: string;
  installed: boolean;
  // none: no Emulation home; home: its config has the Emulation home's paths; waiting: data still to move in.
  mode: "home" | "own" | "waiting" | "none";
  // Has data in its own folders that the Emulation home lacks.
  toMove: boolean;
  // Where the user chose for it: own when kept on its own folders.
  location: "home" | "own";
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
  // Its card is inserted, but the system is still checking or mounting it.
  cardChecking?: boolean;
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
  // Only from getHomeSummary, which leaves saves empty.
  space?: { free: number; total: number } | null;
}

export type HomeFolder = "bios" | "data" | "roms";
// sameDrive: false for a folder that links to another drive.
export type FolderSizes = Record<HomeFolder, { bytes: number; sameDrive: boolean }>;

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
  emulationHome: boolean;
  optimizeResolution: boolean;
  optimizeQuality: boolean;
  optimizeLatency: boolean;
  backupDir: string;
  backupPath: string;
  // backupPath as ~/... under the home.
  backupLabel: string;
  backupMissing: boolean;
  addToCollection: boolean;
  collectionName: string;
  listBy: "name" | "system";
  onboarded: boolean;
  syncIgnore: "off" | "data" | "emulator";
}

export const getPrefs = () => call<[], Prefs>("get_prefs");
export const setPrefs = (changes: Partial<Prefs>) => call<[Partial<Prefs>], Prefs>("set_prefs", changes);
export const createBackupFolder = (parent: string, name: string) =>
  call<[string, string], Prefs>("create_backup_folder", parent, name);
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
export const getHomeSummary = () => call<[], EmulationHomeState>("get_home_summary");
export const getDataOverview = () => call<[], DataOverview>("get_data_overview");
export const getDataSizes = (emulators: string[], own: string[]) => call<[string[], string[]], Record<string, DataSizes>>("get_data_sizes", emulators, own);
export const getFolderSizes = () => call<[], FolderSizes>("get_folder_sizes");
export const getSaveBackups = () => call<[], SaveBackup[]>("get_save_backups");
// root: where an Emulation home still to be set up would be.
export const getMigrationPlan = (root?: string) => call<[string | null], MigrationPlanItem[]>("get_migration_plan", root ?? null);
// Queued with the app's installs; progress shows on its row.
export type AppTask = "downloadRetroArch" | "updateRetroArchCores" | "updateRetroArchAssets";
export const startAppTask = (appId: string, action: AppTask) =>
  call<[string, AppTask], unknown>("start_app_task", appId, action);
export const startSetupAction = (options: SetupActionOptions) =>
  call<[SetupActionOptions], SetupActionJobStatus>("start_setup_action", options);
export const getSetupActionStatus = (jobId: string) =>
  call<[string], SetupActionJobStatus>("get_setup_action_status", jobId);
