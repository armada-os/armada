import { ConfirmModal, DialogButton, DialogControlsSection, DialogControlsSectionHeader, Field, showModal } from "@decky/ui";
import { useState } from "react";
import { optimizeAll, type OptimizeAllResult } from "../backend";
import { t } from "../i18n";
import { useStickyHeader } from "./SettingsPane";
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

// What applies to every emulator at once.
export function GeneralPane({ onApplied }: { onApplied: () => void }) {
  const [busy, setBusy] = useState(false);
  const header = useStickyHeader();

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
      <div ref={header} className="armada-emulation-settings-header">
        <div className="armada-emulation-settings-heading">
          <div className="armada-emulation-settings-name">{t("editor.general")}</div>
        </div>
      </div>
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("editor.optimize")}</DialogControlsSectionHeader>
        <Field label={t("general.optimizeAll")} description={t("general.optimizeDescription")} childrenContainerWidth="fixed">
          <DialogButton disabled={busy} onClick={optimize}>
            {t("general.optimizeButton")}
          </DialogButton>
        </Field>
      </DialogControlsSection>
    </div>
  );
}
