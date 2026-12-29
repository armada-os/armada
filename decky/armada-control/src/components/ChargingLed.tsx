import { PanelSection } from "@decky/ui";
import { type ChargingLedState, getChargingLed, setChargingLed } from "../backend";
import { useBackendState } from "../hooks/useBackendState";
import { readAfterPendingApplies, useDebouncedApply } from "../hooks/useDebouncedApply";
import { t } from "../i18n";
import { ButtonRow, SliderEdit, SupportingText, ToggleRow } from "./widgets";

const readChargingLed = () => readAfterPendingApplies(getChargingLed);

export function ChargingLed() {
  const state = useBackendState(readChargingLed);
  const update = useDebouncedApply<Partial<ChargingLedState>>(
    getChargingLed,
    (next) => state.setValue({ ...next, enabled: next.enabled ?? null }),
    setChargingLed,
    t("rgb.changeError"),
    100,
    true,
    {
      mergePending: (previous, next) => ({ ...previous, ...next }),
      showOptimistic: (next) => state.setValue((current) => current && { ...current, ...next }),
    },
  );
  if (state.error) return <PanelSection title={t("rgb.chargingLed")}>
    <SupportingText className="armada-note-error">{state.error}</SupportingText>
    <ButtonRow layout="below" onClick={() => { void state.refresh(); }}>{t("common.retry")}</ButtonRow>
  </PanelSection>;
  const settings = state.value;
  if (settings?.enabled == null) return null;
  const brightness = settings.enabled ? settings.brightness : undefined;
  return <PanelSection title={t("rgb.chargingLed")}>
    <ToggleRow label={t("common.enabled")} description={t("rgb.chargingColors")}
      value={settings.enabled} onChange={(enabled) => update({ enabled })}
      bottomSeparator={brightness !== undefined ? "standard" : "none"} />
    {brightness !== undefined && <SliderEdit label={t("common.brightness")} value={brightness}
      min={0} max={100} step={1} bottomSeparator="none"
      onChange={(brightness) => update({ brightness })} />}
  </PanelSection>;
}
