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

type NavRef = { current: { TakeFocus?: () => void; Node?: () => { ForceMeasureFocusRing?: () => void } } | null };

type Health = "ok" | "wait" | "bad" | "off";

const FOLDERS: Array<{ id: backend.HomeFolder; label: Key }> = [
  { id: "bios", label: "data.folderBios" },
  { id: "data", label: "app.data" },
  { id: "roms", label: "data.folderRoms" },
];

// Module scope: counting a big ROM folder on a card is slow, so the last sizes show while it runs
// again, and reopening the page joins the count already running.
let counted: { path: string; sizes: backend.FolderSizes } | null = null;
let counting: { path: string; sizes: Promise<backend.FolderSizes> } | null = null;

const countFolders = (path: string, changed: boolean) => {
  if (counting?.path === path && !changed) return counting.sizes;
  const before = counting?.sizes.catch(() => undefined) ?? Promise.resolve(undefined);
  const mine = {
    path,
    sizes: before.then(() => backend.getFolderSizes()).then((sizes) => {
      counted = { path, sizes };
      return sizes;
    }).finally(() => {
      if (counting === mine) counting = null;
    }),
  };
  counting = mine;
  return mine.sizes;
};

const RECOUNT_MS = 30000;

// undefined while counting, null when it failed. Counted again after a change ends, after a
// failure, and when the free space shows that files came or went.
function useFolderSizes(path: string | null, busy: boolean, free: number | undefined) {
  const [found, setFound] = useState<{ path: string; sizes: backend.FolderSizes | null } | null>(counted);
  const wasBusy = useRef(false);
  const latestFree = useRef(free);
  latestFree.current = free;
  useEffect(() => {
    if (busy) {
      wasBusy.current = true;
      return;
    }
    if (!path) return;
    let current = true;
    let timer: number | undefined;
    const count = async (changed: boolean) => {
      const before = latestFree.current;
      const sizes = await countFolders(path, changed).catch(() => null);
      if (!current) return;
      setFound({ path, sizes });
      const check = () => {
        if (!sizes || latestFree.current !== before) void count(true);
        else timer = window.setTimeout(check, RECOUNT_MS);
      };
      timer = window.setTimeout(check, RECOUNT_MS);
    };
    void count(wasBusy.current);
    wasBusy.current = false;
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [path, busy]);
  return found && found.path === path ? found.sizes : undefined;
}

function StorageTile({ space, sizes }: { space: { free: number; total: number }; sizes?: backend.FolderSizes | null }) {
  const usedBytes = Math.max(0, space.total - space.free);
  const used = space.total ? Math.min(1, usedBytes / space.total) : 0;
  const here = sizes ? FOLDERS.filter(({ id }) => sizes[id].sameDrive) : [];
  const other = Math.max(0, usedBytes - here.reduce((sum, { id }) => sum + (sizes?.[id].bytes ?? 0), 0));
  const segments = [...here.map(({ id }) => ({ id: id as string, bytes: sizes?.[id].bytes ?? 0 })), { id: "other", bytes: other }];
  const rows = [
    ...FOLDERS.map(({ id, label }) => {
      const size = sizes?.[id];
      return {
        id: size && !size.sameDrive ? "" : id as string,
        label,
        text: !size ? "..." : size.sameDrive ? formatSize(size.bytes) : t("data.otherDrive", { size: formatSize(size.bytes) }),
      };
    }),
    { id: "other", label: "data.folderOther" as Key, text: sizes ? formatSize(other) : "..." },
  ];
  return (
    <Focusable className={`${panelClass} armada-emulation-dash-tile`} onActivate={() => {}}>
      <div className="armada-emulation-dash-columns">
        <div>
          <div className="armada-emulation-dash-label">{t("data.storage")}</div>
          <div className={`armada-emulation-dash-free ${used > 0.9 ? "armada-emulation-dash-full" : ""}`}>{t("data.free", { free: formatSize(space.free) })}</div>
          <div className="armada-emulation-dash-bar">
            <div className="armada-emulation-dash-used" style={{ width: `${used * 100}%` }}>
              {segments.filter(({ bytes }) => bytes > 0).map(({ id, bytes }) => (
                <div key={id} className={`armada-emulation-dash-${id}`} style={{ flex: `${bytes} 1 0` }} />
              ))}
            </div>
          </div>
          <div className="armada-emulation-dash-line">
            {t("data.usedOf", { used: formatSize(usedBytes), total: formatSize(space.total) })}
          </div>
          {sizes === null ? <div className="armada-emulation-dash-line">{t("data.foldersFailed")}</div> : null}
        </div>
        {sizes === null ? null : (
          <div className="armada-emulation-dash-legend">
            {rows.map(({ id, label, text }) => (
              <div key={label}>
                {id ? <span className={`armada-emulation-dash-swatch armada-emulation-dash-${id}`} /> : null}
                {t(label)}
                <span className="armada-emulation-dash-size">{text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Focusable>
  );
}

// The Emulation home at a glance: where it is, and what fills its drive.
function Dashboard({ health, status, lines, space, sizes }: {
  health: Health;
  status: string;
  lines: string[];
  space?: { free: number; total: number } | null;
  sizes?: backend.FolderSizes | null;
}) {
  const element = useRef<HTMLDivElement>(null);
  const nav: NavRef = useRef(null);
  const tiles = space ? 2 : 1;
  // Steam measures the focus ring only when focus moves.
  useEffect(() => {
    const dash = element.current;
    if (!dash) return;
    const Observer = dash.ownerDocument.defaultView?.ResizeObserver || ResizeObserver;
    const observer = new Observer(() => nav.current?.Node?.().ForceMeasureFocusRing?.());
    [dash, ...Array.from(dash.children)].forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [tiles]);
  return (
    // Focusable tiles, so the d-pad stops here and scrolls them into view on the way up.
    <Focusable className="armada-emulation-dash" flow-children="row" ref={element} {...{ navRef: nav }}>
      <Focusable className={`${panelClass} armada-emulation-dash-tile`} onActivate={() => {}}>
        <div className="armada-emulation-dash-label">{t("data.status")}</div>
        <div className="armada-emulation-dash-status">
          <span className={`armada-emulation-dash-dot armada-emulation-dash-${health}`} />
          {status}
        </div>
        {lines.map((line) => <div key={line} className="armada-emulation-dash-line">{line}</div>)}
      </Focusable>
      {space ? <StorageTile space={space} sizes={sizes} /> : null}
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
      onMiddleButton={target.existing ? () => go("link") : undefined}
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
      onMiddleButton={reachable ? () => go(false) : undefined}
      onCancel={() => closeModal?.()}
    />
  );
}

export function DataPage() {
  const { home: shared, space: sharedSpace, job, notice } = useHome();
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
  const space = sharedSpace ?? overview?.space;
  const folderSizes = useFolderSizes(on && !unavailable ? home?.physicalPath ?? null : null, busy, space?.free);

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
      <DialogButton disabled={busy || !!home?.cardChecking} onClick={() => showModal(<StopModal emulators={emulators.filter((emulator) => emulator.mode === "home").map((emulator) => emulator.name)} />)}>{t("data.stopButton")}</DialogButton>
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
      {home.cardChecking
        ? <Dashboard health="wait" status={t("data.statusChecking")} lines={[]} />
        : <Dashboard health="bad" status={t("data.statusUnavailable")} lines={[t("data.unavailable", { path: home.physicalPath ?? "" })]} />}
      {stopRow}
    </>
  ) : (
    <>
      <Dashboard
        health="ok"
        status={t(home.location === "external" ? "home.external" : "home.internal")}
        lines={[home.currentPath ?? "~/Emulation", ...(home.isSymlink && home.physicalPath ? [t("data.linksTo", { path: home.activeTarget ?? home.physicalPath })] : [])]}
        space={space}
        sizes={folderSizes}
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
