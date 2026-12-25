import { toaster } from "@decky/api";
import { ConfirmModal, DialogButton, DialogControlsSection, DialogControlsSectionHeader, Field, Focusable, showModal, ToggleField } from "@decky/ui";
import { useEffect, useState } from "react";
import { errorText } from "../armada-apps/lib/errors";
import * as backend from "../backend";
import { confirm, formatSize, jobDetails, pickFolder, pickNewFolder, ProgressLine, runSetupJob, showResult, toastDone } from "../dialogs";
import { t } from "../i18n";
import { newBackupFolder, savePrefs, usePrefs } from "../prefs";

const chooseBackupFolder = async (start: string) => {
  const path = await pickFolder(start);
  if (path) await savePrefs({ backupDir: path });
};

const createBackupFolder = async (start: string) => {
  const folder = await pickNewFolder(start);
  if (folder) await newBackupFolder(folder.parent, folder.name);
};

interface SaveJob {
  running: string | null;
  percent: number;
  // Bumped when a job finishes, so the lists reload.
  done: number;
}

// Module scope, like the panel's jobs: a backup keeps going while the tabs change.
let job: SaveJob = { running: null, percent: 0, done: 0 };
const listeners = new Set<(next: SaveJob) => void>();
const publish = (changes: Partial<SaveJob>) => {
  job = { ...job, ...changes };
  listeners.forEach((listener) => listener(job));
};

export function useSaveJob() {
  const [current, setCurrent] = useState(job);
  useEffect(() => {
    listeners.add(setCurrent);
    return () => {
      listeners.delete(setCurrent);
    };
  }, []);
  return current;
}

const runSaveJob = async (key: string, label: string, options: backend.SetupActionOptions) => {
  if (job.running) return null;
  publish({ running: key, percent: 0 });
  try {
    const status = await runSetupJob(options, (percent) => publish({ percent }));
    if (status.status !== "ok") {
      showResult(label, jobDetails(status));
      return null;
    }
    return (status.result ?? {}) as Record<string, unknown>;
  } catch (error) {
    showResult(label, t("common.error", { error: errorText(error) }));
    return null;
  } finally {
    publish({ running: null, percent: 0, done: job.done + 1 });
  }
};

// Every emulator's saves without emulators.
export const backUpSaves = async (emulators: string[] = []) => {
  const label = t("backups.saved");
  const result = await runSaveJob(emulators.length ? `backup-${emulators.join(",")}` : "backup-all", label, { action: "backupSaves", emulators });
  if (!result) return;
  if (result.status === "empty") {
    toaster.toast({ title: label, body: t("backups.nothing"), duration: 3000 });
    return;
  }
  toastDone(label, ((result.emulators as string[] | undefined) ?? []).join(", "));
};

const backUpConfigs = async () => {
  const label = t("actions.backupConfigs");
  const result = await runSaveJob("backup-configs", label, { action: "backup" });
  if (result) toastDone(label, result.status === "empty" ? t("actions.nothingToBackUp") : undefined);
};

function RestoreSavesModal({ backup, onDone, closeModal }: { backup: backend.SaveBackup; onDone: (choice: { emulators: string[]; replace: boolean } | null) => void; closeModal?: () => void }) {
  const [chosen, setChosen] = useState(() => new Set(backup.emulators.map((entry) => entry.id)));
  const [replace, setReplace] = useState(false);
  const finish = (choice: { emulators: string[]; replace: boolean } | null) => {
    closeModal?.();
    onDone(choice);
  };
  return (
    <ConfirmModal
      strTitle={t("backups.restoreTitle", { name: backupTitle(backup.created, backup.name) })}
      strDescription={(
        <div>
          <div style={{ whiteSpace: "pre-wrap", marginBottom: 8 }}>{t("backups.restoreText")}</div>
          {backup.emulators.length > 1 ? backup.emulators.map((entry) => (
            <ToggleField
              key={entry.id}
              label={entry.name}
              description={t("backups.files", { count: entry.files, size: formatSize(entry.bytes) })}
              checked={chosen.has(entry.id)}
              onChange={(on) => {
                const next = new Set(chosen);
                if (on) next.add(entry.id);
                else next.delete(entry.id);
                setChosen(next);
              }}
            />
          )) : null}
          <ToggleField label={t("backups.replace")} description={t("backups.replaceDescription")} checked={replace} onChange={setReplace} />
        </div>
      )}
      strOKButtonText={t("actions.restoreButton")}
      strCancelButtonText={t("common.cancel")}
      bOKDisabled={!chosen.size}
      onOK={() => finish({ emulators: [...chosen], replace })}
      onCancel={() => finish(null)}
    />
  );
}

const restoreSaves = async (backup: backend.SaveBackup) => {
  const choice = await new Promise<{ emulators: string[]; replace: boolean } | null>((resolve) => showModal(<RestoreSavesModal backup={backup} onDone={resolve} />));
  if (!choice) return;
  const label = t("backups.restored");
  const result = await runSaveJob(`restore-${backup.path}`, label, { action: "restoreSaves", archivePath: backup.path, emulators: choice.emulators, replace: choice.replace });
  if (result) toastDone(label, ((result.emulators as string[] | undefined) ?? []).join(", "));
};

const restoreConfigs = async (backup: backend.EmulatorConfigBackupArchive) => {
  const name = backupTitle(backup.modifiedAt, backup.name);
  if (!(await confirm(t("actions.restoreTitle", { name }), t("actions.restoreWarning"), t("actions.restoreButton")))) return;
  const label = t("backups.configsRestored");
  if (await runSaveJob(`restore-${backup.path}`, label, { action: "restoreEmulatorConfigs", archivePath: backup.path })) toastDone(label);
};

const deleteBackup = async (path: string, name: string) => {
  if (!(await confirm(t("backups.deleteTitle", { name }), t("backups.deleteText"), t("backups.delete")))) return;
  await runSaveJob(`delete-${path}`, t("backups.delete"), { action: "deleteBackup", archivePath: path });
};

const backupTitle = (when: string, fallback: string) => {
  const date = when ? new Date(when) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : fallback;
};

// Names up to three emulators, then counts them.
const MAX_NAMED = 3;
const saveLine = (backup: backend.SaveBackup) => {
  const names = backup.emulators.map((entry) => entry.name);
  const emulators = names.length > MAX_NAMED ? t("backups.emulatorCount", { count: names.length }) : names.join(", ");
  return [backupTitle(backup.created, backup.name), emulators, formatSize(backup.bytes)].join(" - ");
};

const configLine = (backup: backend.EmulatorConfigBackupArchive) =>
  [backupTitle(backup.modifiedAt, backup.name), formatSize(backup.size)].join(" - ");

const report = (error: unknown) =>
  toaster.toast({ title: t("settings.notSaved"), body: errorText(error), duration: 4000 });

export function BackupsPage() {
  const prefs = usePrefs();
  const current = useSaveJob();
  const [saves, setSaves] = useState<backend.SaveBackup[] | null>(null);
  const [configs, setConfigs] = useState<backend.EmulatorConfigBackupArchive[] | null>(null);

  useEffect(() => {
    backend.getSaveBackups().then(setSaves).catch(() => setSaves([]));
    backend.getEmulatorConfigBackups().then(setConfigs).catch(() => setConfigs([]));
  }, [current.done, prefs?.backupPath]);

  const busy = !!current.running;
  const progress = (key: string) => (current.running === key ? <ProgressLine percent={current.percent} /> : null);
  const row = (path: string, label: string, name: string, onRestore: () => void) => (
    <Field key={path} label={label}>
      <div>
        <Focusable className="armada-emulation-settings-app-buttons" flow-children="row">
          <DialogButton disabled={busy} onClick={onRestore}>{t("actions.restoreButton")}</DialogButton>
          <DialogButton className="armada-emulation-delete-button" disabled={busy} onClick={() => void deleteBackup(path, name)}>{t("backups.delete")}</DialogButton>
        </Focusable>
        {progress(`restore-${path}`) ?? progress(`delete-${path}`)}
      </div>
    </Field>
  );

  return (
    <div className="armada-emulation-settings-app-page">
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("backup.location")}</DialogControlsSectionHeader>
        <Field label={prefs?.backupLabel ?? t("common.loading")} description={prefs?.backupMissing ? t("backup.missing") : undefined}>
          <Focusable className="armada-emulation-settings-app-buttons" flow-children="row">
            <DialogButton disabled={!prefs} onClick={() => prefs && chooseBackupFolder(prefs.backupPath).catch(report)}>{t("settings.chooseFolder")}</DialogButton>
            <DialogButton disabled={!prefs} onClick={() => prefs && createBackupFolder(prefs.backupPath).catch(report)}>{t("settings.newFolder")}</DialogButton>
            {prefs?.backupDir ? <DialogButton onClick={() => savePrefs({ backupDir: "" }).catch(report)}>{t("settings.useDefault")}</DialogButton> : null}
          </Focusable>
        </Field>
      </DialogControlsSection>
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("backups.configs")}</DialogControlsSectionHeader>
        <Field label={t("actions.backupConfigs")} description={t("backups.configsDescription")} childrenContainerWidth="fixed" bottomSeparator="standard">
          <div>
            <DialogButton disabled={busy} onClick={() => void backUpConfigs()}>{t("backups.backUp")}</DialogButton>
            {progress("backup-configs")}
          </div>
        </Field>
        {configs === null ? (
          <Field label={t("common.loading")} />
        ) : configs.length === 0 ? (
          <Field label={t("backups.configsNone")} />
        ) : configs.map((backup) => row(backup.path, configLine(backup), backupTitle(backup.modifiedAt, backup.name), () => void restoreConfigs(backup)))}
      </DialogControlsSection>
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("backups.saves")}</DialogControlsSectionHeader>
        <Field label={t("backups.backUpAll")} description={t("backups.backUpAllDescription")} childrenContainerWidth="fixed" bottomSeparator="standard">
          <div>
            <DialogButton disabled={busy} onClick={() => void backUpSaves()}>{t("backups.backUp")}</DialogButton>
            {progress("backup-all")}
          </div>
        </Field>
        {saves === null ? (
          <Field label={t("common.loading")} />
        ) : saves.length === 0 ? (
          <Field label={t("backups.none")} />
        ) : saves.map((backup) => row(backup.path, saveLine(backup), saveLine(backup), () => void restoreSaves(backup)))}
      </DialogControlsSection>
    </div>
  );
}
