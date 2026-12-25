export type { SettingValue } from "../backend";
import type { SettingValue } from "../backend";

export interface EmulatorSettingOption {
  label: string;
  value: SettingValue;
  disabled?: boolean;
}

// What the backend reports when no option matches a setting's several keys.
export const CUSTOM_VALUE = "custom";

export interface EmulatorSettingDefinition {
  key: string;
  label: string;
  category?: string;
  file?: string;
  section?: string;
  property?: string;
  // Instead of property, for a setting that writes several keys.
  properties?: Array<{ section?: string; property: string }>;
  configType?: string;
  options?: EmulatorSettingOption[];
}

export interface EmulatorMetadata {
  id: string;
  name: string;
  system?: string;
  systems?: string[];
  shortSystem?: string;
  summary?: string;
  note?: string;
  icon?: string;
  configType?: string;
  paths?: Record<string, { primary?: boolean } | undefined>;
  settings?: EmulatorSettingDefinition[];
  // The catalog apps that install it, its own id among them.
  appIds?: string[];
}

export interface CommonSetting {
  id: string;
  label: string;
  options: Array<{ label: string; value: string }>;
}

export interface EmulatorEntry extends EmulatorMetadata {
  configFound: boolean;
  // The Optimize switches it has values for.
  optimize?: Array<"resolution" | "quality" | "latency">;
  installed?: boolean;
  installType?: string | null;
  version?: string | null;
  // The release's date, shown with a version that has no number in it, as the Store does.
  date?: string | null;
}

// Installed but never started has no config yet; changing a setting creates it.
// Only while an app installs it: a config left behind by an uninstall does not count.
export const isEditable = (emulator: EmulatorEntry) => !!emulator.installed;

export const toSettingEntries = (settings: EmulatorSettingDefinition[] | undefined): Array<[string, EmulatorSettingDefinition]> =>
  (settings ?? []).map((setting) => [setting.key, setting]);

export const systemName = (emulator: EmulatorMetadata): string =>
  emulator.system || emulator.systems?.join(" / ") || emulator.name;

export const shortSystemName = (emulator: EmulatorMetadata): string => emulator.shortSystem || systemName(emulator);
