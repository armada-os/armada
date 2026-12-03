const GLOBAL_RESOLUTION_KEY = "gamescope_game_resolution_global";
const STEAM_WRITE_GRACE_MS = 5000;
type PendingResolution = { value: string; previous: string[]; expires: number };
let globalResolutionWrite: PendingResolution | undefined;

function reconcileResolution(native: string, pending: PendingResolution): boolean {
  return Date.now() < pending.expires && native !== pending.value
    && (!pending.previous.length || pending.previous.includes(native));
}

function pendingResolution(value: string, native: string | undefined, pending?: PendingResolution): PendingResolution {
  const previous = pending && pending.expires > Date.now() ? [...pending.previous, pending.value] : [];
  if (native !== undefined) previous.push(native);
  return { value, previous, expires: Date.now() + STEAM_WRITE_GRACE_MS };
}

export function getGlobalResolution(): string {
  const native = window.settingsStore?.GetClientSetting?.(GLOBAL_RESOLUTION_KEY)?.[0] || "Default";
  const written = globalResolutionWrite;
  if (written === undefined) return native;
  if (reconcileResolution(native, written)) return written.value;
  globalResolutionWrite = undefined;
  return native;
}

export async function setGlobalResolution(value: string): Promise<string> {
  const setting = window.settingsStore?.GetClientSetting?.(GLOBAL_RESOLUTION_KEY);
  const setter = setting?.[1];
  if (!setter) throw new Error("Steam settings are unavailable");
  const previous = setting?.[0] || "Default";
  await Promise.resolve(setter(value));
  globalResolutionWrite = pendingResolution(value, previous, globalResolutionWrite);
  return value;
}

const resolutionWrites = new Map<string, PendingResolution>();

export async function getGameResolution(appid: string, requireNative = false): Promise<string> {
  const apps = window.SteamClient?.Apps;
  if (requireNative && !apps?.GetResolutionOverrideForApp) throw new Error("Steam resolution settings are unavailable");
  const native = await apps?.GetResolutionOverrideForApp?.(Number(appid)) || "Default";
  const written = resolutionWrites.get(appid);
  if (written === undefined) return native;
  if (reconcileResolution(native, written)) return written.value;
  resolutionWrites.delete(appid);
  return native;
}

export async function setGameResolution(appid: string, value: string): Promise<void> {
  const apps = window.SteamClient?.Apps;
  if (!apps?.SetAppResolutionOverride) throw new Error("Steam resolution settings are unavailable");
  let previous: string | undefined;
  try {
    previous = await apps.GetResolutionOverrideForApp?.(Number(appid)) || "Default";
  } catch {
  }
  await apps.SetAppResolutionOverride(Number(appid), value);
  resolutionWrites.set(appid, pendingResolution(value, previous, resolutionWrites.get(appid)));
}
