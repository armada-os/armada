import { toaster } from "@decky/api";
import { PanelSection } from "@decky/ui";
import { useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { getConfig, getDeviceConfig, setSleepMode as applySleepMode, setChargingFanPwm as applyChargingFanPwm } from "../backend";
import { ConfigSection } from "../components/ConfigSection";
import type { ConfigSectionState } from "../hooks/useConfigSection";
import { hasDeviceConfig, hasExperimentalConfig } from "../lib/configSections";
import { PanelCalibration } from "../components/PanelCalibration";
import { SectionDescription, SelectEdit, SliderEdit, ToggleRow } from "../components/widgets";
import { useDebouncedApply } from "../hooks/useDebouncedApply";
import { getCurrentLocale, t, translateLabel } from "../i18n";
import { getLowPowerDownloadSettings, setLowPowerDownloadsEnabled, setLowPowerDownloadsOnBattery, subscribeLowPowerDownloadSettings } from "../lib/lowPowerDownloads";
import { createConfigMutation, markConfigFieldChange } from "../lib/configMutation";
import { percentToPwm, pwmToPercent } from "../lib/fanCurve";
import type { Config } from "../types";

const saveSleepMode = createConfigMutation("sleepMode", applySleepMode, { read: getConfig });

export function System({ config, setConfig, deviceState }: {
  config: Config;
  setConfig: Dispatch<SetStateAction<Config | null>>;
  deviceState: ConfigSectionState;
}) {
  const percent = new Intl.NumberFormat(getCurrentLocale(), { style: "percent" });
  const [downloads, setDownloads] = useState(getLowPowerDownloadSettings);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(true);
  const updateChargingFanPwm = useDebouncedApply(
    async () => (await getDeviceConfig()).chargingFanPwm,
    (value) => setConfig((current) => current ? { ...current, chargingFanPwm: value } : current),
    applyChargingFanPwm,
    t("settings.chargingFanSpeedError"),
    500,
  );
  const setChargingFanPwm = (value: number) => {
    markConfigFieldChange(setConfig, "chargingFanPwm");
    updateChargingFanPwm(value);
  };

  useEffect(() => {
    mounted.current = true;
    const unsubscribe = subscribeLowPowerDownloadSettings(() => {
      if (mounted.current) {
        setDownloads(getLowPowerDownloadSettings());
      }
    });
    setDownloads(getLowPowerDownloadSettings());
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, []);

  const applyDownloads = async (apply: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    try {
      await apply();
    } catch (error) {
      toaster.toast({ title: t("settings.lowPowerDownloadsError"), body: String(error) });
    } finally {
      pending.current = false;
      if (mounted.current) {
        setDownloads(getLowPowerDownloadSettings());
        setSaving(false);
      }
    }
  };

  return <>
    <ConfigSection config={config} state={deviceState} loaded={hasDeviceConfig} compact>
      {device => <>
        {device.panelCalibrationSupported && <PanelSection title={t("settings.display")}>
          <PanelCalibration supported={device.panelCalibrationSupported} />
        </PanelSection>}
        {/* SM8250 only sees charger changes on resume */}
        {device.chargingFanSupported && config.cpuDeviceClass !== "SM8250" && <PanelSection title={t("settings.charging")}>
          <SliderEdit
            label={t("settings.chargingFanSpeed")}
            value={pwmToPercent(device.chargingFanPwm)}
            renderValue={value => percent.format(value / 100)}
            bottomSeparator="none"
            min={0} max={100} step={1}
            onChange={(value) => setChargingFanPwm(percentToPwm(value))}
          />
        </PanelSection>}
      </>}
    </ConfigSection>
    {hasExperimentalConfig(config) && <PanelSection title={t("settings.sleepMode")}>
      <SectionDescription>{t("settings.sleepDescription")}</SectionDescription>
      <SelectEdit
        bottomSeparator="none"
        value={config.sleepMode}
        options={config.sleepModes.map(option => ({ ...option, label: translateLabel(option.label) }))}
        onChange={value => saveSleepMode(config, setConfig, value, error => toaster.toast({ title: t("settings.sleepModeError"), body: String(error) }))}
      />
    </PanelSection>}
    <PanelSection title={t("settings.downloads")}>
      <ToggleRow
        bottomSeparator={downloads.enabled ? "standard" : "none"}
        label={t("settings.lowPowerDownloads")}
        description={t("settings.lowPowerDownloadsDescription")}
        value={downloads.enabled}
        disabled={saving}
        onChange={(enabled) => { void applyDownloads(() => setLowPowerDownloadsEnabled(enabled)); }}
      />
      {downloads.enabled ? <ToggleRow
        bottomSeparator="none"
        label={t("settings.lowPowerDownloadsBattery")}
        description={t("settings.lowPowerDownloadsBatteryDescription")}
        value={downloads.onBattery}
        disabled={saving}
        onChange={(enabled) => { void applyDownloads(() => setLowPowerDownloadsOnBattery(enabled)); }}
      /> : null}
    </PanelSection>
  </>;
}
