import { useEffect, useState } from "react";
import { errorText } from "../armada-apps/lib/errors";
import * as backend from "../backend";
import { confirm, jobDetails, moveData, pickFolder, pickNewFolder, runSetupJob, showResult, toastDone } from "../dialogs";
import { t } from "../i18n";
import { newBackupFolder, savePrefs } from "../prefs";

type Target = backend.EmulationHomeState["targets"][number];

// The card's mount folder names an external location: /media/<card>/Emulation.
export const targetLabel = (target: Target) => target.kind === "internal"
  ? t("files.internal")
  : t("files.externalNamed", { name: target.path.split("/").slice(-2, -1)[0] ?? "" });

interface FilesState {
  home: backend.EmulationHomeState | null;
  running: boolean;
  // What is running, for the status row.
  label: string;
  percent: number;
}

// Module scope: a confirm dialog unmounts the QAM panel, so the tab that
// started a change is gone by the time it finishes; the remounted one reads this.
let state: FilesState = { home: null, running: false, label: "", percent: 0 };
const listeners = new Set<(next: FilesState) => void>();

const update = (changes: Partial<FilesState>) => {
  state = { ...state, ...changes };
  listeners.forEach((listener) => listener(state));
};

export const refresh = async () => {
  try {
    update({ home: await backend.getEmulationHomeState() });
  } catch (error) {
    console.error("Failed to load Emulation home state", error);
    update({ home: { state: "setup", currentPath: null, realPath: null, physicalPath: null, location: null, isSymlink: false, isSymlinkValid: true, activeTarget: null, targets: [], setUp: false, saves: [], keptSaves: [], oldLayout: false } });
  }
};

// work resolves to the toast text, or null when it already showed why it failed.
const run = async (label: string, work: () => Promise<string | null>) => {
  if (state.running) return false;
  update({ running: true, label, percent: 0 });
  try {
    const summary = await work();
    if (summary !== null) {
      await refresh();
      toastDone(label, summary || undefined);
      return true;
    }
  } catch (error) {
    showResult(label, t("common.error", { error: errorText(error) }));
  } finally {
    update({ running: false, percent: 0 });
  }
  return false;
};

const prepare = (label: string, emulationRoot: string) => run(label, async () => {
  const status = await runSetupJob({ action: "createFolder", emulationRoot }, (percent) => update({ percent }));
  if (status.status !== "ok") {
    showResult(label, jobDetails(status));
    return null;
  }
  const { movedTo, path } = (status.result ?? {}) as { movedTo?: string; path?: string };
  if (movedTo) return t("files.movedTo", { path: movedTo });
  return path ? t("files.ready", { path }) : "";
});

// Refreshed either way: skipping also changes what is left to move.
const move = async () => {
  await run(t("files.moved"), async () => (await moveData((percent) => update({ percent }))) ?? null);
  await refresh();
};

// Setting up, as opposed to moving: the emulators' own folders and an earlier layout still have the data.
export const setUp = async (label: string, emulationRoot: string) => {
  if (!(await prepare(label, emulationRoot))) return false;
  await move();
  return true;
};

export const removeBrokenLink = () => run(t("files.removeLink"), async () => {
  await backend.removeEmulationHomeLink();
  return "";
});

// The saves are only still in the emulators' own folders when nothing was set up.
const place = (label: string, path: string) => (state.home?.setUp ? prepare(label, path) : setUp(label, path));

export const moveTo = async (target: Target) => {
  const description = target.kind === "internal"
    ? t("files.moveInternal")
    : t("files.moveExternal", { path: target.path });
  if (await confirm(t("files.useTitle", { label: targetLabel(target) }), description, t("files.change"))) {
    await place(t("files.title"), target.path);
  }
};

// The panel's state, for another view of the Emulation home.
export function useFilesState() {
  const [view, setView] = useState(state);
  useEffect(() => {
    listeners.add(setView);
    void refresh();
    return () => {
      listeners.delete(setView);
    };
  }, []);
  return view;
}

// Some emulators' data, in the Emulation home's folders; all of them without only.
export const moveIn = async (only?: string[]) => {
  await run(t("files.moved"), async () => (await moveData((percent) => update({ percent }), { only })) ?? null);
  await refresh();
};

// Data found once the Emulation home is set up, from an emulator installed
// later, is offered once: cancelling keeps it where it is.
let offering = false;
export const offerDetectedData = async () => {
  if (offering || state.running) return;
  offering = true;
  try {
    const home = await backend.getEmulationHomeState();
    if (!home.setUp || !home.saves.length) return;
    await run(t("files.moved"), async () => (await moveData((percent) => update({ percent }), { cancelSkips: true })) ?? null);
    await refresh();
  } catch (error) {
    console.error("Failed to offer moving data", error);
  } finally {
    offering = false;
  }
};

export const chooseBackupFolder = async (start: string) => {
  const path = await pickFolder(start);
  if (path) await savePrefs({ backupDir: path });
};

export const createBackupFolder = async (start: string) => {
  const folder = await pickNewFolder(start);
  if (folder) await newBackupFolder(folder.parent, folder.name);
};
