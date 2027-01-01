import { ButtonItem, gamepadDialogClasses, PanelSectionRow } from "@decky/ui";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { t, type TranslationKey } from "../i18n";
import { stateIcons } from "../icons";
import { displayVersion, isActive } from "../lib/updates";
import type { CatalogApp, InstalledInfo, Job, Update } from "../types";

const PHASE_LABELS: Record<string, TranslationKey> = {
  queued: "jobs.queued",
  resolving: "jobs.resolving",
  downloading: "jobs.downloading",
  installing: "jobs.installing",
  extracting: "jobs.extracting",
  removing: "jobs.removing",
  cancelled: "jobs.cancelled",
  done: "jobs.done",
};

// The QAM remounts the panel when an app's menu closes, with focus back on the
// first row; the row whose menu it was takes it back once the panel settles.
let focusAfterMenu: string | null = null;
const REFOCUS_DELAY_MS = 120;

export const rememberMenuFocus = (appId: string) => {
  focusAfterMenu = appId;
};

export function jobLabel(job: Job): string {
  if (job.phase === "error") return job.error || t("common.failed");
  const key = PHASE_LABELS[job.phase];
  const label = key ? t(key) : job.phase;
  return job.percent != null ? `${label} ${job.percent}%` : label;
}

export function AppIcon({ app }: { app: CatalogApp }) {
  return app.icon
    ? <img src={app.icon} alt="" loading="lazy" />
    : <div className="armada-store-icon-fallback">{(app.name || "?").slice(0, 1).toUpperCase()}</div>;
}

// An app to pick for a bulk install: an app row whose state is Steam's
// toggle switch, drawn only, so the whole row is one button.
export function AppPickRow({ app, checked, onChange }: {
  app: CatalogApp;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <PanelSectionRow>
      <ButtonItem layout="below" onClick={() => onChange(!checked)}>
        <div className="armada-store-row" role="checkbox" aria-checked={checked}>
          <AppIcon app={app} />
          <div className="armada-store-row-text">
            <div className="armada-store-row-name">{app.name}</div>
          </div>
          <div className={`${gamepadDialogClasses.Toggle}${checked ? ` ${gamepadDialogClasses.On}` : ""}`} style={{ flex: "none" }} aria-hidden="true">
            <div className={gamepadDialogClasses.ToggleRail} />
            <div className={gamepadDialogClasses.ToggleSwitch} />
          </div>
        </div>
      </ButtonItem>
    </PanelSectionRow>
  );
}

export function AppRow({ app, job, info, update, locale, detailed, onMenu }: {
  app: CatalogApp;
  job: Job | null;
  info: InstalledInfo | null;
  update?: Update;
  locale: string;
  detailed?: boolean;
  onMenu: () => void;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const nav = useRef<{ TakeFocus?: () => void } | null>(null);
  useEffect(() => {
    if (focusAfterMenu !== app.id) return;
    focusAfterMenu = null;
    // After the tab bar scrolls to the top and the QAM's own first focus.
    const timer = window.setTimeout(() => {
      if (nav.current?.TakeFocus) {
        nav.current.TakeFocus();
        return;
      }
      wrapper.current?.querySelector<HTMLElement>('[tabindex], button, [role="button"]')?.focus();
    }, REFOCUS_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [app.id]);
  const active = isActive(job);
  const failed = job?.phase === "error";
  const installed = !!info?.installed;
  // A rival packaging is still an install the user has, and replacing it is the
  // action to offer, so it reads as an update rather than as absent.
  const conflicted = !!info?.conflicts?.length;
  let state: ReactNode = null;
  let stateClass = "armada-store-row-state";
  if (active && job) state = job.percent != null ? `${job.percent}%` : detailed ? null : "...";
  else if (failed) {
    state = stateIcons.error;
    stateClass += " armada-store-error";
  } else if (conflicted || (installed && update)) {
    state = stateIcons.update;
    stateClass += " armada-store-update";
  } else if (installed) state = info?.pinned ? stateIcons.pinned : stateIcons.installed;
  let detail = "";
  if (detailed && job && !(update && job.phase === "done")) detail = jobLabel(job);
  else if (detailed && update) detail = displayVersion(locale, update.latest, update.date) || t("status.update");
  return (
    <PanelSectionRow>
      <div ref={wrapper}>
        <ButtonItem layout="below" onClick={onMenu} {...{ navRef: nav }}>
          <div className="armada-store-row">
            <AppIcon app={app} />
            <div className="armada-store-row-text">
              <div className="armada-store-row-name">{app.name}</div>
              {detail && <div className="armada-store-row-detail">{detail}</div>}
              {active && job?.percent != null && (
                <div className="armada-store-progress">
                  <div style={{ width: `${Math.max(0, Math.min(100, job.percent))}%` }} />
                </div>
              )}
            </div>
            {state && <div className={stateClass}>{state}</div>}
          </div>
        </ButtonItem>
      </div>
    </PanelSectionRow>
  );
}
