import { toaster } from "@decky/api";
import { PanelSection } from "@decky/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { getConfig, getInitialConfig, getStartupConfig, saveTweaks } from "./backend";
import { TabNavigation } from "./components/TabNavigation";
import { useDebouncedSave } from "./hooks/useDebouncedSave";
import { useTabData } from "./hooks/useTabData";
import { useLocale } from "./hooks/useLocale";
import { t } from "./i18n";
import { tabIcons } from "./icons";
import { runningGame, sameGame, viewedGame } from "./lib/games";
import { onGameSettingsRequest } from "./lib/gameSettingsShortcut";
import { setPluginLaunchWrappers } from "./lib/steamCompat";
import { ArmadaStyles } from "./components/ArmadaStyles";
import { LoadingState } from "./components/LoadingState";
import { ConfigSection } from "./components/ConfigSection";
import { ButtonRow, SupportingText } from "./components/widgets";
import { Compatibility } from "./tabs/Compatibility";
import { Profiles } from "./tabs/Profiles";
import { Controller } from "./tabs/Controller";
import { System } from "./tabs/System";
import { RGB } from "./tabs/RGB";
import { Settings, SshSetting } from "./tabs/Settings";
import { SleepLogs } from "./components/SleepLogs";
import { About } from "./tabs/About";
import { onComponentsChanged } from "./lib/removedComponents";
import { hasAboutConfig, hasControllerConfig, hasProfilesConfig, hasSshConfig, initialConfigFields, mergeConfigSection } from "./lib/configSections";
import { configFieldRevision } from "./lib/configMutation";
import type { Config } from "./types";

export function Content() {
  useLocale();
  const [tab, setTab] = useState("Compatibility");
  const [gameBack, setGameBack] = useState<(() => void) | null>(null);
  const updateGameBack = useCallback((handler: (() => void) | null) => setGameBack(() => handler), []);
  const latestGameBack = useRef(gameBack);
  latestGameBack.current = gameBack;
  useEffect(() => onGameSettingsRequest((game) => {
    setTab("Compatibility");
    latestGameBack.current?.();
    setConfig((current) => current ? { ...current, selectedGame: null, viewedGame: game } : current);
  }), []);
  const [config, setConfig] = useState<Config | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const savedTweaksSnapshot = useRef("");
  const latestConfig = useRef(config);
  latestConfig.current = config;
  const mounted = useRef(true);
  const loadRequest = useRef(0);
  const load = useCallback(async (read: () => Promise<Config> = getConfig) => {
    if (!mounted.current) return;
    const request = ++loadRequest.current;
    setLoadError(null);
    const baseline = latestConfig.current;
    const revisions = new Map<keyof Config, number>(initialConfigFields.map((field) => [field, configFieldRevision(setConfig, field)]));
    try {
      const next = { ...await read(), game: runningGame(), viewedGame: viewedGame() };
      if (!mounted.current || request !== loadRequest.current) return;
      savedTweaksSnapshot.current = JSON.stringify(next.tweaks);
      const reconcile = (current: Config | null): Config => current && baseline ? {
        ...mergeConfigSection(current, baseline, next, initialConfigFields,
          (field) => configFieldRevision(setConfig, field) === revisions.get(field)),
        game: next.game,
        viewedGame: next.viewedGame,
      } : { ...next, selectedGame: current?.selectedGame, installedGames: current?.installedGames || next.installedGames };
      const recovered = reconcile(latestConfig.current);
      setConfig(reconcile);
      return { config: recovered, saved: next };
    } catch (error) {
      if (mounted.current && request === loadRequest.current) setLoadError(String(error));
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void load(getStartupConfig);
    return () => {
      mounted.current = false;
      loadRequest.current++;
    };
  }, [load]);
  // A driver or tool Armada Store added or removed changes the lists this panel offers.
  useEffect(() => onComponentsChanged(() => { void load(); }), [load]);
  useEffect(() => {
    if (config?.launchPlugins) setPluginLaunchWrappers(config.launchPlugins);
  }, [config?.launchPlugins]);
  useEffect(() => {
    if (!config) return;
    const refreshRuntime = () => {
      const game = runningGame();
      const viewed = viewedGame();
      setConfig((current) => current && (!sameGame(current.game, game)
        || !sameGame(current.viewedGame, viewed) || current.viewedGame?.installed !== viewed?.installed)
        ? { ...current, game, viewedGame: viewed }
        : current);
    };
    const timer = window.setInterval(refreshRuntime, 2000);
    refreshRuntime();
    return () => window.clearInterval(timer);
  }, [!!config]);
  const host = useRef<HTMLDivElement>(null);
  const data = useTabData(config, setConfig, tab, host);
  const saveTweaksNow = useDebouncedSave({ config, snapshot: savedTweaksSnapshot, save: saveTweaks, setConfig, onError: (error) => {
    toaster.toast({ title: t("navigation.games"), body: t("gameSettings.updateError", { error: String(error) }) });
    return load();
  } });
  const startup = loadError !== null ? <PanelSection>
    <div role="alert">
      <SupportingText className="armada-note-error">{t("common.loadError")}: {loadError}</SupportingText>
    </div>
    <ButtonRow layout="below" onClick={() => { void load(getInitialConfig); }}>{t("common.retry")}</ButtonRow>
  </PanelSection> : <LoadingState label={t("common.loadingSettings")} />;
  const panels: Record<string, ReactNode> = config ? {
    Compatibility: <Compatibility onBackChange={updateGameBack} config={{ ...config, installedGames: data.library.value ?? config.installedGames }} library={data.library} setConfig={setConfig} saveTweaksNow={saveTweaksNow} state={data.game} />,
    RGB: <RGB state={data.rgb} />,
    Controller: <ConfigSection config={config} state={data.controller} loaded={hasControllerConfig}>
      {(current) => <Controller config={current} setConfig={setConfig} />}
    </ConfigSection>,
    Profiles: <ConfigSection config={config} state={data.profiles} loaded={hasProfilesConfig}>
      {(current) => <Profiles config={current} setConfig={setConfig} state={data.fans} />}
    </ConfigSection>,
    Settings: <>
      <Settings config={config} setConfig={setConfig} state={data.experimental} update={data.update.value} ssh={
        <ConfigSection config={config} state={data.about} loaded={hasSshConfig} compact>
          {ssh => <SshSetting config={ssh} setConfig={setConfig} />}
        </ConfigSection>
      } />
      <System config={config} setConfig={setConfig} deviceState={data.device} />
      <SleepLogs state={data.logs} saving={data.savingLogs} setSaving={data.setSavingLogs} />
    </>,
    About: <ConfigSection config={config} state={data.about} loaded={hasAboutConfig}>
      {(current) => <About config={current} />}
    </ConfigSection>,
  } : {};
  return <>
    <ArmadaStyles />
    <TabNavigation
      rootRef={host}
      activeTab={tab}
      onShowTab={setTab}
      onBack={tab === "Compatibility" ? gameBack : null}
      tabs={[
        { id: "Compatibility", title: t("gameLibrary.gameTab"), icon: tabIcons.Compatibility },
        { id: "Profiles", title: t("navigation.profiles"), icon: tabIcons.Power },
        { id: "Controller", title: t("navigation.controller"), icon: tabIcons.Controller },
        ...(config?.rgbSupported ? [{ id: "RGB", title: t("navigation.rgb"), icon: tabIcons.RGB }] : []),
        { id: "Settings", title: t("navigation.settings"), icon: tabIcons.DeviceSettings },
        { id: "About", title: t("navigation.about"), icon: tabIcons.About },
      ].map((item) => ({ ...item, content: config ? panels[item.id] : startup }))}
    />
  </>;
}
