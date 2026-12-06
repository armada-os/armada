import { addEventListener, removeEventListener, toaster } from "@decky/api";
import { findModuleExport } from "@decky/ui";
import { t } from "../i18n";
import { getShaderCompileProgress, skipShaderCompile, stopShaderCompile } from "../backend";

export type ShaderCompileProgress = { appid: string; done: number; total: number } | null;

type LaunchStore = {
  AddActiveLaunch: (gameid: string, action: number) => void;
  RemoveActiveLaunch: (gameid: string) => void;
};

type PanelDeps = {
  store: () => LaunchStore | undefined;
  apps: () => any;
  showGame: (appid: string) => void;
  showRunning: () => void;
  skip: (appid: string) => void;
  // Steam's own screen cannot be shown, so say that a compile is running.
  unavailable?: (appid: string) => void;
  later?: (run: () => void, ms: number) => () => void;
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

export function createShaderCompilePanel(deps: PanelDeps) {
  let shown: string | undefined;
  let progress = { done: 0, total: 0 };
  let restore: (() => void) | undefined;
  let warned: string | undefined;
  let cancelCheck: (() => void) | undefined;

  const warn = (appid: string) => {
    if (warned !== appid) deps.unavailable?.(appid);
    warned = appid;
  };

  const hide = () => {
    if (!shown) return;
    const appid = shown;
    shown = undefined;
    cancelCheck?.();
    cancelCheck = undefined;
    restore?.();
    restore = undefined;
    try { deps.store()?.RemoveActiveLaunch(appid); } catch {}
    deps.showRunning();
  };

  const show = (appid: string) => {
    const store = deps.store();
    const apps = deps.apps();
    const details = apps?.GetGameActionDetails;
    const proceed = apps?.ContinueGameAction;
    if (!store || typeof details !== "function" || typeof proceed !== "function") {
      warn(appid);
      return;
    }
    let read = false;
    apps.GetGameActionDetails = (action: number, callback: (value: unknown) => void) =>
      action !== ACTION_ID ? details.call(apps, action, callback) : (read = true, callback({
        nGameActionID: ACTION_ID, gameid: appid, strActionName: "LaunchApp",
        strTaskName: "ProcessingShaderCache", strTaskDetails: "", nLaunchOption: -1,
        strNumDone: String(progress.done), strNumTotal: String(progress.total), bWaitingForUI: false,
      }));
    apps.ContinueGameAction = (action: number, what: string) =>
      action !== ACTION_ID ? proceed.call(apps, action, what) : deps.skip(appid);
    restore = () => { apps.GetGameActionDetails = details; apps.ContinueGameAction = proceed; };
    store.AddActiveLaunch(appid, ACTION_ID);
    shown = appid;
    deps.showGame(appid);
    cancelCheck = deps.later?.(() => { if (shown === appid && !read) warn(appid); }, READ_MS);
  };

  return {
    update(next: ShaderCompileProgress) {
      if (!next) return hide();
      progress = { done: next.done, total: next.total };
      if (shown && shown !== next.appid) hide();
      if (!shown) show(next.appid);
    },
    active: () => !!shown,
    dispose: hide,
  };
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

export function registerShaderCompilePanel(): () => void {
  let store: LaunchStore | undefined;
  const unguard = guardForceQuit(window.SteamClient?.Apps, (appid) => { stopShaderCompile(appid).catch(() => {}); });
  const panel = createShaderCompilePanel({
    store: () => store ??= findModuleExport(
      (value: any) => typeof value?.AddActiveLaunch === "function" && typeof value?.GetActiveLaunches === "function",
    ) as LaunchStore | undefined,
    apps: () => window.SteamClient?.Apps,
    showGame: (appid) => window.SteamClient?.URL?.ExecuteSteamURL?.(`steam://nav/games/details/${appid}`),
    showRunning: () => (window as any).SteamUIStore?.NavigateToRunningApp?.(false),
    skip: (appid) => { skipShaderCompile(appid).catch(() => {}); },
    unavailable: () => toaster.toast({ title: t("compatibility.shaderCompileTitle"), body: t("compatibility.shaderCompileBody") }),
    later: (run, ms) => { const timer = window.setTimeout(run, ms); return () => window.clearTimeout(timer); },
  });
  let stopped = false;
  let heard = false;
  const listener = addEventListener<[ShaderCompileProgress]>(EVENT, (progress) => {
    heard = true;
    if (!stopped) panel.update(progress);
  });
  // A compile already running when the plugin loads.
  getShaderCompileProgress()
    .then((progress) => { if (!stopped && !heard) panel.update(progress); })
    .catch(() => {});
  return () => {
    stopped = true;
    removeEventListener(EVENT, listener);
    unguard();
    panel.dispose();
  };
}
