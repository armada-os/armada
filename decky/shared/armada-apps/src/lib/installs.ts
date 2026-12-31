import type { CatalogApp, Job, Status } from "../types";
import { isActive } from "./updates";

// What a bulk install takes, as the backend's start_installs does. An app with
// a rival packaging on the system is replaced from its own menu instead.
export function installableApps(apps: CatalogApp[], status: Status | null, jobs: Map<string, Job>): CatalogApp[] {
  return apps.filter((app) => app.canInstall !== false && !app.retired
    && !status?.installed?.[app.id]?.installed
    && !status?.installed?.[app.id]?.conflicts?.length
    && !isActive(jobs.get(app.id)));
}
