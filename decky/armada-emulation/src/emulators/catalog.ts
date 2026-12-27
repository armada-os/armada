import { useEffect, useState } from "react";
import { getEmulationDefinitions, getEmulatorCatalog } from "../backend";
import { errorText } from "../armada-apps/lib/errors";
import type { CommonSetting, EmulatorEntry, EmulatorMetadata } from "./types";

export interface EmulatorCatalog {
  emulators: EmulatorEntry[] | null;
  common: CommonSetting[];
  error: string | null;
}

let definitions: Promise<EmulatorMetadata[]> | null = null;

// The defs ship with the plugin, so one load serves the whole session.
export function emulatorDefinitions(): Promise<EmulatorMetadata[]> {
  definitions ??= getEmulationDefinitions()
    .then((defs) => ((defs?.emulators ?? []) as EmulatorMetadata[]).filter((emulator) => emulator?.id && emulator.name))
    .catch((error) => {
      definitions = null;
      throw error;
    });
  return definitions;
}

// The last one loaded: the page opens with it while a fresh one loads.
let last: EmulatorCatalog | null = null;

const loadCatalog = async (): Promise<EmulatorCatalog> => {
  const loaded = await getEmulatorCatalog();
  const emulators = (loaded.emulators as EmulatorEntry[])
    .filter((emulator) => emulator?.id && emulator.name)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const next = { emulators, common: loaded.common as CommonSetting[], error: null };
  if (!last || JSON.stringify(next) !== JSON.stringify(last)) last = next;
  return last;
};

let preloaded = false;

// Once per session, ahead of the first time the settings page opens.
export function preloadCatalog() {
  if (preloaded || last) return;
  preloaded = true;
  void loadCatalog().catch(() => {});
}

// Which configs exist changes as emulators are installed and run, so every visit loads it again.
export function useEmulatorCatalog(): EmulatorCatalog {
  const [catalog, setCatalog] = useState<EmulatorCatalog>(() => last ?? { emulators: null, common: [], error: null });

  useEffect(() => {
    let cancelled = false;
    loadCatalog()
      .then((loaded) => !cancelled && setCatalog(loaded))
      .catch((error) => !cancelled && setCatalog((current) => (current.emulators ? current : { emulators: [], common: [], error: errorText(error) })));
    return () => {
      cancelled = true;
    };
  }, []);

  return catalog;
}

// The def ids alone: enough to know which apps have settings.
export function useEmulatorIds(): Set<string> {
  const [ids, setIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    let cancelled = false;
    emulatorDefinitions()
      .then((emulators) => !cancelled && setIds(new Set(emulators.map((emulator) => emulator.id))))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return ids;
}
