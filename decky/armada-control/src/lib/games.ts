import { Router } from "@decky/ui";
import { isManagedType, isNonSteamApp, isShortcutType } from "./steamCompat";
import { t } from "../i18n";
import type { Config, GameRef } from "../types";

type SteamOverview = NonNullable<ReturnType<Window["appStore"]["GetAppOverviewByAppID"]>> & {
  GetPerClientData?: (client: "local") => { installed?: boolean } | undefined;
};

function gameOverview(appid: string): SteamOverview | null {
  try {
    return window.appStore?.GetAppOverviewByAppID?.(Number(appid)) ?? null;
  } catch {
    return null;
  }
}

function localInstallation(overview: SteamOverview | null): boolean | undefined {
  try {
    const local = overview?.GetPerClientData?.("local");
    return local && Boolean(local.installed);
  } catch {
    return undefined;
  }
}

export function isGameLocallyInstalled(appid: string): boolean | undefined {
  return localInstallation(gameOverview(appid));
}

export function availableGames(config: Config): GameRef[] {
  const games = new Map<string, GameRef>();
  for (const game of config.installedGames || []) {
    if (!game?.appid) continue;
    const appid = String(game.appid);
    const overview = gameOverview(appid);
    const type = overview?.app_type;
    if (!game.nonSteam && ((type != null && !isManagedType(type)) || localInstallation(overview) === false)) continue;
    games.set(appid, {
      appid,
      name: overview?.display_name || game.name || t("games.appFallback", { id: appid }),
      nonSteam: Boolean(game.nonSteam),
    });
  }
  return Array.from(games.values()).sort((a, b) => a.name.localeCompare(b.name));
}

type LibraryWindow = NonNullable<NonNullable<typeof Router.WindowStore>["GamepadUIMainWindowInstance"]> & {
  m_history?: { location?: { pathname?: string } };
};

export function runningGame(): GameRef | null {
  try {
    const running = Router?.MainRunningApp ?? window.Router?.MainRunningApp;
    if (!running?.appid) return null;
    const id = String(running.appid);
    let name = running.display_name || running.displayName || "";
    try {
      const details: { strDisplayName?: string; strName?: string; name?: string } | null | undefined = window.appDetailsStore?.GetAppDetails?.(Number(id));
      name = details?.strDisplayName || details?.strName || details?.name || name;
    } catch {
    }
    return { appid: id, name: name || t("games.appFallback", { id }), nonSteam: isNonSteamApp(id) };
  } catch {
    return null;
  }
}

function libraryWindow() {
  return (Router?.WindowStore ?? window.Router?.WindowStore)?.GamepadUIMainWindowInstance as LibraryWindow | undefined;
}

export function libraryPath(): string | undefined {
  // The browser URL points to Steam's shell. The library route lives in its history.
  return libraryWindow()?.m_history?.location?.pathname;
}

export function viewedGame(): NonNullable<Config["viewedGame"]> | null {
  try {
    const main = libraryWindow();
    const focused = window.SteamUIStore?.GetFocusedWindowInstance?.();
    if (!main || (focused && focused !== main)) return null;
    const path = libraryPath();
    const id = /^\/library\/app\/([1-9]\d*)(?:\/|$)/.exec(path ?? "")?.[1];
    return id ? libraryGame(id) : null;
  } catch {
    return null;
  }
}

export function libraryGame(id: string): NonNullable<Config["viewedGame"]> | null {
  const overview = gameOverview(id);
  const type = overview?.app_type ?? null;
  const nonSteam = isShortcutType(type);
  if (!nonSteam && !isManagedType(type)) return null;
  return { appid: id, name: overview?.display_name || t("games.appFallback", { id }), nonSteam, installed: localInstallation(overview) };
}

export function sameGame(first: GameRef | null | undefined, second: GameRef | null): boolean {
  return first?.appid === second?.appid && first?.name === second?.name && first?.nonSteam === second?.nonSteam;
}
