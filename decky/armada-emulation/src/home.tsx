import { toaster } from "@decky/api";
import { useEffect, useState } from "react";
import { errorText } from "./armada-apps/lib/errors";
import * as backend from "./backend";
import { runSetupJob, toastDone } from "./dialogs";
import { t } from "./i18n";

export type Target = backend.EmulationHomeState["targets"][number];

// The card's mount folder names an external location: /media/<card>/Emulation.
export const targetLabel = (target: Target) => target.kind === "internal"
  ? t("home.internal")
  : t("home.externalNamed", { name: target.path.split("/").slice(-2, -1)[0] ?? "" });

export interface HomeJob {
  label: string;
  percent: number;
  text: string;
  // The emulator it moves, for progress on its row.
  emulator?: string;
}

interface HomeView {
  home: backend.EmulationHomeState | null;
  space: backend.EmulationHomeState["space"];
  job: HomeJob | null;
  // What the last change left to read: files that did not move, clashes.
  notice: string | null;
}

// Module scope: a page or panel that started a change may be gone by the time it ends.
let view: HomeView = { home: null, space: null, job: null, notice: null };
const listeners = new Set<(next: HomeView) => void>();

const update = (changes: Partial<HomeView>) => {
  view = { ...view, ...changes };
  listeners.forEach((listener) => listener(view));
};

export const refresh = async () => {
  try {
    const home = await backend.getHomeSummary();
    update({ home, space: home.space });
  } catch (error) {
    console.error("Failed to load Emulation home state", error);
  }
};

const POLL_MS = 2000;

// Free space changes all the time; a new state makes the Data tab scan every emulator's folders.
const withoutSpace = (home: backend.EmulationHomeState | null) => JSON.stringify({ ...home, space: undefined });

// Picks up a card inserted or removed, and files added, while a page is open.
const poll = async () => {
  const before = view.home;
  if (view.job || !before) return;
  try {
    const home = await backend.getHomeSummary();
    if (view.job || view.home !== before) return;
    if (withoutSpace(home) !== withoutSpace(before)) update({ home, space: home.space });
    else if (home.space?.free !== view.space?.free || home.space?.total !== view.space?.total) update({ space: home.space });
  } catch {
    // The next poll tries again.
  }
};

// The shared state as it is, kept fresh by the page that uses useHome.
export function useHomeView() {
  const [current, setCurrent] = useState(view);
  useEffect(() => {
    listeners.add(setCurrent);
    return () => {
      listeners.delete(setCurrent);
    };
  }, []);
  return current;
}

export function useHome() {
  const current = useHomeView();
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void poll(), POLL_MS);
    return () => window.clearInterval(timer);
  }, []);
  return current;
}

// The backend's last message, in the page's language.
const progressText = (status: backend.SetupActionJobStatus) => {
  for (const line of [...status.messages].reverse()) {
    if (line === "Setting up the emulators") return t("home.finishing");
    const moved = /^Moved (\d+) of (\d+) files$/.exec(line);
    if (moved) return t("home.progress", { done: moved[1], total: moved[2] });
    if (line === "Counting files") return t("home.counting");
  }
  return "";
};

const MAX_PROBLEMS = 12;

// What a finished job left to read, or null when everything moved.
const noticeText = (result: Record<string, unknown>) => {
  const messages = (result.messages as string[] | undefined) ?? [];
  const problems = messages.filter((line) => line.startsWith("ERROR ")).map((line) => line.slice("ERROR ".length));
  const stayed = (result.stayed as string[] | undefined) ?? [];
  const left = (result.left as string[] | undefined) ?? [];
  const conflicts = result.conflictsPath as string | null | undefined;
  const lines = [
    ...(stayed.length ? [t("data.stayed", { emulators: stayed.join(", ") })] : []),
    ...(problems.length ? [t("home.moveFailed", { moved: Number(result.moved ?? 0), failed: problems.length }), ...problems.slice(0, MAX_PROBLEMS)] : []),
    ...(problems.length > MAX_PROBLEMS ? [t("common.more", { count: problems.length - MAX_PROBLEMS })] : []),
    ...(conflicts ? [t("home.conflicts", { path: conflicts })] : []),
    ...(left.length ? [t("home.left", { paths: left.join(", ") })] : []),
  ];
  return lines.length ? lines.join("\n") : null;
};

// One change at a time; resolves to whether it finished.
async function run(label: string, done: string, options: backend.SetupActionOptions, emulator?: string) {
  if (view.job) return false;
  update({ job: { label, percent: 0, text: "", emulator }, notice: null });
  try {
    const status = await runSetupJob(options, (percent, current) =>
      update({ job: { label, percent, text: progressText(current), emulator } }));
    if (status.status !== "ok") {
      update({ notice: t("common.error", { error: status.error ?? "" }) });
      return false;
    }
    const notice = noticeText(status.result ?? {});
    update({ notice });
    if (!notice) toastDone(done);
    return true;
  } catch (error) {
    update({ notice: t("common.error", { error: errorText(error) }) });
    return false;
  } finally {
    update({ job: null });
    await refresh();
  }
}

export const setUp = (target: Target, emulators: string[], keep: string[]) =>
  run(t("data.settingUp"), t("data.setUpDone"), { action: "homeSetUp", emulationRoot: target.path, emulators, keep });

export const changeLocation = (target: Target, mode: "move" | "link") =>
  run(t("data.moving"), t("data.movedDone"), { action: "homeMove", emulationRoot: target.path, mode });

export const stopUsing = (moveBack: boolean) =>
  run(t("data.stopping"), t("data.stopped"), { action: "homeStop", moveBack });

export const setLocation = (emulator: backend.DataEmulator, location: "home" | "own") =>
  run(t("data.movingEmulator", { name: emulator.name }), t("data.locationDone", { name: emulator.name }),
    { action: "emulatorLocation", emulators: [emulator.id], mode: location }, emulator.id);

export const dismissNotice = () => update({ notice: null });

export const currentNotice = () => view.notice;

const NOTIFIED = "armada-emulation:new-data";

// Data found after setup (an emulator installed later) is named once in a
// toast; the Data tab lists it until it is moved in.
export const notifyNewData = async () => {
  try {
    const home = await backend.getEmulationHomeState();
    if (!home.setUp) return;
    const known = new Set<string>(JSON.parse(window.localStorage.getItem(NOTIFIED) ?? "[]"));
    const found = home.saves.filter((name) => !known.has(name));
    window.localStorage.setItem(NOTIFIED, JSON.stringify(home.saves));
    if (found.length) {
      toaster.toast({ title: t("data.newData"), body: t("data.newDataBody", { emulators: found.join(", ") }), duration: 6000 });
    }
  } catch (error) {
    console.error("Failed to check for data to move", error);
  }
};
