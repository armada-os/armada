import type { GameTweak } from "../types";
import { FOLLOW_STEAM_COMPAT, USE_DEFAULT_COMPAT, compatSelection, resetCompatToolToDefault, resetLaunchOptionsForGame, resolveProfileAppids, snapshotGameCompat, type CompatState } from "./steamCompat";
import { getGameResolution, setGameResolution } from "./steamSettings";

export function gameCompatSelection(settings: GameTweak, state: CompatState | null, defaultTool: string, cached?: string): string {
  return settings.steamCompatTool ?? cached ?? compatSelection(state, defaultTool);
}

// installed answers undefined while the tool lists are unknown.
export function steamCompatSelection(settings: GameTweak, state: CompatState, defaultTool: string, installed?: (tool: string) => boolean | undefined): string {
  const saved = settings.steamCompatTool;
  // A game whose tool is not installed runs on the default, or reads as unset, until it is.
  if (saved && saved !== USE_DEFAULT_COMPAT && saved !== FOLLOW_STEAM_COMPAT && installed && installed(saved) !== true
      && (state.priority < 250 || !state.tool || state.tool === defaultTool)) return saved;
  if (state.priority >= 250 && state.tool) {
    if (saved === state.tool) return saved;
    if ((!saved || saved === USE_DEFAULT_COMPAT) && state.tool === defaultTool) return USE_DEFAULT_COMPAT;
    return state.tool;
  }
  return saved === USE_DEFAULT_COMPAT && defaultTool === FOLLOW_STEAM_COMPAT
    ? USE_DEFAULT_COMPAT : FOLLOW_STEAM_COMPAT;
}

export function gameProfileEnabled(settings: GameTweak, tool: string, resolution: string): boolean {
  if (typeof settings.enabled === "boolean") return settings.enabled;
  if (Object.keys(settings).some((key) => key !== "name")) return true;
  return resolution !== "Default" || !!tool && tool !== USE_DEFAULT_COMPAT && tool !== FOLLOW_STEAM_COMPAT;
}

interface SteamGameSettings {
  readCompat: () => Promise<CompatState | null>;
  readResolution: () => Promise<string>;
  selectCompat: (selection: string) => Promise<void>;
  restoreCompat: (state: CompatState) => Promise<void>;
  writeResolution: (resolution: string) => Promise<void>;
  compatSelection: (state: CompatState) => string;
  persist?: (patch: Pick<GameTweak, "enabled" | "steamCompatTool" | "steamResolution">) => Promise<void>;
}

export async function changeGameProfile(
  settings: GameTweak,
  enabled: boolean,
  steam: SteamGameSettings,
): Promise<Pick<GameTweak, "enabled" | "steamCompatTool" | "steamResolution">> {
  const [compat, resolution] = await Promise.all([steam.readCompat(), steam.readResolution()]);
  if (!compat) throw new Error("Steam compatibility settings are unavailable");
  const patch = {
    enabled,
    steamCompatTool: enabled ? settings.steamCompatTool ?? USE_DEFAULT_COMPAT : steam.compatSelection(compat),
    steamResolution: enabled ? settings.steamResolution ?? "Default" : resolution || "Default",
  };
  await steam.persist?.(patch);
  try {
    await steam.writeResolution(enabled ? patch.steamResolution : "Default");
    // Must be last: undoing this for a shortcut makes Steam use its default Proton until Steam restarts.
    await steam.selectCompat(enabled ? patch.steamCompatTool : USE_DEFAULT_COMPAT);
  } catch (error) {
    const { enabled, steamCompatTool, steamResolution } = settings;
    const restored = await Promise.allSettled([
      steam.restoreCompat(compat),
      steam.persist?.({ enabled, steamCompatTool, steamResolution }),
      steam.writeResolution(resolution || "Default"),
    ]);
    if (restored.some((result) => result.status === "rejected")) {
      throw new Error(`${String(error)}; Steam settings could not be restored`);
    }
    throw error;
  }
  return patch;
}

async function restoreGameSettings(undo: (() => Promise<void>)[]) {
  const results = await Promise.allSettled(undo.map((restore) => restore()));
  if (results.some((result) => result.status === "rejected")) {
    throw new Error("Steam settings could not be restored");
  }
}

interface ResetDefaults {
  pinned?: string[] | null;
  tool: string;
}

async function resetNativeSettings(appid: string, { pinned, tool }: ResetDefaults, mode: "reset" | "delete") {
  const [restoreCompat, resolution] = await Promise.all([
    snapshotGameCompat(appid, pinned?.includes(appid) ? tool : undefined),
    getGameResolution(appid, true),
  ]);
  const undo: (() => Promise<void>)[] = [];
  try {
    undo.push(restoreCompat);
    await resetCompatToolToDefault(appid, pinned);
    undo.push(await resetLaunchOptionsForGame(appid, mode));
    undo.push(() => setGameResolution(appid, resolution));
    await setGameResolution(appid, "Default");
  } catch (error) {
    await rollbackAfterFailure(undo, error);
  }
  return () => restoreGameSettings(undo);
}

async function rollbackAfterFailure(undo: (() => Promise<void>)[], error: unknown): Promise<never> {
  try {
    await restoreGameSettings(undo);
  } catch (restoreError) {
    throw new Error(`${String(error)}. ${String(restoreError)}`);
  }
  throw error;
}

export async function restoreGameProfile(appid: string, defaults: ResetDefaults, persist: () => Promise<void>) {
  const restore = await resetNativeSettings(appid, defaults, "reset");
  try {
    await persist();
  } catch (error) {
    await rollbackAfterFailure([restore], error);
  }
}

const RESET_WORKERS = 10;

export async function deleteGameProfiles(
  profiles: Record<string, GameTweak>,
  defaults: ResetDefaults,
  persist: (removed: string[]) => Promise<void>,
): Promise<{ failures: string[] }> {
  const ids = Object.keys(profiles);
  const active = ids.filter((id) => profiles[id].enabled !== false);
  const resolved = await resolveProfileAppids(active);
  const available = new Set(resolved);
  // Steam has nothing left to reset for an app it no longer knows, e.g. a removed shortcut.
  const removed = ids.filter((id) => profiles[id].enabled === false || !available.has(id));
  const rollback = new Map<string, () => Promise<void>>();
  const failures: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < resolved.length) {
      const id = resolved[next++];
      try {
        rollback.set(id, await resetNativeSettings(id, defaults, "delete"));
        removed.push(id);
      } catch (error) {
        failures.push(`${id}: ${String(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(RESET_WORKERS, resolved.length) }, worker));
  if (removed.length) {
    try {
      await persist(removed);
    } catch (error) {
      await rollbackAfterFailure([...rollback.values()], error);
    }
  }
  return { failures };
}
