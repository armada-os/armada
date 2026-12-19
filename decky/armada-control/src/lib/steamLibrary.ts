import type { InstalledGame } from "../types";

const SHORTCUT = 1073741824;
const MANAGED_TYPES = new Set([1, 2, 8]); // Game, application, demo.

export function isManagedType(type: number | null): boolean {
  return type !== null && MANAGED_TYPES.has(type);
}

export function isShortcutType(type: number | null | undefined): boolean {
  return type === SHORTCUT;
}

type Overview = {
  appid: number;
  app_type: number;
  display_name?: string;
  GetPerClientData: (client: "local") => { installed?: boolean } | undefined;
};

type Library = {
  m_bIsInitialized: boolean;
  allApps: Overview[];
  GetAppOverviewByAppID: (appid: number) => Overview | undefined;
};

function store(): Library | undefined {
  return window.appStore as (Window["appStore"] & Library) | undefined;
}

function localGame(app: Overview | undefined, missingLocal?: Set<string>): InstalledGame | null {
  if (!app || !Number.isInteger(app.appid) || app.appid <= 0 || app.appid > 0xffffffff) return null;
  const nonSteam = isShortcutType(app.app_type);
  if (!nonSteam && !isManagedType(app.app_type)) return null;
  const local = app.GetPerClientData("local");
  if (!local && !nonSteam) missingLocal?.add(String(app.appid));
  if (!local || (!nonSteam && local.installed !== true)) return null;
  return { appid: String(app.appid), name: app.display_name || "", nonSteam };
}

export function localGameById(appid: string): InstalledGame | null {
  try {
    const library = store();
    return library?.m_bIsInitialized ? localGame(library.GetAppOverviewByAppID(Number(appid))) : null;
  } catch {
    return null;
  }
}

export function readLibrary(): { games: InstalledGame[]; complete: boolean; missingLocal: Set<string> } {
  const library = store();
  // Decky can load while Steam still exposes an empty allApps.
  const apps = library?.m_bIsInitialized && library.allApps;
  if (!Array.isArray(apps)) throw new Error("Steam library is unavailable");
  let complete = true;
  const missingLocal = new Set<string>();
  const games = new Map<string, InstalledGame>();
  for (const app of apps) {
    try {
      const game = localGame(app, missingLocal);
      if (game) games.set(game.appid, game);
    } catch {
      complete = false;
    }
  }
  return { games: [...games.values()], complete, missingLocal };
}

export function installedGames(): InstalledGame[] {
  const { games, complete } = readLibrary();
  if (!complete) throw new Error("Steam library is still loading");
  return games;
}
