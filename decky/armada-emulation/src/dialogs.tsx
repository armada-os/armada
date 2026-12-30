import { FileSelectionType, openFilePicker, toaster } from "@decky/api";
import { ConfirmModal, DialogBody, DialogButton, DialogFooter, ModalRoot, showModal, TextField } from "@decky/ui";
import { useState } from "react";
import { errorText } from "./armada-apps/lib/errors";
import * as backend from "./backend";
import { t } from "./i18n";
import { theme } from "./theme";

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

// The backend's messages for files that failed.
export const problemLines = (messages: unknown) => ((messages as string[] | undefined) ?? [])
  .filter((line) => line.startsWith("ERROR ")).map((line) => line.slice("ERROR ".length));

export const shownProblems = (problems: string[]) => [
  ...problems.slice(0, MAX_PROBLEMS),
  ...(problems.length > MAX_PROBLEMS ? [t("common.more", { count: problems.length - MAX_PROBLEMS })] : []),
];

// The result modal for a job that failed, or that could not move every file.
export const jobDetails = (status: backend.SetupActionJobStatus) => {
  if (status.status !== "ok") return t("common.error", { error: status.error ?? "" });
  const { moved = 0, failed = 0, messages } = status.result as { moved?: number; failed?: number; messages?: string[] };
  return [t("home.moveFailed", { moved, failed }), "", ...shownProblems(problemLines(messages))].join("\n");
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

export const notSaved = (error: unknown) =>
  toaster.toast({ title: t("settings.notSaved"), body: errorText(error), duration: 4000 });

export const toggled = (set: Set<string>, id: string, on: boolean) => {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
};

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

export const toastDone = (title: string, body?: string) =>
  toaster.toast({ title, body: body ?? t("common.done"), duration: 3000, showToast: true });

const POLL_FAILURES = 5;

// Starts a setup action and polls it to the end.
export async function runSetupJob(options: backend.SetupActionOptions, onProgress?: (percent: number, status: backend.SetupActionJobStatus) => void) {
  let status = await backend.startSetupAction(options);
  let failures = 0;
  while (status.status === "running") {
    await new Promise((resolve) => window.setTimeout(resolve, failures ? 1000 : 300));
    try {
      status = await backend.getSetupActionStatus(status.jobId);
      failures = 0;
    } catch (error) {
      // The job runs on in the backend whether or not one poll reaches it.
      if (++failures >= POLL_FAILURES) throw error;
      continue;
    }
    onProgress?.(Math.max(0, Math.min(100, status.percent)), status);
  }
  return status;
}

export function ProgressLine({ percent }: { percent: number }) {
  return (
    <div style={{ height: 3, borderRadius: 2, background: theme.track, overflow: "hidden", marginTop: 4 }} aria-label="In progress">
      <div style={{ height: "100%", width: `${Math.max(0, Math.min(100, percent))}%`, background: theme.accent, transition: "width 0.2s ease" }} />
    </div>
  );
}
