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
  summary?: string;
  note?: string;
  icon?: string;
  configType?: string;
  paths?: Record<string, { primary?: boolean } | undefined>;
  settings?: EmulatorSettingDefinition[];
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
}

// Installed but never started has no config yet; changing a setting creates it.
export const isEditable = (emulator: EmulatorEntry) => emulator.configFound || !!emulator.installed;

export const toSettingEntries = (settings: EmulatorSettingDefinition[] | undefined): Array<[string, EmulatorSettingDefinition]> =>
  (settings ?? []).map((setting) => [setting.key, setting]);

export const systemName = (emulator: EmulatorMetadata): string =>
  emulator.system || emulator.systems?.join(" / ") || emulator.name;
