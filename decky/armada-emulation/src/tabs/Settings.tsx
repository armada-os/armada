import { toaster } from "@decky/api";
import { useEffect, useState } from "react";
import { errorText } from "../armada-apps/lib/errors";
import { confirm } from "../dialogs";
import { t } from "../i18n";
import { savePrefs, SWITCHES, usePrefs } from "../prefs";

// The Emulation home's paths are its own opt-in, managed on the Data tab, so neither touches them.
export const turnOffAutoApply = () => savePrefs({ autoApplyConfigs: false });

export const turnOnAutoApply = () => savePrefs({ autoApplyConfigs: true });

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
