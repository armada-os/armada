import { toaster } from "@decky/api";
import { ButtonItem, PanelSection, PanelSectionRow } from "@decky/ui";
import { useEffect, useState } from "react";
import { errorText } from "../armada-apps/lib/errors";
import { ActionSections, BACKUPS, RESETS } from "../actions";
import * as backend from "../backend";
import { confirm, jobDetails, moveData, pickFolder, pickNewFolder, ProgressLine, runSetupJob, showResult, toastDone } from "../dialogs";
import { t } from "../i18n";
import { newBackupFolder, savePrefs, usePrefs } from "../prefs";

type Target = backend.EmulationHomeState["targets"][number];

const styles = `
  .armada-files-action-label {
    display: flex;
    flex-direction: column;
    line-height: 1.2;
    gap: 2px;
  }
  .armada-files-action-path {
    font-size: 12px;
    white-space: pre-line;
    opacity: 0.75;
  }
  .armada-files-subheading {
    margin-top: 8px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    opacity: 0.75;
  }
  .armada-files-warning {
    padding: 8px 10px;
    border-radius: 6px;
    background: rgba(220, 40, 40, 0.12);
    border: 1px solid rgba(220, 40, 40, 0.35);
    color: #ffb3b3;
  }
`;


// The card's mount folder names an external location: /media/<card>/Emulation.
const targetLabel = (target: Target) => target.kind === "internal"
  ? t("files.internal")
  : t("files.externalNamed", { name: target.path.split("/").slice(-2, -1)[0] ?? "" });

interface FilesState {
  home: backend.EmulationHomeState | null;
  running: boolean;
  // What is running, for the status row.
  label: string;
  percent: number;
  // The button pressed last.
  pressed: string | null;
}

// Module scope: a confirm dialog unmounts the QAM panel, so the tab that
// started a change is gone by the time it finishes; the remounted one reads this.
let state: FilesState = { home: null, running: false, label: "", percent: 0, pressed: null };
const listeners = new Set<(next: FilesState) => void>();

const update = (changes: Partial<FilesState>) => {
  state = { ...state, ...changes };
  listeners.forEach((listener) => listener(state));
};

const refresh = async () => {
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
const setUp = async (label: string, emulationRoot: string) => {
  if (await prepare(label, emulationRoot)) await move();
};

const removeBrokenLink = () => run(t("files.removeLink"), async () => {
  await backend.removeEmulationHomeLink();
  return "";
});

// The saves are only still in the emulators' own folders when nothing was set up.
const place = (label: string, path: string) => (state.home?.setUp ? prepare(label, path) : setUp(label, path));

const moveTo = async (target: Target) => {
  const description = target.kind === "internal"
    ? t("files.moveInternal")
    : t("files.moveExternal", { path: target.path });
  if (await confirm(t("files.useTitle", { label: targetLabel(target) }), description, t("files.change"))) {
    await place(t("files.title"), target.path);
  }
};

// Embedded in a page that has its own heading and introduction.
export function EmulationHomeSection({ embedded = false }: { embedded?: boolean }) {
  const [{ home, running, label, percent, pressed }, setView] = useState(state);

  useEffect(() => {
    listeners.add(setView);
    void refresh();
    return () => {
      listeners.delete(setView);
    };
  }, []);

  const actionRow = (key: string, label: string, path: string | null, onClick: () => void) => (
    <PanelSectionRow key={key}>
      <ButtonItem
        onClick={() => {
          update({ pressed: key });
          onClick();
        }}
        disabled={running}
        layout="below"
      >
        <div className="armada-files-action-label">
          <span>{label}</span>
          {path ? <span className="armada-files-action-path">{path}</span> : null}
        </div>
        {running && pressed === key ? <ProgressLine percent={percent} /> : null}
      </ButtonItem>
    </PanelSectionRow>
  );

  const targets = home?.targets ?? [];
  const otherTargets = targets.filter((target) => target.path !== home?.activeTarget);
  const brokenLink = !!home?.isSymlink && !home.isSymlinkValid;
  // Cards are named once there are two to tell apart.
  const named = targets.filter((target) => target.kind === "external").length > 1;
  const setupLabel = (target: Target) => target.kind === "internal" ? t("files.internal") : named ? targetLabel(target) : t("files.external");
  const found = targets.filter((target) => target.existing).map(setupLabel);
  const moveNote = [
    ...(home?.saves.length ? [home.saves.join(", ")] : []),
    ...(home?.keptSaves.length ? [t("files.keptSaves", { emulators: home.keptSaves.join(", ") })] : []),
  ].join("\n");

  return (
    <PanelSection title={embedded ? undefined : t("files.title")}>
      <style>{styles}</style>
      {home === null ? (
        <PanelSectionRow>
          <div style={{ padding: "8px 0", opacity: 0.75, fontSize: 12 }}>{t("files.loading")}</div>
        </PanelSectionRow>
      ) : (
        <>
          {running ? (
            <PanelSectionRow>
              <div>{label}</div>
              <ProgressLine percent={percent} />
            </PanelSectionRow>
          ) : null}
          {brokenLink ? (
            <PanelSectionRow>
              <div className="armada-files-warning">{t("files.brokenLink")}</div>
            </PanelSectionRow>
          ) : null}
          {home.state === "info" ? (
            <>
              <PanelSectionRow>
                <div>{t("files.currentPath")}</div>
                <div className="armada-files-action-path">{home.physicalPath ?? home.currentPath}</div>
              </PanelSectionRow>
              {brokenLink ? actionRow("remove-link", t("files.removeLink"), null, removeBrokenLink) : null}
              {home.setUp && moveNote ? actionRow("move-data", t("files.moveRow"), moveNote, move) : null}
              {otherTargets.length ? (
                <PanelSectionRow>
                  <div className="armada-files-subheading">{t("files.changeLocation")}</div>
                </PanelSectionRow>
              ) : null}
              {otherTargets.map((target) => actionRow(`move-${target.path}`, targetLabel(target), null, () => moveTo(target)))}
            </>
          ) : (
            <>
              <PanelSectionRow>
                {embedded ? null : <div>{t("files.intro")}</div>}
                {home.oldLayout ? <div style={{ marginTop: 6 }}>{t("files.oldLayout")}</div> : null}
                {found.length ? <div style={{ marginTop: 6 }}>{t("files.found", { places: found.join(", ") })}</div> : null}
                {targets.length > 1 ? <div style={{ marginTop: 6 }}>{t("files.pickLocation")}</div> : null}
              </PanelSectionRow>
              {targets.map((target) => actionRow(
                `setup-${target.path}`,
                setupLabel(target),
                null,
                () => setUp(t("files.title"), target.path),
              ))}
            </>
          )}
        </>
      )}
    </PanelSection>
  );
}

const report = (error: unknown) =>
  toaster.toast({ title: t("settings.notSaved"), body: errorText(error), duration: 4000 });

// Where backups go, then Back Up and Restore.
function BackupSections() {
  const prefs = usePrefs();

  const chooseFolder = async (start: string) => {
    const path = await pickFolder(start);
    if (path) await savePrefs({ backupDir: path });
  };

  const createFolder = async (start: string) => {
    const folder = await pickNewFolder(start);
    if (folder) await newBackupFolder(folder.parent, folder.name);
  };

  return (
    <>
      <PanelSection title={t("backup.location")}>
        <PanelSectionRow>
          <div style={{ fontSize: 14, lineHeight: 1.3, wordBreak: "break-all", padding: "2px 0 6px" }}>
            {prefs?.backupPath ?? t("common.loading")}
          </div>
        </PanelSectionRow>
        {prefs?.backupMissing ? (
          <PanelSectionRow>
            <div className="armada-files-warning">{t("backup.missing")}</div>
          </PanelSectionRow>
        ) : null}
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={!prefs} onClick={() => prefs && chooseFolder(prefs.backupPath).catch(report)}>
            {t("settings.chooseFolder")}
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={!prefs} onClick={() => prefs && createFolder(prefs.backupPath).catch(report)}>
            {t("settings.newFolder")}
          </ButtonItem>
        </PanelSectionRow>
        {prefs?.backupDir ? (
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => savePrefs({ backupDir: "" }).catch(report)}>
              {t("settings.useHome")}
            </ButtonItem>
          </PanelSectionRow>
        ) : null}
      </PanelSection>
      <ActionSections sections={[BACKUPS]} />
    </>
  );
}

export function FilesTab() {
  return (
    <>
      <EmulationHomeSection />
      <BackupSections />
      <ActionSections sections={[RESETS]} />
    </>
  );
}
