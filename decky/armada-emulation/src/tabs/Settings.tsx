import { toaster } from "@decky/api";
import { useEffect, useState } from "react";
import { errorText } from "../armada-apps/lib/errors";
import * as backend from "../backend";
import { choose, confirm, moveData, showResult, toastDone } from "../dialogs";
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
export const setSwitch = async (switchInfo: (typeof SWITCHES)[number], on: boolean) => {
  if (on && !(await confirm(t("settings.optimizeOnTitle", { name: t(switchInfo.label) }), t("settings.optimizeOnAll"), t("settings.optimizeOn")))) return;
  await savePrefs({ [switchInfo.pref]: on });
};

export const report = (error: unknown) =>
  toaster.toast({ title: t("settings.notSaved"), body: errorText(error), duration: 4000 });

// The collection name as typed.
export function useCollectionName(prefs: ReturnType<typeof usePrefs>) {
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

  return [collectionName, setCollectionName] as const;
}
