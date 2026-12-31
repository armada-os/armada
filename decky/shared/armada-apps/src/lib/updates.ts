import type { CatalogApp, InstalledInfo, Job, Release, Status } from "../types";

type Jobs = Map<string, Job>;

const TERMINAL_PHASES = ["done", "error", "cancelled"];

export function isActive(job?: Job | null): boolean {
  return !!job && !TERMINAL_PHASES.includes(job.phase);
}

export function listedUpdates(apps: CatalogApp[], status: Status, jobs: Jobs, kept?: ReadonlySet<string>): CatalogApp[] {
  return apps
    .filter((app) => status.updates?.[app.id]
      || (kept?.has(app.id) && (status.installed?.[app.id]?.installed || isActive(jobs.get(app.id)))))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export function isCompatTool(app: CatalogApp): boolean {
  return app.installType === "compattool";
}

// Replacing a compatibility tool deletes files a running game still loads.
export function heldByGame(app: CatalogApp, gameRunning: boolean): boolean {
  return gameRunning && isCompatTool(app);
}

export function startableUpdates(apps: CatalogApp[], status: Status, jobs: Jobs, gameRunning: boolean): CatalogApp[] {
  return apps.filter((app) => status.updates?.[app.id]
    && app.canInstall !== false
    && !status.installed?.[app.id]?.conflicts?.length
    && !isActive(jobs.get(app.id))
    && !heldByGame(app, gameRunning));
}

export function runningUpdates(apps: CatalogApp[], jobs: Jobs): CatalogApp[] {
  return apps.filter((app) => {
    const job = jobs.get(app.id);
    return job?.action === "install" && isActive(job);
  });
}

// A tag with no digits, like "nightly", is reused for every build, so the
// upload date tells builds apart. A full commit hash is cut to 8 characters.
export function displayVersion(locale: string, value?: string, date?: string) {
  let version = (value || "").trim().replace(/^v(?=\d)/, "").replace(/\b([0-9a-f]{8})[0-9a-f]{32}\b/, "$1");
  const when = date ? new Date(date) : null;
  if (version && !/\d/.test(version) && when && !isNaN(when.getTime())) {
    const sameYear = when.getFullYear() === new Date().getFullYear();
    const day = when.toLocaleDateString(locale, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
    version = `${version} ${day}`;
  }
  return version;
}

// As the update check does: a reused tag like "nightly" names every build,
// so the upload date decides when both are known.
export function isInstalledRelease(release: Release, info?: InstalledInfo | null): boolean {
  if (!info?.installed) return false;
  if (release.stamp && info.date) return release.stamp === info.date;
  return release.version === info.version;
}
