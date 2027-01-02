import * as backend from "../backend";
import type { Status } from "../types";
import { isActive } from "./updates";

let unloaded = false;
let watching = false;
let watchRevision = 0;
const MAX_FAILURES = 20;

// A reloaded plugin's old module keeps running, so its watcher must end.
export function stopWatchingJobs(): void {
  unloaded = true;
}

// A job can finish after the panel is closed, so its end is reported from here.
export function watchJobs(onStatus: (status: Status) => void): void {
  watchRevision++;
  if (watching || unloaded) return;
  watching = true;
  (async () => {
    try {
      let failures = 0;
      while (!unloaded && failures < MAX_FAILURES) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        if (unloaded) return;
        try {
          const revision = watchRevision;
          const status = await backend.getStatus();
          if (unloaded) return;
          failures = 0;
          onStatus(status);
          // A job can show as finished just before it reaches the ended log.
          const logged = new Set(status.ended?.map((job) => job.id));
          if (status.jobs.every((job) => !isActive(job) && logged.has(job.id)) && revision === watchRevision) return;
        } catch {
          failures++;
        }
      }
    } finally {
      watching = false;
    }
  })();
}
