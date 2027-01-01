import { DialogBody, DialogBodyText, DialogButton, DialogButtonPrimary, DialogButtonSecondary, DialogControlsSection, DialogFooter, DialogHeader, gamepadDialogClasses, DialogControlsSectionHeader, Field, Focusable, GamepadButton, NavEntryPositionPreferences, SidebarNavigation, SteamSpinner, TextField, ToggleField, type SidebarNavigationPage } from "@decky/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { installApps } from "../armada-apps/backend";
import { AppIcon, jobLabel } from "../armada-apps/components/AppRow";
import { useLocale } from "../armada-apps/hooks/useLocale";
import { stateIcons } from "../armada-apps/icons";
import { errorText } from "../armada-apps/lib/errors";
import { installableApps } from "../armada-apps/lib/installs";
import { isActive } from "../armada-apps/lib/updates";
import { categoryTitle } from "../armada-apps/sections";
import { styles as appStyles } from "../armada-apps/styles";
import type { CatalogApp } from "../armada-apps/types";
import { useAppManager } from "../armada-apps/useAppManager";
import * as backend from "../backend";
import { formatSize, ProgressLine } from "../dialogs";
import { panelClass, theme, tint } from "../theme";
import { emulatorDefinitions } from "../emulators/catalog";
import { leaveFullPage } from "../emulators/routes";
import { PagedSettings } from "../emulators/SettingsPage";
import { systemName } from "../emulators/types";
import { currentNotice, setUp, targetLabel, useHome, type Target } from "../home";
import { localeStyle, t } from "../i18n";
import { tabIcons } from "../icons";
import { loadPrefs, savePrefs, SWITCHES, usePrefs } from "../prefs";
import { addShortcutToCollection, taskDone, taskLabel } from "../tabs/Apps";

type SwitchPref = (typeof SWITCHES)[number]["pref"];

interface Draft {
  autoApply: boolean;
  switches: Record<SwitchPref, boolean>;
  addToCollection: boolean;
  collectionName: string;
  installs: string[];
  // Where to create the Emulation folder on Apply, "" for none.
  homeTarget: string;
  // The emulators whose data moves in; null for all of them.
  homeMoves: string[] | null;
  // Of those copied to another drive, the ones whose originals stay.
  homeKeep: string[];
}

type Phase =
  | { kind: "editing" }
  | { kind: "applying"; step: string }
  | { kind: "done"; queued: string[] }
  | { kind: "failed"; message: string };

const PAGES = ["welcome", "home", "settings", "emulators", "finish"] as const;
type PageId = (typeof PAGES)[number];

const COLUMNS = 4;

const styles = `
  .armada-setup-page {
    height: 100%;
  }
  .armada-setup-heading {
    display: flex;
    align-items: center;
    gap: 16px;
    min-height: 40px;
    margin-bottom: 12px;
  }
  .armada-setup-heading-title {
    flex: 1;
    min-width: 0;
    font-size: 22px;
    font-weight: 700;
    line-height: 1.2;
  }
  .armada-setup-heading > button {
    flex: none;
    width: auto;
    min-width: 140px;
    position: relative;
    top: 2px;
    margin: 0 !important;
  }
  .armada-setup-job-state {
    display: block;
    text-align: right;
    white-space: nowrap;
  }
  .armada-setup-leave {
    position: relative;
    height: 100%;
  }
  .armada-setup-steps {
    margin: 0 0 16px;
    padding-left: 22px;
    font-size: 14px;
    line-height: 22px;
    opacity: 0.8;
  }
  .armada-setup-steps b {
    font-weight: 600;
  }
  .armada-setup-warning {
    margin: 0 0 12px;
    padding: 10px 14px;
    border-radius: 6px;
    background: ${tint(theme.warning, 12)};
    border: 1px solid ${tint(theme.warning, 40)};
    font-size: 14px;
    line-height: 20px;
  }
  .armada-setup-intro {
    margin: 0 0 12px;
    font-size: 14px;
    line-height: 20px;
    opacity: 0.8;
    white-space: pre-wrap;
  }
  .armada-setup-intro.armada-setup-after {
    margin-top: 16px;
  }
  .armada-setup-nav {
    display: flex;
    justify-content: flex-end;
    gap: 12px;
    padding: 16px 0 8px;
  }
  .armada-setup-nav > button {
    width: auto;
    min-width: 160px;
  }
  .armada-setup-summary {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 8px 24px;
    margin: 0 0 16px;
    font-size: 14px;
  }
  .armada-setup-summary > :nth-child(odd) {
    opacity: 0.7;
  }
  .armada-setup-error {
    color: ${theme.errorText};
  }
  .armada-setup-grid {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 4px 0 12px;
  }
  .armada-setup-grid-row {
    display: grid;
    grid-template-columns: repeat(${COLUMNS}, minmax(0, 1fr));
    gap: 10px;
  }
  /* Steam's row classes draw the surface and focus; only the layout is changed. Three classes
     outrank Steam's margin between consecutive rows. */
  .armada-setup-grid .armada-setup-grid-row > .armada-setup-tile {
    position: relative;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    min-height: 112px;
    margin: 0;
    padding: 14px 6px 10px;
    border: 2px solid transparent;
    text-align: center;
  }
  .armada-setup-tile img,
  .armada-setup-tile .armada-store-icon-fallback {
    width: 44px;
    height: 44px;
    border-radius: 10px;
    flex: none;
  }
  .armada-setup-tile-name {
    font-size: 14px;
    font-weight: 600;
    line-height: 18px;
    overflow-wrap: anywhere;
  }
  .armada-setup-tile-system {
    font-size: 12px;
    line-height: 15px;
    opacity: 0.8;
    overflow-wrap: anywhere;
  }
  .armada-setup-tile-state {
    font-size: 12px;
    line-height: 15px;
    opacity: 0.65;
  }
  .armada-setup-tile-check {
    position: absolute;
    top: 6px;
    right: 6px;
    display: none;
    color: ${theme.accent};
  }
  .armada-setup-grid-row > .armada-setup-tile.armada-setup-picked {
    border-color: ${theme.accent};
    background-image: linear-gradient(${tint(theme.accent, 22)}, ${tint(theme.accent, 22)});
  }
  .armada-setup-tile.armada-setup-picked .armada-setup-tile-check {
    display: block;
  }
  .armada-setup-radio {
    box-sizing: border-box;
    width: 22px;
    height: 22px;
    border: 2px solid ${theme.muted};
    border-radius: 50%;
  }
  .armada-setup-radio-picked {
    border: 6px solid ${theme.accent};
    background: #fff;
  }
  .armada-setup-tile.armada-setup-unavailable {
    opacity: 0.45;
  }
  .armada-setup-tile.armada-setup-unavailable.gpfocus {
    opacity: 0.8;
  }
`;

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <Focusable className="armada-setup-heading" flow-children="horizontal">
      <div className="armada-setup-heading-title">{title}</div>
      {children}
    </Focusable>
  );
}

// The page's own action, at its end: steps are changed from the sidebar or with L1 and R1.
function Action({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <Focusable className="armada-setup-nav" flow-children="horizontal">
      <DialogButton disabled={disabled} onClick={onClick}>{label}</DialogButton>
    </Focusable>
  );
}

// An app as a tile: picked ones are highlighted. One that is installed, being
// installed, or replaced from its own menu cannot be picked, but still takes
// focus so the d-pad can cross the whole grid.
function AppTile({ app, system, picked, state, onToggle }: { app: CatalogApp; system?: string; picked: boolean; state: string; onToggle?: () => void }) {
  const body = (
    <>
      <AppIcon app={app} />
      <div className="armada-setup-tile-name">{app.name}</div>
      {system ? <div className="armada-setup-tile-system">{system}</div> : null}
      {state ? <div className="armada-setup-tile-state">{state}</div> : null}
      <div className="armada-setup-tile-check">{stateIcons.installed}</div>
    </>
  );
  return (
    <Focusable
      className={`${panelClass} armada-setup-tile${picked ? " armada-setup-picked" : ""}${onToggle ? "" : " armada-setup-unavailable"}`}
      onActivate={onToggle ?? (() => {})}
    >
      {body}
    </Focusable>
  );
}

// One of several, of which one is always picked: picking the picked one does nothing.
function ChoiceRow({ label, description, picked, onPick }: { label: string; description: string; picked: boolean; onPick: () => void }) {
  return (
    <Field label={label} description={description} focusable highlightOnFocus onActivate={() => !picked && onPick()}>
      <div role="radio" aria-checked={picked} aria-label={label} className={`armada-setup-radio${picked ? " armada-setup-radio-picked" : ""}`} />
    </Field>
  );
}

export function GuidedSetupPage() {
  const locale = useLocale();
  const prefs = usePrefs();
  const manager = useAppManager("Armada Emulation", { onShortcutAdded: addShortcutToCollection, taskLabel, taskDone });
  const [home, setHome] = useState<backend.EmulationHomeState | null>(null);
  // Each emulator's system, from its def; frontends and tools have none.
  const [systems, setSystems] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    emulatorDefinitions().then((defs) => setSystems(new Map(defs.flatMap((entry) =>
      [entry.id, ...(entry.appIds ?? [])].map((id) => [id, systemName(entry)] as [string, string]))))).catch(() => {});
  }, []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "editing" });
  // The dialog keeps its own selection; Next and Back remount it on the page they go to.
  const shown = useRef<PageId>("welcome");
  const [mount, setMount] = useState<{ key: number; start: PageId }>({ key: 0, start: "welcome" });
  // Asked in the page rather than in a modal: closing a modal over this route
  // shows the Steam home screen for a moment.
  const [leaving, setLeaving] = useState(false);
  const stayNav = useRef<{ TakeFocus?: () => void } | null>(null);
  useEffect(() => {
    if (leaving) window.requestAnimationFrame(() => stayNav.current?.TakeFocus?.());
  }, [leaving]);

  // Read again for the summary, and after Apply, which sets it up.
  const refreshHome = () => backend.getEmulationHomeState().then(setHome).catch(() => {});

  // Starts from the current settings.
  useEffect(() => {
    if (draft || !prefs) return;
    setDraft({
      autoApply: prefs.autoApplyConfigs,
      switches: Object.fromEntries(SWITCHES.map((entry) => [entry.pref, prefs[entry.pref]])) as Record<SwitchPref, boolean>,
      addToCollection: prefs.addToCollection,
      collectionName: prefs.collectionName,
      installs: [],
      homeTarget: "",
      homeMoves: null,
      homeKeep: [],
    });
  }, [prefs, draft]);

  // What would move in, for each location chosen.
  const { home: sharedHome, job: homeJob, notice: homeNotice } = useHome();
  useEffect(() => {
    void refreshHome();
  }, [sharedHome]);
  const [plans, setPlans] = useState<Record<string, backend.MigrationPlanItem[] | string>>({});
  const planFor = draft?.homeTarget ?? "";
  useEffect(() => {
    if (!planFor || plans[planFor] !== undefined) return;
    backend.getMigrationPlan(planFor)
      .then((found) => setPlans((current) => ({ ...current, [planFor]: found })))
      .catch((error) => setPlans((current) => ({ ...current, [planFor]: errorText(error) })));
  }, [planFor]);

  const { catalog, status, jobs } = manager;
  if (!draft || !prefs || !catalog) {
    return (
      <div className="armada-setup-page" lang={locale} style={localeStyle(locale)}>
        <SteamSpinner />
      </div>
    );
  }

  const change = (changes: Partial<Draft>) => setDraft({ ...draft, ...changes });
  const busy = phase.kind === "applying";
  const opened = (page: PageId) => {
    shown.current = page;
    if (page === "finish") void refreshHome();
  };
  const go = (page: PageId) => {
    opened(page);
    setMount((current) => ({ key: current.key + 1, start: page }));
  };
  const installable = installableApps(catalog.apps, status, jobs);
  const chosen = draft.installs.filter((id) => installable.some((app) => app.id === id));
  const installedState = (id: string) => {
    const info = status?.installed?.[id];
    return t(info?.coresMissing ? "setup.coresMissing" : info?.downloadIncomplete ? "setup.downloadIncomplete" : "setup.installed");
  };
  const appName = (id: string) => catalog.apps.find((app) => app.id === id)?.name ?? id;
  const byName = (ids: string[]) => [...ids].sort((a, b) => appName(a).localeCompare(appName(b), locale));
  // The first setup, or one that turns on automatic setup, also optimizes the emulators
  // installed; later ones only write a switch turned on, so changes made since are kept.
  const optimizeInstalled = draft.autoApply && (!prefs.onboarded || !prefs.autoApplyConfigs);
  const replacing = draft.autoApply && SWITCHES.some((entry) => draft.switches[entry.pref] && (optimizeInstalled || !prefs[entry.pref]))
    && [...systems.keys()].some((id) => status?.installed?.[id]?.installed);

  const targets = home?.targets ?? [];
  const pickedTarget = targets.find((target) => target.path === draft.homeTarget);
  const plan = pickedTarget ? plans[pickedTarget.path] : undefined;
  const counting = pickedTarget !== undefined && home?.state === "setup" && plan === undefined;
  const moving = Array.isArray(plan) ? plan.filter((item) => draft.homeMoves === null || draft.homeMoves.includes(item.id)) : [];

  const leave = () => {
    if (phase.kind === "done") leaveFullPage();
    else setLeaving(true);
  };
  const stay = () => {
    setLeaving(false);
    setMount((current) => ({ key: current.key + 1, start: shown.current }));
  };
  const step = (by: number) => {
    const next = PAGES[PAGES.indexOf(shown.current) + by];
    if (next && !leaving) go(next);
  };

  const apply = async () => {
    try {
      if (pickedTarget && home?.state === "setup") {
        setPhase({ kind: "applying", step: t("setup.stepHome") });
        if (!(await setUp(pickedTarget, moving.map((item) => item.id), draft.homeKeep.filter((id) => moving.some((item) => item.id === id))))) {
          setPhase({ kind: "failed", message: [t("setup.homeFailed"), currentNotice()].filter(Boolean).join("\n") });
          return;
        }
        change({ homeTarget: "" });
        await refreshHome();
      }
      setPhase({ kind: "applying", step: t("setup.stepSettings") });
      const current = await loadPrefs();
      if (draft.autoApply !== current.autoApplyConfigs) await savePrefs({ autoApplyConfigs: draft.autoApply });
      const name = draft.collectionName.trim();
      await savePrefs({
        ...draft.switches,
        addToCollection: draft.addToCollection,
        ...(name ? { collectionName: name } : {}),
        onboarded: true,
      }, optimizeInstalled);
      let queued: string[] = [];
      if (chosen.length) {
        setPhase({ kind: "applying", step: t("setup.stepInstall") });
        queued = byName(await installApps(byName(chosen)));
        manager.refreshStatus();
      }
      setPhase({ kind: "done", queued });
    } catch (error) {
      setPhase({ kind: "failed", message: t("setup.failed", { error: errorText(error) }) });
    }
  };

  const steps: Array<[string, string]> = [
    [t("home.heading"), t("setup.welcomeHome")],
    [t("settings.preferences"), t("setup.welcomeSettings")],
    [t("setup.emulatorsTab"), t("setup.welcomeInstall")],
    [t("setup.finishTab"), t("setup.welcomeFinish")],
  ];
  const welcomePage: ReactNode = (
    <>
      <Heading title={t("setup.welcomeTitle")} />
      <div className="armada-setup-intro">{t("setup.welcomeIntro")}</div>
      <ul className="armada-setup-steps">
        {steps.map(([name, text]) => <li key={name}><b>{name}</b>: {text}</li>)}
      </ul>
      <div className="armada-setup-intro">{t("setup.welcomeNav")}</div>
      <div className="armada-setup-warning">{t("setup.welcomeClose")}</div>
    </>
  );

  const choiceLine = (target: Target) => t(target.existing ? "setup.homeExistingLine" : "setup.homeCreateLine", { path: target.path });
  const planIds = Array.isArray(plan) ? plan.map((item) => item.id) : [];
  const toggleMove = (id: string, on: boolean) => {
    const current = (draft.homeMoves ?? planIds).filter((entry) => entry !== id);
    change({ homeMoves: on ? [...current, id] : current });
  };
  const toggleKeep = (id: string, on: boolean) => {
    const current = draft.homeKeep.filter((entry) => entry !== id);
    change({ homeKeep: on ? [...current, id] : current });
  };
  const homePage: ReactNode = (
    <>
      <Heading title={t("home.heading")} />
      <div className="armada-setup-intro">{t("home.intro")}</div>
      {home === null ? <Field label={t("home.loading")} /> : home.state === "info" ? (
        <>
          <Field label={t("home.location")} description={home.physicalPath ?? home.currentPath ?? ""}>
            {home.location ? t(home.location === "external" ? "home.external" : "home.internal") : null}
          </Field>
          <div className="armada-setup-intro">{t("setup.homeChangeLater")}</div>
        </>
      ) : (
        <>
          {home.oldLayout ? <div className="armada-setup-intro">{t("home.oldLayout")}</div> : null}
          <ChoiceRow
            label={t("setup.homeDontUse")}
            description={t("setup.homeDontUseLine")}
            picked={!pickedTarget}
            onPick={() => change({ homeTarget: "" })}
          />
          {targets.map((target) => (
            <ChoiceRow
              key={target.path}
              label={targetLabel(target)}
              description={choiceLine(target)}
              picked={pickedTarget?.path === target.path}
              onPick={() => change({ homeTarget: target.path, homeMoves: null, homeKeep: [] })}
            />
          ))}
          {pickedTarget ? (
            <DialogControlsSection>
              <DialogControlsSectionHeader>{t("setup.homeMoves")}</DialogControlsSectionHeader>
              {plan === undefined ? <Field label={t("home.counting")} />
                : typeof plan === "string" ? <Field label={t("common.error", { error: plan })} />
                : plan.length ? plan.map((item) => {
                  const picked = moving.some((entry) => entry.id === item.id);
                  const asksKeep = item.copies && picked;
                  return (
                    <div key={item.id}>
                      <ToggleField
                        label={item.name}
                        description={item.copies ? `${formatSize(item.bytes)}, ${t("home.copies")}` : formatSize(item.bytes)}
                        checked={picked}
                        onChange={(on) => toggleMove(item.id, on)}
                        bottomSeparator={asksKeep ? "none" : "standard"}
                      />
                      {asksKeep ? (
                        <ToggleField label={t("home.keepOriginal")} checked={draft.homeKeep.includes(item.id)} onChange={(on) => toggleKeep(item.id, on)} indentLevel={1} />
                      ) : null}
                    </div>
                  );
                })
                : <Field label={t("home.nothingToMove")} />}
            </DialogControlsSection>
          ) : null}
          <div className="armada-setup-intro armada-setup-after">{t("setup.homeIntro")}</div>
        </>
      )}
    </>
  );

  const settingsPage: ReactNode = (
    <>
      <Heading title={t("settings.preferences")} />
      <div className="armada-setup-intro">{t("setup.settingsIntro")}</div>
      <ToggleField
        label={t("settings.useCollection")}
        description={t("settings.useCollectionDescription")}
        checked={draft.addToCollection}
        onChange={(on) => change({ addToCollection: on })}
      />
      {draft.addToCollection ? (
        <Field label={t("settings.collectionName")} childrenContainerWidth="fixed" indentLevel={1}>
          <TextField value={draft.collectionName} onChange={(event) => change({ collectionName: event.target.value })} />
        </Field>
      ) : null}
      <ToggleField
        label={t("settings.autoApply")}
        description={`${t("settings.autoApplyDescription")} ${t("setup.recommended")}.`}
        checked={draft.autoApply}
        onChange={(on) => change({ autoApply: on })}
      />
      {SWITCHES.map((entry) => (
        <ToggleField
          key={entry.name}
          label={t(entry.label)}
          description={t(entry.description)}
          checked={draft.switches[entry.pref]}
          disabled={!draft.autoApply}
          indentLevel={1}
          onChange={(on) => change({ switches: { ...draft.switches, [entry.pref]: on } })}
        />
      ))}
    </>
  );

  const all = chosen.length === installable.length;
  const recommended = installable.filter((app) => app.recommended).map((app) => app.id);
  const toggle = (id: string) => change({ installs: chosen.includes(id) ? chosen.filter((entry) => entry !== id) : [...chosen, id] });
  const emulatorsPage: ReactNode = (
    <>
      <Heading title={t("setup.emulatorsTab")}>
        {recommended.length ? (
          <DialogButton onClick={() => change({ installs: recommended })}>{t("setup.recommended")}</DialogButton>
        ) : null}
        {installable.length ? (
          <DialogButton onClick={() => change({ installs: all ? [] : installable.map((app) => app.id) })}>
            {t(all ? "setup.clear" : "setup.selectAll")}
          </DialogButton>
        ) : null}
      </Heading>
      {catalog.categories.map((category) => {
        // Only what the plugin installs: an emulator found on the system but not offered is left out.
        const apps = manager.categoryApps(category.id).filter((app) => app.canInstall !== false);
        if (!apps.length) return null;
        return (
          <DialogControlsSection key={category.id}>
            <DialogControlsSectionHeader>{categoryTitle(category, locale)}</DialogControlsSectionHeader>
            {/* Rows rather than a grid flow: Steam's grid flow sent the first
                d-pad press elsewhere. Each row keeps the column when entered. */}
            <Focusable className="armada-setup-grid" flow-children="column" navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}>
              {Array.from({ length: Math.ceil(apps.length / COLUMNS) }, (_, row) => (
                <Focusable key={row} className="armada-setup-grid-row" flow-children="row" navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}>
                  {apps.slice(row * COLUMNS, (row + 1) * COLUMNS).map((app) => {
                    const job = jobs.get(app.id);
                    const open = installable.some((entry) => entry.id === app.id);
                    const state = isActive(job) && job ? jobLabel(job)
                      : status?.installed?.[app.id]?.installed ? installedState(app.id)
                      : status?.installed?.[app.id]?.conflicts?.length ? t("setup.otherVersion")
                      : "";
                    return (
                      <AppTile
                        key={app.id}
                        app={app}
                        system={systems.get(app.id)}
                        picked={open && chosen.includes(app.id)}
                        state={state}
                        onToggle={open ? () => toggle(app.id) : undefined}
                      />
                    );
                  })}
                </Focusable>
              ))}
            </Focusable>
          </DialogControlsSection>
        );
      })}
    </>
  );

  const on = (value: boolean) => t(value ? "common.option.on" : "common.option.off");
  // Installed only once usable: a task after the install, such as RetroArch's
  // cores, takes the finished install's place at once.
  const finishState = (id: string) => {
    const job = jobs.get(id);
    if (job && isActive(job) && job.action !== "install" && job.action !== "replace") {
      const label = t("setup.downloadingExtras");
      return job.percent != null ? `${label} ${job.percent}%` : label;
    }
    if (job && job.phase !== "done") return jobLabel(job);
    return job || status?.installed?.[id]?.installed ? installedState(id) : "";
  };
  const homeUsed = !!home?.setUp || !!pickedTarget;
  const external = home?.setUp ? home.location === "external" : pickedTarget?.kind === "external";
  const homeSummary = homeUsed
    ? t("setup.homeWhere", { where: t(external ? "setup.external" : "setup.internal") })
    : t("setup.no");
  const optimizeSummary = SWITCHES.filter((entry) => draft.switches[entry.pref]).map((entry) => t(entry.short)).join(", ") || t("setup.none");
  const finishPage: ReactNode = phase.kind === "done" ? (
    <>
      <Heading title={t("setup.finishTab")} />
      <div className="armada-setup-intro">{t("setup.done")}</div>
      {homeNotice ? <div className="armada-setup-intro armada-setup-error">{homeNotice}</div> : null}
      {/* Focusable, so the d-pad can scroll the list. */}
      {phase.queued.map((id) => <Field key={id} label={appName(id)} childrenContainerWidth="max" focusable highlightOnFocus><span className="armada-setup-job-state">{finishState(id)}</span></Field>)}
      <Action label={t("common.close")} onClick={() => leaveFullPage()} />
    </>
  ) : (
    <>
      <Heading title={t("setup.finishTab")} />
      <div className="armada-setup-summary">
        <div>{t("home.heading")}</div>
        <div>{homeSummary}</div>
        {homeUsed ? (
          <>
            <div>{t("setup.homePath")}</div>
            <div>{home?.setUp ? home.activeTarget ?? home.physicalPath ?? home.currentPath : pickedTarget?.path}</div>
          </>
        ) : null}
        {pickedTarget && home?.state === "setup" ? (
          <>
            <div>{t("setup.moveIn")}</div>
            <div>{counting ? t("home.counting") : moving.length ? moving.map((item) => item.name).join(", ") : t("setup.none")}</div>
          </>
        ) : null}
        <div>{t("settings.autoApply")}</div>
        <div>{on(draft.autoApply)}</div>
        <div>{t("setup.optimize")}</div>
        <div>{draft.autoApply ? optimizeSummary : t("setup.none")}</div>
        <div>{t("setup.collection")}</div>
        <div>{draft.addToCollection ? draft.collectionName.trim() || prefs.collectionName : t("common.option.off")}</div>
        <div>{t("setup.install")}</div>
        <div>{chosen.length ? chosen.map(appName).join(", ") : t("setup.none")}</div>
      </div>
      <div className="armada-setup-intro">
        {replacing ? `${t("setup.applyHint")} ${t("setup.optimizeNow")}` : t("setup.applyHint")}
      </div>
      {phase.kind === "applying" ? (
        <div className="armada-setup-intro">
          {homeJob?.text ? `${phase.step} ${homeJob.text}` : phase.step}
          {homeJob ? <ProgressLine percent={homeJob.percent} /> : null}
        </div>
      ) : null}
      {phase.kind === "failed" ? <div className="armada-setup-intro armada-setup-error">{phase.message}</div> : null}
      <Action label={busy ? t("setup.applying") : t("setup.apply")} onClick={() => void apply()} disabled={busy || counting} />
    </>
  );

  const pages: SidebarNavigationPage[] = [
    { identifier: "welcome", hideTitle: true, title: t("setup.welcomeTab"), icon: tabIcons.Setup, content: welcomePage },
    { identifier: "home", hideTitle: true, title: t("home.heading"), icon: tabIcons.Files, content: homePage },
    { identifier: "settings", hideTitle: true, title: t("settings.preferences"), icon: tabIcons.Settings, content: settingsPage },
    { identifier: "emulators", hideTitle: true, title: t("setup.emulatorsTab"), icon: tabIcons.Apps, content: emulatorsPage },
    { identifier: "finish", hideTitle: true, title: t("setup.finishTab"), icon: stateIcons.installed, content: finishPage },
  ];
  return (
    // B leaves the page from its sidebar; the pages' own B returns there first.
    <Focusable
      className={`armada-setup-page ${manager.fontClass ?? ""}`}
      lang={locale}
      style={localeStyle(locale)}
      onCancelButton={(event: Event) => {
        event.stopPropagation();
        if (leaving) stay();
        else leave();
      }}
      onButtonDown={(event) => {
        const button = (event as CustomEvent<{ button?: number }>).detail?.button;
        if (button !== GamepadButton.BUMPER_LEFT && button !== GamepadButton.BUMPER_RIGHT) return;
        event.stopPropagation();
        step(button === GamepadButton.BUMPER_LEFT ? -1 : 1);
      }}
      actionDescriptionMap={leaving ? {} : { [GamepadButton.BUMPER_LEFT]: t("setup.previous"), [GamepadButton.BUMPER_RIGHT]: t("setup.next") }}
    >
      <style>{appStyles}</style>
      <style>{styles}</style>
      {leaving ? (
        // Steam's own confirm dialog classes, so CSS Loader themes style it as theirs.
        <div className="armada-setup-leave">
          <div className={`${gamepadDialogClasses.ModalPosition} ${gamepadDialogClasses.WithStandardPadding}`}>
            <div className={`${gamepadDialogClasses.GamepadDialogContent} DialogContent _DialogLayout GenericDialogBase GenericConfirmDialog`}>
              <div className={`${gamepadDialogClasses.GamepadDialogContent_InnerWidth} DialogContent_InnerWidth`}>
                <DialogHeader>{t("setup.leaveTitle")}</DialogHeader>
                <DialogBody>
                  <DialogBodyText>{t("setup.leaveDescription")}</DialogBodyText>
                </DialogBody>
                <DialogFooter>
                  <Focusable className="DialogTwoColLayout _DialogColLayout" flow-children="horizontal">
                    <DialogButtonPrimary onClick={() => leaveFullPage()}>{t("setup.leave")}</DialogButtonPrimary>
                    <DialogButtonSecondary {...{ navRef: stayNav }} onClick={stay}>{t("setup.stay")}</DialogButtonSecondary>
                  </Focusable>
                </DialogFooter>
              </div>
            </div>
          </div>
        </div>
      ) : PagedSettings ? (
        <PagedSettings
          key={mount.key}
          title={t("setup.title")}
          showTitle
          pages={pages}
          startingPage={mount.start}
          onPageRequested={(page) => opened(page as PageId)}
        />
      ) : (
        <SidebarNavigation
          title={t("setup.title")}
          showTitle
          pages={pages}
          page={shown.current}
          onPageRequested={(page: string) => go(page as PageId)}
        />
      )}
    </Focusable>
  );
}
