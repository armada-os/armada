import { DialogBody, DialogBodyText, DialogButton, DialogButtonPrimary, DialogButtonSecondary, DialogControlsSection, DialogFooter, DialogHeader, gamepadDialogClasses, DialogControlsSectionHeader, Dropdown, Field, Focusable, GamepadButton, NavEntryPositionPreferences, SidebarNavigation, SteamSpinner, TextField, ToggleField, type SidebarNavigationPage } from "@decky/ui";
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
import { emulatorDefinitions } from "../emulators/catalog";
import { leaveFullPage } from "../emulators/routes";
import { PagedSettings } from "../emulators/SettingsPage";
import { systemName } from "../emulators/types";
import { localeStyle, t } from "../i18n";
import { tabIcons } from "../icons";
import { loadPrefs, savePrefs, SWITCHES, usePrefs } from "../prefs";
import { addShortcutToCollection, taskLabel } from "../tabs/Apps";
import { setUp, targetLabel } from "../tabs/Files";
import { turnOffAutoApply, turnOnAutoApply } from "../tabs/Settings";

type SwitchPref = (typeof SWITCHES)[number]["pref"];

interface Draft {
  autoApply: boolean;
  switches: Record<SwitchPref, boolean>;
  addToCollection: boolean;
  collectionName: string;
  installs: string[];
  // Where to create the Emulation home on Apply, "" for none.
  homeTarget: string;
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
  .armada-setup-page .armada-files-action-path {
    font-size: 14px;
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
    background: rgba(255, 180, 60, 0.12);
    border: 1px solid rgba(255, 180, 60, 0.4);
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
    color: #ffc4c4;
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
  .armada-setup-tile {
    position: relative;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    min-height: 112px;
    padding: 14px 6px 10px;
    border: 2px solid transparent;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.06);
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
    color: #1a9fff;
  }
  .armada-setup-tile.armada-setup-picked {
    border-color: #1a9fff;
    background: rgba(26, 159, 255, 0.22);
  }
  .armada-setup-tile.armada-setup-picked .armada-setup-tile-check {
    display: block;
  }
  .armada-setup-tile.armada-setup-unavailable {
    opacity: 0.45;
  }
  .armada-setup-tile.armada-setup-focus,
  .armada-setup-tile.gpfocus {
    background: rgba(255, 255, 255, 0.2);
  }
  .armada-setup-tile.armada-setup-unavailable.armada-setup-focus,
  .armada-setup-tile.armada-setup-unavailable.gpfocus {
    opacity: 0.8;
  }
  .armada-setup-tile.armada-setup-picked.armada-setup-focus,
  .armada-setup-tile.armada-setup-picked.gpfocus {
    background: rgba(26, 159, 255, 0.4);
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
      className={`armada-setup-tile${picked ? " armada-setup-picked" : ""}${onToggle ? "" : " armada-setup-unavailable"}`}
      focusClassName="armada-setup-focus"
      onActivate={onToggle ?? (() => {})}
    >
      {body}
    </Focusable>
  );
}

export function GuidedSetupPage() {
  const locale = useLocale();
  const prefs = usePrefs();
  const manager = useAppManager("Armada Emulation", { onShortcutAdded: addShortcutToCollection, taskLabel });
  const [home, setHome] = useState<backend.EmulationHomeState | null>(null);
  // Each emulator's system, from its def; frontends and tools have none.
  const [systems, setSystems] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    emulatorDefinitions().then((defs) => setSystems(new Map(defs.map((entry) => [entry.id, systemName(entry)])))).catch(() => {});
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

  // The home is set up on its own page, as on the Data tab, so the summary reads it again.
  const refreshHome = () => backend.getEmulationHomeState().then(setHome).catch(() => {});
  useEffect(() => {
    void refreshHome();
  }, []);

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
    });
  }, [prefs, draft]);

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
  const appName = (id: string) => catalog.apps.find((app) => app.id === id)?.name ?? id;
  // Only a switch turned on writes now; turning on automatic setup waits for the next install.
  const turningOn = draft.autoApply && SWITCHES.some((entry) => draft.switches[entry.pref] && !prefs[entry.pref]);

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
      if (draft.homeTarget && home?.state === "setup") {
        setPhase({ kind: "applying", step: t("setup.stepHome") });
        if (!(await setUp(t("files.title"), draft.homeTarget))) {
          setPhase({ kind: "failed", message: t("setup.homeFailed") });
          return;
        }
        change({ homeTarget: "" });
        await refreshHome();
      }
      setPhase({ kind: "applying", step: t("setup.stepSettings") });
      const current = await loadPrefs();
      if (draft.autoApply !== current.autoApplyConfigs) await (draft.autoApply ? turnOnAutoApply() : turnOffAutoApply());
      const name = draft.collectionName.trim();
      await savePrefs({
        ...draft.switches,
        addToCollection: draft.addToCollection,
        ...(name ? { collectionName: name } : {}),
        onboarded: true,
      });
      let queued: string[] = [];
      if (chosen.length) {
        setPhase({ kind: "applying", step: t("setup.stepInstall") });
        queued = await installApps(chosen);
        manager.refreshStatus();
      }
      setPhase({ kind: "done", queued });
    } catch (error) {
      setPhase({ kind: "failed", message: t("setup.failed", { error: errorText(error) }) });
    }
  };

  const steps: Array<[string, string]> = [
    [t("setup.homeTab"), t("setup.welcomeHome")],
    [t("setup.settingsTab"), t("setup.welcomeSettings")],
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

  const targets = home?.targets ?? [];
  const pickedTarget = targets.find((target) => target.path === draft.homeTarget);
  const found = targets.filter((target) => target.existing).map(targetLabel);
  const homePage: ReactNode = (
    <>
      <Heading title={t("setup.homeTab")} />
      <div className="armada-setup-intro">{t("files.intro")}</div>
      {home === null ? <Field label={t("files.loading")} /> : home.state === "info" ? (
        <>
          <Field label={t("files.currentPath")} description={home.physicalPath ?? home.currentPath ?? ""}>
            {home.location ? t(home.location === "external" ? "files.external" : "files.internal") : null}
          </Field>
          <div className="armada-setup-intro">{t("setup.homeChangeLater")}</div>
        </>
      ) : (
        <>
          {home.oldLayout ? <div className="armada-setup-intro">{t("files.oldLayout")}</div> : null}
          {found.length ? <div className="armada-setup-intro">{t("files.found", { places: found.join(", ") })}</div> : null}
          <Field label={t("setup.homeTab")} childrenContainerWidth="fixed">
            <Dropdown
              rgOptions={[{ data: "", label: t("setup.homeDontUse") }, ...targets.map((target) => ({ data: target.path, label: targetLabel(target) }))]}
              selectedOption={pickedTarget ? pickedTarget.path : ""}
              menuLabel={t("setup.homeTab")}
              onChange={(option) => change({ homeTarget: option.data as string })}
            />
          </Field>
          <div className="armada-setup-intro">{t("setup.homeIntro")}</div>
        </>
      )}
    </>
  );

  const settingsPage: ReactNode = (
    <>
      <Heading title={t("setup.settingsTab")} />
      <div className="armada-setup-intro">{t("setup.settingsIntro")}</div>
      <ToggleField
        label={t("settings.useCollection")}
        description={t("settings.useCollectionDescription")}
        checked={draft.addToCollection}
        onChange={(on) => change({ addToCollection: on })}
      />
      {draft.addToCollection ? (
        <TextField
          label={t("settings.collectionName")}
          value={draft.collectionName}
          onChange={(event) => change({ collectionName: event.target.value })}
        />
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
          onChange={(on) => change({ switches: { ...draft.switches, [entry.pref]: on } })}
        />
      ))}
    </>
  );

  const all = chosen.length === installable.length;
  const toggle = (id: string) => change({ installs: chosen.includes(id) ? chosen.filter((entry) => entry !== id) : [...chosen, id] });
  const emulatorsPage: ReactNode = (
    <>
      <Heading title={t("setup.emulatorsTab")}>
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
                      : status?.installed?.[app.id]?.installed ? t("setup.installed")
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

  const on = (value: boolean) => t(value ? "setup.on" : "setup.off");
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
      {phase.queued.map((id) => {
        const job = jobs.get(id);
        const state = job ? jobLabel(job) : status?.installed?.[id]?.installed ? t("setup.installed") : "";
        return <Field key={id} label={appName(id)}>{state}</Field>;
      })}
      <Action label={t("common.close")} onClick={() => leaveFullPage()} />
    </>
  ) : (
    <>
      <Heading title={t("setup.finishTab")} />
      <div className="armada-setup-summary">
        <div>{t("files.title")}</div>
        <div>{homeSummary}</div>
        {homeUsed ? (
          <>
            <div>{t("setup.homePath")}</div>
            <div>{home?.setUp ? home.physicalPath ?? home.realPath ?? home.currentPath : pickedTarget?.path}</div>
          </>
        ) : null}
        <div>{t("settings.autoApply")}</div>
        <div>{on(draft.autoApply)}</div>
        <div>{t("setup.optimize")}</div>
        <div>{draft.autoApply ? optimizeSummary : t("setup.none")}</div>
        <div>{t("setup.collection")}</div>
        <div>{draft.addToCollection ? draft.collectionName.trim() || prefs.collectionName : t("setup.off")}</div>
        <div>{t("setup.install")}</div>
        <div>{chosen.length ? chosen.map(appName).join(", ") : t("setup.none")}</div>
      </div>
      <div className="armada-setup-intro">
        {turningOn ? `${t("setup.applyHint")} ${t("setup.optimizeNow")}` : t("setup.applyHint")}
      </div>
      {phase.kind === "applying" ? <div className="armada-setup-intro">{phase.step}</div> : null}
      {phase.kind === "failed" ? <div className="armada-setup-intro armada-setup-error">{phase.message}</div> : null}
      <Action label={busy ? t("setup.applying") : t("setup.apply")} onClick={() => void apply()} disabled={busy} />
    </>
  );

  const pages: SidebarNavigationPage[] = [
    { identifier: "welcome", hideTitle: true, title: t("setup.welcomeTab"), icon: tabIcons.Setup, content: welcomePage },
    { identifier: "home", hideTitle: true, title: t("setup.homeTab"), icon: tabIcons.Files, content: homePage },
    { identifier: "settings", hideTitle: true, title: t("setup.settingsTab"), icon: tabIcons.Settings, content: settingsPage },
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
