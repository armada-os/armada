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

// Which configs exist changes as emulators are installed and run, so this loads fresh.
export function useEmulatorCatalog(): EmulatorCatalog {
  const [catalog, setCatalog] = useState<EmulatorCatalog>({ emulators: null, common: [], error: null });

  useEffect(() => {
    let cancelled = false;
    getEmulatorCatalog()
      .then((loaded) => {
        if (cancelled) return;
        const emulators = (loaded.emulators as EmulatorEntry[])
          .filter((emulator) => emulator?.id && emulator.name)
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
        setCatalog({ emulators, common: loaded.common as CommonSetting[], error: null });
      })
      .catch((error) => !cancelled && setCatalog({ emulators: [], common: [], error: errorText(error) }));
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
