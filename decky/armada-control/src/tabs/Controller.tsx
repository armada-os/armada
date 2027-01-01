import { toaster } from "@decky/api";
import { useState } from "react";
import { PanelSection } from "@decky/ui";
import type { Dispatch, SetStateAction } from "react";
import { getControllerConfig, setGyroEnabled as applyGyroEnabled, setGyroOrientation as applyGyroOrientation, setControllerType as applyControllerType, setPaddles as applyPaddles } from "../backend";
import { openCalibration } from "../components/Calibration";
import { ButtonRow, ReadOnlyRow, SectionDescription, SelectEdit, ToggleRow } from "../components/widgets";
import { getCurrentLocale, t, translateLabel } from "../i18n";
import { configFieldSaving, createConfigMutation, markConfigFieldChange } from "../lib/configMutation";
import type { Config, ControllerConfig, GyroOrientation } from "../types";

const saveGyro = createConfigMutation("gyro", async (gyro) => ({ ...gyro, enabled: await applyGyroEnabled(gyro.enabled) }), { optimistic: false, read: getControllerConfig });
const saveGyroOrientation = createConfigMutation("gyro", async (gyro) => ({ ...gyro, orientation: await applyGyroOrientation(gyro.orientation) }), { optimistic: false, read: getControllerConfig });
const saveControllerType = createConfigMutation("controllerType", applyControllerType, { read: getControllerConfig });
const savePaddles = createConfigMutation("paddles", applyPaddles, { optimistic: false, read: getControllerConfig });
const paddleButtons = () => [
  ...["A", "B", "X", "Y", "LB", "RB", "Select", "Start", "Guide", "L3", "R3"].map((label) => ({ data: label.toLowerCase(), label })),
  { data: "up", label: t("controller.dpadUp") },
  { data: "down", label: t("controller.dpadDown") },
  { data: "left", label: t("controller.dpadLeft") },
  { data: "right", label: t("controller.dpadRight") },
];

/** Ignores a save while the previous one is running, because each save sends every value of its section. */
function useSingleSave(setConfig: Dispatch<SetStateAction<Config | null>>, field: keyof Config): [boolean, (save: () => Promise<void>) => Promise<void>] {
  // The end of a save renders again through setConfig, its start does not.
  const [, renderStart] = useState(0);
  const run = async (save: () => Promise<void>) => {
    if (configFieldSaving(setConfig, field)) return;
    const saved = save();
    renderStart((count) => count + 1);
    await saved;
  };
  return [configFieldSaving(setConfig, field), run];
}

export function Controller({ config, setConfig }: {
  config: Config & ControllerConfig;
  setConfig: Dispatch<SetStateAction<Config | null>>;
}) {
  const [gyroSaving, saveGyroOnce] = useSingleSave(setConfig, "gyro");
  const [paddlesSaving, savePaddlesOnce] = useSingleSave(setConfig, "paddles");
  const updateGyro = (value: ControllerConfig["gyro"], save: typeof saveGyro) =>
    saveGyroOnce(() => save(config, setConfig, value, (error) => {
      toaster.toast({ title: t("settings.gyroError"), body: String(error) });
    }));
  const setGyroEnabled = (enabled: boolean) => updateGyro({ ...config.gyro, enabled }, saveGyro);
  const setGyroOrientation = (orientation: GyroOrientation) => updateGyro({ ...config.gyro, orientation }, saveGyroOrientation);
  const setControllerType = (value: string) => saveControllerType(config, setConfig, value);
  const setPaddle = (side: "left" | "right", button: string) =>
    savePaddlesOnce(() => savePaddles(config, setConfig, { ...config.paddles, [side]: button }, (error) => {
      toaster.toast({ title: t("controller.paddlesError"), body: String(error) });
    }));
  const emulated = config.controllerTypes?.length > 0;
  const calibratedAt = config.calibratedAt ? new Date(config.calibratedAt) : null;
  const calibratedDate = calibratedAt && Number.isFinite(calibratedAt.getTime())
    ? new Intl.DateTimeFormat(getCurrentLocale(), { dateStyle: "medium" }).format(calibratedAt)
    : config.hasCalibration === false ? t("common.never") : t("common.unknown");
  const startCalibration = () => openCalibration((state) => {
    markConfigFieldChange(setConfig, "calibratedAt");
    markConfigFieldChange(setConfig, "hasCalibration");
    setConfig((current) => current ? { ...current, calibratedAt: state.calibratedAt ?? null, hasCalibration: state.hasCalibration ?? state.saved ?? !!state.calibratedAt } : current);
  });

  return (
    <>
      <PanelSection title={t(emulated ? "controller.emulationTitle" : "controller.calibrationTitle")}>
        {emulated ? <>
          <SectionDescription>{t("controller.emulationDescription")}</SectionDescription>
          <SelectEdit
            label={t("settings.emulation")}
            value={config.controllerType || "deck-uhid"}
            options={config.controllerTypes.map((option) => ({ ...option, label: translateLabel(option.label) }))}
            onChange={setControllerType}
          />
        </> : null}
        <ButtonRow layout="below" onClick={startCalibration}>{t("calibration.start")}</ButtonRow>
        <ReadOnlyRow bottomSeparator="none" label={t("controller.lastCalibrated")} description={calibratedDate} />
      </PanelSection>
      {config.gyro.supported ? <PanelSection title={t("controller.gyroTitle")}>
        <ToggleRow bottomSeparator={config.gyro.enabled ? "standard" : "none"} label={t("settings.enableGyro")} value={config.gyro.enabled} disabled={gyroSaving} onChange={setGyroEnabled} />
        {config.gyro.enabled ? <SelectEdit bottomSeparator="none"
          label={t("settings.gyroOrientation")}
          value={config.gyro.orientation}
          options={[
            { data: "default", label: t("settings.gyroOrientationDefault") },
            { data: "pitch-roll", label: t("settings.gyroOrientationPitchRoll") },
            { data: "pitch-yaw", label: t("settings.gyroOrientationPitchYaw") },
            { data: "roll-yaw", label: t("settings.gyroOrientationRollYaw") },
            ...(config.gyro.orientation === "custom" ? [{ data: "custom", label: t("settings.gyroOrientationCustom") }] : []),
          ]}
          disabled={gyroSaving}
          onChange={setGyroOrientation}
        /> : null}
      </PanelSection> : null}
      {config.paddles.supported ? <PanelSection title={t("controller.paddlesTitle")}>
        <SectionDescription>{t("controller.paddlesDescription")}</SectionDescription>
        <SelectEdit label={t("controller.paddleLeft")} value={config.paddles.left} options={paddleButtons()} disabled={paddlesSaving} onChange={(button) => setPaddle("left", button)} />
        <SelectEdit bottomSeparator="none" label={t("controller.paddleRight")} value={config.paddles.right} options={paddleButtons()} disabled={paddlesSaving} onChange={(button) => setPaddle("right", button)} />
      </PanelSection> : null}
    </>
  );
}
