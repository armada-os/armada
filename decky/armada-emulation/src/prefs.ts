import { useEffect, useState } from "react";
import { createBackupFolder, getPrefs, setPrefs, type Prefs } from "./backend";

// Module scope: the QAM remounts the panel constantly, and the settings page
// and Apps tab read the same values.
let cached: Prefs | null = null;
let loading: Promise<Prefs> | null = null;
const listeners = new Set<(prefs: Prefs) => void>();

const publish = (prefs: Prefs) => {
  cached = prefs;
  listeners.forEach((listener) => listener(prefs));
  return prefs;
};

export function loadPrefs(): Promise<Prefs> {
  if (cached) return Promise.resolve(cached);
  loading ??= getPrefs().then(publish).finally(() => {
    loading = null;
  });
  return loading;
}

export const savePrefs = (changes: Partial<Prefs>) => setPrefs(changes).then(publish);

// The Optimize switches, with their preference and labels.
export const SWITCHES = [
  { name: "resolution", pref: "optimizeResolution", label: "settings.optimizeResolution", short: "editor.optimizeResolution", description: "settings.optimizeResolutionDescription" },
  { name: "quality", pref: "optimizeQuality", label: "settings.optimizeQuality", short: "editor.optimizeQuality", description: "settings.optimizeQualityDescription" },
  { name: "latency", pref: "optimizeLatency", label: "settings.optimizeLatency", short: "editor.optimizeLatency", description: "settings.optimizeLatencyDescription" },
] as const;
export const newBackupFolder = (parent: string, name: string) => createBackupFolder(parent, name).then(publish);

export function usePrefs(): Prefs | null {
  const [prefs, setState] = useState(cached);
  useEffect(() => {
    listeners.add(setState);
    loadPrefs().catch(() => {});
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return prefs;
}
