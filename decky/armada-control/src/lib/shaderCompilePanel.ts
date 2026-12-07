import { addEventListener, removeEventListener, toaster } from "@decky/api";
import { findModuleExport } from "@decky/ui";
import { t } from "../i18n";
import { expectShaderCompile, getShaderCompileProgress, skipShaderCompile, stopShaderCompile } from "../backend";

export type ShaderCompileProgress = { appid: string; done: number; total: number } | null;

type LaunchStore = {
  AddActiveLaunch: (gameid: string, action: number) => void;
  RemoveActiveLaunch: (gameid: string) => void;
};

type PanelDeps = {
  store: () => LaunchStore | undefined;
  apps: () => any;
  // Opens the game's page, where Steam draws the launch; not needed when it is already open.
  showGame: (appid: string) => void;
  onGamePage: (appid: string) => boolean;
  // Leaves the launch screen: always to the running game when toGame, else only if
  // Steam's own move there was held back.
  showRunning: (toGame: boolean) => void;
  skip: (appid: string) => void;
  // Steam's own screen cannot be shown, so say that a compile is running.
  unavailable: (appid: string) => void;
  later: (run: () => void, ms: number) => () => void;
  // Whether the game's launch is about to compile; resolves once that is known.
  expect: (appid: string) => Promise<boolean>;
  progress: () => Promise<ShaderCompileProgress>;
};

// Steam draws its launch screen for the app that has an active launch, reading the
// launch's task from GetGameActionDetails. Giving it a launch in the step Steam
// names "ProcessingShaderCache" makes it show its own "Processing Vulkan shaders"
// screen and Skip button for a compile that Steam does not run.
const ACTION_ID = 2000000001;
const EVENT = "shader_compile_progress";
// Steam reads a launch's task within a frame or two; silence past this means it no
// longer draws its screen from it.
const READ_MS = 3000;
// Steam's last launch step, "Starting": its screen until the launch's compile is known.
const STARTING_TASK = "WaitingGameWindow";

export function createShaderCompilePanel(deps: PanelDeps) {
  let shown: string | undefined;
  let compiling = false;
  let progress = { done: 0, total: 0 };
  let restore: (() => void) | undefined;
  let warned: string | undefined;
  let cancelCheck: (() => void) | undefined;
  let read = false;
  let holds = 0;

  const warn = (appid: string) => {
    if (warned !== appid) deps.unavailable(appid);
    warned = appid;
  };

  const hide = (toGame = true) => {
    if (!shown) return;
    const appid = shown;
    shown = undefined;
    cancelCheck?.();
    cancelCheck = undefined;
    restore?.();
    restore = undefined;
    try { deps.store()?.RemoveActiveLaunch(appid); } catch {}
    deps.showRunning(toGame);
  };

  // Puts a launch of ours on Steam's screen; false when Steam's functions cannot be found.
  const take = (appid: string) => {
    const store = deps.store();
    const apps = deps.apps();
    const details = apps?.GetGameActionDetails;
    const proceed = apps?.ContinueGameAction;
    if (!store || typeof details !== "function" || typeof proceed !== "function") return false;
    read = false;
    apps.GetGameActionDetails = (action: number, callback: (value: unknown) => void) =>
      action !== ACTION_ID ? details.call(apps, action, callback) : (read = true, callback({
        nGameActionID: ACTION_ID, gameid: appid, strActionName: "LaunchApp",
        strTaskName: compiling ? "ProcessingShaderCache" : STARTING_TASK, strTaskDetails: "", nLaunchOption: -1,
        strNumDone: String(compiling ? progress.done : 0), strNumTotal: String(compiling ? progress.total : 0),
        bWaitingForUI: false,
      }));
    apps.ContinueGameAction = (action: number, what: string) =>
      action !== ACTION_ID ? proceed.call(apps, action, what) : compiling ? deps.skip(appid) : undefined;
    restore = () => { apps.GetGameActionDetails = details; apps.ContinueGameAction = proceed; };
    store.AddActiveLaunch(appid, ACTION_ID);
    shown = appid;
    cancelCheck = deps.later(() => { if (shown === appid && !read) warn(appid); }, READ_MS);
    return true;
  };

  const show = (appid: string) => {
    compiling = true;
    if (!take(appid)) {
      compiling = false;
      warn(appid);
      return;
    }
    if (!deps.onGamePage(appid)) deps.showGame(appid);
  };

  return {
    update(next: ShaderCompileProgress) {
      // a held launch waits for its answer, not for the status
      if (!next) return compiling ? hide() : undefined;
      progress = { done: next.done, total: next.total };
      if (shown && shown !== next.appid) hide();
      if (shown === next.appid) compiling = true;
      else show(next.appid);
    },
    // Steam ends its own launch step before the launch asks for a compile; keeping its
    // "Starting" screen until the compile shows avoids a flash between the two.
    hold(appid: string) {
      if (shown) return false;
      compiling = false;
      if (!take(appid)) return false;
      const mine = ++holds;
      const release = () => { if (holds === mine &&shown === appid && !compiling) hide(false); };
      // A compile that starts and ends between two status reads never sends progress.
      const check = () => deps.progress().then((now) => { if (!now) release(); }, release);
      deps.expect(appid).then((coming) => (coming ? deps.later(check, READ_MS) : release()), release);
      return true;
    },
    active: () => !!shown,
    dispose: () => hide(compiling),
  };
}

type NavAudio = { PlayNavSound: (sound: number, ...rest: unknown[]) => unknown };

// Opening the game's page plays Steam's "into game detail" sound, heard as a second launch
// sound. Drops that sound while quiet() holds; the returned function puts Steam's player back.
export function quietNavSound(audio: NavAudio | undefined, sound: number | undefined, quiet: () => boolean): () => void {
  const play = audio?.PlayNavSound;
  if (!audio || typeof play !== "function" || typeof sound !== "number") return () => {};
  const filtered = (next: number, ...rest: unknown[]) => (next === sound && quiet() ? undefined : play.call(audio, next, ...rest));
  audio.PlayNavSound = filtered;
  return () => { if (audio.PlayNavSound === filtered) audio.PlayNavSound = play; };
}

// Force quit and Stop call TerminateApp. Steam only kills the compiler's Wine
// processes; the launch has to be told to end or it starts the game afterwards.
export function guardForceQuit(apps: any, stop: (appid: string) => void): () => void {
  const terminate = apps?.TerminateApp;
  if (typeof terminate !== "function") return () => {};
  const guarded = (gameid: string, force: boolean) => {
    try { stop(String(gameid)); } catch {}
    return terminate.call(apps, gameid, force);
  };
  apps.TerminateApp = guarded;
  return () => { if (apps.TerminateApp === guarded) apps.TerminateApp = terminate; };
}

// Steam ends its launch step through RemoveActiveLaunch; hold(gameid) true keeps the launch.
// remove() is Steam's own, for ending a launch of ours.
export function interceptLaunchEnd(store: any, hold: (gameid: string) => boolean) {
  const native = store?.RemoveActiveLaunch;
  if (typeof native !== "function") return undefined;
  const own = Object.prototype.hasOwnProperty.call(store, "RemoveActiveLaunch");
  const intercepted = function (this: unknown, gameid: string, ...rest: unknown[]) {
    return hold(String(gameid)) ? undefined : native.call(this, gameid, ...rest);
  };
  store.RemoveActiveLaunch = intercepted;
  return {
    remove: (gameid: string) => native.call(store, gameid),
    restore: () => {
      if (store.RemoveActiveLaunch !== intercepted) return;
      if (own) store.RemoveActiveLaunch = native;
      else delete store.RemoveActiveLaunch;
    },
  };
}

// Steam moves to the running game once the game's process starts, which is before the
// compile it runs. Its automatic move calls NavigateToRunningApp() with no argument and
// only once per start, so a held one is made by leave() when the launch screen goes.
export function holdRunningApp(ui: any, held: () => boolean) {
  const native = ui?.NavigateToRunningApp;
  if (typeof native !== "function") return { leave: () => {}, restore: () => {} };
  const own = Object.prototype.hasOwnProperty.call(ui, "NavigateToRunningApp");
  let pending = false;
  const guarded = function (this: unknown, ...args: unknown[]) {
    if (!args[0] && held()) {
      pending = true;
      return undefined;
    }
    return native.apply(this, args);
  };
  ui.NavigateToRunningApp = guarded;
  return {
    leave: (toGame: boolean) => {
      if (toGame || pending) native.call(ui, false);
      pending = false;
    },
    restore: () => {
      if (ui.NavigateToRunningApp !== guarded) return;
      if (own) ui.NavigateToRunningApp = native;
      else delete ui.NavigateToRunningApp;
    },
  };
}

const QUIET_MS = 2000;

export function registerShaderCompilePanel(): () => void {
  const store = findModuleExport(
    (value: any) => typeof value?.AddActiveLaunch === "function" && typeof value?.GetActiveLaunches === "function",
  ) as (LaunchStore & { GetActiveLaunches: unknown }) | undefined;
  const audio = findModuleExport(
    (value: any) => typeof value?.PlayNavSound === "function" && typeof value?.SuppressImminentNavSound === "function",
  ) as NavAudio | undefined;
  const sounds = findModuleExport(
    (value: any) => typeof value?.IntoGameDetail === "number" && typeof value?.LaunchGame === "number",
  ) as { IntoGameDetail: number } | undefined;
  let quietUntil = 0;
  const unquiet = quietNavSound(audio, sounds?.IntoGameDetail, () => Date.now() < quietUntil);
  const unguard = guardForceQuit(window.SteamClient?.Apps, (appid) => { stopShaderCompile(appid).catch(() => {}); });
  let panel: ReturnType<typeof createShaderCompilePanel> | undefined;
  const launches = interceptLaunchEnd(store, (gameid) => panel?.hold(gameid) ?? false);
  const ui = (window as any).SteamUIStore;
  const running = holdRunningApp(ui, () => panel?.active() ?? false);
  panel = createShaderCompilePanel({
    store: () => store && launches && { AddActiveLaunch: (id, action) => store.AddActiveLaunch(id, action), RemoveActiveLaunch: launches.remove },
    apps: () => window.SteamClient?.Apps,
    showGame: (appid) => {
      quietUntil = Date.now() + QUIET_MS;
      window.SteamClient?.URL?.ExecuteSteamURL?.(`steam://nav/games/details/${appid}`);
    },
    onGamePage: (appid) => (window as any).SteamUIStore?.WindowStore?.GamepadUIMainWindowInstance?.m_history?.location?.pathname
      === `/library/app/${appid}`,
    showRunning: (toGame) => running.leave(toGame),
    skip: (appid) => { skipShaderCompile(appid).catch(() => {}); },
    unavailable: () => toaster.toast({ title: t("compatibility.shaderCompileTitle"), body: t("compatibility.shaderCompileBody") }),
    later: (run, ms) => { const timer = window.setTimeout(run, ms); return () => window.clearTimeout(timer); },
    expect: (appid) => expectShaderCompile(appid),
    progress: () => getShaderCompileProgress(),
  });
  let stopped = false;
  let heard = false;
  const listener = addEventListener<[ShaderCompileProgress]>(EVENT, (progress) => {
    heard = true;
    if (!stopped) panel?.update(progress);
  });
  // A compile already running when the plugin loads.
  getShaderCompileProgress()
    .then((progress) => { if (!stopped && !heard) panel?.update(progress); })
    .catch(() => {});
  return () => {
    stopped = true;
    removeEventListener(EVENT, listener);
    launches?.restore();
    running.restore();
    unquiet();
    unguard();
    panel?.dispose();
  };
}
