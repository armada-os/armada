import { toaster } from "@decky/api";
import { DialogButton, DialogButtonPrimary, DialogControlsSection, DialogControlsSectionHeader, GamepadButton, IconsModule, NavEntryPositionPreferences } from "@decky/ui";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { controllerRemapping, saveControllerRemapping } from "../backend";
import { useBackendState } from "../hooks/useBackendState";
import { t } from "../i18n";
import { controllerError, controllerErrorKey } from "../lib/controller";
import { disabled, groupControls, isDpad, leftStick, resolveMappings, swapSticks } from "../lib/controllerRemapping";
import type { ControllerBindings, DropdownChoice } from "../types";
import { ArmadaConfirmModal, ArmadaDialogBody, ArmadaDialogFooter, ArmadaDialogHeader, ArmadaModalRoot } from "./ArmadaModalRoot";
import { showArmadaModal } from "./modalFocusView";
import { SteamNavigation } from "./SteamNavigation";
import type { NavigationHandle } from "./SteamNavigation";
import { ButtonRow, SelectEdit, SupportingText, ToggleRow } from "./widgets";

const readMappings = () => controllerRemapping().catch((error) => { throw controllerError(error); });
const notify = (body: string) => toaster.toast({ title: t("remapping.title"), body });
const WarningIcon = IconsModule?.ExclamationPoint;

function RemappingModal({ bases, closeModal }: { bases: DropdownChoice[]; closeModal?: () => void }) {
  const { value, loading, error, refresh } = useBackendState(readMappings, 0, false, undefined, true, {
    observeWindow: false, retain: false,
  });
  const [{ selection, name, draft }, setEditor] = useState<{ selection?: string; name?: string; draft?: ControllerBindings }>({});
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [qamRejected, setQamRejected] = useState(false);
  const navigation = useRef<NavigationHandle>(null);
  const base = selection || value?.base || "";
  const choices = bases.filter((item) => value?.profiles[item.data]);
  const devices = value?.profiles[base] || [];
  const device = devices.find((item) => item.name === name) || devices[0];
  const saved = device?.bindings || {};
  const bindings = draft || saved;
  const inputs = useMemo(() => groupControls(device?.inputs || [], false, device?.labels), [device]);
  const mapping = device && resolveMappings(device, bindings, value?.defaults ?? {});
  const edited = Object.keys({ ...saved, ...bindings }).some((id) => saved[id] !== bindings[id]);
  const dirty = edited || base !== value?.base || (device?.damaged && draft !== undefined);
  const qamWarning = qamRejected || (device?.requiredOutput && !mapping.requiredInputs.length);
  // A restore has no assignments to lose, so the selectors stay usable.
  const locked = saving || (edited && Object.keys(bindings).length > 0);
  const canSave = device && dirty && !qamWarning && !saving;

  useEffect(() => {
    if (loading) return;
    if (!device) notify(error || t("remapping.noControllers"));
    else if (device.damaged) notify(t("remapping.damaged"));
  }, [loading, error, device]);

  useLayoutEffect(() => {
    if (!loading) navigation.current?.TakeFocus(GamepadButton.DIR_DOWN);
  }, [loading, device?.name]);

  const select = (selection: string, controller = name, draft?: ControllerBindings) => {
    setEditor({ selection, name: controller, draft });
    setQamRejected(false);
  };
  const edit = (draft: ControllerBindings) => {
    setEditor({ selection, name, draft });
    if (qamRejected) {
      const next = resolveMappings(device, draft, value?.defaults ?? {});
      if (next.requiredInputs.some((id) => !mapping.requiredInputs.includes(id))) setQamRejected(false);
    }
  };
  const save = async () => {
    if (!canSave || !value || pending.current) return;
    pending.current = true;
    setSaving(true);
    try {
      await saveControllerRemapping({ previous: value.base, base, name: device.name, bindings });
      closeModal?.();
    } catch (error) {
      pending.current = false;
      setSaving(false);
      const key = controllerErrorKey(error);
      if (key === "remapping.qamRequired") setQamRejected(true);
      else notify(t(key));
    }
  };
  const reset = () => value && showArmadaModal(<ArmadaConfirmModal closeBeforeConfirm
    title={t("calibration.resetDefaults")} description={t("remapping.restoreDescription", {
      base: bases.find((item) => item.data === value.defaultBase)?.label || value.defaultBase,
    })}
    confirmText={t("calibration.resetDefaults")} cancelText={t("common.cancel")} onConfirm={() => select(value.defaultBase, name, {})} />);

  const options = useMemo(() => [
    { data: disabled, label: t("remapping.disabled") },
    ...groupControls(device?.outputs || []),
  ], [device]);
  const dpadOptions = useMemo(() => [
    ...options, ...groupControls(device?.outputs || [], true),
  ], [device, options]);
  const close = () => { if (!pending.current) closeModal?.(); };
  return <ArmadaModalRoot onCancel={close} bCancelDisabled={saving} bDisableBackgroundDismiss={saving}>
    <ArmadaDialogHeader>{t("remapping.title")}</ArmadaDialogHeader>
    {qamWarning && <div className="armada-remapping-alert" role="alert">
      {WarningIcon && <WarningIcon aria-hidden="true" />}
      <strong>{t("remapping.qamRequired")}</strong>
    </div>}
    <ArmadaDialogBody>
      <SteamNavigation navRef={navigation} flow-children="column" tabIndex={-1} noFocusRing
        navEntryPreferPosition={NavEntryPositionPreferences.FIRST}>
        <DialogControlsSection>
          {value && <SelectEdit label={t("remapping.base")} description={t("remapping.baseHint")}
            value={base} options={choices} disabled={locked || choices.length < 2}
            onChange={(next: string) => select(next)} />}
          {loading && <SupportingText focusable>{t("common.loading")}</SupportingText>}
          {!loading && !device && <ButtonRow layout="below" onClick={() => void refresh()}>
            {t("common.retry")}
          </ButtonRow>}
          {devices.length > 1 && <SelectEdit label={t("settings.controller")} value={device.name}
            options={devices.map((item) => item.name)} disabled={locked}
            onChange={(next: string) => select(base, next)} />}
          {device?.inputs.includes(leftStick) && <ToggleRow label={t("remapping.swapSticks")}
            value={!!mapping.active[leftStick]} disabled={saving}
            onChange={(enabled) => edit(swapSticks(bindings, enabled))} />}
          {inputs.map((group) => <Fragment key={group.label}>
            <DialogControlsSectionHeader>{group.label}</DialogControlsSectionHeader>
            {group.options.map(({ data: id, label }) => {
              const { defaultLabel, ...field } = mapping.field(id);
              return <SelectEdit key={id} label={label} {...field} disabled={saving}
                options={[{ data: "", label: defaultLabel }, ...(isDpad(id) ? dpadOptions : options)]}
                onChange={(next: string) => edit(mapping.assign(id, next))} />;
            })}
          </Fragment>)}
        </DialogControlsSection>
      </SteamNavigation>
    </ArmadaDialogBody>
    {!loading && <ArmadaDialogFooter>
      <DialogButtonPrimary disabled={!canSave} onClick={save}>{t("common.saveChanges")}</DialogButtonPrimary>
      <DialogButton disabled={saving || !device || (base === value?.defaultBase && !device.damaged && !Object.keys(bindings).length)} onClick={reset}>{t("calibration.resetDefaults")}</DialogButton>
      <DialogButton disabled={saving} onClick={close}>{t("common.close")}</DialogButton>
    </ArmadaDialogFooter>}
  </ArmadaModalRoot>;
}

export function openControllerRemapping(bases: DropdownChoice[]) {
  showArmadaModal(<RemappingModal bases={bases} />);
}
