import { ButtonItem, MenuItem, PanelSection, PanelSectionRow } from "@decky/ui";
import { AddNonSteamGameRow } from "../armada-apps/components/AddNonSteamGame";
import { SectionMenu, SectionScreen, UpdatesScreen } from "../armada-apps/sections";
import { styles } from "../armada-apps/styles";
import { t, type Key } from "../i18n";
import type { CatalogApp, InstalledInfo } from "../armada-apps/types";
import { startAppTask, type AppTask } from "../backend";
import { UPDATES_VIEW, useAppManager } from "../armada-apps/useAppManager";
import { useEmulatorIds } from "../emulators/catalog";
import { openEmulatorSettings, openGuidedSetup, openSettings } from "../emulators/routes";
import { tabIcons } from "../icons";
import { addToCollection } from "../lib/collections";
import { loadPrefs, usePrefs } from "../prefs";
import { theme } from "../theme";

// RetroArch's downloads, queued with the installs; label names the result.
const RETROARCH_UPDATES: Array<{ menu: Key; label: Key; action: AppTask }> = [
  { menu: "apps.updateCores", label: "actions.updateRetroArchCores", action: "updateRetroArchCores" },
  { menu: "apps.updateAssets", label: "actions.updateRetroArchAssets", action: "updateRetroArchAssets" },
];

// In place of the updates until the first download has finished.
const RETROARCH_DOWNLOAD: Array<{ menu: Key; action: AppTask }> = [{ menu: "apps.downloadExtras", action: "downloadRetroArch" }];

const needsDownload = (info?: InstalledInfo) => !!(info?.coresMissing || info?.downloadIncomplete);

export const addShortcutToCollection = async (_app: CatalogApp, appid: number) => {
  const prefs = await loadPrefs();
  if (prefs.addToCollection) await addToCollection(prefs.collectionName, appid);
};

// Names the queued RetroArch downloads in their result toast.
export const taskLabel = (action: string) => {
  if (action === "downloadRetroArch") return t("actions.downloadRetroArch");
  const item = RETROARCH_UPDATES.find((entry) => entry.action === action);
  return item ? t(item.label) : "";
};

export const taskDone = () => t("actions.downloaded");

export function AppsTab() {
  const emulatorIds = useEmulatorIds();
  const prefs = usePrefs();
  const manager = useAppManager("Armada Emulation", {
    menuItems: (app, { installed, menuText }) => [
      // A detected emulator may be only a config, with no app to find.
      ...((installed || app.installType === "detected") && emulatorIds.has(app.id)
        ? [<MenuItem key="configure" onSelected={() => openEmulatorSettings(app.id)}>{menuText(t("app.settings"))}</MenuItem>]
        : []),
      ...(installed && app.id === "retroarch"
        ? (needsDownload(manager.status?.installed?.[app.id]) ? RETROARCH_DOWNLOAD : RETROARCH_UPDATES).map(({ menu, action }) => (
          <MenuItem key={action} onSelected={() => manager.run(startAppTask(app.id, action))}>{menuText(t(menu))}</MenuItem>
        ))
        : []),
    ],
    onShortcutAdded: addShortcutToCollection,
    taskLabel,
    taskDone,
  });
  const { locale, fontClass, catalog, status, message, view, toast } = manager;

  if (!catalog) {
    return (
      <div className={fontClass} lang={locale}>
        <style>{styles}</style>
        <PanelSection>
          <PanelSectionRow>
            <div>{message ?? t("common.loading")}</div>
          </PanelSectionRow>
        </PanelSection>
      </div>
    );
  }

  const section = catalog.categories.find((entry) => entry.id === view);
  return (
    <div className={fontClass} lang={locale}>
      <style>{styles}</style>
      {view === UPDATES_VIEW && catalog.categories.length
        ? <UpdatesScreen manager={manager} />
        : section
        ? <SectionScreen manager={manager} category={section} bulk />
        : (
          <>
            <PanelSection>
              {status?.homeMissing ? (
                <PanelSectionRow>
                  <ButtonItem
                    layout="below"
                    description={status.homeChecking ? undefined : t("apps.homeMissing", { path: status.homeMissing })}
                    onClick={() => openSettings("data")}
                  >
                    <div className="armada-store-row">
                      <span style={{ color: theme.warning }}>{tabIcons.Warning}</span>
                      <div className="armada-store-row-text">
                        <div className="armada-store-row-name">{t(status.homeChecking ? "data.statusChecking" : "data.statusUnavailable")}</div>
                      </div>
                    </div>
                  </ButtonItem>
                </PanelSectionRow>
              ) : null}
              {prefs && !prefs.onboarded ? (
                <PanelSectionRow>
                  <ButtonItem layout="below" description={t("setup.startDescription")} onClick={openGuidedSetup}>
                    <div className="armada-store-row">
                      {tabIcons.Guide}
                      <div className="armada-store-row-text">
                        <div className="armada-store-row-name">{t("setup.title")}</div>
                      </div>
                    </div>
                  </ButtonItem>
                </PanelSectionRow>
              ) : null}
              <PanelSectionRow>
                <ButtonItem layout="below" onClick={() => openSettings()}>
                  <div className="armada-store-row">
                    {tabIcons.Settings}
                    <div className="armada-store-row-text">
                      <div className="armada-store-row-name">{t("app.settings")}</div>
                    </div>
                  </div>
                </ButtonItem>
              </PanelSectionRow>
            </PanelSection>
            <SectionMenu manager={manager} title={t("apps.title")}>
              <AddNonSteamGameRow home={catalog.home} toast={toast} />
            </SectionMenu>
          </>
        )}
    </div>
  );
}
