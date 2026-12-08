import { toaster } from "@decky/api";
import { ConfirmModal, Menu, MenuGroup, MenuItem, Router, showContextMenu, showModal } from "@decky/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import * as backend from "./backend";
import { registeredCompatTools, syncCompatToolLabels, watchCompatToolLabels } from "./lib/compatTools";
import { captureModalReturnFocus, forgetMenuFocus, returnFocusAfterMenu, type PageFocus } from "./lib/focus";
import { addToSteam, launchShortcut, removeFromSteam } from "./lib/shortcuts";
import { flagComponent } from "./lib/removedComponents";
import { displayVersion, isActive, listedUpdates, runningUpdates, startableUpdates } from "./lib/updates";
import { SIMPLIFIED_CHINESE_FONT_FAMILY } from "./styles";
import type { Catalog, CatalogApp, Job, Release, Status } from "./types";
import { t, type TranslationKey } from "./i18n";
import { useLocale } from "./hooks/useLocale";

// Catalog, status and job handling shared by every Armada app panel: polling,
// toasts, the per-app menu, and the Steam shortcut queue the backend keeps.

// Only these two backend-authored notes are localized; any other note is shown
// verbatim so unknown backend text is never mislabeled.
const NOTE_LABELS: Record<string, TranslationKey> = {
  "Paid apps are not supported": "notes.paidAppsUnsupported",
  "Unavailable for this device or anonymous session": "notes.deviceOrSessionUnavailable",
};

// The QAM unmounts the panel whenever a menu or modal takes focus, so
// per-render state cannot survive a drill-down.
// The release list loads inside the Rollback submenu, so the app menu stays
// open instead of closing back to the panel while releases are fetched.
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
let cachedCatalog: Catalog | null = null;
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
// Set when a Proton install needing a restart ends while the panel is not
// shown; the panel asks once it is shown again.
let restartPending = false;
let panelOpen = false;
const observedJobs = new Map<string, Job>();
// When an ended job's app was first missing from the catalog.
const missingSince = new Map<string, number>();
// When the fetch that returned each catalog started.
const catalogFetchedAt = new WeakMap<Catalog, number>();

function notify(title: string, body?: string) {
  try {
    toaster.toast({ title, body });
  } catch (error) {
  }
}

// Returns whether a job ended, and whether a catalog fetched after fetchedAt
// is needed: an ended job's app is missing, and is reported once one has it.
function observeJobs(catalog: Catalog, status: Status, fetchedAt: number) {
  let finished = false;
  let missing = false;
  for (const job of status.jobs) {
    const previous = observedJobs.get(job.appId);
    const app = catalog.apps.find((entry) => entry.id === job.appId);
    if (!app && isActive(previous) && !isActive(job)) {
      const since = missingSince.get(job.appId) ?? Date.now();
      missingSince.set(job.appId, since);
      // A catalog fetched since then still lacking the app means it never joins.
      if (fetchedAt <= since) {
        missing = true;
        continue;
      }
    }
    missingSince.delete(job.appId);
    observedJobs.set(job.appId, job);
    if (!isActive(previous) || isActive(job) || !app) continue;
    if (job.phase === "error") {
      notify(app.name, job.error || t("common.failed"));
    } else if (job.phase === "done") {
      finished = true;
      if (app.installType === "proton" || app.installType === "turnip") {
        flagComponent(app.installType, app.id, job.action === "uninstall");
      }
      if (job.action === "uninstall") {
        notify(app.name, t("common.uninstalled"));
      } else if (app.installType === "proton") {
        registeredCompatTools()
          .then((tools) => tools.has(app.id))
          .catch(() => false)
          .then((registered) => {
            if (registered) notify(app.name, t("common.installed"));
            else if (panelOpen) promptSteamRestart();
            else {
              restartPending = true;
              notify(app.name, t("notifications.restartSteamToUse"));
            }
          });
      } else {
        notify(app.name, t("common.installed"));
      }
    }
  }
  // An active entry may be a job started after this status was fetched.
  for (const [id, job] of observedJobs) {
    if (!isActive(job) && !status.jobs.some((entry) => entry.appId === id)) observedJobs.delete(id);
  }
  for (const id of missingSince.keys()) {
    if (!status.jobs.some((entry) => entry.appId === id)) missingSince.delete(id);
  }
  return { finished, missing };
}

function observeBackgroundJobs(catalog: Catalog, status: Status, fetchedAt: number) {
  return !panelOpen && observeJobs(catalog, status, fetchedAt).missing;
}

function showPendingRestart() {
  if (!restartPending) return;
  restartPending = false;
  promptSteamRestart();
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
  try {
    showModal(<ConfirmModal
      strTitle={t("restart.title")}
      strDescription={t("restart.description")}
      strOKButtonText={t("restart.now")}
      strCancelButtonText={t("restart.later")}
      onOK={restartSteam}
      onCancel={returnFocus}
    />, undefined, { fnOnClose: () => { restartPromptOpen = false; } });
  } catch (error) {
    restartPromptOpen = false;
    throw error;
  }
}

export function useAppManager(title: string) {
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
  const [catalog, setCatalogState] = useState<Catalog | null>(cachedCatalog);
  const [status, setStatus] = useState<Status | null>(cachedStatus);
  const staleStatus = useRef(cachedStatus);
  const [view, setViewState] = useState<string | null>(rememberedView);
  const [message, setMessage] = useState<string | null>(null);
  const setCatalog = useCallback((next: Catalog | null) => {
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
  const statusInFlight = useRef(false);
  // One fetch at a time, across panel reopenings, so an older reply never lands
  // after a newer one; fresh skips joining a fetch older than a backend change.
  const refreshCatalog = useCallback((fresh = false) => {
    if (!catalogInFlight || fresh) {
      const run: Promise<void> = (catalogInFlight || Promise.resolve())
        .catch(() => {})
        .then(() => {
          const started = Date.now();
          return backend.getCatalog().then((next) => {
            cachedCatalog = next;
            catalogFetchedAt.set(next, started);
          });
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
    panelOpen = true;
    showPendingRestart();
    refreshCatalog()
      .catch((error) => {
        if (!unmounted.current) setMessage(String(error));
      });
    refreshStatus();
    backend.checkUpdates().catch(() => {});
    const timer = window.setInterval(refreshStatus, 1000);
    return () => {
      unmounted.current = true;
      panelOpen = false;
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

  const toast = useCallback(notify, []);

  useEffect(() => {
    if (!status || !catalog || status === staleStatus.current) return;
    const { finished, missing } = observeJobs(catalog, status, catalogFetchedAt.get(catalog) ?? 0);
    if (status.jobs.some(isActive)) watchCompatToolLabels(observeBackgroundJobs);
    // Joining a fetch in flight avoids queueing one per status tick.
    if (finished || missing) refreshCatalog(missing && !catalogInFlight).catch(() => {});
  }, [status, catalog]);

  useEffect(() => {
    if (catalog && status) syncCompatToolLabels(catalog, status);
  }, [catalog, status]);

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

  const run = useCallback((work: Promise<unknown>, onDone?: () => void, trackUpdates = false) => {
    work
      .then((result) => {
        if (result && typeof result === "object" && "appId" in result && "phase" in result) {
          const job = result as Job;
          if (isActive(job)) observedJobs.set(job.appId, job);
        }
        if (trackUpdates && Array.isArray(result)) {
          for (const appId of result) {
            observedJobs.set(appId, { appId, action: "install", phase: "queued", percent: null, error: "" });
          }
        }
        onDone?.();
        refreshStatus();
        watchCompatToolLabels(observeBackgroundJobs);
      })
      .catch((error) => toast(title, String(error)));
  }, [refreshStatus, toast]);

  const addToSteamFlow = async (app: CatalogApp) => {
    const pending = shortcutAdds.get(app.id);
    if (pending) return pending;
    const work = (async () => {
      const appid = await addToSteam(app.launch, status?.shortcuts?.[app.id] ?? createdShortcuts.get(app.id),
        (id) => createdShortcuts.set(app.id, id));
      await backend.recordShortcut(app.id, appid);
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
    const label = displayVersion(locale, release.version, release.stamp);
    const date = release.stamp ? new Date(release.stamp) : null;
    const when = date && !isNaN(date.getTime()) ? date.toLocaleDateString(locale) : "";
    const text = [label, release.prerelease ? t("status.prerelease") : "", when].filter(Boolean).join("  ");
    return (
      <MenuItem
        key={release.tag}
        disabled={release.version === status?.installed?.[app.id]?.version}
        onSelected={() => run(backend.rollbackApp(app.id, release.tag))}
      >
        {menuText(text)}
      </MenuItem>
    );
  };

  const openMenu = (app: CatalogApp) => {
    const job = jobs.get(app.id) || null;
    const active = isActive(job);
    const installed = !!status?.installed?.[app.id]?.installed;
    const conflicts = status?.installed?.[app.id]?.conflicts || [];
    const shortcut = status?.shortcuts?.[app.id];
    const items: ReactNode[] = [];
    const update = installed ? updates[app.id] : undefined;
    if (installed && !active) {
      const info = status?.installed?.[app.id];
      const version = update ? displayVersion(locale, update.latest, update.date) : displayVersion(locale, info?.version, info?.date);
      // Whatever the Store cannot remove came with the image.
      const builtIn = !app.removable;
      const label = update
        ? version ? t("status.updateVersion", { version }) : t("status.update")
        : builtIn
          ? version ? t("status.builtInVersion", { version }) : t("status.builtIn")
          : version ? t("status.installedVersion", { version }) : t("common.installed");
      items.push(<MenuItem key="status" disabled>{menuText(label)}</MenuItem>);
    }
    if (active) {
      items.push(<MenuItem key="cancel" onSelected={() => run(backend.cancelJob(app.id))}>{menuText(t("common.cancel"))}</MenuItem>);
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
                toast(title, String(error));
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
          <MenuItem key="replace" onSelected={() => run(backend.replaceApp(app.id))}>
            {menuText(t("actions.replaceVersion", { kind }))}
          </MenuItem>,
        );
      } else if ((!installed || update) && app.canInstall !== false) {
        // The status line above names the version.
        items.push(
          <MenuItem key="install" onSelected={() => run(backend.installApp(app.id))}>
            {menuText(installed ? t("actions.updateLatest") : t("actions.install"))}
          </MenuItem>,
        );
      }
      if (installed && app.rollback && app.canInstall !== false) {
        items.push(
          <MenuGroup key="rollback" label={t("actions.rollback")}>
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
      if (installed && app.hasConfig) {
        items.push(
          <MenuItem
            key="reset-config"
            tone="destructive"
            onSelected={() => run(backend.resetConfig(app.id), () => toast(app.name, t("notifications.configurationReset")))}
          >
            {menuText(t("actions.resetConfiguration"))}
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
    showContextMenu(<Menu label={app.name}>{items}</Menu>);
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
  const updateAll = () => run(backend.updateApps(startable.map((app) => app.id)), undefined, true);
  const cancelAll = () => run(backend.cancelUpdates(running.map((app) => app.id)));
  const checkForUpdates = () => {
    keptUpdates.clear();
    run(backend.checkUpdates(true));
    refreshStatus();
  };

  return {
    locale, fontClass, menuText, catalog, status, updates, message, jobs, view, setView, takePageFocus,
    run, toast, openMenu, refreshCatalog, refreshStatus, categoryApps,
    pendingUpdates, listed, startable, running, updateAll, cancelAll, checkForUpdates,
  };
}
