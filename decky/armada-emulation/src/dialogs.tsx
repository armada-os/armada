import { FileSelectionType, openFilePicker, toaster } from "@decky/api";
import { ConfirmModal, DialogBody, DialogButton, DialogFooter, ModalRoot, ProgressBarWithInfo, showModal, TextField, ToggleField } from "@decky/ui";
import { useEffect, useState } from "react";
import * as backend from "./backend";
import { t } from "./i18n";

function ResultModal({ label, content, closeModal }: { label: string; content: string; closeModal?: () => void }) {
  return (
    <ModalRoot onCancel={() => closeModal?.()}>
      <DialogBody>
        <div style={{ whiteSpace: "pre-wrap" }}>{`${label}\n\n${content}`}</div>
      </DialogBody>
      <DialogFooter>
        <DialogButton onClick={() => closeModal?.()}>{t("common.close")}</DialogButton>
      </DialogFooter>
    </ModalRoot>
  );
}

function FolderNameModal({ parent, onDone, closeModal }: { parent: string; onDone: (name: string | null) => void; closeModal?: () => void }) {
  const [name, setName] = useState("");
  const finish = (result: string | null) => {
    closeModal?.();
    onDone(result);
  };
  const create = () => {
    if (name.trim()) finish(name.trim());
  };
  return (
    <ModalRoot onCancel={() => finish(null)}>
      <DialogBody>
        <TextField label={t("settings.newFolderName")} description={t("settings.inFolder", { path: parent })} value={name} onChange={(event) => setName(event.target.value)} />
      </DialogBody>
      <DialogFooter>
        <DialogButton disabled={!name.trim()} onClick={create}>{t("settings.create")}</DialogButton>
        <DialogButton onClick={() => finish(null)}>{t("common.cancel")}</DialogButton>
      </DialogFooter>
    </ModalRoot>
  );
}

// null when cancelled.
export const pickFolder = (start: string): Promise<string | null> =>
  openFilePicker(FileSelectionType.FOLDER, start, false, true)
    .then((result) => result.realpath || result.path || null)
    .catch(() => null);

// Decky's picker cannot make folders: pick where, then name it. null when cancelled.
export const pickNewFolder = async (start: string): Promise<{ parent: string; name: string } | null> => {
  const parent = await pickFolder(start);
  if (!parent) return null;
  const name = await new Promise<string | null>((resolve) => showModal(<FolderNameModal parent={parent} onDone={resolve} />));
  return name ? { parent, name } : null;
};

export const showResult = (label: string, content: string) => showModal(<ResultModal label={label} content={content} />);

const MAX_PROBLEMS = 12;

// The result modal for a job that failed, or that could not move every file.
export const jobDetails = (status: backend.SetupActionJobStatus) => {
  if (status.status !== "ok") return t("common.error", { error: status.error ?? "" });
  const { moved = 0, failed = 0, messages = [] } = status.result as { moved?: number; failed?: number; messages?: string[] };
  const problems = messages.filter((line) => line.startsWith("ERROR ")).map((line) => line.slice("ERROR ".length));
  return [
    t("files.moveFailed", { moved, failed }),
    "",
    ...problems.slice(0, MAX_PROBLEMS),
    ...(problems.length > MAX_PROBLEMS ? [t("common.more", { count: problems.length - MAX_PROBLEMS })] : []),
  ].join("\n");
};

export const confirm = (title: string, description: string, okLabel: string) =>
  new Promise<boolean>((resolve) => {
    showModal(
      <ConfirmModal
        strTitle={title}
        strDescription={<div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{description}</div>}
        strOKButtonText={okLabel}
        strCancelButtonText={t("common.cancel")}
        onOK={() => resolve(true)}
        onCancel={() => resolve(false)}
      />,
    );
  });

// Cancel resolves to null.
export const choose = (title: string, description: string, yesLabel: string, noLabel: string) =>
  new Promise<boolean | null>((resolve) => {
    showModal(
      <ConfirmModal
        strTitle={title}
        strDescription={<div style={{ whiteSpace: "pre-wrap" }}>{description}</div>}
        strOKButtonText={yesLabel}
        strMiddleButtonText={noLabel}
        strCancelButtonText={t("common.cancel")}
        onOK={() => resolve(true)}
        onMiddleButton={() => resolve(false)}
        onCancel={() => resolve(null)}
      />,
    );
  });

export const formatSize = (bytes: number) => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
};

interface MoveChoice {
  emulators: string[];
  keep: string[];
}

// Emulators kept on their own folders start unticked, unless only they are left.
function MoveModal({ plan, kept, onDone, closeModal }: { plan: backend.MigrationPlanItem[]; kept: string[]; onDone: (choice: MoveChoice | null) => void; closeModal?: () => void }) {
  const [chosen, setChosen] = useState(() => {
    const open = plan.filter((item) => !kept.includes(item.name));
    return new Set((open.length ? open : plan).map((item) => item.id));
  });
  const [keep, setKeep] = useState(() => new Set<string>());
  const finish = (choice: MoveChoice | null) => {
    closeModal?.();
    onDone(choice);
  };
  const toggle = (set: Set<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };
  return (
    <ModalRoot onCancel={() => finish(null)}>
      <DialogBody>
        <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 8 }}>{t("files.moveTitle")}</div>
        <div style={{ whiteSpace: "pre-wrap", marginBottom: 8 }}>{`${t("files.moveDescription")}\n\n${t("files.migrateClose")}`}</div>
        {plan.map((item) => {
          const asksKeep = item.copies && chosen.has(item.id);
          return (
            <div key={item.id}>
              <ToggleField
                label={item.name}
                description={item.copies ? `${formatSize(item.bytes)}, ${t("files.moveCopies")}` : formatSize(item.bytes)}
                checked={chosen.has(item.id)}
                onChange={(on) => setChosen(toggle(chosen, item.id, on))}
                bottomSeparator={asksKeep ? "none" : "thick"}
              />
              {asksKeep ? (
                <ToggleField
                  label={t("files.keepOriginal")}
                  checked={keep.has(item.id)}
                  onChange={(on) => setKeep(toggle(keep, item.id, on))}
                  indentLevel={1}
                  bottomSeparator="thick"
                />
              ) : null}
            </div>
          );
        })}
      </DialogBody>
      <DialogFooter>
        <DialogButton disabled={!chosen.size} onClick={() => finish({ emulators: [...chosen], keep: [...keep].filter((id) => chosen.has(id)) })}>{t("files.move")}</DialogButton>
        <DialogButton onClick={() => finish({ emulators: [], keep: [] })}>{t("files.moveSkip")}</DialogButton>
      </DialogFooter>
    </ModalRoot>
  );
}

// Asks which emulators' data to move into the Emulation home, and moves it.
// Resolves to the toast text; undefined when nothing moved, null when cancelled
// or failed (the reason shown). only limits it to some emulators; with
// cancelSkips, cancelling is Not Now.
export async function moveData(onProgress?: (percent: number) => void, { only, cancelSkips = false }: { only?: string[]; cancelSkips?: boolean } = {}): Promise<string | null | undefined> {
  const [all, home] = await Promise.all([backend.getMigrationPlan(), backend.getEmulationHomeState()]);
  const plan = only ? all.filter((item) => only.includes(item.id)) : all;
  if (!plan.length) return undefined;
  const picked = await new Promise<MoveChoice | null>((resolve) => showModal(<MoveModal plan={plan} kept={only ? [] : home.keptSaves} onDone={resolve} />));
  const choice = picked ?? (cancelSkips ? { emulators: [], keep: [] } : null);
  if (choice === null) return null;
  if (!choice.emulators.length) {
    await backend.keepSaves();
    return undefined;
  }
  const progress = new Set<(next: JobProgress) => void>();
  const shown = showModal(<ProgressModal title={t("files.moving")} subscribe={(listener) => {
    progress.add(listener);
    return () => progress.delete(listener);
  }} />);
  let status: backend.SetupActionJobStatus;
  try {
    status = await runSetupJob({ action: "migrateData", emulators: choice.emulators, keep: choice.keep }, (percent, current) => {
      onProgress?.(percent);
      progress.forEach((listener) => listener({ percent, text: moveText(current) }));
    });
  } finally {
    shown.Close();
  }
  if (status.status !== "ok") {
    showResult(t("files.moved"), jobDetails(status));
    return null;
  }
  const { failed = 0, conflictsPath, left = [], emulators = [] } = (status.result ?? {}) as { failed?: number; conflictsPath?: string | null; left?: string[]; emulators?: string[] };
  const notes = [
    ...(failed ? [jobDetails(status)] : []),
    ...(conflictsPath ? [t("files.moveConflicts", { path: conflictsPath })] : []),
    ...(left.length ? [t("files.moveLeft", { paths: left.join(", ") })] : []),
  ];
  if (notes.length) showResult(t("files.moved"), notes.join("\n\n"));
  return t("files.movedNames", { emulators: emulators.join(", ") });
}

interface JobProgress {
  percent: number;
  text: string;
}

// The backend's last message, in the panel's language.
const moveText = (status: backend.SetupActionJobStatus) => {
  for (const line of [...status.messages].reverse()) {
    if (line === SETTING_UP) return t("files.moveFinishing");
    const moved = /^Moved (\d+) of (\d+) files$/.exec(line);
    if (moved) return t("files.moveProgress", { done: moved[1], total: moved[2] });
  }
  return "";
};
// actions.py sends it once the files are in place.
const SETTING_UP = "Setting up the emulators";

// Open while a job runs; hiding it leaves the job running, with its progress on the tab.
function ProgressModal({ title, subscribe, closeModal }: { title: string; subscribe: (listener: (next: JobProgress) => void) => () => void; closeModal?: () => void }) {
  const [progress, setProgress] = useState<JobProgress>({ percent: 0, text: "" });
  useEffect(() => subscribe(setProgress), []);
  return (
    <ModalRoot onCancel={() => closeModal?.()}>
      <DialogBody>
        <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 12 }}>{title}</div>
        <ProgressBarWithInfo
          nProgress={progress.percent}
          indeterminate={!progress.text && !progress.percent}
          sOperationText={progress.text || t("files.moveCounting")}
        />
        <div style={{ marginTop: 12, opacity: 0.75 }}>{t("files.moveHidden")}</div>
      </DialogBody>
      <DialogFooter>
        <DialogButton onClick={() => closeModal?.()}>{t("files.moveHide")}</DialogButton>
      </DialogFooter>
    </ModalRoot>
  );
}

export const toastDone = (title: string, body?: string) =>
  toaster.toast({ title, body: body ?? t("common.done"), duration: 3000, showToast: true });

// Starts a setup action and polls it to the end.
export async function runSetupJob(options: backend.SetupActionOptions, onProgress?: (percent: number, status: backend.SetupActionJobStatus) => void) {
  let status = await backend.startSetupAction(options);
  while (status.status === "running") {
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    status = await backend.getSetupActionStatus(status.jobId);
    onProgress?.(Math.max(0, Math.min(100, status.percent)), status);
  }
  return status;
}

export function ProgressLine({ percent }: { percent: number }) {
  return (
    <div style={{ height: 3, borderRadius: 2, background: "rgba(255, 255, 255, 0.15)", overflow: "hidden", marginTop: 4 }} aria-label="In progress">
      <div style={{ height: "100%", width: `${Math.max(0, Math.min(100, percent))}%`, background: "#1a9fff", transition: "width 0.2s ease" }} />
    </div>
  );
}
