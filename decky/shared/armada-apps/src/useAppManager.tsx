import { toaster } from "@decky/api";
import { ConfirmModal, Menu, MenuGroup, MenuItem, Router, showContextMenu, showModal } from "@decky/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import * as backend from "./backend";
import { rememberMenuFocus } from "./components/AppRow";
import { registeredCompatTools } from "./lib/compatTools";
import { errorText } from "./lib/errors";
import { watchJobs } from "./lib/jobWatcher";
import { captureModalReturnFocus } from "./lib/menuReturn";
import { flagComponent } from "./lib/removedComponents";
import { addToSteam, applyArt, launchShortcut, removeFromSteam } from "./lib/shortcuts";
import { displayVersion, heldByGame, isActive, isCompatTool, isInstalledRelease, listedUpdates, runningUpdates, startableUpdates } from "./lib/updates";
import { stateIcons } from "./icons";
import { SIMPLIFIED_CHINESE_FONT_FAMILY } from "./styles";
import type { Catalog, CatalogApp, CatalogData, Job, Release, Status } from "./types";
import { catalogText, getCurrentLocale, t, type TranslationKey } from "./i18n";
import { forgetMenuFocus, returnFocusAfterMenu, type PageFocus } from "./lib/focus";
import { useLocale } from "./hooks/useLocale";

// Catalog, status and job handling shared by every Armada app panel: polling,
// toasts, the per-app menu, and the Steam shortcut queue the backend keeps.

// Only these two backend-authored notes are localized; any other note is shown
// verbatim so unknown backend text is never mislabeled.
const NOTE_LABELS: Record<string, TranslationKey> = {
  "Paid apps are not supported": "notes.paidAppsUnsupported",
  "Unavailable for this device or anonymous session": "notes.deviceOrSessionUnavailable",
};

// Any other job action is one of the plugin's own tasks.
const INSTALL_ACTIONS: string[] = ["install", "uninstall", "replace"];

// The QAM unmounts the panel whenever a menu or modal takes focus, so
// per-render state cannot survive a drill-down.
// The release list loads inside the Switch Version submenu, so the app menu
// stays open instead of closing back to the panel while releases are fetched.
function ReleaseItems({ load, item, note }: {
  load: () => Promise<Release[]>;
  item: (release: Release) => ReactNode;
  note: (text: string) => ReactNode;
}) {
  const [releases, setReleases] = useState<Release[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    load().then((found) => { if (live) setReleases(found); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  const text = failed ? t("notifications.couldNotListReleases") : !releases ? t("common.loading")
    : !releases.length ? t("notifications.noOtherReleases") : null;
  return text ? <MenuItem disabled>{note(text)}</MenuItem> : <>{releases!.map(item)}</>;
}

let rememberedView: string | null = null;
// Set by a view change and taken by the page it shows; going back targets
// the row of the view just left.
let pageFocus: PageFocus | null = null;

function takePageFocus() {
  const pending = pageFocus;
  pageFocus = null;
  return pending;
}
let catalogInFlight: Promise<void> | null = null;
let cachedCatalog: CatalogData | null = null;
let cachedStatus: Status | null = null;
// Finished rows stay listed so focus does not jump.
const keptUpdates = new Set<string>();
// The colon keeps it from matching a category id.
export const UPDATES_VIEW = ":updates";
// Module scope: the panel remounts constantly, and AddShortcut may have run
// before a failure, so a retry would duplicate. Removal is safe to repeat.
const autoAddAttempted = new Set<string>();
const removalInFlight = new Set<string>();
// Module scope, so a panel remounting mid-call never asks twice.
const reloadsInFlight = new Set<string>();
const shortcutAdds = new Map<string, Promise<void>>();
const createdShortcuts = new Map<string, number>();
let restartPromptOpen = false;
// The panel and the plugin's pages each mount the hook.
let openPanels = 0;
// Kept for jobs that end with every panel closed.
let taskNames: Pick<AppManagerOptions, "taskLabel" | "taskDone"> = {};
// Proton tools installed this session that Steam had not registered when last asked.
const restartPending = new Set<string>();
let restartCheck = false;
// The last ended job reported; jobs that ended before the first status are not reported again.
let reportedThrough: number | null = null;
let toasts = Promise.resolve();

function notify(title: string, body?: string) {
  try {
    toaster.toast({ title, body });
  } catch (error) {
  }
}

// Keeps job toasts in the order the jobs ended, though one may wait on Steam.
function report(title: string, body: string | Promise<string>) {
  toasts = toasts.then(async () => notify(title, await body));
}

function reportEnded(job: Job & { followUp?: boolean }) {
  const name = job.name ? catalogText(job.name, getCurrentLocale()) : job.appId;
  const task = !INSTALL_ACTIONS.includes(job.action);
  const title = (task && taskNames.taskLabel?.(job.action)) || name;
  if (job.phase === "error") report(title, job.error || t("common.failed"));
  // An app with a task left to do is not usable yet; the task has its own toast.
  if (job.phase !== "done" || job.followUp) return;
  if (task) {
    report(title, taskNames.taskDone?.(job.action) || t("jobs.done"));
  } else if (job.action === "uninstall") {
    restartPending.delete(job.appId);
    report(name, t("common.uninstalled"));
  } else if (job.installType === "compattool") {
    restartPending.add(job.appId);
    report(name, registeredCompatTools()
      .then((tools) => tools.has(job.appId))
      .catch(() => null)
      .then((registered) => {
        // A tool Steam could not be asked about stays pending for the next check.
        if (registered) restartPending.delete(job.appId);
        return t(registered === false ? "notifications.restartSteamToUse" : "common.installed");
      }));
  } else {
    report(name, t("common.installed"));
  }
}

// Reports jobs that ended since the last status, once each and in order, from the panel
// or the background watcher alike; an older status reports nothing. The first status only
// brings the removal flags in line.
function reportJobs(status: Status) {
  const first = reportedThrough === null;
  const fresh = (status.ended ?? []).filter((job) => job.completionId > (reportedThrough ?? 0));
  reportedThrough = Math.max(reportedThrough ?? 0, ...fresh.map((job) => job.completionId));
  for (const job of fresh) {
    if (job.phase === "done" && (job.installType === "compattool" || job.installType === "turnip")) {
      // Armada Control knows compatibility tools as "proton".
      flagComponent(job.installType === "turnip" ? "turnip" : "proton", job.appId, job.action === "uninstall");
    }
  }
  if (!first) fresh.forEach(reportEnded);
}

// With the panel shown, asks once for the tools still waiting on a Steam restart.
function showPendingRestart() {
  if (!restartPending.size || restartCheck) return;
  restartCheck = true;
  registeredCompatTools()
    .then((registered) => {
      if (!openPanels) return;
      // Read after Steam replies, so jobs that ended meanwhile count.
      const needed = [...restartPending].some((id) => !registered.has(id));
      restartPending.clear();
      if (needed) promptSteamRestart();
    })
    .catch(() => {})
    .finally(() => { restartCheck = false; });
}

function restartSteam() {
  const user = window.SteamClient?.User;
  if (typeof user?.StartRestart === "function") user.StartRestart(false);
  else notify(t("restart.title"), t("notifications.restartSteamToUse"));
}

function promptSteamRestart() {
  if (restartPromptOpen) return;
  restartPromptOpen = true;
  const returnFocus = captureModalReturnFocus();
  showModal(<ConfirmModal
    strTitle={t("restart.title")}
    strDescription={t("restart.description")}
    strOKButtonText={t("restart.now")}
    strCancelButtonText={t("restart.later")}
    onOK={restartSteam}
    onCancel={returnFocus}
  />, undefined, { fnOnClose: () => { restartPromptOpen = false; } });
}

function localizeCatalog(data: CatalogData, locale: string): Catalog {
  return {
    ...data,
    apps: data.apps.map((app) => ({
      ...app,
      name: catalogText(app.name, locale),
      summary: catalogText(app.summary, locale),
      confirmation: catalogText(app.confirmation, locale),
    })),
  };
}

// Steam's minimum menu width; CSS cannot follow the menu, a sibling of the title.
const MENU_WIDTH = "280px";

export interface AppManagerOptions {
  // Extra entries for an app's menu, just before Reset Settings.
  menuItems?: (app: CatalogApp, state: { installed: boolean; menuText: (text: string) => ReactNode }) => ReactNode[];
  // Runs after a shortcut is added and recorded; a failure is shown but keeps the shortcut.
  onShortcutAdded?: (app: CatalogApp, appid: number) => Promise<void> | void;
  // Names the plugin's own queued tasks (profile.tasks) for their result toast.
  taskLabel?: (action: string) => string;
  // The body of that toast when the task succeeds.
  taskDone?: (action: string) => string;
}

export function useAppManager(title: string, options: AppManagerOptions = {}) {
  const locale = useLocale();
  const fontClass = locale === "zh-CN" ? "armada-store-zh-cn" : undefined;
  // Context menus render outside this tree, and the QAM unmounts Content while
  // a menu has focus, so the zh class never reaches MenuItem text. Inline the
  // family on just the visible label.
  const menuText = (text: string) => (
    <span lang={locale} style={locale === "zh-CN" ? { fontFamily: SIMPLIFIED_CHINESE_FONT_FAMILY } : undefined}>
      {text}
    </span>
  );
  const [catalogData, setCatalogState] = useState<CatalogData | null>(cachedCatalog);
  const catalog = useMemo(() => catalogData && localizeCatalog(catalogData, locale), [catalogData, locale]);
  const [status, setStatus] = useState<Status | null>(cachedStatus);
  const staleStatus = useRef(cachedStatus);
  const [view, setViewState] = useState<string | null>(rememberedView);
  const [message, setMessage] = useState<string | null>(null);
  const setCatalog = useCallback((next: CatalogData | null) => {
    cachedCatalog = next;
    setCatalogState(next);
  }, []);
  const setView = useCallback((next: string | null) => {
    if (next !== rememberedView) {
      pageFocus = { target: next === null ? rememberedView : null };
      forgetMenuFocus();
    }
    rememberedView = next;
    keptUpdates.clear();
    setViewState(next);
  }, []);
  const unmounted = useRef(false);
  const seenReported = useRef(reportedThrough);
  const statusInFlight = useRef(false);
  // One fetch at a time, across panel reopenings, so an older reply never lands
  // after a newer one; fresh skips joining a fetch older than a backend change.
  const refreshCatalog = useCallback((fresh = false) => {
    if (!catalogInFlight || fresh) {
      const run: Promise<void> = (catalogInFlight || Promise.resolve())
        .catch(() => {})
        .then(() => backend.getCatalog())
        .then((next) => {
          cachedCatalog = next;
        })
        .finally(() => {
          if (catalogInFlight === run) catalogInFlight = null;
        });
      catalogInFlight = run;
    }
    return catalogInFlight.then(() => {
      if (!unmounted.current) setCatalog(cachedCatalog);
    });
  }, [setCatalog]);

  const refreshStatus = useCallback(async () => {
    if (statusInFlight.current) return;
    statusInFlight.current = true;
    try {
      const next = await backend.getStatus();
      cachedStatus = next;
      if (!unmounted.current) setStatus(next);
    } catch (error) {
    } finally {
      statusInFlight.current = false;
    }
  }, []);

  useEffect(() => {
    unmounted.current = false;
    openPanels++;
    refreshCatalog()
      .catch((error) => {
        if (!unmounted.current) setMessage(errorText(error));
      });
    refreshStatus();
    backend.checkUpdates().catch(() => {});
    const timer = window.setInterval(refreshStatus, 1000);
    return () => {
      unmounted.current = true;
      openPanels--;
      window.clearInterval(timer);
    };
  }, [refreshStatus, refreshCatalog]);

  // Each revision is fetched once: the reply can carry a newer one than status
  // has seen yet, and retrying on every render would loop until it catches up.
  const fetchedRevision = useRef<string | undefined>(undefined);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const catalogRevision = status?.catalogRevision;
  useEffect(() => {
    if (!catalogRevision || catalogRevision === cachedCatalog?.revision
        || catalogRevision === fetchedRevision.current) return;
    fetchedRevision.current = catalogRevision;
    let retry: number | undefined;
    refreshCatalog()
      .then(() => {
        // Joined a fetch that started before this revision: go again shortly.
        if (cachedCatalog?.revision !== catalogRevision) throw new Error("stale catalog");
        return backend.checkUpdates();
      })
      .catch(() => {
        fetchedRevision.current = undefined;
        retry = window.setTimeout(() => setCatalogRetry((n) => n + 1), 5000);
      });
    return () => window.clearTimeout(retry);
  }, [catalogRevision, catalogRetry, refreshCatalog]);

  if (options.taskLabel) taskNames = options;
  const toast = useCallback(notify, []);

  useEffect(() => {
    if (!status || !catalog || status === staleStatus.current) return;
    reportJobs(status);
    showPendingRestart();
    if (status.jobs.some(isActive)) watchJobs(reportJobs);
    // Compared across ticks, since the watcher may have reported the job first.
    if (reportedThrough === seenReported.current) return;
    seenReported.current = reportedThrough;
    // Joining a fetch in flight avoids queueing one per status tick.
    refreshCatalog().catch(() => {});
  }, [status, catalog]);

  // Decky reloads a plugin only through its own update path; this is that
  // path's route. It is internal to Decky, and the image installs Decky's
  // latest release, so when the route fails all of Decky restarts instead.
  useEffect(() => {
    // An old reload request may already be done.
    if (status === staleStatus.current) return;
    const decky = (window as unknown as { DeckyBackend?: { call: (route: string, ...args: unknown[]) => Promise<unknown> } }).DeckyBackend;
    for (const name of status?.reload || []) {
      if (reloadsInFlight.has(name)) continue;
      reloadsInFlight.add(name);
      (async () => {
        try {
          if (!decky?.call) throw new Error("no Decky backend");
          await decky.call("loader/reload_plugin", name);
          await backend.clearReload(name);
        } catch (error) {
          await backend.clearReload(name).catch(() => {});
          await backend.restartDecky().catch(() => {});
        } finally {
          reloadsInFlight.delete(name);
        }
      })();
    }
  }, [status]);

  const jobs = useMemo(() => {
    const map = new Map<string, Job>();
    for (const job of status?.jobs || []) map.set(job.appId, job);
    return map;
  }, [status]);

  // For jobs just queued: the watcher reports them if the caller closes first.
  const followJobs = useCallback(() => {
    refreshStatus();
    watchJobs(reportJobs);
  }, [refreshStatus]);

  const run = useCallback((work: Promise<unknown>, onDone?: () => void) => {
    work
      .then(() => {
        onDone?.();
        followJobs();
      })
      .catch((error) => toast(title, errorText(error)));
  }, [followJobs, toast]);

  const addToSteamFlow = async (app: CatalogApp) => {
    const pending = shortcutAdds.get(app.id);
    if (pending) return pending;
    const work = (async () => {
      const appid = await addToSteam(app.launch, status?.shortcuts?.[app.id] ?? createdShortcuts.get(app.id),
        (id) => createdShortcuts.set(app.id, id));
      await backend.recordShortcut(app.id, appid);
      // Not awaited: art can take a while to download.
      void applyArt(appid, app.art || [], (slot) => backend.shortcutArt(app.id, slot));
      try {
        await options.onShortcutAdded?.(app, appid);
      } catch (error) {
        toast(app.name, errorText(error));
      }
    })();
    shortcutAdds.set(app.id, work);
    try {
      await work;
    } finally {
      shortcutAdds.delete(app.id);
    }
  };

  // A replacement queues while its old shortcut still exists. Dropping that one
  // is its own phase so a failure retries, leaving the queued add in place.
  const dropOldShortcut = async (appId: string, previous: number) => {
    try {
      removeFromSteam(previous);
      createdShortcuts.delete(appId);
      await backend.clearShortcutRecord(appId, true, previous);
    } finally {
      removalInFlight.delete(appId);
    }
  };

  // The backend keeps the pending list until a shortcut is recorded, so an
  // install that finished with the panel closed is still picked up later.
  useEffect(() => {
    if (!status || !catalog || status === staleStatus.current) return;
    const pending = status.pending || [];
    if (pending.some((id) => !catalog.apps.some((app) => app.id === id))) {
      refreshCatalog().catch(() => {});
    }
    for (const appId of autoAddAttempted) {
      // Off the queue: a later install or replacement gets a fresh attempt.
      if (!pending.includes(appId)) autoAddAttempted.delete(appId);
    }
    for (const appId of pending) {
      const app = catalog.apps.find((entry) => entry.id === appId);
      if (!app || !app.launch) continue;
      if (!status.installed?.[app.id]?.installed) continue;
      const previous = status.shortcuts?.[app.id];
      if (previous != null) {
        if (removalInFlight.has(app.id)) continue;
        removalInFlight.add(app.id);
        dropOldShortcut(app.id, previous).then(refreshStatus, () => {});
        continue;
      }
      if (autoAddAttempted.has(app.id)) continue;
      autoAddAttempted.add(app.id);
      run(addToSteamFlow(app), () => toast(app.name, t("notifications.addedToSteam")));
    }
  }, [status, catalog]);

  const removeFromSteamFlow = async (app: CatalogApp, appid: number) => {
    removeFromSteam(appid);
    createdShortcuts.delete(app.id);
    await backend.clearShortcutRecord(app.id);
  };

  const refreshArtFlow = async (app: CatalogApp, appid: number) => {
    if (!await applyArt(appid, app.art || [], (slot) => backend.shortcutArt(app.id, slot))) {
      throw new Error(t("errors.artworkUnavailable"));
    }
  };

  // Best-effort shortcut removal: on failure the record survives, so the menu
  // keeps offering "Remove from Steam" even after the app itself is gone.
  const uninstallFlow = async (app: CatalogApp, shortcut: number | undefined) => {
    if (shortcut != null) {
      try {
        removeFromSteam(shortcut);
        createdShortcuts.delete(app.id);
        await backend.clearShortcutRecord(app.id);
      } catch (error) {
      }
    }
    await backend.uninstallApp(app.id);
  };

  const releaseItem = (app: CatalogApp) => (release: Release) => {
    // The installed release stays selectable, so a stale version record
    // never hides the way back to it.
    const installedNow = isInstalledRelease(release, status?.installed?.[app.id]);
    return (
      <MenuItem
        key={release.tag}
        onSelected={() => {
          // A game may have started while the menu was open.
          if (heldByGame(app, !!Router.MainRunningApp)) toast(app.name, t("updates.gameRunning"));
          else run(backend.switchVersion(app.id, release.tag));
        }}
      >
        <div style={{ display: "flex", flex: 1, alignItems: "center", gap: 12 }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            {menuText(displayVersion(locale, release.version, release.stamp) || release.tag)}
          </span>
          {installedNow && stateIcons.installed}
        </div>
      </MenuItem>
    );
  };

  const confirmInstall = (app: CatalogApp, install: () => void) => {
    if (!app.confirmation) return install();
    // The menu already handed focus back, so the dialog sends it to the row.
    const close = (accepted: boolean) => {
      returnFocusAfterMenu(app.id);
      if (accepted) install();
    };
    showModal(
      <ConfirmModal
        strTitle={menuText(app.name)}
        strDescription={<span style={{ whiteSpace: "pre-line" }}>{menuText(app.confirmation)}</span>}
        strOKButtonText={menuText(t("actions.install"))}
        strCancelButtonText={menuText(t("common.cancel"))}
        onOK={() => close(true)}
        onCancel={() => close(false)}
      />,
    );
  };

  const openMenu = (app: CatalogApp) => {
    const job = jobs.get(app.id) || null;
    const active = isActive(job);
    const installed = !!status?.installed?.[app.id]?.installed;
    const conflicts = status?.installed?.[app.id]?.conflicts || [];
    const shortcut = status?.shortcuts?.[app.id];
    const items: ReactNode[] = [];
    // For a pinned app, the newer release it is held back from.
    const update = installed ? updates[app.id] || status?.pinned?.[app.id] : undefined;
    const info = installed ? status?.installed?.[app.id] : undefined;
    if (installed && !active) {
      const version = displayVersion(locale, info?.version, info?.date);
      // Whatever the Store cannot remove came with the image.
      const builtIn = !app.removable;
      const label = info?.pinned && version
        ? t("status.pinnedVersion", { version })
        : builtIn
          ? version ? t("status.builtInVersion", { version }) : t("status.builtIn")
          : version ? t("status.installedVersion", { version }) : t("common.installed");
      items.push(<MenuItem key="status" disabled>{menuText(label)}</MenuItem>);
    }
    if (active) {
      // Not "Cancel": Steam's entry that only closes the menu has that name.
      const stop = job?.action === "uninstall" ? "actions.stopUninstall" : installed ? "actions.stopUpdate" : "actions.stopInstall";
      items.push(<MenuItem key="stop" onSelected={() => run(backend.cancelJob(app.id))}>{menuText(t(stop))}</MenuItem>);
    } else {
      if (job?.phase === "error") {
        items.push(<MenuItem key="dismiss" onSelected={() => run(backend.dismissJob(app.id))}>{menuText(t("actions.dismissError"))}</MenuItem>);
      }
      // A desktop-only tool must not be launched from game mode even if an
      // older install left a Steam shortcut behind.
      const launchable = installed && !app.desktopOnly;
      if (shortcut != null && launchable) {
        items.push(
          <MenuItem
            key="play"
            onSelected={() => {
              try {
                launchShortcut(shortcut);
              } catch (error) {
                toast(title, errorText(error));
              }
            }}
          >
            {menuText(t("actions.launch"))}
          </MenuItem>,
        );
      }
      if (shortcut == null && app.launch && launchable) {
        items.push(
          <MenuItem key="add-steam" onSelected={() => run(addToSteamFlow(app), () => toast(app.name, t("notifications.addedToSteam")))}>
            {menuText(t("actions.addToSteam"))}
          </MenuItem>,
        );
      }
      if (conflicts.length && app.canInstall !== false) {
        // Installing alongside would leave two copies and two shortcuts, so
        // this replaces the Install action rather than sitting next to it.
        const kind = conflicts[0].type === "appimage" ? "AppImage" : "Flatpak";
        items.push(
          <MenuItem key="replace" onSelected={() => confirmInstall(app, () => run(backend.replaceApp(app.id)))}>
            {menuText(t("actions.replaceVersion", { kind }))}
          </MenuItem>,
        );
      } else if ((!installed || update) && app.canInstall !== false) {
        const latest = update && displayVersion(locale, update.latest, update.date);
        const install = () => run(backend.installApp(app.id));
        // Updates don't ask again: the app is already there.
        items.push(
          <MenuItem key="install" onSelected={() => installed ? install() : confirmInstall(app, install)}>
            {menuText(!installed ? t("actions.install")
              : latest ? t("actions.updateTo", { version: latest }) : t("actions.updateLatest"))}
          </MenuItem>,
        );
      }
      if (installed && app.switchVersion && app.canInstall !== false && !heldByGame(app, !!Router.MainRunningApp)) {
        items.push(
          <MenuGroup key="switch-version" label={t("actions.switchVersion")}>
            <ReleaseItems load={() => backend.listReleases(app.id)} item={releaseItem(app)} note={menuText} />
          </MenuGroup>,
        );
      }
      if (!installed && app.canInstall === false && app.note) {
        items.push(<MenuItem key="unavailable" disabled>{menuText(NOTE_LABELS[app.note] ? t(NOTE_LABELS[app.note]) : app.note)}</MenuItem>);
      }
      if (app.desktopOnly && installed) {
        items.push(
          <MenuItem key="desktop" onSelected={() => run(backend.switchToDesktop())}>
            {menuText(t("actions.switchToDesktop"))}
          </MenuItem>,
        );
      }
      items.push(...(options.menuItems?.(app, { installed, menuText }) ?? []));
      if (installed && app.hasConfig) {
        items.push(
          <MenuItem
            key="reset-config"
            tone="destructive"
            onSelected={() => showModal(
              <ConfirmModal
                strTitle={t("reset.title", { name: app.name })}
                strDescription={<div style={{ whiteSpace: "pre-wrap" }}>{t("reset.description", { name: app.name })}</div>}
                strOKButtonText={t("actions.reset")}
                strCancelButtonText={t("common.cancel")}
                onOK={() => run(backend.resetConfig(app.id), () => toast(app.name, t("notifications.configurationReset")))}
              />,
            )}
          >
            {menuText(t("actions.resetConfiguration"))}
          </MenuItem>,
        );
      }
      if (shortcut != null && launchable && app.art?.length) {
        items.push(
          <MenuItem
            key="refresh-art"
            onSelected={() => run(refreshArtFlow(app, shortcut), () => toast(app.name, t("notifications.artworkRefreshed")))}
          >
            {menuText(t("actions.refreshArtwork"))}
          </MenuItem>,
        );
      }
      if (shortcut != null) {
        // Offered whenever a shortcut record exists, even after uninstall,
        // so a stranded shortcut can always be cleaned up.
        items.push(
          <MenuItem
            key="remove-steam"
            onSelected={() => run(removeFromSteamFlow(app, shortcut), () => toast(app.name, t("notifications.removedFromSteam")))}
          >
            {menuText(t("actions.removeFromSteam"))}
          </MenuItem>,
        );
      }
      if (installed && app.removable) {
        items.push(
          <MenuItem key="uninstall" tone="destructive" onSelected={() => run(uninstallFlow(app, shortcut), () => { refreshCatalog().catch(() => {}); })}>
            {menuText(app.imported ? t("actions.removeFromStore") : t("actions.uninstall"))}
          </MenuItem>,
        );
      }
    }
    rememberMenuFocus(app.id);
    const label = app.summary ? (
      <>
        {app.name}
        <div style={{ fontSize: "0.75em", lineHeight: 1.3, opacity: 0.7, maxWidth: MENU_WIDTH, margin: "4px auto 0" }}>{menuText(app.summary)}</div>
      </>
    ) : app.name;
    // Steam renders any node here, but Decky types the label as a string.
    showContextMenu(<Menu label={label as string}>{items}</Menu>);
  };

  // Apps of one section, alphabetically.
  const categoryApps = (key: string) =>
    (catalog?.apps || [])
      .filter((app) => app.category === key)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  const updates = status?.updates || {};
  const apps = catalog?.apps || [];
  const pendingUpdates = status ? listedUpdates(apps, status, jobs) : [];
  if (view === UPDATES_VIEW) for (const app of pendingUpdates) keptUpdates.add(app.id);
  const listed = status ? listedUpdates(apps, status, jobs, keptUpdates) : [];
  const startable = status ? startableUpdates(listed, status, jobs, !!Router.MainRunningApp) : [];
  const running = runningUpdates(listed, jobs);
  const updateAll = () => run(backend.updateApps(startable.map((app) => app.id)));
  const cancelAll = () => run(backend.cancelUpdates(running.map((app) => app.id)));
  const checkForUpdates = () => {
    keptUpdates.clear();
    run(backend.checkUpdates(true));
    refreshStatus();
  };

  return {
    locale, fontClass, menuText, catalog, status, updates, message, jobs, view, setView, takePageFocus,
    run, toast, openMenu, refreshCatalog, refreshStatus, followJobs, categoryApps,
    pendingUpdates, listed, startable, running, updateAll, cancelAll, checkForUpdates,
  };
}
