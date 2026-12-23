import { DialogButton, DialogControlsSection, DialogControlsSectionHeader, Dropdown, Field, Focusable } from "@decky/ui";
import { toaster } from "@decky/api";
import { useEffect, useState } from "react";
import { errorText } from "../armada-apps/lib/errors";
import * as backend from "../backend";
import { formatSize, ProgressLine } from "../dialogs";
import { t, type Key } from "../i18n";
import { placeIcons } from "../icons";
import { savePrefs, usePrefs } from "../prefs";
import { moveIn, moveTo, removeBrokenLink, setUp, targetLabel, useFilesState } from "../tabs/Files";
import { backUpSaves, useSaveJob } from "./BackupsPage";

const MODES: Record<backend.DataEmulator["mode"], Key> = {
  home: "data.modeHome",
  own: "data.modeOwn",
  waiting: "data.modeWaiting",
  none: "data.modeOwn",
};

const SYNC_IGNORE: Array<{ data: backend.Prefs["syncIgnore"]; label: Key }> = [
  { data: "off", label: "data.syncIgnoreOff" },
  { data: "data", label: "data.syncIgnoreData" },
  { data: "emulator", label: "data.syncIgnoreEmulator" },
];

export function DataPage() {
  const files = useFilesState();
  const saveJob = useSaveJob();
  const prefs = usePrefs();
  const [overview, setOverview] = useState<backend.DataOverview | null>(null);
  const [sizes, setSizes] = useState<Record<string, backend.DataSizes>>({});
  const [error, setError] = useState<string | null>(null);

  // Again after every move or location change, which refresh the panel's state.
  useEffect(() => {
    let current = true;
    backend.getDataOverview()
      .then((next) => {
        if (!current) return;
        setOverview(next);
        setError(null);
        return backend.getDataSizes(next.emulators.map((emulator) => emulator.id), next.own).then((found) => current && setSizes(found));
      })
      .catch((reason) => current && setError(errorText(reason)));
    return () => {
      current = false;
    };
  }, [files.home]);

  const home = overview?.home ?? files.home;
  const busy = files.running || !!saveJob.running;
  const brokenLink = !!home?.isSymlink && !home.isSymlinkValid;
  const otherTargets = (home?.targets ?? []).filter((target) => target.path !== home?.activeTarget);

  const homeSection = home === null ? (
    <Field label={t("files.loading")} />
  ) : home.state === "info" ? (
    <>
      <Field label={t("data.status")}>{t(brokenLink ? "data.statusBroken" : "data.statusInUse")}</Field>
      <Field
        label={t("files.currentPath")}
        description={(
          <span className="armada-emulation-settings-app-lines">
            {[
              home.currentPath ?? "~/Emulation",
              home.isSymlink && home.physicalPath ? t("data.linksTo", { path: home.physicalPath }) : null,
              overview?.space ? t("data.space", { free: formatSize(overview.space.free), total: formatSize(overview.space.total) }) : null,
            ].filter(Boolean).join("\n")}
          </span>
        )}
        bottomSeparator={brokenLink || otherTargets.length ? "standard" : "none"}
      >
        {home.location ? t(home.location === "external" ? "files.external" : "files.internal") : null}
      </Field>
      {brokenLink ? (
        <Field label={t("files.brokenLink")} childrenContainerWidth="fixed">
          <DialogButton disabled={busy} onClick={() => void removeBrokenLink()}>{t("files.removeLink")}</DialogButton>
        </Field>
      ) : null}
      {otherTargets.map((target) => (
        <Field key={target.path} label={t("data.changeTo", { label: targetLabel(target) })} description={target.path} childrenContainerWidth="fixed">
          <DialogButton disabled={busy} onClick={() => void moveTo(target)}>{t("files.change")}</DialogButton>
        </Field>
      ))}
    </>
  ) : (
    <>
      <Field label={t("data.status")} description={t("files.intro")}>{t("data.statusNotSetUp")}</Field>
      {home.targets.map((target) => (
        <Field key={target.path} label={targetLabel(target)} description={target.path} childrenContainerWidth="fixed">
          <DialogButton disabled={busy} onClick={() => void setUp(t("files.title"), target.path)}>{t("data.setUp")}</DialogButton>
        </Field>
      ))}
    </>
  );

  const emulators = overview?.emulators ?? [];
  return (
    <div className="armada-emulation-settings-app-page">
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("data.home")}</DialogControlsSectionHeader>
        {files.running ? (
          <Field label={files.label}>
            <div style={{ width: 200 }}><ProgressLine percent={files.percent} /></div>
          </Field>
        ) : null}
        {homeSection}
        {home?.setUp && prefs ? (
          <Field label={t("data.syncIgnore")} description={t("data.syncIgnoreDescription")} childrenContainerWidth="fixed">
            <Dropdown
              rgOptions={SYNC_IGNORE.map((option) => ({ data: option.data, label: t(option.label) }))}
              selectedOption={prefs.syncIgnore}
              menuLabel={t("data.syncIgnore")}
              disabled={busy}
              onChange={(option) => void savePrefs({ syncIgnore: option.data as backend.Prefs["syncIgnore"] })
                .catch((reason) => toaster.toast({ title: t("settings.notSaved"), body: errorText(reason), duration: 4000 }))}
            />
          </Field>
        ) : null}
      </DialogControlsSection>
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("data.emulators")}</DialogControlsSectionHeader>
        {error ? <Field label={t("common.error", { error })} /> : null}
        {overview && !emulators.length ? <Field label={t("data.none")} /> : null}
        {emulators.map((emulator) => {
          const size = sizes[emulator.id];
          const backupKey = `backup-${emulator.id}`;
          return (
            <Field
              key={emulator.id}
              label={(
                <span className="armada-emulation-settings-app-place">
                  <span title={t(MODES[emulator.mode])} aria-label={t(MODES[emulator.mode])}>{placeIcons[emulator.mode === "none" ? "own" : emulator.mode]}</span>
                  {emulator.name}
                </span>
              )}
              description={(
                <span className="armada-emulation-settings-app-lines">
                  {`${emulator.saves.map((path) => `${path}\n`).join("")}${size ? t("data.sizes", { count: size.saves, saves: formatSize(size.savesBytes) }) : t("data.counting")}`}
                </span>
              )}
            >
              <div>
                <Focusable className="armada-emulation-settings-app-buttons" flow-children="row">
                  {emulator.toMove && home?.setUp ? (
                    <DialogButton disabled={busy} onClick={() => void moveIn([emulator.id])}>{t("data.migrate")}</DialogButton>
                  ) : null}
                  <DialogButton disabled={busy || size?.saves === 0} onClick={() => void backUpSaves([emulator.id])}>{t("backups.backUp")}</DialogButton>
                </Focusable>
                {saveJob.running === backupKey ? <ProgressLine percent={saveJob.percent} /> : null}
              </div>
            </Field>
          );
        })}
      </DialogControlsSection>
    </div>
  );
}
