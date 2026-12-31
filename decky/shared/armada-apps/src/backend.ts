import { call as deckyCall } from "@decky/api";
import { withReason } from "./lib/backendError";
import type { AndroidPage, ArtImage, CatalogData, Job, LaunchSpec, Release, Status, Updates } from "./types";

const call = <Args extends unknown[], Result>(route: string, ...args: Args): Promise<Result> =>
  deckyCall<Args, Result>(route, ...args).catch((error) => { throw withReason(error); });

export const getCatalog = () => call<[], CatalogData>("get_catalog");
export const getStatus = () => call<[], Status>("get_status");
export const checkUpdates = (force = false) =>
  call<[boolean], Updates>("check_updates", force);
export const installApps = (appIds: string[]) => call<[string[]], string[]>("install_apps", appIds);
export const updateApps = (appIds: string[]) => call<[string[]], string[]>("update_apps", appIds);
export const cancelUpdates = (appIds: string[]) => call<[string[]], string[]>("cancel_updates", appIds);
export const installApp = (appId: string) => call<[string], Job>("install_app", appId);
export const listReleases = (appId: string) => call<[string], Release[]>("list_releases", appId);
export const switchVersion = (appId: string, tag: string) => call<[string, string], Job>("switch_version", appId, tag);
export const uninstallApp = (appId: string) => call<[string], Job>("uninstall_app", appId);
export const replaceApp = (appId: string) => call<[string], Job>("replace_app", appId);
export const cancelJob = (appId: string) => call<[string], boolean>("cancel_job", appId);
export const dismissJob = (appId: string) => call<[string], void>("dismiss_job", appId);
export const prepareShortcut = (path: string) => call<[string], LaunchSpec>("prepare_shortcut", path);
export const recordShortcut = (appId: string, steamAppid: number) =>
  call<[string, number], void>("record_shortcut", appId, steamAppid);
export const clearShortcutRecord = (appId: string, keepPending = false, expected?: number) =>
  call<[string, boolean, number | null], void>("clear_shortcut", appId, keepPending, expected ?? null);
export const shortcutArt = (appId: string, slot: string) =>
  call<[string, string], ArtImage>("shortcut_art", appId, slot);
export const clearReload = (name: string) => call<[string], void>("clear_reload", name);
export const restartDecky = () => call<[], void>("restart_decky");
export const resetConfig = (appId: string) => call<[string], void>("reset_config", appId);
export const switchToDesktop = () => call<[], void>("switch_to_desktop");
export const searchAndroid = (query: string, page?: AndroidPage, category?: string) =>
  call<[string, AndroidPage | null, string | null], { ids: string[]; pages: AndroidPage[] }>("search_android", query, page ?? null, category ?? null);
export const importAndroid = (path: string) => call<[string], string>("import_android", path);
