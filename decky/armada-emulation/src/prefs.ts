import { useEffect } from "react";
import { createBackupFolder, getPrefs, setPrefs, type Prefs } from "./backend";
import { createStore } from "./store";

const cached = createStore<Prefs | null>(null);
let loading: Promise<Prefs> | null = null;

const publish = (prefs: Prefs) => {
  cached.set(prefs);
  return prefs;
};

export function loadPrefs(): Promise<Prefs> {
  const prefs = cached.get();
  if (prefs) return Promise.resolve(prefs);
  loading ??= getPrefs().then(publish).finally(() => {
    loading = null;
  });
  return loading;
}

export const savePrefs = (changes: Partial<Prefs>, optimizeInstalled = false) => setPrefs(changes, optimizeInstalled).then(publish);
export const newBackupFolder = (parent: string, name: string) => createBackupFolder(parent, name).then(publish);

// The Optimize switches, with their preference and labels.
export const SWITCHES = [
  { name: "resolution", pref: "optimizeResolution", label: "settings.optimizeResolution", short: "editor.optimizeResolution", description: "settings.optimizeResolutionDescription" },
  { name: "quality", pref: "optimizeQuality", label: "settings.optimizeQuality", short: "editor.optimizeQuality", description: "settings.optimizeQualityDescription" },
  { name: "latency", pref: "optimizeLatency", label: "settings.optimizeLatency", short: "editor.optimizeLatency", description: "settings.optimizeLatencyDescription" },
] as const;

export function usePrefs(): Prefs | null {
  useEffect(() => {
    loadPrefs().catch(() => {});
  }, []);
  return cached.use();
}
