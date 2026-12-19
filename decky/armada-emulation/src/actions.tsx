import { ButtonItem, DialogBody, DialogButton, DialogFooter, ModalRoot, PanelSection, showModal } from "@decky/ui";
import { useEffect, useState } from "react";
import { errorText } from "./armada-apps/lib/errors";
import * as backend from "./backend";
import { confirm, jobDetails, ProgressLine, runSetupJob, showResult, toastDone } from "./dialogs";
import { t, type Key } from "./i18n";

interface ActiveAction {
  action: backend.SetupAction;
  percent: number;
}

// Module scope: a job keeps running, and reporting, while the QAM is closed or
// the tab remounts.
let active: ActiveAction | null = null;
const listeners = new Set<(next: ActiveAction | null) => void>();

const publish = (next: ActiveAction | null) => {
  active = next;
  listeners.forEach((listener) => listener(next));
};

async function startAction(label: string, options: backend.SetupActionOptions) {
  if (active) return;
  publish({ action: options.action, percent: 0 });
  try {
    const status = await runSetupJob(options, (percent) => publish({ action: options.action, percent }));
    if (status.status === "ok") toastDone(label, status.result?.status === "empty" ? t("actions.nothingToBackUp") : undefined);
    else showResult(label, jobDetails(status));
  } catch (error) {
    showResult(label, t("common.error", { error: errorText(error) }));
  } finally {
    publish(null);
  }
}

export interface ActionSection {
  title: Key;
  actions: Array<{ label: Key; action: backend.SetupAction }>;
}

export const BACKUPS: ActionSection = {
  title: "actions.backup",
  actions: [
    { label: "actions.backupConfigs", action: "backup" },
    { label: "actions.restoreConfigs", action: "restoreEmulatorConfigs" },
  ],
};

// Least to most overwritten.
export const RESETS: ActionSection = {
  title: "actions.reset",
  actions: [
    { label: "actions.setAllControls", action: "setAllControls" },
    { label: "actions.resetRetroArchConfigs", action: "installRetroArchConfigs" },
    { label: "actions.resetEmulatorConfigs", action: "installEmulatorConfigs" },
  ],
};

const CONFIRMATIONS: Partial<Record<backend.SetupAction, [title: Key, warning: Key, button: Key]>> = {
  setAllControls: ["actions.controlsTitle", "actions.controlsWarning", "actions.setControls"],
  installRetroArchConfigs: ["actions.templatesTitle", "actions.templatesWarning", "actions.reset"],
  installEmulatorConfigs: ["actions.resetTitle", "actions.resetWarning", "actions.reset"],
};

function RestoreBackupsModal({ backups, onSelect, closeModal }: {
  backups: backend.EmulatorConfigBackupArchive[];
  onSelect: (archive: backend.EmulatorConfigBackupArchive) => void;
  closeModal?: () => void;
}) {
  return (
    <ModalRoot onCancel={() => closeModal?.()}>
      <DialogBody>
        <div style={{ marginBottom: 12 }}>{t("actions.selectBackup")}</div>
        {backups.map((archive) => (
          <ButtonItem
            key={archive.path}
            layout="below"
            onClick={() => {
              closeModal?.();
              onSelect(archive);
            }}
          >
            <div>{archive.name}</div>
            <div style={{ opacity: 0.75, fontSize: 12 }}>{archive.path}</div>
          </ButtonItem>
        ))}
      </DialogBody>
      <DialogFooter>
        <DialogButton onClick={() => closeModal?.()}>{t("common.cancel")}</DialogButton>
      </DialogFooter>
    </ModalRoot>
  );
}

const chooseBackup = async () => {
  const label = t("actions.restoreConfigs");
  try {
    const backups = await backend.getEmulatorConfigBackups();
    if (!backups.length) {
      showResult(label, t("actions.noBackups"));
      return;
    }
    showModal(
      <RestoreBackupsModal
        backups={backups}
        onSelect={async (archive) => {
          const ok = await confirm(t("actions.restoreTitle", { name: archive.name }), t("actions.restoreWarning"), t("actions.restoreButton"));
          if (ok) await startAction(label, { action: "restoreEmulatorConfigs", archivePath: archive.path });
        }}
      />,
    );
  } catch (error) {
    showResult(label, t("common.error", { error: errorText(error) }));
  }
};

const runAction = async (label: string, action: backend.SetupAction) => {
  if (action === "restoreEmulatorConfigs") {
    await chooseBackup();
    return;
  }
  const confirmation = CONFIRMATIONS[action];
  if (confirmation && !(await confirm(t(confirmation[0]), t(confirmation[1]), t(confirmation[2])))) return;
  await startAction(label, { action });
};

function useActiveAction(): ActiveAction | null {
  const [current, setCurrent] = useState(active);
  useEffect(() => {
    listeners.add(setCurrent);
    return () => {
      listeners.delete(setCurrent);
    };
  }, []);
  return current;
}

// While any action runs, every action button is disabled.
export function ActionSections({ sections }: { sections: ActionSection[] }) {
  const current = useActiveAction();

  return (
    <>
      {sections.map((section) => (
        <PanelSection key={section.title} title={t(section.title)}>
          {section.actions.map(({ label, action }) => (
            <ButtonItem key={action} layout="below" disabled={!!current} onClick={() => void runAction(t(label), action)}>
              <div>{t(label)}</div>
              {current?.action === action ? <ProgressLine percent={current.percent} /> : null}
            </ButtonItem>
          ))}
        </PanelSection>
      ))}
    </>
  );
}
