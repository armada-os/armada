import { ButtonItem, DialogButton, Focusable, PanelSection, PanelSectionRow, Router } from "@decky/ui";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { AppRow } from "./components/AppRow";
import { t } from "./i18n";
import { backIcon, cancelIcon, updatesIcon } from "./icons";
import { appFocusId, focusPage, restoreMenuFocus, returnFocusAfterMenu, type PageFocus } from "./lib/focus";
import { isActive, isCompatTool } from "./lib/updates";
import type { CatalogApp, CatalogCategory } from "./types";
import { UPDATES_VIEW, type useAppManager } from "./useAppManager";

type Manager = ReturnType<typeof useAppManager>;

// Sections come from the catalog; "other" is the engine's own, for installed
// apps whose section the catalog no longer shows.
export function categoryTitle(category: CatalogCategory, locale: string): string {
  if (category.id === "other") return t("categories.other");
  if (typeof category.name === "string") return category.name;
  return category.name[locale] || category.name.en || category.id;
}

// A mask filled with the text color, so the icon follows focus like the label.
export function categoryIcon(category: CatalogCategory): ReactNode {
  if (!category.icon.startsWith("data:image/svg+xml;")) return null;
  const mask = `url("${category.icon}") no-repeat center / contain`;
  return (
    <span
      style={{ display: "block", flex: "none", width: 20, height: 20, opacity: 0.9,
               backgroundColor: "currentColor", mask, WebkitMask: mask }}
    />
  );
}

export function AppRows({ manager, apps, detailed }: { manager: Manager; apps: CatalogApp[]; detailed?: boolean }) {
  const { jobs, locale, status, updates, openMenu } = manager;
  return <>{apps.map((app) => (
    <div key={app.id} data-focus-id={appFocusId(app.id)}><AppRow
      app={app}
      job={jobs.get(app.id) || null}
      info={status?.installed?.[app.id] || null}
      update={updates[app.id]}
      locale={locale}
      detailed={detailed}
      onMenu={() => {
        returnFocusAfterMenu(app.id);
        openMenu(app);
      }}
    /></div>
  ))}</>;
}

// B on a subpage goes back a level instead of closing the panel. On mount and
// each new focusKey, a pending page change from takeFocus places focus.
export function BackScope({ onBack, takeFocus, focusKey, children }: {
  onBack: () => void;
  takeFocus: () => PageFocus | null;
  focusKey?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pending = takeFocus();
    if (pending) focusPage(root.current, pending.target);
  }, [focusKey]);
  return (
    <Focusable flow-children="column" onCancelActionDescription={t("common.back")}
      onCancelButton={(event) => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onBack();
      }}>
      <div ref={root} data-armada-focus-root onFocus={() => restoreMenuFocus(root.current)}>{children}</div>
    </Focusable>
  );
}

// One catalog section: a back button and its apps.
export function SectionScreen({ manager, category }: { manager: Manager; category: CatalogCategory }) {
  return (
    <BackScope onBack={() => manager.setView(null)} takeFocus={manager.takePageFocus}>
      <PanelSection title={categoryTitle(category, manager.locale)}>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => manager.setView(null)}>{t("common.back")}</ButtonItem>
        </PanelSectionRow>
        <AppRows manager={manager} apps={manager.categoryApps(category.id)} />
      </PanelSection>
    </BackScope>
  );
}

function updatesMessage(manager: Manager): string | null {
  const { jobs, status, listed, running, pendingUpdates } = manager;
  if (!status?.updateCheck || status.updateCheck === "checking") return t("updates.checking");
  const held = Router.MainRunningApp && listed.some((app) => isCompatTool(app)
    && status.updates?.[app.id] && !isActive(jobs.get(app.id)));
  if (held) return t("updates.gameRunning");
  if (status.updateCheck === "incomplete") return t("updates.incomplete");
  return pendingUpdates.length || running.length ? null : t("updates.none");
}

export function UpdatesScreen({ manager }: { manager: Manager }) {
  const { status, listed, startable, running, updateAll, cancelAll, checkForUpdates } = manager;
  const message = updatesMessage(manager);
  const busy = !!running.length;
  return (
    <BackScope onBack={() => manager.setView(null)} takeFocus={manager.takePageFocus}>
      <PanelSection title={t("updates.title")}>
        <PanelSectionRow>
          <Focusable className="armada-store-toolbar">
            <DialogButton className="armada-store-tool" aria-label={t("common.back")}
              onOKActionDescription={t("common.back")} onClick={() => manager.setView(null)}>{backIcon}</DialogButton>
            <DialogButton className="armada-store-primary" disabled={!startable.length} onClick={updateAll}>
              {startable.length ? `${t("updates.updateAll")} (${startable.length})` : t("updates.updateAll")}
            </DialogButton>
            <DialogButton className="armada-store-tool" aria-label={t(busy ? "updates.cancelAll" : "updates.check")}
              onOKActionDescription={t(busy ? "updates.cancelAll" : "updates.check")}
              disabled={!busy && (!status || status.updateCheck === "checking")}
              onClick={busy ? cancelAll : checkForUpdates}>{busy ? cancelIcon : updatesIcon}</DialogButton>
          </Focusable>
        </PanelSectionRow>
        {message && <PanelSectionRow><div className="armada-store-message">{message}</div></PanelSectionRow>}
        <AppRows manager={manager} apps={listed} detailed />
      </PanelSection>
    </BackScope>
  );
}

// The panel's first screen: one row per section, with any active job's
// progress, then updates and whatever the plugin adds below.
export function SectionMenu({ manager, title, children }: { manager: Manager; title: string; children?: ReactNode }) {
  const { catalog, jobs, locale, pendingUpdates, setView, categoryApps, takePageFocus } = manager;
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pending = takePageFocus();
    if (pending) focusPage(root.current, pending.target);
  }, []);
  return (
    <div ref={root} data-armada-focus-root onFocus={() => restoreMenuFocus(root.current)}><PanelSection title={title}>
      {catalog?.notice && <PanelSectionRow><div>{catalog.notice}</div></PanelSectionRow>}
      {(catalog?.categories || []).map((category) => {
        const activeJob = categoryApps(category.id)
          .map((app) => jobs.get(app.id))
          .find((job) => isActive(job));
        const state = activeJob ? (activeJob.percent != null ? `${activeJob.percent}%` : "...") : "";
        return (
          <PanelSectionRow key={category.id}>
            <div data-focus-id={category.id}><ButtonItem layout="below" onClick={() => setView(category.id)}>
              <div className="armada-store-row">
                {categoryIcon(category)}
                <div className="armada-store-row-text">
                  <div className="armada-store-row-name">{categoryTitle(category, locale)}</div>
                </div>
                {state && <div className="armada-store-row-state">{state}</div>}
              </div>
            </ButtonItem></div>
          </PanelSectionRow>
        );
      })}
      {!!catalog?.categories.length && <PanelSectionRow>
        <div data-focus-id={UPDATES_VIEW}><ButtonItem layout="below" onClick={() => setView(UPDATES_VIEW)}>
          <div className="armada-store-row">
            {updatesIcon}
            <div className="armada-store-row-text">
              <div className="armada-store-row-name">{t("updates.title")}</div>
            </div>
            {!!pendingUpdates.length && <div className="armada-store-badge">{pendingUpdates.length}</div>}
          </div>
        </ButtonItem></div>
      </PanelSectionRow>}
      {children}
    </PanelSection></div>
  );
}
