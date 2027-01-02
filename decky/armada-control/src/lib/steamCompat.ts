import {
  defaultWindowsCompatTool,
  type CompatTool,
} from "./protonPolicy";
import { readCompatTools } from "./compatTools";
import { isRemovedComponent } from "./removedComponents";
import { getCompatManagerTools } from "./compatManager";
import { runGameSettingsMutation } from "./gameSettingsQueue";
import type { GameTweak, InstalledGame, LaunchPlugin, StandIn } from "../types";
import { isManagedType, isShortcutType, localGameById, readLibrary } from "./steamLibrary";
export { isManagedType, isShortcutType };
export {
  defaultWindowsCompatTool,
} from "./protonPolicy";
export type { CompatTool } from "./protonPolicy";

export interface CompatState {
  tool: string;
  priority: number;
}

type CompatRoute = "windows" | "linux";

const apps = () => window.SteamClient?.Apps;

export const USE_DEFAULT_COMPAT = "__armada_default__";
export const FOLLOW_STEAM_COMPAT = "__steam_default__";
let windowsCompatTool = "";
const lateMigration = new Map<string, string>();
let compatPolicyRevision = 0;
let windowsCompatDefaults: string[] = [];
let autoApplyCompat = true;
const handledAppids = new Set<string>();
let handledHistoryLoaded: boolean | undefined;
let finishHandledHistory = () => {};
const handledHistoryReady = new Promise<void>((resolve) => { finishHandledHistory = resolve; });
let handledSaveQueue: Promise<void> = Promise.resolve();
const explicitCompatAppids = new Set<string>();
type GameCompatProfile = Pick<GameTweak, "enabled" | "steamCompatTool">;
const gameCompatProfiles = new Map<string, GameCompatProfile>();
// Keep choices made while the startup configuration is still loading.
let pendingPolicy: {
  tool?: string;
  autoApply?: boolean;
  replaceGames?: boolean;
  games: Array<[string, GameCompatProfile | null]>;
} | null = { games: [] };
let protonToolsCache: CompatTool[] = [];
let protonToolsCachedAt = 0;
let protonToolsRequest: Promise<CompatTool[]> | null = null;
const STEAM_WRITE_GRACE_MS = 5000;
type PendingCompat = { value: CompatState; previous: CompatState[]; expires: number };
const compatWrites = new Map<string, PendingCompat>();
const compatListeners = new Map<string, Set<(state: CompatState | null) => void>>();
const detailsRequests = new Map<string, Promise<any>>();
const failedMigrations = new Map<string, { previousTool: string; state: CompatState | null }>();

function compatState(appid: string, details: any): CompatState | null {
  let state = typeof details?.strCompatToolName === "string" ? { tool: details.strCompatToolName, priority: Number(details.nCompatToolPriority || 0) } : null;
  // A pin to a tool Armada Store removed this session reads as Steam reports it after a restart.
  if (state && isRemovedComponent("proton", state.tool)) state = { tool: "", priority: 0 };
  const written = compatWrites.get(appid);
  if (!written) return state;
  const matches = (first: CompatState, second: CompatState) =>
    first.priority < 250 ? second.priority < 250 : second.priority >= 250 && first.tool === second.tool;
  const stale = state && (!written.previous.length || written.previous.some((previous) => matches(previous, state)));
  if (Date.now() < written.expires && (!state || stale) && !(state && matches(written.value, state))) {
    return written.value.priority < 250 && state ? { ...state, priority: 0 } : written.value;
  }
  compatWrites.delete(appid);
  return state;
}

export function subscribeCompatState(appid: string, listener: (state: CompatState | null) => void): () => void {
  const listeners = compatListeners.get(appid) || new Set();
  compatListeners.set(appid, listeners);
  listeners.add(listener);
  let subscribed = true;
  const handle = apps()?.RegisterForAppDetails?.(Number(appid), (details: any) => {
    if (!details) return;
    // Native callbacks can arrive after Steam has already replaced their snapshot.
    void Promise.resolve().then(() => {
      if (!subscribed) return;
      const current = appDetails(appid);
      listener(compatState(appid, typeof current?.strCompatToolName === "string" ? current : details));
    });
  });
  return () => {
    subscribed = false;
    listeners.delete(listener);
    if (!listeners.size) compatListeners.delete(appid);
    handle?.unregister?.();
  };
}

export function setWindowsCompatTool(toolName: string | undefined): void {
  lateMigration.clear();
  windowsCompatTool = toolName || "";
  if (pendingPolicy) pendingPolicy.tool = windowsCompatTool;
  compatPolicyRevision++;
}

export function getCompatPolicyRevision(): number {
  return compatPolicyRevision;
}

// A saved default can name a tool a later release stopped shipping.
async function effectiveWindowsCompatTool(missing?: string): Promise<string> {
  if (windowsCompatTool === FOLLOW_STEAM_COMPAT) return FOLLOW_STEAM_COMPAT;
  const tools = (await getProtonTools()).filter((tool) => tool.id !== missing);
  if (!tools.length) return "";
  if (windowsCompatTool && tools.some((tool) => tool.id === windowsCompatTool)) return windowsCompatTool;
  return defaultWindowsCompatTool(tools, windowsCompatDefaults);
}

// Steam keeps reporting stale details for an app whose tool went missing, so a write
// to one can never be confirmed; take the call at its word.
async function repinToTool(appid: string, tool: string): Promise<boolean> {
  // The tool can be removed while the write waits its turn.
  if (isRemovedComponent("proton", tool)) return false;
  try {
    await specifyCompatTool(appid, tool);
  } catch (error) {
    return false;
  }
  markCompatHandled(appid);
  return true;
}

export function configureCompatPolicy(
  toolName: string | undefined,
  autoApply: boolean,
  appids: string[],
  defaults: string[] = [],
  games: Record<string, GameTweak> = {},
): void {
  const pending = pendingPolicy;
  pendingPolicy = null;
  if (pending) {
    toolName = pending.tool ?? toolName;
    autoApply = pending.autoApply ?? autoApply;
    appids = [...appids, ...handledAppids];
    games = { ...(pending.replaceGames ? {} : games) };
    for (const [appid, patch] of pending.games) {
      if (patch) games[appid] = { ...games[appid], ...patch };
      else delete games[appid];
    }
  }
  setWindowsCompatTool(toolName);
  windowsCompatDefaults = defaults.map(String).filter(Boolean);
  autoApplyCompat = autoApply;
  setGameCompatProfiles(games);
  handledAppids.clear();
  for (const appid of appids) {
    const id = String(appid);
    if (/^\d+$/.test(id)) handledAppids.add(id);
  }
}

export function setGameCompatProfiles(games: Record<string, GameTweak>): void {
  if (pendingPolicy) {
    pendingPolicy.replaceGames = true;
    pendingPolicy.games = [];
  }
  explicitCompatAppids.clear();
  gameCompatProfiles.clear();
  for (const [appid, game] of Object.entries(games)) {
    updateGameCompatProfile(appid, { enabled: game.enabled, steamCompatTool: game.steamCompatTool });
  }
}

export function updateGameCompatProfile(appid: string, patch: GameCompatProfile | null): void {
  pendingPolicy?.games.push([appid, patch ? { ...patch } : null]);
  if (!patch) {
    gameCompatProfiles.delete(appid);
    explicitCompatAppids.delete(appid);
    return;
  }
  const game = { ...gameCompatProfiles.get(appid), ...patch };
  gameCompatProfiles.set(appid, game);
  if (game.enabled !== false && game.steamCompatTool && game.steamCompatTool !== USE_DEFAULT_COMPAT) {
    explicitCompatAppids.add(appid);
  } else {
    explicitCompatAppids.delete(appid);
  }
}

export function setAutoApplyCompat(enabled: boolean): void {
  autoApplyCompat = enabled;
  if (pendingPolicy) pendingPolicy.autoApply = enabled;
}

export function handledGameAppids(): string[] {
  return Array.from(handledAppids).sort((a, b) => Number(a) - Number(b));
}

export function initializeHandledGames(appids: string[] | null): void {
  if (handledHistoryLoaded !== undefined) return;
  handledHistoryLoaded = appids !== null;
  for (const appid of appids || []) {
    const id = String(appid);
    if (/^\d+$/.test(id)) handledAppids.add(id);
  }
  finishHandledHistory();
}

export function persistHandledGames(save: (appids: string[]) => Promise<unknown>): Promise<void> {
  const request = handledSaveQueue.then(async () => {
    // An early edit must not replace history that has not loaded yet.
    await handledHistoryReady;
    if (handledHistoryLoaded) await save(handledGameAppids());
  });
  handledSaveQueue = request.catch(() => {});
  return request;
}

export function markCompatHandled(appid: string): boolean {
  const size = handledAppids.size;
  handledAppids.add(appid);
  return handledAppids.size !== size;
}

// Steam keeps listing a tool Armada Store removed until it restarts.
function withoutRemovedTools(tools: CompatTool[]): CompatTool[] {
  return tools.filter((tool) => !isRemovedComponent("proton", tool.id));
}

export async function getProtonTools(refresh = false): Promise<CompatTool[]> {
  return withoutRemovedTools(await listProtonTools(refresh));
}

async function listProtonTools(refresh: boolean): Promise<CompatTool[]> {
  if (!refresh && protonToolsCache.length && Date.now() - protonToolsCachedAt < 5000) return protonToolsCache;
  if (protonToolsRequest) return protonToolsRequest;
  protonToolsRequest = (async () => {
    try {
      // Steam exposes Proton globally; per-app Linux runtimes only appear in available tools.
      const tools = await readCompatTools(window.SteamClient, getCompatManagerTools);
      if (tools.length) {
        protonToolsCache = tools;
        protonToolsCachedAt = Date.now();
      }
      return tools.length ? tools : protonToolsCache;
    } catch (error) {
      return protonToolsCache;
    } finally {
      protonToolsRequest = null;
    }
  })();
  return protonToolsRequest;
}

// A game's supported tools per Steam's OS filtering (Proton, plus SLR for a Linux depot); for the per-game picker.
export async function getAppCompatTools(appid: string): Promise<CompatTool[]> {
  try {
    return withoutRemovedTools(await readCompatTools(window.SteamClient, getCompatManagerTools, Number(appid)));
  } catch (error) {
    return [];
  }
}

function appDetails(appid: string): any {
  try {
    return window.appDetailsStore?.GetAppDetails?.(Number(appid)) || null;
  } catch (error) {
    return null;
  }
}

export async function resolveCompatState(appid: string): Promise<CompatState | null> {
  return compatState(appid, await resolveCompatDetails(appid));
}

export function compatSelection(state: CompatState | null, defaultTool?: string): string {
  if (!state || !state.tool || state.priority < 250) return FOLLOW_STEAM_COMPAT;
  return state.tool === (defaultTool || windowsCompatTool) ? USE_DEFAULT_COMPAT : state.tool;
}

export async function specifyCompatTool(appid: string, toolName: string): Promise<void> {
  const store = apps();
  if (!store?.SpecifyCompatTool) throw new Error("Steam compatibility settings are unavailable");
  const tool = toolName === FOLLOW_STEAM_COMPAT ? "" : toolName;
  const details = appDetails(appid);
  const native = typeof details?.strCompatToolName === "string"
    ? { tool: details.strCompatToolName, priority: Number(details.nCompatToolPriority || 0) } : null;
  const pending = compatWrites.get(appid);
  const previous = pending && pending.expires > Date.now() ? [...pending.previous, pending.value] : [];
  if (native) previous.push(native);
  await store.SpecifyCompatTool(Number(appid), tool);
  // Steam can acknowledge the write before its details cache changes.
  const state = { tool, priority: tool ? 250 : 0 };
  compatWrites.set(appid, { value: state, previous, expires: Date.now() + STEAM_WRITE_GRACE_MS });
  for (const listener of compatListeners.get(appid) || []) listener(state);
}

export async function selectCompatTool(appid: string, selection: string, saved?: string): Promise<void> {
  const savedTool = saved && saved !== FOLLOW_STEAM_COMPAT && saved !== USE_DEFAULT_COMPAT;
  // Writing an empty tool makes Steam run a shortcut with its default Proton. To avoid that and allow
  // native games to launch normally, nothing is written for a shortcut that has no tool.
  if (selection === FOLLOW_STEAM_COMPAT && !savedTool && isShortcutType(await resolveOverviewType(appid))) {
    const state = await resolveCompatState(appid);
    if (!state) throw new Error("Steam compatibility settings are unavailable");
    if (state.priority < 250) return;
  }
  await specifyCompatTool(appid, selection);
}

const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function requestAppDetails(appid: string): void {
  // Not in @decky/ui's type defs (incomplete); exists on the runtime store.
  try {
    (window.appDetailsStore as any)?.RequestAppDetails?.(Number(appid));
  } catch (error) {
  }
}

// Absolute path: launch options run via a shell without /usr/libexec on PATH.
const LAUNCH_WRAPPER = "/usr/libexec/armada/armada-game-launch";
const COMMAND_TOKEN = "%command%";
const DEFAULT_LAUNCH_OPTIONS = `${LAUNCH_WRAPPER} ${COMMAND_TOKEN}`;

const launcherWord = `(?:${LAUNCH_WRAPPER}|"${LAUNCH_WRAPPER}"|'${LAUNCH_WRAPPER}')`;
const standaloneLauncher = new RegExp(`^${launcherWord}$`);

let pluginLaunchWrappers = new Set<string>();
let pluginWrapperRevision = 0;

export function setPluginLaunchWrappers(plugins: LaunchPlugin[]): void {
  const next = new Set(plugins.flatMap(({ wrappers }) =>
    wrappers.flatMap(path => [path, `"${path}"`, `'${path}'`])));
  // Games already checked can still hold a newly declared wrapper.
  if ([...next].some(token => !pluginLaunchWrappers.has(token))) pluginWrapperRevision++;
  pluginLaunchWrappers = next;
}

// Only remove complete words in the command prefix. Quoted values and game arguments belong to the user.
function stripPluginWrappers(prefix: string): string {
  if (!pluginLaunchWrappers.size) return prefix;
  const words = /[;&|\n]|(?:[^\s"'\\;&|]|\\.|"(?:[^"\\]|\\.)*"|'[^']*')+/g;
  let cleaned = "";
  let offset = 0;
  for (const match of prefix.matchAll(words)) {
    const token = match[0];
    if (/^[;&|\n]$/.test(token)) {
      cleaned = "";
      offset = 0;
    } else if (pluginLaunchWrappers.has(token)) {
      cleaned += prefix.slice(offset, match.index);
      offset = match.index + token.length;
      while (prefix[offset] === " " || prefix[offset] === "\t") offset++;
    }
  }
  return cleaned + prefix.slice(offset);
}

export function wrapLaunchOptions(current: string): string | null {
  const opts = current || "";
  const trimmed = opts.trim();
  if (!trimmed || standaloneLauncher.test(trimmed)) return DEFAULT_LAUNCH_OPTIONS;
  const command = opts.indexOf(COMMAND_TOKEN);
  if (command < 0) {
    if (opts.includes(LAUNCH_WRAPPER)) return null;
    return `${DEFAULT_LAUNCH_OPTIONS} ${opts}`;
  }
  const original = opts.slice(0, command);
  const prefix = stripPluginWrappers(original);
  if (prefix.includes(LAUNCH_WRAPPER)) return prefix === original ? null : prefix + opts.slice(command);
  const tail = opts.slice(command + COMMAND_TOKEN.length);
  if (prefix && !/[\s("';&|]$/.test(prefix)) return null;
  return prefix + DEFAULT_LAUNCH_OPTIONS + tail;
}

async function resolveCompatDetails(appid: string): Promise<any> {
  const cached = appDetails(appid);
  if (typeof cached?.strCompatToolName === "string") return cached;
  const pending = detailsRequests.get(appid);
  if (pending) return pending;
  const request = (async () => {
    const waiter = waitForAppDetails(appid, (details) => typeof details.strCompatToolName === "string", 1500, 250);
    requestAppDetails(appid);
    const loaded = await waiter.promise || appDetails(appid);
    return typeof loaded?.strCompatToolName === "string" ? loaded : null;
  })();
  detailsRequests.set(appid, request);
  try {
    return await request;
  } finally {
    if (detailsRequests.get(appid) === request) detailsRequests.delete(appid);
  }
}

// appDetailsStore can retain the value from before a shortcut edit.
async function resolveCurrentLaunchOptions(appid: string): Promise<any> {
  const waiter = waitForAppDetails(appid, (details) => typeof details.strLaunchOptions === "string", 1500, 250);
  requestAppDetails(appid);
  return waiter.promise;
}

function resolveSettledCompatDetails(appid: string): Promise<any> {
  return waitForAppDetails(appid, (details) => typeof details.strCompatToolName === "string", 1500, 250, true).promise;
}

// Polls because overviews load a beat after plugin init.
async function resolveOverviewType(appid: string): Promise<number | null> {
  for (let i = 0; i < 5; i++) {
    try {
      const type = (window as any).appStore?.GetAppOverviewByAppID?.(Number(appid))?.app_type;
      if (type != null) return type;
    } catch (error) {
    }
    await delay(1000);
  }
  return null;
}

async function resolveCompatRoute(currentTool: string): Promise<CompatRoute | null> {
  if (!currentTool) return "linux";
  const protonTools = await getProtonTools();
  if (!protonTools.length) return null;
  return protonTools.some((tool) => tool.id === currentTool) ? "windows" : "linux";
}

function waitForAppDetails(
  appid: string,
  accepts: (details: any) => boolean,
  timeoutMs = 1000,
  refreshMs = 0,
  settleEmpty = false,
): { promise: Promise<any>; cancel: () => void } {
  let cancel = () => {};
  const promise = new Promise<any>((resolve) => {
    const store = apps();
    if (!store?.RegisterForAppDetails) {
      resolve(null);
      return;
    }
    let done = false;
    let handle: any;
    let timeout: number | undefined;
    let refresh: number | undefined;
    let emptyTimer: number | undefined;
    let unregisterPending = false;
    const finish = (details: any) => {
      if (done) return;
      done = true;
      if (timeout !== undefined) window.clearTimeout(timeout);
      if (refresh !== undefined) window.clearInterval(refresh);
      if (emptyTimer !== undefined) window.clearTimeout(emptyTimer);
      if (handle) {
        try {
          handle.unregister?.();
        } catch (error) {
        }
      } else {
        unregisterPending = true;
      }
      resolve(details || null);
    };
    cancel = () => finish(null);
    const accept = (details: any) => {
      if (!details || !accepts(details)) return;
      if (!settleEmpty || String(details.strCompatToolName || "")) {
        finish(details);
      } else if (emptyTimer === undefined) {
        emptyTimer = window.setTimeout(() => finish(details), 500);
      }
    };
    try {
      handle = store.RegisterForAppDetails(Number(appid), accept);
      if (unregisterPending) handle?.unregister?.();
    } catch (error) {
      finish(null);
      return;
    }
    if (!done) {
      timeout = window.setTimeout(() => finish(null), timeoutMs);
      if (refreshMs > 0) refresh = window.setInterval(() => requestAppDetails(appid), refreshMs);
    }
  });
  return { promise, cancel };
}

async function clearCompatToolAndResolveRoute(appid: string): Promise<CompatRoute | null> {
  const waiter = waitForAppDetails(
    appid,
    (details) => typeof details.strCompatToolName === "string" && Number(details.nCompatToolPriority || 0) < 250,
    5000,
    250,
    true,
  );
  try {
    await specifyCompatTool(appid, "");
  } catch (error) {
    waiter.cancel();
    return null;
  }
  requestAppDetails(appid);
  const details = await waiter.promise;
  if (!details) return null;
  return resolveCompatRoute(String(details.strCompatToolName || ""));
}

async function applyCompatDefaultForRoute(appid: string, route: CompatRoute | null): Promise<boolean> {
  if (windowsCompatTool === FOLLOW_STEAM_COMPAT) return repinToTool(appid, "");
  if (route === null) return false;
  if (route === "linux") {
    markCompatHandled(appid);
    return true;
  }
  const tool = await effectiveWindowsCompatTool();
  if (!tool) return false;
  return repinToTool(appid, tool);
}

export async function applyLaunchWrapperToGame(appid: string, active = () => true): Promise<boolean> {
  if (!active() || !localGameById(appid)) return false;
  const details = await resolveCurrentLaunchOptions(appid);
  if (!details || !active() || !localGameById(appid)) return false;
  const next = wrapLaunchOptions(String(details.strLaunchOptions || ""));
  if (next === null) return true;
  const store = apps();
  if (!store?.SetAppLaunchOptions) return false;
  try {
    await store.SetAppLaunchOptions(Number(appid), next);
    return true;
  } catch (error) {
    return false;
  }
}

export async function snapshotGameCompat(appid: string, knownPin?: string): Promise<() => Promise<void>> {
  if (isNonSteamApp(appid)) return async () => {};
  const state = await resolveCompatState(appid);
  if (!state) throw new Error("Steam compatibility settings are unavailable");
  const wasHandled = handledAppids.has(appid);
  const tool = state.priority >= 250 ? state.tool : knownPin || "";
  return async () => {
    await specifyCompatTool(appid, tool);
    if (!wasHandled) handledAppids.delete(appid);
  };
}

export async function resetLaunchOptionsForGame(appid: string, mode: "reset" | "delete"): Promise<() => Promise<void>> {
  const type = await resolveOverviewType(appid);
  const shortcut = isShortcutType(type);
  if (shortcut && mode === "delete") return async () => {};
  const store = apps();
  if ((!shortcut && !isManagedType(type)) || !store?.SetAppLaunchOptions) {
    throw new Error("Steam launch options are unavailable");
  }
  const details = await resolveCurrentLaunchOptions(appid);
  if (typeof details?.strLaunchOptions !== "string" || (shortcut && !localGameById(appid)?.nonSteam)) {
    throw new Error("Steam launch options are unavailable");
  }
  const options = details.strLaunchOptions;
  const next = shortcut ? wrapLaunchOptions(options) : DEFAULT_LAUNCH_OPTIONS;
  if (next === null || next === options) return async () => {};
  for (let attempt = 1; ; attempt++) {
    try {
      await store.SetAppLaunchOptions(Number(appid), next);
      break;
    } catch (error) {
      if (shortcut || attempt >= 3) throw error;
      await delay(500);
    }
  }
  return async () => { await store.SetAppLaunchOptions(Number(appid), options); };
}

async function applyWindowsCompatDefault(appid: string): Promise<boolean> {
  const oldTool = lateMigration.get(appid);
  if (!oldTool && handledAppids.has(appid)) return true;
  const state = oldTool
    ? compatState(appid, await resolveSettledCompatDetails(appid))
    : await resolveCompatState(appid);
  if (!state) return false;
  if (oldTool && lateMigration.has(appid)) {
    if (state.priority >= 250 && state.tool === oldTool && !(await repinToTool(appid, windowsCompatTool))) return false;
    lateMigration.delete(appid);
    if (handledAppids.has(appid)) return true;
  }
  if (!autoApplyCompat || handledHistoryLoaded === false || windowsCompatTool === FOLLOW_STEAM_COMPAT || state.priority >= 250) {
    markCompatHandled(appid);
    return true;
  }
  const route = await resolveCompatRoute(state.tool);
  return applyCompatDefaultForRoute(appid, route);
}

function needsCompat(appid: string): boolean {
  return !explicitCompatAppids.has(appid) && (!handledAppids.has(appid) || lateMigration.has(appid));
}

async function applyGamePolicy(appid: string, active: () => boolean, wrapped: Set<string>, wrapOnly: boolean): Promise<void> {
  const game = localGameById(appid);
  if (!game) return;
  // Settle before taking the queue so concurrent reads do not serialize.
  const applyCompat = !wrapOnly && !game.nonSteam && needsCompat(appid)
    && (lateMigration.has(appid) || !!(await resolveSettledCompatDetails(appid)));
  await runGameSettingsMutation(async () => {
    if (!wrapped.has(appid) && await applyLaunchWrapperToGame(appid, active)) wrapped.add(appid);
    if (applyCompat && active() && needsCompat(appid) && localGameById(appid)?.nonSteam === false) {
      await applyWindowsCompatDefault(appid);
    }
  }, "background");
}

// Steam reports an unresolvable tool as unset, so oldTool matches nothing; pinnedAppids carries those games.
export async function migrateWindowsCompatTool(
  appids: string[],
  oldTool: string,
  newTool: string,
  pinnedAppids?: string[] | null,
): Promise<void> {
  if (!oldTool || oldTool === newTool && !failedMigrations.size) return;
  if (newTool !== FOLLOW_STEAM_COMPAT) {
    const protonTools = await getProtonTools();
    if (!protonTools.some((tool) => tool.id === newTool)) throw new Error("Steam compatibility settings are unavailable");
  }
  setWindowsCompatTool(newTool);
  const pinned = pinnedAppids ? new Set(pinnedAppids.map(String)) : null;
  const failures: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < appids.length) {
      const appid = appids[next++];
      if (explicitCompatAppids.has(appid)) { failedMigrations.delete(appid); continue; }
      const retry = failedMigrations.get(appid);
      if (oldTool === newTool && !retry) continue;
      let state: CompatState | null = null;
      try {
        const type = await resolveOverviewType(appid);
        // No overview after polling: Steam no longer knows the app, e.g. a profile for a removed shortcut.
        if (!isManagedType(type)) { failedMigrations.delete(appid); continue; }
        state = await resolveCompatState(appid);
        if (!state) throw new Error("Steam game details are unavailable");
        if (retry?.state) {
          if (state.priority !== retry.state.priority || state.tool !== retry.state.tool) {
            failedMigrations.delete(appid);
            continue;
          }
        } else if (pinned?.has(appid) && state.priority < 250) {
          // Pinned to the missing saved tool; one the client can resolve follows the rules below.
        } else if ((retry?.previousTool || oldTool) === FOLLOW_STEAM_COMPAT) {
          if (state.priority >= 250 || await resolveCompatRoute(state.tool) !== "windows") continue;
        } else if (state.priority < 250 || state.tool !== (retry?.previousTool || oldTool)) {
          continue;
        }
        let applied = false;
        for (let attempt = 0; attempt < 3 && !applied; attempt++) {
          applied = await repinToTool(appid, newTool === FOLLOW_STEAM_COMPAT ? "" : newTool);
        }
        if (!applied) throw new Error("Could not apply the global compatibility tool");
        failedMigrations.delete(appid);
      } catch (error) {
        failedMigrations.set(appid, { previousTool: retry?.previousTool || oldTool, state });
        failures.push(`${appid}: ${String(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(10, appids.length) }, worker));
  if (failures.length) throw new Error(failures.join("\n"));
}

export async function resetCompatToolToDefault(appid: string, pinnedAppids?: string[] | null): Promise<string> {
  const type = await resolveOverviewType(appid);
  // A shortcut has no Armada default, and its tool (Proton, Lepton) is often what makes it launch.
  if (isShortcutType(type)) return "";
  if (!isManagedType(type)) throw new Error("Steam game details are unavailable");
  const tool = await effectiveWindowsCompatTool();
  if (tool === FOLLOW_STEAM_COMPAT) {
    await specifyCompatTool(appid, "");
    markCompatHandled(appid);
    return "";
  }
  // Clearing first needs a default to put back and a known pin state; null is unknown.
  if (!tool || pinnedAppids === null) throw new Error("Steam compatibility settings are unavailable");
  const current = await resolveCompatState(appid);
  if (current?.priority && current.priority >= 250 && current.tool === tool) return tool;
  // A dangling pin reads as unset, so clearing it first would route the game as Linux.
  if (pinnedAppids?.includes(appid)) {
    if (!(await repinToTool(appid, tool))) throw new Error("Could not apply the global compatibility tool");
    return tool;
  }
  const route = await clearCompatToolAndResolveRoute(appid);
  if (!(await applyCompatDefaultForRoute(appid, route))) throw new Error("Could not apply the global compatibility tool");
  return route === "windows" ? tool : "";
}

export function isNonSteamApp(appid: string): boolean {
  try {
    return isShortcutType(window.appStore?.GetAppOverviewByAppID?.(Number(appid))?.app_type);
  } catch (error) {
    return false;
  }
}

export async function resolveProfileAppids(appids: string[]): Promise<string[]> {
  const games: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < appids.length) {
      const appid = appids[next++];
      const type = await resolveOverviewType(appid);
      if (isManagedType(type) || isShortcutType(type)) games.push(appid);
    }
  };
  await Promise.all(Array.from({ length: Math.min(10, appids.length) }, worker));
  return games;
}

export async function sweepInstalledGames(games: { appid: string }[], active = () => true, wrapOnly = false, wrapped = new Set<string>()): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (active() && next < games.length) {
      const { appid } = games[next++];
      await applyGamePolicy(appid, active, wrapped, wrapOnly);
    }
  };
  await Promise.all(Array.from({ length: Math.min(10, games.length) }, worker));
}

function profileTool(appid: string): string | undefined {
  const tool = explicitCompatAppids.has(appid) ? gameCompatProfiles.get(appid)?.steamCompatTool : undefined;
  return tool && tool !== FOLLOW_STEAM_COMPAT ? tool : undefined;
}

// Steam reports a pin to a removed tool as unset and cannot launch the game; a profile keeps its tool until it returns.
// A game moved to the default while its pin was missing is remembered in standIns and moves back when the tool returns.
export async function reconcileToolPins(
  loadPins: () => Promise<Record<string, string>>,
  standIns: Record<string, StandIn> = {},
  saveStandIns?: () => Promise<unknown>,
): Promise<boolean> {
  const [pins, found] = await Promise.all([loadPins(), listProtonTools(false)]);
  // Steam can list only some tools early in startup; a repin made then would stick.
  // A default Armada Store removed counts as listed here, or repairs would wait for it.
  if (!found.length || windowsCompatDefaults.length && !found.some((tool) => tool.id === windowsCompatDefaults[0])) return false;
  const tools = withoutRemovedTools(found);
  const listed = (id: string) => tools.some((tool) => tool.id === id);
  const runtime = (id: string | undefined) => !!id && /^steamlinuxruntime/i.test(id);
  let finished = true;
  // Steam runs unpinned games with its own default ("0"); one naming a removed tool cannot launch them.
  const steamDefault = pins["0"];
  const settings = window.SteamClient?.Settings;
  const replacement = defaultWindowsCompatTool(tools, windowsCompatDefaults);
  if (steamDefault && !runtime(steamDefault) && !listed(steamDefault) && replacement && settings?.SpecifyGlobalCompatTool) {
    await runGameSettingsMutation(() => settings.SpecifyGlobalCompatTool(replacement), "background")
      .catch(() => { finished = false; });
  }
  const queue = new Set([
    ...Object.keys(pins).filter((appid) => appid !== "0" && !runtime(pins[appid]) && !listed(pins[appid])),
    ...[...explicitCompatAppids].filter((appid) => profileTool(appid) && pins[appid] !== profileTool(appid)),
    ...Object.keys(standIns),
  ]);
  for (const appid of queue) {
    // Runs after the library settles: no overview means the app is not this account's.
    if (!isManagedType(window.appStore?.GetAppOverviewByAppID?.(Number(appid))?.app_type ?? null)) continue;
    const appTools = await getAppCompatTools(appid);
    const available = (id: string | undefined) => !!id && (listed(id) || appTools.some((tool) => tool.id === id));
    // Settle before taking the queue so the waits do not serialize.
    await resolveSettledCompatDetails(appid);
    await runGameSettingsMutation(async () => {
      const [state, fallback] = await Promise.all([resolveCompatState(appid), effectiveWindowsCompatTool()]);
      if (!state || !fallback) { finished = false; return; }
      // Choosing Follow Steam, here or by clearing the pin in Steam, ends the stand-in.
      const followsSteam = explicitCompatAppids.has(appid) && gameCompatProfiles.get(appid)?.steamCompatTool === FOLLOW_STEAM_COMPAT;
      // The startup mappings can predate a clear made since, so an unpinned game is read again.
      const saved = state.priority < 250 ? (await loadPins())[appid] : undefined;
      if (followsSteam || state.priority < 250 && !saved && fallback !== FOLLOW_STEAM_COMPAT) delete standIns[appid];
      const wanted = profileTool(appid) ?? (standIns[appid]?.tool || undefined);
      let target: string;
      if (available(wanted)) {
        // Only from a dangling pin, the recorded fallback or today's default; any other tool is a later choice.
        // The returned tool may be the default again, so today's default is picked without it.
        if (state.priority >= 250 && (state.tool === wanted
            || state.tool !== standIns[appid]?.fallback && state.tool !== await effectiveWindowsCompatTool(wanted))) {
          delete standIns[appid];
          return;
        }
        target = wanted!;
      } else {
        if (state.priority >= 250 || !saved || runtime(saved) || available(saved)) return;
        // Without a saved record a game with no profile could never move back.
        if (!wanted && !saveStandIns) return;
        target = fallback;
        if (saveStandIns) {
          // Saved before the game moves, so an interrupted pass still knows where it came from.
          const previous = standIns[appid];
          standIns[appid] = {
            tool: profileTool(appid) ? "" : wanted ?? saved,
            fallback: target === FOLLOW_STEAM_COMPAT ? "" : target,
          };
          await saveStandIns().catch((error) => {
            if (previous) standIns[appid] = previous;
            else delete standIns[appid];
            throw error;
          });
          // A tool picked in Steam during the save wins.
          if (((await resolveCompatState(appid))?.priority ?? 0) >= 250) { delete standIns[appid]; return; }
        }
      }
      // A named default is pinned: left unset, Steam would send a game with a Linux build to a new download.
      if (!(await repinToTool(appid, target === FOLLOW_STEAM_COMPAT ? "" : target))) finished = false;
      else if (target === wanted) delete standIns[appid];
    }, "background").catch(() => { finished = false; });
  }
  await saveStandIns?.().catch(() => { finished = false; });
  return finished;
}

export function registerLibraryWatcher(
  onStartup?: (games: InstalledGame[]) => Promise<void | "retry" | { oldTool: string }>,
  onHandledChange?: () => void,
): () => void {
  const wrapOnly = !onStartup;
  const wrapped = new Set<string>();
  let stopped = false;
  let running = false;
  let previous: Set<string> | undefined;
  let savedCount = handledAppids.size;
  let wrapperRevision = pluginWrapperRevision;
  const reconcile = async () => {
    if (running || stopped) return;
    running = true;
    try {
      if (wrapperRevision !== pluginWrapperRevision) {
        wrapperRevision = pluginWrapperRevision;
        wrapped.clear();
      }
      const { games, complete, missingLocal } = readLibrary();
      const present = new Set(games.map(game => game.appid));
      if (complete) {
        for (const id of lateMigration.keys()) {
          if (!missingLocal.has(id) && !present.has(id)) lateMigration.delete(id);
        }
        for (const id of wrapped) if (!present.has(id)) wrapped.delete(id);
      }
      const pending = games.filter(game => !wrapped.has(game.appid) || (!wrapOnly && !game.nonSteam && needsCompat(game.appid)));
      await sweepInstalledGames(pending, () => !stopped, wrapOnly, wrapped);
      if (stopped) return;
      // Local client records can arrive after the overviews.
      if (onStartup && complete && previous?.size === present.size && games.every(game => previous?.has(game.appid))) {
        const result = await onStartup(games);
        if (result !== "retry") {
          if (result && !stopped) {
            for (const id of missingLocal) lateMigration.set(id, result.oldTool);
          }
          onStartup = undefined;
        }
        if (onStartup && handledAppids.size !== savedCount) onHandledChange?.();
        savedCount = handledAppids.size;
      } else if (!onStartup && handledAppids.size !== savedCount) {
        onHandledChange?.();
        savedCount = handledAppids.size;
      }
      previous = onStartup && complete ? present : undefined;
    } catch {
      previous = undefined;
    } finally {
      running = false;
    }
  };
  const timer = window.setInterval(reconcile, 2000);
  void reconcile();
  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}
