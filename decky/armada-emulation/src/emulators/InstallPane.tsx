import { DialogButton, Focusable, gamepadDialogClasses } from "@decky/ui";
import { useEffect, useRef } from "react";
import { cancelJob, installApps } from "../armada-apps/backend";
import { jobLabel } from "../armada-apps/components/AppRow";
import { t as shared } from "../armada-apps/i18n";
import { isActive } from "../armada-apps/lib/updates";
import type { CatalogApp } from "../armada-apps/types";
import { useAppManager } from "../armada-apps/useAppManager";
import { confirm, ProgressLine } from "../dialogs";
import { t } from "../i18n";
import { createStore } from "../store";
import { addShortcutToCollection, taskDone, taskLabel } from "../tabs/Apps";
import type { EmulatorEntry } from "./types";

type Manager = Pick<ReturnType<typeof useAppManager>, "catalog" | "status" | "jobs" | "run">;

const manager = createStore<Manager | null>(null);

// Follows installs while the settings page is open. On its own, so a poll
// redraws only the pages of emulators not installed. onChanged: an app was
// installed or removed, or its job ended.
export function InstallWatcher({ onChanged }: { onChanged: () => void }) {
  const { catalog, status, jobs, run } = useAppManager("Armada Emulation", { onShortcutAdded: addShortcutToCollection, taskLabel, taskDone });
  useEffect(() => {
    manager.set({ catalog, status, jobs, run });
  }, [catalog, status]);
  const state = status ? JSON.stringify([
    Object.keys(status.installed ?? {}).filter((id) => status.installed?.[id]?.installed).sort(),
    status.jobs.filter(isActive).map((job) => job.appId).sort(),
  ]) : null;
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (state === null || state === seen.current) return;
    const first = seen.current === null;
    seen.current = state;
    if (!first) onChanged();
  }, [state]);
  return null;
}

// In place of the settings of an emulator that is not installed.
export function InstallPane({ emulator }: { emulator: EmulatorEntry }) {
  const current = manager.use();
  const ids = emulator.appIds ?? [emulator.id];
  const apps = (current?.catalog?.apps ?? []).filter((app) => ids.includes(app.id) && app.canInstall !== false);
  const start = async (app: CatalogApp) => {
    if (app.confirmation && !(await confirm(app.name, app.confirmation, shared("actions.install")))) return;
    current?.run(installApps([app.id]));
  };
  return (
    <>
      <div className="armada-emulation-settings-notice">{t("editor.noConfig", { name: emulator.name })}</div>
      <Focusable flow-children="horizontal" className="armada-emulation-optimize-row">
        {apps.map((app) => {
          const job = current?.jobs.get(app.id);
          const active = isActive(job);
          const label = active ? shared("actions.stopInstall") : apps.length > 1 ? t("editor.installApp", { name: app.name }) : shared("actions.install");
          return (
            <div key={app.id} className="armada-emulation-install">
              <DialogButton className={`${gamepadDialogClasses.NoMinWidth} armada-emulation-optimize-button`}
                onClick={() => (active ? current?.run(cancelJob(app.id)) : void start(app))}>
                {label}
              </DialogButton>
              {job && (active || job.phase === "error") ? (
                <div className={`armada-emulation-settings-notice${active ? "" : " armada-emulation-settings-error"}`}>{jobLabel(job)}</div>
              ) : null}
              {active && job?.percent != null ? <ProgressLine percent={job.percent} /> : null}
            </div>
          );
        })}
      </Focusable>
    </>
  );
}
