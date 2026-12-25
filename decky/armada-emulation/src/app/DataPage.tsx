import { ConfirmModal, DialogButton, DialogControlsSection, DialogControlsSectionHeader, Dropdown, Field, Focusable, showModal, ToggleField } from "@decky/ui";
import { toaster } from "@decky/api";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { errorText } from "../armada-apps/lib/errors";
import * as backend from "../backend";
import { formatSize, ProgressLine } from "../dialogs";
import { panelClass } from "../theme";
import { changeLocation, dismissNotice, setLocation, setUp, stopUsing, targetLabel, useHome, useHomeView, type Target } from "../home";
import { t, type Key } from "../i18n";
import { placeIcons } from "../icons";
import { savePrefs, usePrefs } from "../prefs";
import { backUpSaves, useSaveJob } from "./BackupsPage";

// The row's icon says which; the words are its label for screen readers.
const MODES: Record<backend.DataEmulator["mode"], Key> = {
  home: "home.heading",
  own: "data.modeOwn",
  waiting: "data.modeWaiting",
  none: "data.modeOwn",
};

const SYNC_IGNORE: Array<{ data: backend.Prefs["syncIgnore"]; label: Key }> = [
  { data: "off", label: "data.syncIgnoreOff" },
  { data: "data", label: "data.syncIgnoreData" },
  { data: "emulator", label: "data.syncIgnoreEmulator" },
];

const LOCATIONS: Array<{ data: "home" | "own"; label: Key }> = [
  { data: "home", label: "home.heading" },
  { data: "own", label: "data.locationOwn" },
];

type NavRef = { current: { TakeFocus?: () => void } | null };

type Health = "ok" | "bad" | "off";

// The Emulation home at a glance: whether it is in use and where, and how full its drive is.
function Dashboard({ health, status, place, lines, space }: {
  health: Health;
  status: string;
  place?: string | null;
  lines: string[];
  space?: { free: number; total: number } | null;
}) {
  const used = space && space.total ? Math.min(1, Math.max(0, (space.total - space.free) / space.total)) : 0;
  return (
    // Focusable tiles, so the d-pad stops here and scrolls them into view on the way up.
    <Focusable className="armada-emulation-dash" flow-children="row">
      <Focusable className={`${panelClass} armada-emulation-dash-tile`} onActivate={() => {}}>
        <div className="armada-emulation-dash-label">{t("data.status")}</div>
        <div className="armada-emulation-dash-status">
          <span className={`armada-emulation-dash-dot armada-emulation-dash-${health}`} />
          {status}
        </div>
        {place ? <div className="armada-emulation-dash-place">{place}</div> : null}
        {lines.map((line) => <div key={line} className="armada-emulation-dash-line">{line}</div>)}
      </Focusable>
      {space ? (
        <Focusable className={`${panelClass} armada-emulation-dash-tile`} onActivate={() => {}}>
          <div className="armada-emulation-dash-label">{t("data.storage")}</div>
          <div className="armada-emulation-dash-free">{t("data.free", { free: formatSize(space.free) })}</div>
          <div className="armada-emulation-dash-bar">
            <div className={used > 0.9 ? "armada-emulation-dash-full" : ""} style={{ width: `${Math.round(used * 100)}%` }} />
          </div>
          <div className="armada-emulation-dash-line">
            {t("data.usedOf", { used: formatSize(space.total - space.free), total: formatSize(space.total) })}
          </div>
        </Focusable>
      ) : null}
    </Focusable>
  );
}

function Buttons({ children }: { children: ReactNode }) {
  return <Focusable className="armada-emulation-settings-app-buttons" flow-children="row">{children}</Focusable>;
}

const toggled = (set: Set<string>, id: string, on: boolean) => {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
};

// Whether the Emulation home's card is not inserted.
const cardMissing = (home: backend.EmulationHomeState | null) => home?.state === "info" && home.isSymlink && !home.isSymlinkValid;

const CONFIRM_WAIT_S = 5;

// Seconds until a modal's actions can be chosen, so a stray press starts nothing. Cancel always works.
function useConfirmWait() {
  const [left, setLeft] = useState(CONFIRM_WAIT_S);
  useEffect(() => {
    if (!left) return;
    const timer = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);
  return { waiting: left > 0, timed: (label: string) => (left ? `${label} (${left})` : label) };
}

const paragraph = (text: string) => <div key={text} style={{ marginBottom: 12, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{text}</div>;

function SetUpModal({ target, closeModal }: { target: Target; closeModal?: () => void }) {
  const [plan, setPlan] = useState<backend.MigrationPlanItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const { waiting, timed } = useConfirmWait();
  useEffect(() => {
    backend.getMigrationPlan(target.path)
      .then((found) => {
        setPlan(found);
        setChosen(new Set(found.map((item) => item.id)));
      })
      .catch((reason) => setError(errorText(reason)));
  }, [target.path]);
  return (
    <ConfirmModal
      strTitle={t("data.setUpTitle", { label: targetLabel(target) })}
      strDescription={(
        <div>
          {[target.path, t(target.existing ? "data.setUpExisting" : "home.intro"), t("data.closeFirst")].map(paragraph)}
          {paragraph(error ? t("common.error", { error }) : t(plan === null ? "home.counting" : plan.length ? "data.setUpMove" : "home.nothingToMove"))}
          {plan?.map((item) => {
            const asksKeep = item.copies && chosen.has(item.id);
            return (
              <div key={item.id}>
                <ToggleField
                  label={item.name}
                  description={item.copies ? `${formatSize(item.bytes)}, ${t("home.copies")}` : formatSize(item.bytes)}
                  checked={chosen.has(item.id)}
                  onChange={(on) => setChosen(toggled(chosen, item.id, on))}
                  bottomSeparator={asksKeep ? "none" : "standard"}
                />
                {asksKeep ? (
                  <ToggleField label={t("home.keepOriginal")} checked={keep.has(item.id)} onChange={(on) => setKeep(toggled(keep, item.id, on))} indentLevel={1} />
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      strOKButtonText={timed(t("data.setUp"))}
      strCancelButtonText={t("common.cancel")}
      bOKDisabled={waiting || (plan === null && !error)}
      onOK={() => {
        closeModal?.();
        void setUp(target, [...chosen], [...keep].filter((id) => chosen.has(id)));
      }}
      onCancel={() => closeModal?.()}
    />
  );
}

function MoveModal({ target, closeModal }: { target: Target; closeModal?: () => void }) {
  const { waiting, timed } = useConfirmWait();
  const go = (mode: "move" | "link") => {
    closeModal?.();
    void changeLocation(target, mode);
  };
  return (
    <ConfirmModal
      strTitle={t("data.moveTitle", { label: targetLabel(target) })}
      strDescription={<div>{[target.path, t("data.moveDescription"), ...(target.existing ? [t("data.moveExisting")] : []), t("data.closeFirst")].map(paragraph)}</div>}
      strOKButtonText={timed(t("data.moveEverything"))}
      bOKDisabled={waiting}
      bMiddleDisabled={waiting}
      strMiddleButtonText={target.existing ? t("data.useExisting") : undefined}
      strCancelButtonText={t("common.cancel")}
      onOK={() => go("move")}
      onMiddleButton={() => go("link")}
      onCancel={() => closeModal?.()}
    />
  );
}

function StopModal({ emulators, closeModal }: { emulators: string[]; closeModal?: () => void }) {
  // Live: the card can be taken out while this is open.
  const reachable = !cardMissing(useHomeView().home);
  const { waiting, timed } = useConfirmWait();
  const go = (moveBack: boolean) => {
    closeModal?.();
    void stopUsing(moveBack);
  };
  return (
    <ConfirmModal
      strTitle={t("data.stopTitle")}
      strDescription={(
        <div>
          {[
            emulators.length ? t("data.stopEmulators", { emulators: emulators.join(", ") }) : t("data.stopNone"),
            t(reachable ? "data.stopBios" : "data.stopUnavailable"),
            t("data.closeFirst"),
          ].map(paragraph)}
        </div>
      )}
      strOKButtonText={timed(t(reachable ? "data.moveBack" : "data.stopButton"))}
      bOKDisabled={waiting}
      bMiddleDisabled={waiting}
      strMiddleButtonText={reachable ? t("data.leaveData") : undefined}
      strCancelButtonText={t("common.cancel")}
      onOK={() => go(reachable)}
      onMiddleButton={() => go(false)}
      onCancel={() => closeModal?.()}
    />
  );
}

export function DataPage() {
  const { home: shared, job, notice } = useHome();
  const saveJob = useSaveJob();
  const prefs = usePrefs();
  const [overview, setOverview] = useState<backend.DataOverview | null>(null);
  const [sizes, setSizes] = useState<Record<string, backend.DataSizes>>({});
  const [error, setError] = useState<string | null>(null);
  const element = useRef<HTMLDivElement>(null);
  const page: NavRef = useRef(null);

  // Again after every change, which refreshes the shared state.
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
  }, [shared]);

  // The shared state comes quickly; the overview, which scans every emulator's folders, later.
  const home = shared ?? overview?.home ?? null;
  const emulators = overview?.emulators ?? [];
  const busy = !!job || !!saveJob.running;
  const on = home?.state === "info";
  const unavailable = cardMissing(home);

  // The focused button can go with the rows a change replaces.
  useEffect(() => {
    window.requestAnimationFrame(() => {
      if (element.current && !element.current.ownerDocument.querySelector(".gpfocus")) page.current?.TakeFocus?.();
    });
  }, [on, unavailable]);

  const where = (target: Target) => (target.existing ? `${target.path}\n${t("data.hasFolder")}` : target.path);
  const otherTargets = (home?.targets ?? []).filter((target) => target.path !== home?.activeTarget);
  const stopRow = (
    <Field label={t("data.stop")} description={t("data.stopDescription")} childrenContainerWidth="fixed">
      <DialogButton disabled={busy} onClick={() => showModal(<StopModal emulators={emulators.filter((emulator) => emulator.mode === "home").map((emulator) => emulator.name)} />)}>{t("data.stopButton")}</DialogButton>
    </Field>
  );
  const homeRows = home === null ? (
    <Field label={t("home.loading")} />
  ) : !on ? (
    <>
      <Dashboard health="off" status={t("data.statusOff")} lines={[t("home.intro")]} />
      {home.targets.map((target) => (
        <Field key={target.path} label={targetLabel(target)} description={<span className="armada-emulation-settings-app-lines">{where(target)}</span>} childrenContainerWidth="fixed">
          <DialogButton disabled={busy} onClick={() => showModal(<SetUpModal target={target} />)}>{t("data.setUp")}</DialogButton>
        </Field>
      ))}
    </>
  ) : unavailable ? (
    <>
      <Dashboard health="bad" status={t("data.statusUnavailable")} lines={[t("data.unavailable", { path: home.physicalPath ?? "" })]} />
      {stopRow}
    </>
  ) : (
    <>
      <Dashboard
        health="ok"
        status={t("data.statusInUse")}
        place={home.location ? t(home.location === "external" ? "home.external" : "home.internal") : null}
        lines={[home.currentPath ?? "~/Emulation", ...(home.isSymlink && home.physicalPath ? [t("data.linksTo", { path: home.activeTarget ?? home.physicalPath })] : [])]}
        space={home.space ?? overview?.space}
      />
      {otherTargets.map((target) => (
        <Field key={target.path} label={t("data.changeTo", { label: targetLabel(target) })} description={<span className="armada-emulation-settings-app-lines">{where(target)}</span>} childrenContainerWidth="fixed">
          <DialogButton disabled={busy} onClick={() => showModal(<MoveModal target={target} />)}>{t("data.change")}</DialogButton>
        </Field>
      ))}
      {prefs ? (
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
      {stopRow}
    </>
  );

  return (
    <Focusable className="armada-emulation-settings-app-page" ref={element} {...{ navRef: page }}>
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("home.heading")}</DialogControlsSectionHeader>
        {job && !job.emulator ? (
          <Field label={job.label} description={job.text || undefined}>
            <div style={{ width: 200 }}><ProgressLine percent={job.percent} /></div>
          </Field>
        ) : null}
        {notice ? (
          <Field label={<span className="armada-emulation-settings-app-lines">{notice}</span>} childrenContainerWidth="fixed">
            <DialogButton onClick={dismissNotice}>{t("common.close")}</DialogButton>
          </Field>
        ) : null}
        {homeRows}
      </DialogControlsSection>
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("data.emulators")}</DialogControlsSectionHeader>
        {error ? <Field label={t("common.error", { error })} /> : null}
        {overview && !emulators.length ? <Field label={t("data.none")} /> : null}
        {emulators.map((emulator) => {
          const size = sizes[emulator.id];
          const choosing = on && !unavailable && emulator.installed;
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
                  {[
                    ...emulator.saves,
                    !size ? t("home.counting") : size.saves === 0 ? t("data.noSaves")
                      : t(size.saves === 1 ? "data.sizesOne" : "data.sizes", { count: size.saves, saves: formatSize(size.savesBytes) }),
                  ].join("\n")}
                </span>
              )}
            >
              <div>
                <Buttons>
                  {choosing ? (
                    <Dropdown
                      rgOptions={LOCATIONS.map((option) => ({ data: option.data, label: t(option.label) }))}
                      selectedOption={emulator.location}
                      menuLabel={t("data.location", { name: emulator.name })}
                      disabled={busy}
                      onChange={(option) => {
                        if (option.data !== emulator.location) void setLocation(emulator, option.data as "home" | "own");
                      }}
                    />
                  ) : null}
                  {/* Data still to move, or paths not written yet (an open emulator, a folder in the way). */}
                  {choosing && emulator.location === "home" && emulator.mode !== "home" ? (
                    <DialogButton disabled={busy} onClick={() => void setLocation(emulator, "home")}>{t("data.moveIn")}</DialogButton>
                  ) : null}
                  <DialogButton disabled={busy || size?.saves === 0} onClick={() => void backUpSaves([emulator.id])}>{t("backups.backUp")}</DialogButton>
                </Buttons>
                {job?.emulator === emulator.id ? <ProgressLine percent={job.percent} /> : null}
                {saveJob.running === `backup-${emulator.id}` ? <ProgressLine percent={saveJob.percent} /> : null}
              </div>
            </Field>
          );
        })}
      </DialogControlsSection>
    </Focusable>
  );
}
