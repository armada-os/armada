import { toaster } from "@decky/api";
import { PanelSection } from "@decky/ui";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { Dispatch, SetStateAction } from "react";
import {
  getBottomScreenActive,
  getConfig,
  setBottomScreenBrightness as applyBottomScreenBrightness,
  setBottomScreenBrightnessSync as applyBottomScreenBrightnessSync,
  setBottomScreenEnabled as applyBottomScreenEnabled,
  setDesktopMode as applyDesktopMode,
  setMtpEnabled as applyMtpEnabled,
  setSshEnabled as applySshEnabled,
  setSwipeGesturesEnabled as applySwipeGesturesEnabled,
  setTouchWakeEnabled as applyTouchWakeEnabled,
} from "../backend";
import { ConfigSection } from "../components/ConfigSection";
import type { ConfigSectionState } from "../hooks/useConfigSection";
import { hasExperimentalConfig } from "../lib/configSections";
import { ReadOnlyRow, SectionDescription, SelectEdit, SliderEdit, ToggleRow } from "../components/widgets";
import { useDebouncedApply } from "../hooks/useDebouncedApply";
import { t, translateLabel } from "../i18n";
import { createConfigMutation, markConfigFieldChange } from "../lib/configMutation";
import { updateMessage } from "../lib/updateWatcher";
import type { AboutConfig, Config, UpdateStatus } from "../types";

const saveMtpEnabled = createConfigMutation("mtpEnabled", applyMtpEnabled, { read: getConfig });
const saveBottomScreenEnabled = createConfigMutation("bottomScreenEnabled", applyBottomScreenEnabled, { read: getConfig });
const saveBottomScreenBrightnessSync = createConfigMutation("bottomScreenBrightnessSync", applyBottomScreenBrightnessSync, { read: getConfig });
const saveDesktopMode = createConfigMutation("desktopMode", applyDesktopMode, { read: getConfig });
const saveSshEnabled = createConfigMutation("sshEnabled", applySshEnabled, { read: getConfig });
const saveTouchWakeEnabled = createConfigMutation("touchWakeEnabled", applyTouchWakeEnabled, { read: getConfig });
const saveSwipeGesturesEnabled = createConfigMutation("swipeGesturesEnabled", applySwipeGesturesEnabled, { read: getConfig, optimistic: false });

export function SshSetting({ config, setConfig }: {
  config: Config & Pick<AboutConfig, "sshEnabled">;
  setConfig: Dispatch<SetStateAction<Config | null>>;
}) {
  return <ToggleRow label={t("settings.enableSsh")} value={config.sshEnabled} onChange={(enabled) => saveSshEnabled(config, setConfig, enabled)} />;
}

export function Settings({ config, setConfig, state, ssh, update }: {
  config: Config;
  update: UpdateStatus | null;
  state: ConfigSectionState;
  ssh: ReactNode;
  setConfig: Dispatch<SetStateAction<Config | null>>;
}) {
  const [swipeGesturesSaving, setSwipeGesturesSaving] = useState(false);
  const updateBottomScreenBrightness = useDebouncedApply(
    async () => (await getConfig()).bottomScreenBrightness,
    (value) => setConfig((current) => current ? { ...current, bottomScreenBrightness: value } : current),
    applyBottomScreenBrightness,
    t("settings.bottomScreenBrightnessError"),
    150,
  );
  const setBottomScreenBrightness = (value: number) => {
    markConfigFieldChange(setConfig, "bottomScreenBrightness");
    updateBottomScreenBrightness(value);
  };

  useEffect(() => {
    if (!config.bottomScreenBrightnessSupported) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const active = await getBottomScreenActive();
        if (!cancelled) {
          markConfigFieldChange(setConfig, "bottomScreenActive");
          setConfig((current) => current && current.bottomScreenActive !== active
            ? { ...current, bottomScreenActive: active } : current);
        }
      } catch (error) {
        if (!cancelled) setConfig((current) => current && current.bottomScreenActive
          ? { ...current, bottomScreenActive: false } : current);
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [config.bottomScreenBrightnessSupported, setConfig]);

  const setMtpEnabled = (enabled: boolean) => saveMtpEnabled(config, setConfig, enabled);
  const setSwipeGesturesEnabled = async (enabled: boolean) => {
    if (swipeGesturesSaving) return;
    setSwipeGesturesSaving(true);
    try {
      await saveSwipeGesturesEnabled(config, setConfig, enabled, (error) => {
        toaster.toast({ title: t("settings.swipeGesturesError"), body: String(error) });
      });
    } finally {
      setSwipeGesturesSaving(false);
    }
  };
  const setTouchWakeEnabled = (enabled: boolean) => saveTouchWakeEnabled(config, setConfig, enabled, (error) => {
    toaster.toast({ title: t("settings.touchWakeError"), body: String(error) });
  });
  const setBottomScreenEnabled = (enabled: boolean) => saveBottomScreenEnabled(config, setConfig, enabled, (error) => {
    toaster.toast({ title: t("settings.bottomScreenError"), body: String(error) });
  });
  const setBottomScreenBrightnessSync = (enabled: boolean) => saveBottomScreenBrightnessSync(config, setConfig, enabled, (error) => {
    toaster.toast({ title: t("settings.syncBrightnessError"), body: String(error) });
  });
  const setDesktopMode = (value: string) => saveDesktopMode(config, setConfig, value, (error) => {
    toaster.toast({ title: t("settings.desktopModeError"), body: String(error) });
  });

  return (
    <>
      <PanelSection title={t("settings.general")}>
        {update && <ReadOnlyRow label={t("update.title")} description={updateMessage(update)} />}
        {ssh}
        <ConfigSection config={config} state={state} loaded={hasExperimentalConfig} compact>
          {current => <>
            <ToggleRow
              label={t("settings.usbFileTransfer")}
              description={current.mtpEnabled ? t("settings.enabledUntilShutdown") : t("settings.usbDescription")}
              value={current.mtpEnabled}
              onChange={setMtpEnabled}
            />
            <ToggleRow
              label={t("settings.swipeGestures")}
              description={t("settings.swipeGesturesDescription")}
              value={current.swipeGesturesEnabled}
              disabled={swipeGesturesSaving}
              onChange={setSwipeGesturesEnabled}
              bottomSeparator={current.touchWakeSupported ? "standard" : "none"}
            />
            {current.touchWakeSupported ? (
              <ToggleRow
                label={t("settings.touchWake")}
                description={t("settings.touchWakeDescription")}
                value={current.touchWakeEnabled}
                onChange={setTouchWakeEnabled}
                bottomSeparator="none"
              />
            ) : null}
          </>}
        </ConfigSection>
      </PanelSection>
      {(config.desktopModes?.length || 0) > 1 ? (
        <PanelSection title={t("settings.desktopMode")}>
          <SectionDescription>{t("settings.desktopDescription")}</SectionDescription>
          <SelectEdit
            bottomSeparator="none"
            value={config.desktopMode || "desktop"}
            options={(config.desktopModes || []).map((option) => ({ ...option, label: translateLabel(option.label) }))}
            onChange={setDesktopMode}
          />
        </PanelSection>
      ) : null}
      {config.bottomScreenSupported ? (
        <PanelSection title={t("settings.dualScreenTitle")}>
          <SectionDescription>{t("settings.dualScreenDescription")}</SectionDescription>
          <ToggleRow
            bottomSeparator={config.bottomScreenBrightnessSupported && config.bottomScreenActive ? "standard" : "none"}
            label={t("settings.bottomScreen")}
            description={t("settings.bottomScreenDescription")}
            value={!!config.bottomScreenEnabled}
            onChange={setBottomScreenEnabled}
          />
          {config.bottomScreenBrightnessSupported && config.bottomScreenActive ? (
            <ToggleRow
              bottomSeparator={config.bottomScreenBrightnessSync ? "none" : "standard"}
              label={t("settings.syncBrightness")}
              description={t("settings.syncBrightnessDescription")}
              value={!!config.bottomScreenBrightnessSync}
              onChange={setBottomScreenBrightnessSync}
            />
          ) : null}
          {config.bottomScreenBrightnessSupported && config.bottomScreenActive && !config.bottomScreenBrightnessSync ? (
            <SliderEdit
              label={t("settings.bottomScreenBrightness")}
              value={config.bottomScreenBrightness ?? 0}
              bottomSeparator="none"
              min={0}
              max={100}
              step={1}
              onChange={setBottomScreenBrightness}
            />
          ) : null}
        </PanelSection>
      ) : null}
    </>
  );
}
