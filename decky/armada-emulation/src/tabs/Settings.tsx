import { toaster } from "@decky/api";
import { ButtonItem, PanelSection, PanelSectionRow, TextField, ToggleField } from "@decky/ui";
import { useEffect, useState } from "react";
import { errorText } from "../armada-apps/lib/errors";
import * as backend from "../backend";
import { choose, confirm, moveData, showResult, toastDone } from "../dialogs";
import { openGuidedSetup } from "../emulators/routes";
import { t } from "../i18n";
import { savePrefs, SWITCHES, usePrefs } from "../prefs";

// Off leaves the configs as they are, so the paths would stay the Emulation home's.
export const turnOffAutoApply = async () => {
  const emulators = await backend.homePathsInUse();
  const restore = emulators.length
    ? await choose(t("settings.restorePathsTitle"), t("settings.restorePathsDescription", { emulators: emulators.join(", ") }), t("settings.restorePaths"), t("settings.keepPaths"))
    : false;
  if (restore === null) return;
  if (restore) {
    const { changed, failed } = await backend.restoreStockPaths();
    if (failed.length) showResult(t("settings.paths"), failed.join("\n"));
    else toastDone(t("settings.pathsRestored"), changed.join(", "));
  }
  await savePrefs({ autoApplyConfigs: false });
};

// Turning it on moves emulators to the Emulation home's folders at their next update,
// but not those whose data the user leaves in their own folders.
export const turnOnAutoApply = async () => {
  const home = await backend.getEmulationHomeState();
  const moved = home.setUp ? await moveData() : "";
  if (moved === null) return;
  await savePrefs({ autoApplyConfigs: true });
  if (moved) toastDone(t("files.moved"), moved);
};

// Turning one on writes its settings now, so it asks first.
const setSwitch = async (switchInfo: (typeof SWITCHES)[number], on: boolean) => {
  if (on && !(await confirm(t("settings.optimizeOnTitle", { name: t(switchInfo.label) }), t("settings.optimizeOnAll"), t("settings.optimizeOn")))) return;
  await savePrefs({ [switchInfo.pref]: on });
};

const report = (error: unknown) =>
  toaster.toast({ title: t("settings.notSaved"), body: errorText(error), duration: 4000 });

export function SettingsTab() {
  const prefs = usePrefs();
  const [collectionName, setCollectionName] = useState(prefs?.collectionName ?? "");

  useEffect(() => {
    if (prefs) setCollectionName(prefs.collectionName);
  }, [prefs?.collectionName]);

  // Saved once typing pauses, so each keystroke is not a write.
  useEffect(() => {
    const name = collectionName.trim();
    if (!prefs || !name || name === prefs.collectionName) return;
    const timer = window.setTimeout(() => savePrefs({ collectionName: name }).catch(report), 800);
    return () => window.clearTimeout(timer);
  }, [collectionName]);

  if (!prefs) {
    return (
      <PanelSection title={t("settings.title")}>
        <PanelSectionRow>
          <div>{t("common.loading")}</div>
        </PanelSectionRow>
      </PanelSection>
    );
  }

  const save = (changes: Partial<backend.Prefs>) => savePrefs(changes).catch(report);

  return (
    <>
      <PanelSection title={t("settings.title")}>
        <PanelSectionRow>
          <ToggleField
            label={t("settings.useCollection")}
            description={t("settings.useCollectionDescription")}
            checked={prefs.addToCollection}
            onChange={(checked) => save({ addToCollection: checked })}
          />
        </PanelSectionRow>
        {prefs.addToCollection ? (
          <PanelSectionRow>
            <TextField
              label={t("settings.collectionName")}
              value={collectionName}
              onChange={(event) => setCollectionName(event.target.value)}
            />
          </PanelSectionRow>
        ) : null}
        <PanelSectionRow>
          <ToggleField
            label={t("settings.autoApply")}
            description={t("settings.autoApplyDescription")}
            checked={prefs.autoApplyConfigs}
            onChange={(checked) => (checked ? turnOnAutoApply() : turnOffAutoApply()).catch(report)}
          />
        </PanelSectionRow>
        {SWITCHES.map((switchInfo) => (
          <PanelSectionRow key={switchInfo.name}>
            <ToggleField
              label={t(switchInfo.label)}
              description={t(switchInfo.description)}
              checked={prefs[switchInfo.pref]}
              disabled={!prefs.autoApplyConfigs}
              onChange={(checked) => setSwitch(switchInfo, checked).catch(report)}
            />
          </PanelSectionRow>
        ))}
      </PanelSection>
      <PanelSection title={t("setup.title")}>
        <PanelSectionRow>
          <ButtonItem layout="below" description={t("setup.startDescription")} onClick={openGuidedSetup}>
            {t("setup.start")}
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    </>
  );
}
