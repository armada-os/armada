import { ConfirmModal, DialogButton, DialogControlsSection, DialogControlsSectionHeader, Field, showModal, TextField, ToggleField } from "@decky/ui";
import { useState } from "react";
import { RESETS, runAction, useActiveAction } from "../actions";
import { optimizeAll, type OptimizeAllResult } from "../backend";
import { ProgressLine } from "../dialogs";
import { t, type Key } from "../i18n";
import { savePrefs, SWITCHES, usePrefs } from "../prefs";
import { report, setSwitch, turnOffAutoApply, turnOnAutoApply, useCollectionName } from "../tabs/Settings";
import { openGuidedSetup } from "./routes";
import { errorText } from "../armada-apps/lib/errors";

const optimizeText = (result: OptimizeAllResult) => {
  const lines = [result.changed.length ? t("general.optimizeChanged", { emulators: result.changed.join(", ") }) : t("general.optimizeNothing")];
  if (result.failed.length) lines.push("", t("general.notChanged"), ...result.failed);
  return lines.join("\n");
};

const confirmed = (title: string, text: string, ok: string) => new Promise<boolean>((resolve) => showModal(
  <ConfirmModal
    strTitle={title}
    strDescription={<div style={{ whiteSpace: "pre-wrap" }}>{text}</div>}
    strOKButtonText={ok}
    onOK={() => resolve(true)}
    onCancel={() => resolve(false)}
  />,
));

const showMessage = (title: string, text: string) =>
  showModal(<ConfirmModal strTitle={title} strDescription={<div style={{ whiteSpace: "pre-wrap" }}>{text}</div>} bAlertDialog />);

const RESET_BUTTONS: Partial<Record<string, Key>> = {
  setAllControls: "actions.setControls",
};

function Preferences() {
  const prefs = usePrefs();
  const [collectionName, setCollectionName] = useCollectionName(prefs);

  if (!prefs) return <Field label={t("common.loading")} />;
  const save = (changes: Parameters<typeof savePrefs>[0]) => savePrefs(changes).catch(report);

  return (
    <DialogControlsSection>
      <DialogControlsSectionHeader>{t("settings.preferences")}</DialogControlsSectionHeader>
      <ToggleField
        label={t("settings.useCollection")}
        description={t("settings.useCollectionDescription")}
        checked={prefs.addToCollection}
        onChange={(checked) => save({ addToCollection: checked })}
      />
      {prefs.addToCollection ? (
        <Field label={t("settings.collectionName")} childrenContainerWidth="fixed" indentLevel={1}>
          <TextField value={collectionName} onChange={(event) => setCollectionName(event.target.value)} />
        </Field>
      ) : null}
      <ToggleField
        label={t("settings.autoApply")}
        description={t("settings.autoApplyDescription")}
        checked={prefs.autoApplyConfigs}
        onChange={(checked) => (checked ? turnOnAutoApply() : turnOffAutoApply()).catch(report)}
      />
      {SWITCHES.map((switchInfo) => (
        <ToggleField
          key={switchInfo.name}
          label={t(switchInfo.label)}
          description={t(switchInfo.description)}
          checked={prefs[switchInfo.pref]}
          disabled={!prefs.autoApplyConfigs}
          indentLevel={1}
          onChange={(checked) => setSwitch(switchInfo, checked).catch(report)}
        />
      ))}
    </DialogControlsSection>
  );
}

// The plugin's settings and what applies to every emulator at once.
export function GeneralPane({ onApplied }: { onApplied: () => void }) {
  const [busy, setBusy] = useState(false);
  const current = useActiveAction();
  const prefs = usePrefs();

  const optimize = async () => {
    if (!(await confirmed(t("general.optimizeTitle"), t("general.optimizeText"), t("editor.optimizeRun")))) return;
    setBusy(true);
    try {
      const result = await optimizeAll();
      onApplied();
      showMessage(result.failed.length ? t("general.optimizeSomeFailed") : t("general.optimized"), optimizeText(result));
    } catch (error) {
      showMessage(t("general.notOptimized"), errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="armada-emulation-settings">
      <Preferences />
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("editor.optimize")}</DialogControlsSectionHeader>
        <Field label={t("general.optimizeAll")} description={t("general.optimizeDescription")} childrenContainerWidth="fixed">
          <DialogButton disabled={busy || !!current} onClick={optimize}>
            {t("general.optimizeButton")}
          </DialogButton>
        </Field>
      </DialogControlsSection>
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t(RESETS.title)}</DialogControlsSectionHeader>
        {RESETS.actions.map(({ label, action }) => (
          <Field key={action} label={t(label)} childrenContainerWidth="fixed">
            <div>
              <DialogButton disabled={busy || !!current} onClick={() => void runAction(t(label), action)}>
                {t(RESET_BUTTONS[action] ?? "actions.reset")}
              </DialogButton>
              {current?.action === action ? <ProgressLine percent={current.percent} /> : null}
            </div>
          </Field>
        ))}
      </DialogControlsSection>
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("setup.title")}</DialogControlsSectionHeader>
        <Field label={t("setup.start")} description={t("setup.startDescription")} childrenContainerWidth="fixed">
          <DialogButton onClick={openGuidedSetup}>{t("app.start")}</DialogButton>
        </Field>
        {prefs ? (
          <ToggleField
            label={t("setup.showInPanel")}
            description={t("setup.showInPanelDescription")}
            checked={!prefs.onboarded}
            onChange={(checked) => savePrefs({ onboarded: !checked }).catch(report)}
          />
        ) : null}
      </DialogControlsSection>
    </div>
  );
}
