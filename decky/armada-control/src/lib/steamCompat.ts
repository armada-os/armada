import {
  defaultWindowsCompatTool,
  type CompatTool,
} from "./protonPolicy";
import { readCompatTools } from "./compatTools";
import { isRemovedComponent } from "./removedComponents";
import { getCompatManagerTools } from "./compatManager";
import { runGameSettingsMutation } from "./gameSettingsQueue";
import type { GameTweak, InstalledGame, LaunchPlugin } from "../types";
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
const failedMigrations = new Map<string, { sources: string[]; state: CompatState | null }>();
// Last state Steam reported through a details callback; appDetailsStore's snapshot can stay stale after a write.
const reportedCompat = new Map<string, CompatState>();
let compatPinsLoader: (() => Promise<Record<string, string>>) | null = null;
let compatPinsCache: { at: number; pins: Promise<Record<string, string> | null> } | null = null;
const repairingAppids = new Set<string>();

function noteReportedCompat(appid: string, details: any): void {
  if (typeof details?.strCompatToolName === "string") {
    reportedCompat.set(appid, { tool: details.strCompatToolName, priority: Number(details.nCompatToolPriority || 0) });
  }
}

export function setCompatPinsLoader(loader: (() => Promise<Record<string, string>>) | null): void {
  compatPinsLoader = loader;
  compatPinsCache = null;
}

// Steam's saved per-app pins, including ones to a tool it can no longer resolve; null when unknown.
async function compatPins(): Promise<Record<string, string> | null> {
  if (!compatPinsLoader) return {};
  if (!compatPinsCache || Date.now() - compatPinsCache.at > 5000) {
    const loader = compatPinsLoader;
    const cache = { at: Date.now(), pins: loader().then((pins) => pins || {}, () => {
      // A failed read is retried by the next caller.
      if (compatPinsCache === cache) compatPinsCache = null;
      return null;
    }) };
    compatPinsCache = cache;
  }
  return compatPinsCache.pins;
}

export async function appidsPinnedTo(tool: string): Promise<string[] | null> {
  const pins = await compatPins();
  return pins && Object.keys(pins).filter((appid) => pins[appid] === tool);
}

// A pin to a removed tool reads as unset, which would otherwise route a Windows game as Linux; null when unknown.
export async function danglingCompatPin(appid: string, state: CompatState): Promise<string | null> {
  if (state.priority >= 250 || state.tool) return "";
  const pins = await compatPins();
  if (!pins) return null;
  const tool = pins[appid] || "";
  if (!tool || /^steamlinuxruntime/i.test(tool)) return "";
  const tools = await getProtonTools();
  if (!tools.length) return null;
  if (tools.some((candidate) => candidate.id === tool)) return "";
  if ((await getAppCompatTools(appid)).some((candidate) => candidate.id === tool)) return "";
  return tool;
}

// Steam cannot leave a Windows game without a tool, so an unpinned handled game lost Armada's pin.
function repairsLostPins(): boolean {
  return autoApplyCompat && handledHistoryLoaded !== false && windowsCompatTool !== FOLLOW_STEAM_COMPAT;
}

function followsDefault(appid: string): boolean {
  const profile = gameCompatProfiles.get(appid);
  return !!profile && profile.enabled !== false
    && (profile.steamCompatTool === undefined || profile.steamCompatTool === USE_DEFAULT_COMPAT);
}

function compatState(appid: string, details: any): CompatState | null {
  let state = typeof details?.strCompatToolName === "string" ? { tool: details.strCompatToolName, priority: Number(details.nCompatToolPriority || 0) } : null;
  // A pin to a tool Armada Store removed this session reads as Steam reports it after a restart.
  if (state && isRemovedComponent("proton", state.tool)) state = { tool: "", priority: 0 };
  const written = compatWrites.get(appid);
  if (!written) return state;
  const matches = (first: CompatState, second: CompatState) =>
    first.priority < 250 ? second.priority < 250 : second.priority >= 250 && first.tool === second.tool;
  if (Date.now() < written.expires) {
    // The overlay outlives the confirming callback: an older snapshot can still follow it.
    if (state && matches(written.value, state)) return state;
    const stale = state && (!written.previous.length || written.previous.some((previous) => matches(previous, state)));
    if (!state || stale) return written.value.priority < 250 && state ? { ...state, priority: 0 } : written.value;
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
    noteReportedCompat(appid, details);
    void Promise.resolve().then(() => {
      if (!subscribed) return;
      listener(compatState(appid, details));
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
async function effectiveWindowsCompatTool(): Promise<string> {
  if (windowsCompatTool === FOLLOW_STEAM_COMPAT) return FOLLOW_STEAM_COMPAT;
  const tools = await getProtonTools();
  if (!tools.length) return "";
  if (windowsCompatTool && tools.some((tool) => tool.id === windowsCompatTool)) return windowsCompatTool;
  return defaultWindowsCompatTool(tools, windowsCompatDefaults);
}

// Steam keeps reporting stale details for an app whose tool went missing, so a write
// to one can never be confirmed; take the call at its word.
async function repinToTool(appid: string, tool: string): Promise<boolean> {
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

function withoutRemovedTools(tools: CompatTool[]): CompatTool[] {
  return tools.filter((tool) => !isRemovedComponent("proton", tool.id));
}

export function invalidateProtonTools(): void {
  protonToolsCache = withoutRemovedTools(protonToolsCache);
  protonToolsCachedAt = 0;
  compatPinsCache = null;
}

export async function getProtonTools(refresh = false): Promise<CompatTool[]> {
  if (!refresh && protonToolsCache.length && Date.now() - protonToolsCachedAt < 5000) return protonToolsCache;
  if (protonToolsRequest) return protonToolsRequest;
  protonToolsRequest = (async () => {
    try {
      // Steam exposes Proton globally; per-app Linux runtimes only appear in available tools.
      const tools = withoutRemovedTools(await readCompatTools(window.SteamClient, getCompatManagerTools));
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
  const native = reportedCompat.get(appid);
  const pending = compatWrites.get(appid);
  const previous = pending && pending.expires > Date.now() ? [...pending.previous, pending.value] : [];
  if (native) previous.push(native);
  await store.SpecifyCompatTool(Number(appid), tool);
  // Steam can acknowledge the write before its details cache changes.
  const state = { tool, priority: tool ? 250 : 0 };
  compatWrites.set(appid, { value: state, previous, expires: Date.now() + STEAM_WRITE_GRACE_MS });
  for (const listener of compatListeners.get(appid) || []) listener(state);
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

// Reads through a details callback: appDetailsStore keeps its old snapshot after Steam changes a setting.
async function resolveCompatDetails(appid: string): Promise<any> {
  const pending = detailsRequests.get(appid);
  if (pending) return pending;
  const request = (async () => {
    const waiter = waitForAppDetails(appid, (details) => typeof details.strCompatToolName === "string", 1500, 250);
    requestAppDetails(appid);
    const loaded = await waiter.promise;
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
  if (isRemovedComponent("proton", currentTool)) return "windows";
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
      noteReportedCompat(appid, details);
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

// Steam always routes an unpinned game, natively to steamlinuxruntime; unset only means the route is still pending.
async function clearCompatToolAndResolveRoute(appid: string): Promise<CompatRoute | null> {
  const waiter = waitForAppDetails(
    appid,
    (details) => !!details.strCompatToolName && Number(details.nCompatToolPriority || 0) < 250,
    10000,
    250,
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
  return resolveCompatRoute(String(details.strCompatToolName));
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

// A pin Steam lost is put back even on a handled game, always for a profile that uses the default.
async function applyWindowsCompatDefault(appid: string): Promise<boolean> {
  const type = await resolveOverviewType(appid);
  if (type === null) return false;
  if (!isManagedType(type)) return true;
  const inherits = followsDefault(appid);
  const repairs = inherits || repairsLostPins();
  const oldTool = lateMigration.get(appid);
  if (!oldTool && handledAppids.has(appid) && !repairs) return true;
  const state = oldTool
    ? compatState(appid, await resolveSettledCompatDetails(appid))
    : await resolveCompatState(appid);
  if (!state) return false;
  if (oldTool && lateMigration.has(appid)) {
    if (state.priority >= 250 && state.tool === oldTool && !(await repinToTool(appid, windowsCompatTool))) return false;
    lateMigration.delete(appid);
    if (handledAppids.has(appid) && !repairs) return true;
  }
  if (windowsCompatTool === FOLLOW_STEAM_COMPAT || state.priority >= 250
      || !inherits && (!autoApplyCompat || handledHistoryLoaded === false)) {
    markCompatHandled(appid);
    return true;
  }
  // A pin to a removed tool hides Steam's route until it is cleared; a Linux route stays on Follow Steam.
  const dangling = await danglingCompatPin(appid, state);
  if (dangling === null) return false;
  const route = dangling ? await clearCompatToolAndResolveRoute(appid) : await resolveCompatRoute(state.tool);
  return applyCompatDefaultForRoute(appid, route);
}

// An explicit profile tool whose pin Steam lost is put back; a removed tool is left for its reinstall.
async function applyExplicitCompat(appid: string): Promise<boolean> {
  const tool = gameCompatProfiles.get(appid)?.steamCompatTool;
  if (!tool || tool === USE_DEFAULT_COMPAT || tool === FOLLOW_STEAM_COMPAT) return true;
  const state = await resolveCompatState(appid);
  if (!state) return false;
  if (state.priority >= 250) return true;
  const available = [...await getProtonTools(), ...await getAppCompatTools(appid)];
  if (!available.some((candidate) => candidate.id === tool)) return true;
  return repinToTool(appid, tool);
}

// Puts back a pin Steam lost for a game whose profile Armada manages.
export async function repairGameCompat(appid: string): Promise<void> {
  if (repairingAppids.has(appid)) return;
  repairingAppids.add(appid);
  try {
    await runGameSettingsMutation(async () => {
      if (explicitCompatAppids.has(appid)) await applyExplicitCompat(appid);
      else if (followsDefault(appid)) await applyWindowsCompatDefault(appid);
    }, "background");
  } finally {
    repairingAppids.delete(appid);
  }
}

function needsCompat(appid: string): boolean {
  return !explicitCompatAppids.has(appid) && (!handledAppids.has(appid) || lateMigration.has(appid));
}

async function applyGamePolicy(appid: string, active: () => boolean, wrapped: Set<string>, wrapOnly: boolean): Promise<void> {
  const game = localGameById(appid);
  if (!game) return;
  const steamGame = !wrapOnly && !game.nonSteam;
  // The first pass over a game also puts back a pin Steam lost, without polling every handled game.
  const repair = steamGame && !wrapped.has(appid);
  const explicit = repair && explicitCompatAppids.has(appid);
  const lostPin = (id: string) => repair && !explicitCompatAppids.has(id) && (followsDefault(id) || repairsLostPins());
  // Settle before taking the queue so concurrent reads do not serialize.
  const applyCompat = steamGame && (needsCompat(appid) || lostPin(appid))
    && (lateMigration.has(appid) || !!(await resolveSettledCompatDetails(appid)));
  await runGameSettingsMutation(async () => {
    if (!wrapped.has(appid) && await applyLaunchWrapperToGame(appid, active)) wrapped.add(appid);
    if (!active() || localGameById(appid)?.nonSteam !== false) return;
    if (explicit) await applyExplicitCompat(appid);
    else if (applyCompat && (needsCompat(appid) || lostPin(appid))) await applyWindowsCompatDefault(appid);
  }, "background");
}

// Steam reports a pin to a removed tool as unset; pinnedAppids and Steam's saved pins carry those games.
// With restoreAppids only those stand-ins and games following the default move back to a returned tool.
export async function migrateWindowsCompatTool(
  appids: string[],
  oldTools: string | string[],
  newTool: string,
  pinnedAppids?: string[] | null,
  restoreAppids?: string[],
): Promise<void> {
  const sources = Array.from(new Set((Array.isArray(oldTools) ? oldTools : [oldTools]).filter(Boolean)));
  const changed = sources.some((tool) => tool !== newTool);
  if (!sources.length || !changed && !failedMigrations.size) return;
  let protonTools: CompatTool[] = [];
  if (newTool !== FOLLOW_STEAM_COMPAT) {
    protonTools = await getProtonTools();
    if (!protonTools.some((tool) => tool.id === newTool)) throw new Error("Steam compatibility settings are unavailable");
  }
  setWindowsCompatTool(newTool);
  const pinned = new Set((pinnedAppids || []).map(String));
  const candidates = new Set(restoreAppids || appids.map(String));
  if (restoreAppids) {
    for (const appid of appids) if (followsDefault(appid)) candidates.add(appid);
  } else if (changed) {
    // Pins outlive an uninstall, and a queued download is pinned before it installs.
    const pins = await compatPins();
    const known = pins && Object.keys(pins).length && !protonTools.length ? await getProtonTools() : protonTools;
    const missing = (tool: string) => tool !== FOLLOW_STEAM_COMPAT && known.length > 0
      && !known.some((candidate) => candidate.id === tool);
    for (const [appid, tool] of Object.entries(pins || {})) {
      if (!sources.includes(tool) || tool === newTool) continue;
      candidates.add(appid);
      if (missing(tool)) pinned.add(appid);
    }
  }
  // An unpinned handled game lost Armada's pin, e.g. to a removed tool or an earlier failed write.
  const repairLost = changed && !restoreAppids && newTool !== FOLLOW_STEAM_COMPAT && autoApplyCompat;
  const queue = Array.from(candidates);
  const failures: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < queue.length) {
      const appid = queue[next++];
      if (explicitCompatAppids.has(appid)) { failedMigrations.delete(appid); continue; }
      const retry = failedMigrations.get(appid);
      if (!changed && !retry) continue;
      const from = retry?.sources || sources;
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
        } else if (state.priority >= 250) {
          // A stand-in's first report after the move can still name the returned tool; writing it again is harmless.
          const restoring = !!restoreAppids && state.tool === newTool;
          if (!restoring && (!from.includes(state.tool) || state.tool === newTool)) continue;
        } else if (!pinned.has(appid)) {
          const lost = from.includes(FOLLOW_STEAM_COMPAT)
            || repairLost && (handledAppids.has(appid) || followsDefault(appid));
          if (!lost || await resolveCompatRoute(state.tool) !== "windows") continue;
        }
        let applied = false;
        for (let attempt = 0; attempt < 3 && !applied; attempt++) {
          applied = await repinToTool(appid, newTool === FOLLOW_STEAM_COMPAT ? "" : newTool);
        }
        if (!applied) throw new Error("Could not apply the global compatibility tool");
        failedMigrations.delete(appid);
      } catch (error) {
        failedMigrations.set(appid, { sources: from, state });
        failures.push(`${appid}: ${String(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(10, queue.length) }, worker));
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

// Steam cannot launch a game pinned to a tool it no longer has, installed or not; a profile's own tool waits for its reinstall.
export async function repairDanglingPins(): Promise<boolean> {
  if (!autoApplyCompat || handledHistoryLoaded === false) return false;
  const [pins, tools] = await Promise.all([compatPins(), getProtonTools()]);
  if (!pins || !tools.length) return false;
  const queue = Object.entries(pins)
    .filter(([appid, tool]) => !explicitCompatAppids.has(appid) && !/^steamlinuxruntime/i.test(tool)
      && !tools.some((candidate) => candidate.id === tool))
    .map(([appid]) => appid);
  let changed = false;
  let next = 0;
  const worker = async () => {
    while (next < queue.length) {
      const appid = queue[next++];
      await runGameSettingsMutation(async () => {
        if (!isManagedType(await resolveOverviewType(appid))) return;
        const state = await resolveCompatState(appid);
        if (!state || !(await danglingCompatPin(appid, state))) return;
        if (await applyCompatDefaultForRoute(appid, await clearCompatToolAndResolveRoute(appid))) changed = true;
      }, "background").catch(() => {});
    }
  };
  // Steam routes cleared games slowly when many are cleared at once.
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  return changed;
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
