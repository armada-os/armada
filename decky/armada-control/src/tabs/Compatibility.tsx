import { showArmadaModal } from "../components/modalFocusView";
import { toaster } from "@decky/api";
import {
  DialogButton,
  DialogButtonPrimary,
  DialogControlsSection,
  DialogControlsSectionHeader,
  Field,
  Focusable,
  Marquee,
  PanelSection,
} from "@decky/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps, ComponentType, Dispatch, MutableRefObject, ReactNode, SetStateAction } from "react";
import { getCompatMappedAppids, reapplyPerf, restartGameMode, saveCompatApplied } from "../backend";
import { ButtonRow, LabelWithBadge, NoticeSection, SearchEdit, SearchInput, SectionDescription, SelectEdit, SliderEdit, Subsection, SupportingText, TextEdit, ToggleRow } from "../components/widgets";
import { ArmadaConfirmModal, ArmadaDialogBody, ArmadaDialogFooter, ArmadaDialogHeader, ArmadaModalRoot } from "../components/ArmadaModalRoot";
import { GameMaintenanceButton } from "../components/GameMaintenance";
import { useModalView } from "../components/useModalView";
import { LoadingState } from "../components/LoadingState";
import type { BackendState } from "../hooks/useBackendState";
import type { InitialGameSettings } from "../hooks/useGameSettingsState";
import { getCurrentLocale, t, translateLabel, type TranslationKey } from "../i18n";
import { acceptsPresetValue, findPreset, localized, resolveEnvValues } from "../lib/envPresets";
import { hdrModes, hdrSelection } from "../lib/hdr";
import { getGameResolution, getGlobalResolution, setGameResolution, setGlobalResolution } from "../lib/steamSettings";
import { clone } from "../lib/util";
import { installedGames } from "../lib/steamLibrary";
import { availableGames, isGameLocallyInstalled } from "../lib/games";
import { changeGameProfile, deleteGameProfiles, gameCompatSelection, gameProfileEnabled, restoreGameProfile, steamCompatSelection } from "../lib/gameSettings";
import { runGameSettingsMutation } from "../lib/gameSettingsQueue";
import { trackConfigSave } from "../lib/configSaveQueue";
import { findScrollParent, restoreScrollAnchor, scrollAnchorOffset } from "../lib/scrollRegion";
import { markConfigFieldChange } from "../lib/configMutation";
import { advancedChanges, advancedSettings, patchGameSettings } from "../lib/advancedSettings";
import {
  FOLLOW_STEAM_COMPAT,
  USE_DEFAULT_COMPAT,
  defaultWindowsCompatTool,
  getAppCompatTools,
  markCompatHandled,
  migrateWindowsCompatTool,
  persistHandledGames as persistCompatHandledGames,
  resetCompatToolToDefault,
  resolveCompatState,
  selectCompatTool,
  setAutoApplyCompat,
  setGameCompatProfiles,
  updateGameCompatProfile,
  setWindowsCompatTool,
  subscribeCompatState,
} from "../lib/steamCompat";
import type { CompatTool } from "../lib/steamCompat";
import type { Config, EnvPreset, GameRef, InstalledGame, TurnipDriver, Tweaks } from "../types";

// Settings the live re-apply uses; the scheduler decides whether the CPU mask applies.
const LIVE_PERF_KEYS = ["cores", "nice", "scheduler"];

// Gamescope's own red zone in microseconds.
const RED_ZONE_US = 1650;

function cpulistError(text: string, cpuCount: number): string {
  const seen = new Set<number>();
  for (const part of text.split(",")) {
    const item = part.trim();
    if (!item) continue;
    const match = /^(\d+)(?:-(\d+))?$/.exec(item);
    if (!match) return t("compatibility.invalidCoreEntry", { value: item });
    const low = Number(match[1]);
    const high = match[2] !== undefined ? Number(match[2]) : low;
    if (high < low) return t("compatibility.invalidCoreRange", { value: item });
    for (let cpu = low; cpu <= high; cpu++) {
      if (cpu >= cpuCount) return t("compatibility.cpuNotFound", { value: cpu });
      if (seen.has(cpu)) return t("compatibility.duplicateCpu", { value: cpu });
      seen.add(cpu);
    }
  }
  return seen.size ? "" : t("compatibility.enterCores");
}

const resolutionOptions = [
  { data: "Default", label: "Default" },
  { data: "Native", label: "Native" },
  { data: "1280x720", label: "1280x720" },
  { data: "960x540", label: "960x540" },
];
const fexKnobs = [
  { key: "TSOEnabled", label: "TSO Enabled" },
  { key: "X87ReducedPrecision", label: "X87 Reduced Precision" },
  { key: "Multiblock", label: "Multiblock" },
  { key: "VectorTSOEnabled", label: "Vector TSO Enabled" },
  { key: "MemcpySetTSOEnabled", label: "Memcpy Set TSO Enabled" },
  { key: "HalfBarrierTSOEnabled", label: "Half Barrier TSO Enabled" },
];
const thunkModules = [
  { module: "Vulkan", label: "Host Vulkan" },
  { module: "GL", label: "Host OpenGL" },
  { module: "drm", label: "Host DRM" },
];

function EnvVarModal({
  closeModal,
  initialKey,
  initialValue,
  presets,
  known,
  onSave,
  onDelete,
}: {
  closeModal?: () => void;
  initialKey: string;
  initialValue: string;
  // The documented list, shipped as data in env-presets.json.
  presets: EnvPreset[];
  // Values already in effect on this profile, so picking a variable shows its current setting.
  known?: Record<string, string>;
  onSave: (key: string, value: string) => void;
  onDelete?: () => void;
}) {
  const initialPreset = findPreset(presets, initialKey);
  const initialCommonValue = acceptsPresetValue(initialPreset, initialValue);
  const startWithCommon = presets.length > 0 && (!initialKey || initialCommonValue);
  const [variableType, setVariableType] = useState<"common" | "custom">(startWithCommon ? "common" : "custom");
  const [common, setCommon] = useState({ key: initialPreset ? initialKey : "", value: initialCommonValue ? initialValue : "" });
  const [custom, setCustom] = useState({ key: initialKey, value: initialValue });
  const [nameError, setNameError] = useState("");
  const locale = getCurrentLocale();
  const { key, value } = variableType === "common" ? common : custom;
  const preset = variableType === "common" ? findPreset(presets, key) : undefined;
  const setValue = (value: string) => {
    if (variableType === "common") setCommon((current) => ({ ...current, value }));
    else setCustom((current) => ({ ...current, value }));
  };
  const pickPreset = (name: string) => {
    const current = known?.[name] ?? "";
    const value = acceptsPresetValue(findPreset(presets, name), current) ? current : "";
    setCommon({ key: name, value });
    setNameError("");
  };
  const save = () => {
    if (variableType === "common" && !acceptsPresetValue(preset, value)) return;
    const name = key.trim();
    if (!name || name.includes("=") || name.includes("\0")) {
      setNameError(t("compatibility.invalidVariableName"));
      return;
    }
    onSave(name, value);
    closeModal?.();
  };
  return (
    <ArmadaModalRoot onCancel={closeModal}>
      <ArmadaDialogHeader>{t("compatibility.environment")}</ArmadaDialogHeader>
      <ArmadaDialogBody>
        <DialogControlsSection>
          <SelectEdit
            label={t("compatibility.variableType")}
            value={variableType}
            options={[
              ...(presets.length ? [{ data: "common", label: t("compatibility.commonVariable") }] : []),
              { data: "custom", label: t("compatibility.customVariable") },
            ]}
            onChange={(type) => {
              if (type === "custom" || (type === "common" && presets.length)) {
                setVariableType(type);
                setNameError("");
              }
            }}
          />
          {variableType === "common" ? (
            <SelectEdit
              label={t("common.name")}
              description={preset ? localized(preset.description, locale) : undefined}
              placeholder={t("compatibility.selectVariable")}
              value={key}
              options={presets.map((item) => ({ data: item.name, label: item.name }))}
              onChange={(name) => pickPreset(String(name))}
            />
          ) : (
            <TextEdit label={t("common.name")} value={key} onChange={(key) => {
              setCustom((current) => ({ ...current, key }));
              setNameError("");
            }} />
          )}
          {nameError ? <SupportingText className="armada-note-error">{nameError}</SupportingText> : null}
          {preset?.options ? (
            <SelectEdit
              label={t("common.value")}
              placeholder={t("compatibility.selectValue")}
              value={value}
              options={preset.options.map((option) => ({ data: option.data, label: localized(option.label, locale) }))}
              onChange={(value) => setValue(String(value))}
            />
          ) : (
            <TextEdit
              label={t("common.value")}
              description={preset?.example ? t("compatibility.exampleValue", { example: preset.example }) : undefined}
              value={value}
              onChange={setValue}
            />
          )}
        </DialogControlsSection>
      </ArmadaDialogBody>
      <ArmadaDialogFooter>
        <DialogButtonPrimary disabled={variableType === "common" && !acceptsPresetValue(preset, value)} onClick={save}>{t("common.save")}</DialogButtonPrimary>
        {onDelete ? (
          <DialogButton
            onClick={() => {
              onDelete();
              closeModal?.();
            }}
          >
            {t("common.delete")}
          </DialogButton>
        ) : null}
        <DialogButton onClick={closeModal}>{t("common.cancel")}</DialogButton>
      </ArmadaDialogFooter>
    </ArmadaModalRoot>
  );
}

const GAME_TITLE_SCROLL_DELAY_SECONDS = 0.35;

function GameLabel({ game, inactive = false, scrollTitle = false }: { game: GameRef; inactive?: boolean; scrollTitle?: boolean }) {
  const [icon, setIcon] = useState("");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let requested = false;
    const loadIcon = () => {
      try {
        const store = (window as any).appStore;
        const overview = store?.GetAppOverviewByAppID?.(Number(game.appid));
        if (!store?.GetIconURLForApp) return;
        if (!overview) {
          if (attempts++ < 5) timer = setTimeout(loadIcon, 500);
          return;
        }
        // Steam loads shortcut icons asynchronously after the first request.
        const url = !requested || overview.icon_data !== undefined || overview.icon_hash
          ? store.GetIconURLForApp(overview) : null;
        requested = true;
        if (url) setIcon(url);
        else if (overview.icon_data === undefined && attempts++ < 5) timer = setTimeout(loadIcon, 500);
      } catch {
        setIcon("");
      }
    };
    loadIcon();
    return () => clearTimeout(timer);
  }, [game.appid]);
  return <span className="armada-game-label">
    <span className="armada-game-icon">{icon && <img src={icon} alt="" onError={() => setIcon("")} />}</span>
    {scrollTitle && Marquee
      ? <Marquee key={game.name} className="armada-game-name" play delay={GAME_TITLE_SCROLL_DELAY_SECONDS}>{game.name}</Marquee>
      : <span className="armada-game-name">{game.name}</span>}
    {inactive && <span className="armada-label-badge">{t("gameLibrary.inactive")}</span>}
  </span>;
}

function GameHeading({ children, level = 2 }: { children: ReactNode; level?: number }) {
  return <div className="armada-game-heading" role="heading" aria-level={level}>{children}</div>;
}

function GameConfigurationRow({ game, inactive, onOpen }: { game: GameRef; inactive: boolean; onOpen: () => void }) {
  const [focused, setFocused] = useState(false);
  const [motionAllowed, setMotionAllowed] = useState(false);
  useEffect(() => {
    if (!focused) return;
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const update = () => setMotionAllowed(!preference?.matches);
    update();
    preference?.addEventListener("change", update);
    return () => preference?.removeEventListener("change", update);
  }, [focused]);
  const focus = () => setFocused(true);
  const blur = () => setFocused(false);
  return <div data-game-target={game.appid} onFocus={focus} onBlur={blur}>
    <DialogButton className="armada-game-list-button" aria-label={inactive ? `${game.name}, ${t("gameLibrary.inactive")}` : game.name}
      onGamepadFocus={focus} onGamepadBlur={blur} onClick={onOpen}>
      <GameLabel game={game} inactive={inactive} scrollTitle={focused && motionAllowed} />
    </DialogButton>
  </div>;
}

function gameListButton(list: HTMLElement, target: string) {
  return [...list.querySelectorAll<HTMLElement>("[data-game-target]")]
    .find((row) => row.dataset.gameTarget === target)?.querySelector<HTMLButtonElement>("button");
}

// Steam renders the section title as children, though Decky types it as a string.
const CurrentGamePanel = PanelSection as ComponentType<Omit<ComponentProps<typeof PanelSection>, "title"> & { title: ReactNode }>;

function CurrentGameSection({ game, profile, canCreate, notInstalled, onOpen }: {
  game: GameRef;
  canCreate: boolean;
  notInstalled: boolean;
  profile?: Tweaks["games"][string];
  onOpen: (game: GameRef, target: string, create: boolean) => void;
}) {
  const target = `current:${game.appid}`;
  const title = t("gameLibrary.current");
  return <CurrentGamePanel title={<span className="armada-section-title-with-action">
    {notInstalled ? <LabelWithBadge inline badge={t("gameLibrary.notInstalled")}>{title}</LabelWithBadge> : title}
    <GameMaintenanceButton game={game} />
  </span>}>
    <div data-game-target={target}>
      <GameHeading level={3}>
        <GameLabel key={game.appid} game={game} inactive={!notInstalled && profile?.enabled === false} />
      </GameHeading>
      {!notInstalled && (profile || canCreate) && <ButtonRow variant={profile ? "secondary" : "primary"} layout="below" bottomSeparator="none" onClick={() => onOpen(game, target, !profile)}>
        {t(profile ? "gameLibrary.editTitle" : "gameLibrary.createTitle")}
      </ButtonRow>}
    </div>
  </CurrentGamePanel>;
}

function GamePicker({ games, onSelect, closeModal }: { games: GameRef[]; onSelect: (game: GameRef) => void; closeModal?: () => void }) {
  const [query, setQuery] = useState("");
  const matching = games.filter((game) => game.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <ArmadaModalRoot className="armada-game-picker" modalClassName="armada-game-picker-position" onCancel={closeModal}>
    <ArmadaDialogHeader>{t("gameLibrary.add")}</ArmadaDialogHeader>
    <ArmadaDialogBody className="armada-game-picker-body">
      <SearchInput label={t("gameLibrary.search")} value={query} onChange={setQuery} />
      {query.trim() && <Subsection title={t("gameLibrary.results")}>{null}</Subsection>}
      {matching.length ? <div className="armada-game-list armada-game-picker-list">{matching.map((game) =>
        <DialogButton className="armada-game-list-button" key={game.appid} onClick={() => { closeModal?.(); onSelect(game); }}><GameLabel game={game} /></DialogButton>)}</div> : <SupportingText>{t("gameLibrary.noResults")}</SupportingText>}
    </ArmadaDialogBody>
    <ArmadaDialogFooter><DialogButton onClick={closeModal}>{t("common.cancel")}</DialogButton></ArmadaDialogFooter>
  </ArmadaModalRoot>;
}

type CompatibilityProps = {
  config: Config;
  setConfig: Dispatch<SetStateAction<Config | null>>;
  saveTweaksNow: (update: (current: Tweaks) => Tweaks) => Promise<Config>;
  library?: BackendState<InstalledGame[]>;
  onBackChange?: (handler: (() => void) | null) => void;
};

export function Compatibility({ state, ...props }: CompatibilityProps & { state: BackendState<InitialGameSettings> }) {
  const { value, loading, error, refresh, setValue } = state;
  const previousValue = useRef<InitialGameSettings | null>(null);
  if (value) previousValue.current = value;
  const updatePolicy = useCallback((policy: { resolution: string; selection: string; tools: CompatTool[] }) => {
    setValue((current) => {
      if (!current?.policy) return current;
      const next = { ...current.policy, ...policy };
      return JSON.stringify(next) === JSON.stringify(current.policy) ? current : { ...current, policy: next };
    });
  }, [setValue]);
  useEffect(() => () => { void refresh(); }, [refresh]);
  if (loading && !previousValue.current) return <LoadingState label={t("common.loadingSettings")} />;
  if (!value && !loading) return <PanelSection>
    <SupportingText className="armada-note-error">{t("common.loadError")}: {error}</SupportingText>
    <ButtonRow layout="below" onClick={() => { void refresh(); }}>{t("common.retry")}</ButtonRow>
  </PanelSection>;
  return <GameSettingsContent {...props} initial={(value || previousValue.current)!} pending={loading} onPolicyChange={updatePolicy} />;
}

export function GameSettingsContent({ config, setConfig, saveTweaksNow, initial, onPolicyChange, library, pending, onBackChange }: CompatibilityProps & { initial: InitialGameSettings; pending?: boolean; onPolicyChange?: (policy: { resolution: string; selection: string; tools: CompatTool[] }) => void }) {
  const compatTools = initial.compatTools;
  const [editingDefault, setEditingDefault] = useState(false);
  const [creatingGame, setCreatingGame] = useState<string | null>(null);
  const [creationStarted, setCreationStarted] = useState(false);
  const [returnToListRequest, setReturnToListRequest] = useState<"previous" | "top" | null>(null);
  const listPosition = useRef<{ offset: number; target: string; fallback?: string } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const [enterEditor, setEnterEditor] = useState(false);
  useLayoutEffect(() => {
    if (!enterEditor || pending || !editorRef.current) return;
    findScrollParent(editorRef.current)?.scrollTo({ top: 0, behavior: "instant" });
    editorRef.current.nextElementSibling?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    setEnterEditor(false);
  }, [enterEditor, pending]);
  const runningGame = config.game?.appid ? config.game : null;
  const configured = new Set(Object.keys(config.tweaks.games));
  const selection = config.selectedGame;
  const selectedGame = !editingDefault && selection && (configured.has(selection.appid) || creatingGame === selection.appid) ? selection : null;
  const activeGame = useRef(selection);
  activeGame.current = selection;
  const currentGame = config.viewedGame ?? runningGame;
  useLayoutEffect(() => {
    if (!returnToListRequest || !listRef.current) return;
    const list = listRef.current;
    const saved = returnToListRequest === "previous" ? listPosition.current : null;
    const target = saved && (gameListButton(list, saved.target) || (saved.fallback && gameListButton(list, saved.fallback)));
    (target || list.querySelector("button:not(:disabled)"))?.focus({ preventScroll: true });
    const scroller = findScrollParent(list);
    if (scroller && saved && target) restoreScrollAnchor(scroller, target, saved.offset);
    else scroller?.scrollTo({ top: 0, behavior: "instant" });
    setReturnToListRequest(null);
  }, [returnToListRequest, pending]);
  const [query, setQuery] = useState("");
  const [resetVersion, setResetVersion] = useState(0);
  const [defaultResolution, setDefaultResolution] = useState(getGlobalResolution());
  const pendingDefaultResolution = useRef(0);
  useEffect(() => {
    if (!pendingDefaultResolution.current) setDefaultResolution(initial.globalResolution);
  }, [initial.globalResolution]);
  const [resetting, setResetting] = useState<"game" | "all" | null>(null);
  const [changingProfile, setChangingProfile] = useState(false);
  const [resetAllError, setResetAllError] = useState("");
  const tweaksRef = useRef(config.tweaks);
  tweaksRef.current = config.tweaks;
  const games = availableGames(config);
  const libraryReady = !library || library.value !== null;
  const listed = games.some((game) => game.appid === currentGame?.appid);
  const viewed = config.viewedGame;
  const notInstalled = !!viewed && !viewed.nonSteam
    && (viewed.installed === false || (viewed.installed === undefined && libraryReady && !listed));
  const search = query.trim().toLocaleLowerCase();
  const matchesSearch = (game: GameRef) => game.name.toLocaleLowerCase().includes(search);
  const configuredGames = games.filter((game) => configured.has(game.appid));
  const matchingConfigured = configuredGames.filter(matchesSearch);
  const matchingOther = search ? games.filter((game) => !configured.has(game.appid) && matchesSearch(game)) : [];
  const configuredCount = new Intl.NumberFormat(getCurrentLocale()).format(configuredGames.length);
  const rememberListPosition = (target: string, fallback?: string) => {
    const list = listRef.current;
    const scroller = list && findScrollParent(list);
    const button = list && gameListButton(list, target);
    listPosition.current = scroller && button ? { offset: scrollAnchorOffset(scroller, button), target, fallback } : null;
  };
  const openDefault = () => {
    rememberListPosition("default");
    setEditingDefault(true);
    setConfig((current) => current ? { ...current, selectedGame: null } : current);
    setEnterEditor(true);
  };
  const openGame = (game: GameRef, create = false) => {
    setCreationStarted(false);
    setCreatingGame(create ? game.appid : null);
    setConfig((current) => current ? { ...current, selectedGame: game } : current);
    setEnterEditor(true);
  };
  const returnToList = useCallback(() => {
    setEditingDefault(false);
    setCreatingGame(null);
    setCreationStarted(false);
    setConfig((current) => current ? { ...current, selectedGame: null } : current);
    setEnterEditor(false);
    setReturnToListRequest("previous");
  }, []);
  useEffect(() => {
    onBackChange?.((selectedGame || editingDefault) ? returnToList : null);
    return () => onBackChange?.(null);
  }, [selectedGame?.appid, editingDefault, onBackChange, returnToList]);
  const confirmCreate = (game: GameRef) => showArmadaModal(<ArmadaConfirmModal
    title={t("gameLibrary.createTitle")}
    description={t("gameLibrary.createDescription", { game: game.name })}
    confirmText={t("gameLibrary.create")}
    cancelText={t("common.cancel")}
    closeBeforeConfirm
    onConfirm={() => {
      if (game.nonSteam || isGameLocallyInstalled(game.appid) !== false) openGame(game, true);
    }}
  />);
  const openFromList = (game: GameRef, target: string, create: boolean) => {
    rememberListPosition(target, target !== game.appid ? game.appid : undefined);
    if (create) confirmCreate(game); else openGame(game);
  };
  const gameRow = (game: GameRef, create = false) => <GameConfigurationRow key={game.appid} game={game}
    inactive={config.tweaks.games[game.appid]?.enabled === false} onOpen={() => openFromList(game, game.appid, create)} />;
  const chooseGame = () => {
    rememberListPosition("add");
    return showArmadaModal(<GamePicker games={games.filter((game) => !configured.has(game.appid))} onSelect={confirmCreate} />);
  };

  const resetAllGames = async () => {
    if (resetting || changingProfile) return;
    setResetting("all");
    setResetAllError("");
    try {
      await trackConfigSave(runGameSettingsMutation(async () => {
        const profiles = tweaksRef.current.games;
        const savedTool = String(tweaksRef.current.global.windowsCompatTool || "");
        let pinned: string[] | null | undefined;
        if (!compatTools.length) pinned = null;
        else if (savedTool && savedTool !== FOLLOW_STEAM_COMPAT && !compatTools.some((tool) => tool.id === savedTool)) {
          pinned = await getCompatMappedAppids(savedTool).catch(() => null);
        }
        const { failures } = await deleteGameProfiles(profiles, { pinned, tool: savedTool }, async (removed) => {
          markConfigFieldChange(setConfig, "tweaks", removed.map((appid) => ["games", appid]));
          const saved = await saveTweaksNow((current) => {
            const next = clone(current);
            for (const appid of removed) delete next.games[appid];
            return next;
          });
          tweaksRef.current = saved.tweaks;
          setGameCompatProfiles(saved.tweaks.games);
          void persistCompatHandledGames(saveCompatApplied).catch(() => {});
        });
        if (failures.length) throw new Error(failures.join("\n"));
      }));
    } catch (error) {
      setResetAllError(t("gameSettings.updateError", { error: String(error) }));
    } finally {
      setResetting(null);
    }
  };
  const confirmResetAllGames = () => {
    showArmadaModal(<ArmadaConfirmModal
      title={t("gameLibrary.deleteAll")}
      description={t("compatibility.resetAllDescription")}
      confirmText={t("gameLibrary.deleteAll")}
      cancelText={t("common.cancel")}
      closeBeforeConfirm
      onConfirm={() => { void resetAllGames(); }}
    />);
  };

  if (pending) return <LoadingState label={t("common.loadingSettings")} />;

  return (
    <Focusable className="armada-game-settings-scope" flow-children="column" tabIndex={-1} noFocusRing
      onCancelActionDescription={(selectedGame || editingDefault) ? t("gameLibrary.back") : undefined}
      onCancelButton={(selectedGame || editingDefault) ? (event) => {
        event.preventDefault();
        event.stopPropagation();
        returnToList();
      } : undefined}>
      {runningGame && (selectedGame || editingDefault) && <NoticeSection>{t("compatibility.nextLaunchNotice")}</NoticeSection>}
      {!selectedGame && !editingDefault && <div className="armada-game-library" ref={listRef}>
        {currentGame && <CurrentGameSection
          game={currentGame}
          profile={config.tweaks.games[currentGame.appid]}
          canCreate={listed}
          notInstalled={notInstalled}
          onOpen={openFromList}
        />}
        <PanelSection title={t("gameSettings.defaults")}>
          <SectionDescription>{t("gameSettings.defaultsDescription")}</SectionDescription>
          <div data-game-target="default">
            <ButtonRow layout="below" bottomSeparator="none" onClick={openDefault}>{t("gameSettings.editDefaults")}</ButtonRow>
          </div>
        </PanelSection>
        <PanelSection title={t("gameSettings.perGame", { count: configuredCount })}>
          {libraryReady && <SearchEdit label={t("gameLibrary.search")} value={query} onChange={setQuery} />}
          <div data-game-target="add"><ButtonRow variant="primary" layout="below" disabled={!libraryReady} onClick={chooseGame}>{t("gameLibrary.add")}</ButtonRow></div>
          <ButtonRow layout="below" bottomSeparator="none" disabled={!!resetting || changingProfile} onClick={confirmResetAllGames}>{resetting === "all" ? t("common.resetting") : t("gameLibrary.deleteAll")}</ButtonRow>
          {library?.error && <>
            <SupportingText className="armada-note-error">{t("gameLibrary.loadError")}: {library.error}</SupportingText>
            <ButtonRow layout="below" onClick={() => { void library.refresh(); }}>{t("common.retry")}</ButtonRow>
          </>}
          {resetAllError && <SupportingText className="armada-note-error">{resetAllError}</SupportingText>}
          {!libraryReady ? library?.loading && <LoadingState compact /> : search ? <>
            <Subsection title={t("gameLibrary.results")}>{null}</Subsection>
            <Subsection title={t("gameLibrary.configured")}>{matchingConfigured.length
              ? <div className="armada-game-list">{matchingConfigured.map((game) => gameRow(game))}</div>
              : <SupportingText>{t("gameLibrary.noResults")}</SupportingText>}</Subsection>
            <Subsection title={t("gameLibrary.other")}>{matchingOther.length
              ? <div className="armada-game-list">{matchingOther.map((game) => gameRow(game, true))}</div>
              : <SupportingText>{t("gameLibrary.noResults")}</SupportingText>}</Subsection>
          </> : matchingConfigured.length ? <div className="armada-game-list">{matchingConfigured.map((game) => gameRow(game))}</div>
            : <SupportingText>{t("gameLibrary.empty")}</SupportingText>}
        </PanelSection>
      </div>}
      {(editingDefault || selectedGame) && <div className="armada-game-editor-start" ref={editorRef} />}
      {(editingDefault || selectedGame) && <PanelSection><ButtonRow layout="below" bottomSeparator="none" onClick={returnToList}>{t("gameLibrary.back")}</ButtonRow></PanelSection>}
      {(editingDefault || selectedGame) && <div className="armada-section-divider">
        <PanelSection>
          <GameHeading>{selectedGame ? <GameLabel game={selectedGame} /> : <span className="armada-game-name">{t("gameSettings.defaults")}</span>}</GameHeading>
        </PanelSection>
      </div>}
      {selectedGame ? (
        <CompatibilitySettings
          key={`${selectedGame.appid}-${resetVersion}`}
          config={config}
          setConfig={setConfig}
          saveTweaksNow={saveTweaksNow}
          tweaksRef={tweaksRef}
          game={selectedGame}
          createOnOpen={creatingGame === selectedGame.appid && !creationStarted}
          onCreateStarted={() => setCreationStarted(true)}
          setResetVersionForGame={() => setResetVersion((version) => version + 1)}
          onGameReset={(appid) => {
            if (activeGame.current?.appid !== appid) return;
            returnToList();
            setReturnToListRequest("top");
          }}
          initialPolicy={initial.policy}
          onPolicyChange={onPolicyChange}
          compatTools={compatTools}
          defaultResolution={defaultResolution}
          setDefaultResolution={setDefaultResolution}
          pendingDefaultResolution={pendingDefaultResolution}
          resetting={resetting}
          setResetting={setResetting}
          changingProfile={changingProfile}
          setChangingProfile={setChangingProfile}
        />
      ) : null}
      {editingDefault && <CompatibilitySettings
        config={config}
        setConfig={setConfig}
        saveTweaksNow={saveTweaksNow}
        tweaksRef={tweaksRef}
        game={null}
        compatTools={compatTools}
        defaultResolution={defaultResolution}
        setDefaultResolution={setDefaultResolution}
        pendingDefaultResolution={pendingDefaultResolution}
        resetting={resetting}
        setResetting={setResetting}
        changingProfile={changingProfile}
        setChangingProfile={setChangingProfile}
      />}
    </Focusable>
  );
}

function CompatibilitySettings({ config, setConfig, saveTweaksNow, tweaksRef, game, compatTools, initialPolicy, defaultResolution, setDefaultResolution, pendingDefaultResolution, resetting, setResetting, changingProfile, setChangingProfile, onPolicyChange, createOnOpen, onCreateStarted, onGameReset, setResetVersionForGame }: {
  createOnOpen?: boolean;
  onCreateStarted?: () => void;
  onGameReset?: (appid: string) => void;
  setResetVersionForGame?: () => void;
  config: Config;
  setConfig: Dispatch<SetStateAction<Config | null>>;
  saveTweaksNow: (update: (current: Tweaks) => Tweaks) => Promise<Config>;
  tweaksRef: MutableRefObject<Tweaks>;
  game: GameRef | null;
  compatTools: CompatTool[];
  initialPolicy?: InitialGameSettings["policy"];
  onPolicyChange?: (policy: { resolution: string; selection: string; tools: CompatTool[] }) => void;
  defaultResolution: string;
  pendingDefaultResolution: { current: number };
  setDefaultResolution: (value: string) => void;
  resetting: "game" | "all" | null;
  setResetting: (value: "game" | "all" | null) => void;
  changingProfile: boolean;
  setChangingProfile: (value: boolean) => void;
}) {
  const [resolution, setResolution] = useState(game ? config.tweaks.games[game.appid]?.steamResolution ?? initialPolicy?.resolution ?? "Default" : "Default");
  const [resolutionMessage, setResolutionMessage] = useState("");
  const [profileMessage, setProfileMessage] = useState("");
  const [switchingProfile, setSwitchingProfile] = useState(false);
  const profileTransition = useRef(false);
  const [mappingVersion, setMappingVersion] = useState(0);
  const resettingGame = resetting === "game";
  const defaultResolutionLabel = translateLabel(
    resolutionOptions.find((option) => option.data === defaultResolution)?.label || defaultResolution,
  );
  const resolutionChoices = (value: string) => resolutionOptions.some((option) => option.data === value)
    ? resolutionOptions : [...resolutionOptions, { data: value, label: value }];
  const [customSelected, setCustomSelected] = useState(false);
  const advancedModal = useRef<ReturnType<typeof showArmadaModal> | null>(null);
  const [advancedDraft, setAdvancedDraft] = useState<Record<string, any> | null>(null);
  const initialAdvanced = useRef<Record<string, any>>({});
  const initialThunks = useRef<Record<string, boolean>>({});
  const restoredAdvanced = useRef(false);
  const [advancedAction, setAdvancedAction] = useState<"saving" | "applying" | null>(null);
  const advancedSaving = advancedAction !== null;
  const [advancedError, setAdvancedError] = useState("");
  const advancedBusy = useRef(false);
  const [customCores, setCustomCores] = useState(false);
  const [customGsCores, setCustomGsCores] = useState(false);
  const [coresDraft, setCoresDraft] = useState<string | null>(null);
  const [gsCoresDraft, setGsCoresDraft] = useState<string | null>(null);
  const [reapplyStatus, setReapplyStatus] = useState("");
  const [switchingDefault, setSwitchingDefault] = useState(false);
  const [retryDefault, setRetryDefault] = useState<string | null>(null);
  const [perGameTools, setPerGameTools] = useState<CompatTool[]>(initialPolicy?.tools || []);
  const globalTool = String(config.tweaks?.global?.windowsCompatTool || "");
  const resolvedDefaultTool = defaultWindowsCompatTool(
    compatTools, config.protonDefaults,
  );
  // The setting is kept rather than rewritten: reinstalling the tool restores the choice.
  const globalToolMissing = !!globalTool && globalTool !== FOLLOW_STEAM_COMPAT && compatTools.length > 0
    && !compatTools.some((tool) => tool.id === globalTool);
  const activeGlobalTool = !globalTool || globalToolMissing ? resolvedDefaultTool : globalTool;
  const [currentTool, setCurrentTool] = useState(() => initialPolicy && game ? gameCompatSelection(config.tweaks.games[game.appid] || {}, initialPolicy.state, activeGlobalTool, initialPolicy.selection) : "");
  const toolRequest = useRef(0);
  const resolutionRequest = useRef(0);
  const defaultResolutionRequest = useRef(0);
  const pendingTool = useRef(0);
  const pendingResolution = useRef(0);
  const initialResolution = useRef(!!initialPolicy);
  const initialCompat = useRef(!!initialPolicy);
  const runtimeGame = config.game;
  const selectedAppidRef = useRef("");
  selectedAppidRef.current = game?.appid || "";
  const tweaks = config.tweaks;
  const apps = window.SteamClient?.Apps;
  const currentGlobalTool = () => {
    const saved = String(tweaksRef.current.global.windowsCompatTool || "");
    return saved && (saved === FOLLOW_STEAM_COMPAT || compatTools.some((tool) => tool.id === saved))
      ? saved : resolvedDefaultTool;
  };
  // Armada never pins a shortcut to the global default; its default is whatever Steam has.
  const gameDefaultTool = () => game?.nonSteam ? FOLLOW_STEAM_COMPAT : currentGlobalTool();
  const currentSettings = () => game ? tweaksRef.current.games[game.appid] || {} : {};
  const toolInstalled = (tool: string) => [...compatTools, ...perGameTools].some((candidate) => candidate.id === tool)
    || (compatTools.length ? false : undefined);
  useEffect(() => {
    if (!game || !initialPolicy || initialPolicy.resolution === null || pendingResolution.current || profileTransition.current) return;
    const settings = currentSettings();
    if (settings.enabled === false) return;
    if (onPolicyChange && tweaksRef.current.games[game.appid] && settings.steamResolution !== initialPolicy.resolution) {
      patchSettings({ steamResolution: initialPolicy.resolution });
    }
    setResolution(onPolicyChange ? initialPolicy.resolution : settings.steamResolution ?? initialPolicy.resolution);
  }, [initialPolicy?.resolution, game?.appid]);
  useEffect(() => {
    if (game && initialPolicy && !pendingTool.current && !profileTransition.current) {
      if (onPolicyChange) syncSteamCompat(initialPolicy.state, initialPolicy.selection);
      else setCurrentTool(gameCompatSelection(currentSettings(), initialPolicy.state, currentGlobalTool(), initialPolicy.selection));
    }
  }, [initialPolicy?.state, game?.appid]);
  useEffect(() => {
    if (initialPolicy) setPerGameTools(initialPolicy.tools);
  }, [initialPolicy?.tools]);
  useEffect(() => {
    if (game && currentTool && (!initialPolicy || initialPolicy.resolution === resolution || pendingResolution.current)) {
      onPolicyChange?.({ resolution, selection: currentTool, tools: perGameTools });
    }
  }, [resolution, currentTool, perGameTools, onPolicyChange, game?.appid]);
  const persistHandledGames = () => persistCompatHandledGames(saveCompatApplied).catch(() => {});
  // null means the pin state could not be established, which callers must not read as "none".
  const pinnedToMissingTool = async (): Promise<string[] | null | undefined> => {
    if (!compatTools.length) return null;
    const saved = String(tweaksRef.current.global.windowsCompatTool || "");
    if (!saved || saved === FOLLOW_STEAM_COMPAT || compatTools.some((tool) => tool.id === saved)) return undefined;
    return getCompatMappedAppids(saved).catch(() => null);
  };
  useEffect(() => {
    if (initialResolution.current) { initialResolution.current = false; return; }
    let cancelled = false;
    async function loadResolution() {
      if (!game?.appid || !apps?.GetResolutionOverrideForApp) {
        setResolution("Default");
        setResolutionMessage("");
        return;
      }
      try {
        const revision = resolutionRequest.current;
        const current = await getGameResolution(game.appid);
        if (!cancelled && !pendingResolution.current && revision === resolutionRequest.current) {
          setResolution(currentSettings().steamResolution ?? current ?? "Default");
          setResolutionMessage("");
        }
      } catch (error) {
        if (!cancelled) setResolutionMessage(t("compatibility.resolutionUnavailable"));
      }
    }
    loadResolution();
    return () => {
      cancelled = true;
    };
  }, [apps, game?.appid, mappingVersion]);
  useEffect(() => {
    setCustomSelected(false);
    setCustomCores(false);
    setCustomGsCores(false);
    setCoresDraft(null);
    setGsCoresDraft(null);
    setReapplyStatus("");
  }, [game?.appid]);
  useEffect(() => {
    if (!game?.appid) {
      setCurrentTool("");
      setPerGameTools([]);
      return;
    }
    if (initialCompat.current) { initialCompat.current = false; return; }
    const appid = game.appid;
    let cancelled = false;
    const revision = toolRequest.current;
    resolveCompatState(appid).then((state) => {
      if (!cancelled && !pendingTool.current && revision === toolRequest.current) setCurrentTool(gameCompatSelection(currentSettings(), state, currentGlobalTool()));
    }).catch(() => {});
    getAppCompatTools(appid).then((tools) => {
      if (!cancelled) setPerGameTools(tools);
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [game?.appid, mappingVersion]);
  useEffect(() => {
    if (!game?.appid) return;
    const appid = game.appid;
    return subscribeCompatState(appid, (state) => {
      if (!pendingTool.current && selectedAppidRef.current === appid) {
        if (!profileTransition.current) syncSteamCompat(state);
      }
    });
  }, [game?.appid]);
  const gameSettings = game?.appid ? tweaks.games[game.appid] || {} : {};
  const editingDefault = !game?.appid;
  const profileEnabled = editingDefault || gameProfileEnabled(gameSettings, currentTool, resolution);
  const values = editingDefault ? tweaks.global : { ...tweaks.global, ...gameSettings };
  const draft = advancedDraft ?? advancedSettings(editingDefault ? tweaks.global : gameSettings, editingDefault);
  const advancedValues = editingDefault ? draft : { ...tweaks.global, ...draft };
  const patchAdvanced = (patch: Record<string, any> | ((current: Record<string, any>) => Record<string, any>)) => {
    if (advancedBusy.current) return;
    setAdvancedDraft((current) => {
      const next = { ...current, ...(typeof patch === "function" ? patch(current || {}) : patch) };
      for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
      return next;
    });
  };
  const patchSettings = (patch: Record<string, any>) => {
    markConfigFieldChange(setConfig, "tweaks", Object.keys(patch).map((key) => game ? ["games", game.appid, key] : ["global", key]));
    const update = (current: Tweaks) => patchGameSettings(current, game, patch);
    tweaksRef.current = update(tweaksRef.current);
    if (game?.appid) {
      const policy = Object.fromEntries(Object.entries(patch).filter(([key]) => key === "enabled" || key === "steamCompatTool"));
      if (Object.keys(policy).length) updateGameCompatProfile(game.appid, policy);
    }
    setConfig((current) => current ? { ...current, tweaks: update(current.tweaks) } : current);
  };
  const syncSteamCompat = (state: Awaited<ReturnType<typeof resolveCompatState>>, cached?: string) => {
    const settings = currentSettings();
    if (settings.enabled === false) return;
    const selection = state
      ? steamCompatSelection(settings, state, gameDefaultTool(), toolInstalled)
      : gameCompatSelection(settings, state, currentGlobalTool(), cached);
    setCurrentTool(selection);
    if (state && game?.appid && tweaksRef.current.games[game.appid] && selection !== settings.steamCompatTool &&
        !(selection === USE_DEFAULT_COMPAT && settings.steamCompatTool === undefined)) {
      patchSettings({ steamCompatTool: selection });
    }
  };
  const persistSettings = async (patch: Record<string, any>) => {
    markConfigFieldChange(setConfig, "tweaks", Object.keys(patch).map((key) => game ? ["games", game.appid, key] : ["global", key]));
    const saved = await saveTweaksNow((current) => patchGameSettings(current, game, patch));
    tweaksRef.current = saved.tweaks;
    if (game?.appid) {
      const policy = Object.fromEntries(Object.entries(patch).filter(([key]) => key === "enabled" || key === "steamCompatTool"));
      if (Object.keys(policy).length) updateGameCompatProfile(game.appid, policy);
    }
  };
  const mutateAndSave = <T,>(mutate: () => Promise<T>) => trackConfigSave(runGameSettingsMutation(mutate));
  const changeNativeGameProfile = (appid: string, enabled: boolean, persist?: (patch: Partial<Tweaks["games"][string]>) => Promise<void>, settings = tweaksRef.current.games[appid] || {}) => {
    if (!apps?.GetResolutionOverrideForApp || !apps.SetAppResolutionOverride) {
      throw new Error("Steam resolution settings are unavailable");
    }
    return changeGameProfile(settings, enabled, {
      readCompat: () => resolveCompatState(appid),
      readResolution: () => getGameResolution(appid),
      selectCompat: async (selection) => {
        if (selection === USE_DEFAULT_COMPAT) {
          await resetCompatToolToDefault(appid, await pinnedToMissingTool());
        } else {
          await selectCompatTool(appid, selection);
        }
      },
      restoreCompat: (state) => selectCompatTool(appid, state.priority >= 250 ? state.tool : FOLLOW_STEAM_COMPAT),
      writeResolution: (value) => setGameResolution(appid, value),
      compatSelection: (state) => steamCompatSelection(settings, state, gameDefaultTool(), toolInstalled),
      persist,
    });
  };
  const setGameProfileEnabled = async (enabled: boolean, preserveSteam = false) => {
    if (!game?.appid || resetting || changingProfile || profileTransition.current) return;
    const appid = game.appid;
    profileTransition.current = true;
    setSwitchingProfile(true);
    setChangingProfile(true);
    setProfileMessage("");
    try {
      await mutateAndSave(async () => {
        if (preserveSteam) {
          const [state, nativeResolution] = await Promise.all([
            resolveCompatState(appid),
            getGameResolution(appid, true),
          ]);
          if (!state) throw new Error("Steam compatibility settings are unavailable");
          const selection = state.priority >= 250 && state.tool ? state.tool : FOLLOW_STEAM_COMPAT;
          await persistSettings({ enabled: true, steamCompatTool: selection, steamResolution: nativeResolution });
          setCurrentTool(selection);
          setResolution(nativeResolution);
        } else {
          await changeNativeGameProfile(appid, enabled, persistSettings);
        }
        if (!game.nonSteam) {
          markCompatHandled(appid);
          persistHandledGames();
        }
        setMappingVersion((version) => version + 1);
      });
    } catch (error) {
      setProfileMessage(t("gameSettings.updateError", { error: String(error) }));
    } finally {
      profileTransition.current = false;
      setSwitchingProfile(false);
      setChangingProfile(false);
    }
  };
  useEffect(() => {
    if (!createOnOpen || !game?.appid) return;
    onCreateStarted?.();
    void setGameProfileEnabled(true, true);
  }, [createOnOpen, game?.appid]);
  const resetGame = async (appid: string) => {
    if (resetting || changingProfile) return;
    setResetting("game");
    setProfileMessage("");
    try {
      await mutateAndSave(async () => {
        const profile = tweaksRef.current.games[appid];
        if (!profile) return;
        const result = await deleteGameProfiles({ [appid]: profile }, {
          pinned: profile.enabled === false ? undefined : await pinnedToMissingTool(),
          tool: String(tweaksRef.current.global.windowsCompatTool || ""),
        }, async () => {
          markConfigFieldChange(setConfig, "tweaks", [["games", appid]]);
          const saved = await saveTweaksNow((current) => {
            const next = clone(current);
            delete next.games[appid];
            return next;
          });
          tweaksRef.current = saved.tweaks;
          updateGameCompatProfile(appid, null);
          persistHandledGames();
        });
        if (result.failures.length) throw new Error(result.failures[0]);
        setResolution("Default");
        setCurrentTool(USE_DEFAULT_COMPAT);
        setResolutionMessage("");
        setMappingVersion((version) => version + 1);
      });
      onGameReset?.(appid);
    } catch (error) {
      setProfileMessage(t("gameSettings.updateError", { error: String(error) }));
    } finally {
      setResetting(null);
    }
  };
  const restoreGameDefaults = async () => {
    if (!game?.appid || resetting || changingProfile) return;
    const appid = game.appid;
    setResetting("game");
    setProfileMessage("");
    try {
      await mutateAndSave(async () => {
        await restoreGameProfile(appid, {
          pinned: await pinnedToMissingTool(),
          tool: String(tweaksRef.current.global.windowsCompatTool || ""),
        }, async () => {
          const patch = { enabled: true, steamCompatTool: USE_DEFAULT_COMPAT, steamResolution: "Default" };
          markConfigFieldChange(setConfig, "tweaks", [["games", appid]]);
          const saved = await saveTweaksNow((current) => ({ ...current, games: { ...current.games, [appid]: { name: game.name, ...patch } } }));
          tweaksRef.current = saved.tweaks;
          updateGameCompatProfile(appid, patch);
        });
        setResolution("Default");
        setCurrentTool(USE_DEFAULT_COMPAT);
        setMappingVersion((version) => version + 1);
      });
      onPolicyChange?.({ resolution: "Default", selection: USE_DEFAULT_COMPAT, tools: perGameTools });
      setResetVersionForGame?.();
    } catch (error) {
      setProfileMessage(t("gameSettings.updateError", { error: String(error) }));
    } finally {
      setResetting(null);
    }
  };
  const setSteamResolution = async (value: string) => {
    if (!game?.appid || !apps?.SetAppResolutionOverride) return;
    const revision = ++resolutionRequest.current;
    pendingResolution.current++;
    setResolution(value);
    setResolutionMessage("");
    try {
      await mutateAndSave(async () => {
        const before = await getGameResolution(game.appid);
        await setGameResolution(game.appid, value);
        try {
          await persistSettings({ steamResolution: value });
        } catch (error) {
          await setGameResolution(game.appid, before);
          throw error;
        }
      });
    } catch (error) {
      if (revision === resolutionRequest.current) {
        const saved = await getGameResolution(game.appid).catch(() => "Default");
        if (revision === resolutionRequest.current) {
          setResolution(currentSettings().steamResolution ?? saved ?? "Default");
          setResolutionMessage(t("compatibility.setResolutionError"));
        }
      }
    } finally {
      pendingResolution.current--;
      if (!pendingResolution.current) setMappingVersion((version) => version + 1);
    }
  };
  const setSteamDefaultResolution = async (value: string) => {
    const revision = ++defaultResolutionRequest.current;
    pendingDefaultResolution.current++;
    setDefaultResolution(value);
    try {
      await mutateAndSave(async () => {
        const applied = await setGlobalResolution(value);
        if (revision === defaultResolutionRequest.current) {
          setResolutionMessage("");
          setDefaultResolution(applied || "Default");
        }
      });
    } catch (error) {
      if (revision === defaultResolutionRequest.current) {
        setDefaultResolution(getGlobalResolution());
        setResolutionMessage(t("compatibility.setDefaultResolutionError"));
      }
    } finally {
      pendingDefaultResolution.current--;
      if (!pendingDefaultResolution.current) setDefaultResolution(getGlobalResolution());
    }
  };
  const confirmResetGame = (mode: "reset" | "delete") => {
    if (!game?.appid || resetting || changingProfile) return;
    const appid = game.appid;
    const action = mode === "delete" ? t("gameLibrary.deleteConfig") : t("common.resetToDefault");
    const description = mode === "delete"
      ? (game.nonSteam ? "compatibility.deleteShortcutDescription" : "compatibility.deleteGameDescription")
      : (game.nonSteam ? "compatibility.resetShortcutDescription" : "compatibility.resetGameDescription");
    showArmadaModal(
      <ArmadaConfirmModal
        title={action}
        description={t(description, { game: game.name || t("games.thisGame") })}
        confirmText={action}
        cancelText={t("common.cancel")}
        closeBeforeConfirm
        onConfirm={() => { void (mode === "delete" ? resetGame(appid) : restoreGameDefaults()); }}
      />,
    );
  };
  const toolOptions = [
    { data: FOLLOW_STEAM_COMPAT, label: t("compatibility.followSteam") },
    ...compatTools.map((tool) => ({ data: tool.id, label: tool.label })),
  ];
  const onSelectGlobalDefault = async (choice: any) => {
    if (switchingDefault) return;
    const name = String(choice);
    setSwitchingDefault(true);
    setRetryDefault(null);
    setProfileMessage("");
    try {
      await mutateAndSave(async () => {
        const oldTool = currentGlobalTool();
        const pinned = await pinnedToMissingTool();
        const installed = installedGames();
        const appids = Array.from(new Set([
          ...installed.filter((game) => !game.nonSteam).map((game) => game.appid),
          ...config.installedGames.filter((game) => !game.nonSteam).map((game) => game.appid),
          ...Object.keys(tweaksRef.current.games),
        ]));
        setWindowsCompatTool(name);
        try {
          await persistSettings({ windowsCompatTool: name });
        } catch (error) {
          setWindowsCompatTool(oldTool);
          throw error;
        }
        await migrateWindowsCompatTool(
          appids,
          oldTool,
          name,
          pinned,
        );
        persistHandledGames();
      });
    } catch (error) {
      setRetryDefault(name);
      setProfileMessage(t("gameSettings.updateError", { error: String(error) }));
    } finally {
      setSwitchingDefault(false);
    }
  };
  const selectableTools = new Map<string, CompatTool>();
  for (const tool of [...perGameTools, ...compatTools]) selectableTools.set(tool.id, tool);
  if (currentTool && currentTool !== USE_DEFAULT_COMPAT && currentTool !== FOLLOW_STEAM_COMPAT && !selectableTools.has(currentTool)) {
    selectableTools.set(currentTool, { id: currentTool, label: currentTool });
  }
  const toolLabel = (tool: string) => toolOptions.find((option) => option.data === tool)?.label || tool;
  const currentToolMissing = !!currentTool && currentTool !== USE_DEFAULT_COMPAT && currentTool !== FOLLOW_STEAM_COMPAT
    && toolInstalled(currentTool) === false;
  const perGameToolOptions = [
    { data: USE_DEFAULT_COMPAT, label: t("gameSettings.inherit", { value: toolOptions.find((option) => option.data === (game?.nonSteam ? FOLLOW_STEAM_COMPAT : activeGlobalTool))?.label || activeGlobalTool }) },
    { data: FOLLOW_STEAM_COMPAT, label: t("compatibility.followSteam") },
    ...Array.from(selectableTools.values()).map((tool) => ({ data: tool.id, label: tool.label })),
  ];
  const onSelectPerGameTool = async (choice: any) => {
    if (!game?.appid) return;
    const selection = String(choice);
    if (selection === USE_DEFAULT_COMPAT && !activeGlobalTool) return;
    const revision = ++toolRequest.current;
    pendingTool.current++;
    setCurrentTool(selection);
    setProfileMessage("");
    try {
      await mutateAndSave(async () => {
        const target = selection === USE_DEFAULT_COMPAT ? gameDefaultTool() : selection;
        const saved = currentSettings().steamCompatTool;
        if (!(await resolveCompatState(game.appid))) throw new Error("Steam compatibility settings are unavailable");
        await persistSettings({ steamCompatTool: selection });
        try {
          await selectCompatTool(game.appid, target, saved);
        } catch (error) {
          await persistSettings({ steamCompatTool: saved });
          throw error;
        }
        if (!game.nonSteam) {
          markCompatHandled(game.appid);
          persistHandledGames();
        }
      });
    } catch (error) {
      if (revision === toolRequest.current) {
        const state = await resolveCompatState(game.appid).catch(() => null);
        if (revision === toolRequest.current) {
          setCurrentTool(gameCompatSelection(currentSettings(), state, currentGlobalTool()));
          setProfileMessage(t("gameSettings.updateError", { error: String(error) }));
        }
      }
    } finally {
      pendingTool.current--;
      if (!pendingTool.current) setMappingVersion((version) => version + 1);
    }
  };

  const presets = config.fexProfiles || {};
  const presetEntries = Object.entries(presets);
  const storedProfile = values.fexProfile as string | undefined;
  const storedConfig = values.fexConfig as Record<string, string> | undefined;
  const hasPreset = !!(storedProfile && presets[storedProfile]);
  const isCustom = customSelected || (!hasPreset && !!storedConfig);
  const hdrLabels = { game: t("compatibility.hdrGame"), auto: t("compatibility.autoHdr"), off: t("compatibility.hdrOff") };
  const hdrDescriptions = { game: t("compatibility.hdrGameDescription"), auto: t("compatibility.autoHdrDescription"), off: t("compatibility.hdrOffDescription") };
  const inheritedHdr = !editingDefault && gameSettings.hdr === undefined;
  const hdrValue = hdrSelection(inheritedHdr ? tweaks.global.hdr : values.hdr, config.autoHdrSupported);
  const hdrOptions = [
    ...(!editingDefault ? [{ data: "", label: t("gameSettings.inherit", { value: hdrLabels[hdrSelection(tweaks.global.hdr, config.autoHdrSupported)] }) }] : []),
    ...hdrModes(config.autoHdrSupported).map((mode) => ({ data: mode, label: hdrLabels[mode] })),
  ];
  const inheritedFex = !editingDefault && !Object.prototype.hasOwnProperty.call(gameSettings, "fexProfile")
    && !Object.prototype.hasOwnProperty.call(gameSettings, "fexConfig");
  const fexValue = isCustom ? "custom" : hasPreset ? storedProfile! : "default";
  const fexConfig: Record<string, string> = (isCustom ? storedConfig : presets[fexValue]?.config) || presets.default?.config || {};
  const fexOptions = [
    ...(!editingDefault ? [{ data: "", label: t("gameSettings.inherit", { value: translateLabel(presets[tweaks.global.fexProfile || "default"]?.label || t("common.custom")) }) }] : []),
    ...presetEntries.map(([id, profile]) => ({ data: id, label: translateLabel(profile.label) })),
    { data: "custom", label: t("common.custom") },
  ];
  const latestFexConfig = (restoreSaved = false) => {
    const own = editingDefault ? tweaksRef.current.global : tweaksRef.current.games[game.appid] || {};
    const current = editingDefault ? own : { ...tweaksRef.current.global, ...own };
    return (restoreSaved && own.fexConfig) || presets[current.fexProfile || ""]?.config || current.fexConfig || presets.default?.config || {};
  };
  const onSelectFex = (id: any) => {
    if (id === "" && !editingDefault) {
      setCustomSelected(false);
      patchSettings({ fexProfile: undefined, fexConfig: undefined });
      return;
    }
    if (id === "custom") {
      setCustomSelected(true);
      patchSettings({ fexProfile: "custom", fexConfig: { ...latestFexConfig(true) } });
      return;
    }
    setCustomSelected(false);
    patchSettings({ fexProfile: id });
  };
  const setKnob = (key: string, on: boolean) => patchSettings({ fexProfile: "custom", fexConfig: { ...latestFexConfig(), [key]: on ? "1" : "0" } });
  const turnipDrivers = config.turnipDrivers || [];
  const turnipLabel = (driver: TurnipDriver) => {
    const name = driver.id === "stable" ? t("compatibility.turnipStable") : driver.label;
    return driver.version ? `${name} (${driver.version})` : name;
  };
  const turnipOptions = [
    ...(editingDefault ? [] : [{ data: "", label: t("common.useDefault") }]),
    ...turnipDrivers.map((driver) => ({ data: driver.id, label: turnipLabel(driver) })),
  ];
  const ownTurnip = (editingDefault ? tweaks.global : gameSettings).turnipDriver;
  const knownTurnip = (id: unknown) => turnipDrivers.some((driver) => driver.id === id);
  // A saved driver that is no longer installed launches on Stable, so show Stable.
  const turnipValue = knownTurnip(ownTurnip) ? String(ownTurnip) : editingDefault || ownTurnip ? "stable" : "";
  const thunks: Record<string, boolean> = advancedValues.thunks || {};
  const setThunk = (module: string, on: boolean) => patchAdvanced((current) => ({ thunks: { ...(current.thunks ?? tweaksRef.current.global.thunks), [module]: on } }));

  // Performance knobs: flat keys in the same merge as the FEX settings.
  // "" in a dropdown means unset (fall back to global default / built-in).
  const perf = config.perf;
  const presetIds = ["all", "auto", ...(perf?.corePresets || []).map((option) => option.data)];
  const corePresetOptions = (perf?.corePresets || [{ data: "all", label: "All Cores" }]).map((option) => ({ ...option, label: translateLabel(option.label) }));
  // An unset default launches on all cores under EEVDF.
  const defaultOption = (options: { data: any; label: string }[], value: unknown, unset: string) => {
    if (editingDefault) return { data: "", label: t("common.default") };
    const id = String(value ?? "");
    const label = id ? options.find((option) => String(option.data) === id)?.label ?? id : unset;
    return { data: "", label: t("gameSettings.inherit", { value: label }) };
  };
  const unsetCoresLabel = corePresetOptions.find((option) => option.data === "all")?.label || translateLabel("All Cores");
  const coreOptionsFor = (inherited: unknown, automatic = false) => [
    defaultOption([{ data: "auto", label: t("options.auto") }, ...corePresetOptions], inherited, unsetCoresLabel),
    ...(automatic ? [{ data: "auto", label: t("options.autoExperimental") }] : []),
    ...corePresetOptions,
    { data: "custom", label: t("common.custom") },
  ];
  const coreOptions = coreOptionsFor(tweaks.global.cores, true);
  const gsCoreOptions = coreOptionsFor(tweaks.global.gamescopeCores);
  const onOff = [{ data: true, label: t("options.on") }, { data: false, label: t("options.off") }];
  const redZone = Number(advancedValues.gamescopeRedZoneUs);
  const milliseconds = (value: number) => `${value.toFixed(2)} ms`;
  const redZoneOwn = draft.gamescopeRedZoneUs !== undefined;
  const pacingSelect = (key: string, label: TranslationKey, description: TranslationKey, options: { data: any; label: string }[] = onOff) => (
    <SelectEdit
      label={t(label)}
      description={t(description)}
      value={draft[key] ?? ""}
      options={editingDefault ? options : [defaultOption(options, tweaks.global[key], ""), ...options]}
      disabled={advancedSaving}
      onChange={(choice) => patchAdvanced({ [key]: choice === "" ? undefined : choice })}
    />
  );
  const coresValue = String(draft.cores ?? "");
  const coresIsCustom = customCores || (coresValue !== "" && !presetIds.includes(coresValue));
  const cpuCount = perf?.cpuCount || 8;
  const coresText = coresDraft ?? (presetIds.includes(coresValue) ? "" : coresValue);
  const coresError = coresIsCustom ? cpulistError(coresText, cpuCount) : "";
  const gsCoresValue = String(draft.gamescopeCores ?? "");
  const gsCoresIsCustom = customGsCores || (gsCoresValue !== "" && !presetIds.includes(gsCoresValue));
  const gsCoresText = gsCoresDraft ?? (presetIds.includes(gsCoresValue) ? "" : gsCoresValue);
  const gsCoresError = gsCoresIsCustom ? cpulistError(gsCoresText, cpuCount) : "";
  const onSelectCores = (choice: any) => {
    const id = String(choice);
    if (id === "custom") {
      setCustomCores(true);
      return;
    }
    setCustomCores(false);
    setCoresDraft(null);
    patchAdvanced({ cores: id || undefined });
  };
  const schedulerChoices = (perf?.schedulers || ["eevdf"]).map((name) => ({ data: name, label: name.toUpperCase() }));
  const schedulerOptions = [defaultOption(schedulerChoices, tweaks.global.scheduler, "EEVDF"), ...schedulerChoices];
  const restoreAdvanced = () => {
    if (advancedBusy.current || (editingDefault && !config.tweaksDefaults)) return;
    restoredAdvanced.current = true;
    setCustomCores(false);
    setCoresDraft(null);
    setCustomGsCores(false);
    setGsCoresDraft(null);
    setAdvancedDraft(editingDefault ? advancedSettings(config.tweaksDefaults!.global, true) : {});
  };
  // env merges per-entry; unchecking a default var stores a null tombstone
  const ownEnv = ((editingDefault ? tweaks.global.env : gameSettings.env) || {}) as Record<string, string | null>;
  const globalEnv = ((!editingDefault && tweaks.global.env) || {}) as Record<string, string>;
  const patchOwnEnv = (mutate: (next: Record<string, string | null>) => void) => {
    const current = editingDefault ? tweaksRef.current.global : tweaksRef.current.games[game.appid];
    const next = { ...current?.env } as Record<string, string | null>;
    mutate(next);
    patchSettings({ env: Object.keys(next).length ? next : undefined });
  };
  const saveEnvVar = (oldKey: string | null, key: string, value: string) => {
    patchOwnEnv((next) => {
      if (oldKey && oldKey !== key) delete next[oldKey];
      next[key] = value;
    });
  };
  const deleteEnvVar = (key: string) => {
    patchOwnEnv((next) => {
      delete next[key];
    });
  };
  const openEnvVar = (key: string | null) => {
    showArmadaModal(
      <EnvVarModal
        initialKey={key || ""}
        initialValue={key ? String(ownEnv[key] ?? "") : ""}
        presets={config.envPresets}
        known={resolveEnvValues(ownEnv, globalEnv)}
        onSave={(nextKey, nextValue) => saveEnvVar(key, nextKey, nextValue)}
        onDelete={key ? () => deleteEnvVar(key) : undefined}
      />,
    );
  };
  const restartWithTweaks = async () => {
    setReapplyStatus(t("compatibility.restartingGameMode"));
    try {
      await saveTweaksNow((current) => current);
      await restartGameMode();
    } catch (error) {
      setReapplyStatus(t("compatibility.restartError", { error: String(error) }));
    }
  };
  const confirmGameModeRestart = () => {
    showArmadaModal(
      <ArmadaConfirmModal
        title={t("compatibility.restartGameMode")}
        description={t("compatibility.restartGameModeDescription")}
        confirmText={t("compatibility.restartGameMode")}
        cancelText={t("common.later")}
        closeBeforeConfirm
        onConfirm={() => { void restartWithTweaks(); }}
      />,
    );
  };
  const cpuControls = (
    <>
      <SelectEdit label={t("compatibility.gameCpuCores")} description={t("compatibility.gameCpuCoresDescription")} value={coresIsCustom ? "custom" : coresValue} options={coreOptions} disabled={advancedSaving} onChange={onSelectCores} />
      {coresIsCustom ? (
        <TextEdit
          label={t("compatibility.customCoresDescription")}
          value={coresText}
          disabled={advancedSaving}
          onChange={(text) => {
            // Invalid drafts must never persist.
            setCoresDraft(text);
            if (!cpulistError(text, cpuCount)) patchAdvanced({ cores: text });
          }}
        />
      ) : null}
      {coresError ? <SupportingText className="armada-note-error">{coresError}</SupportingText> : null}
      {advancedValues.cores && advancedValues.cores !== "auto" ? (
        <ToggleRow
          label={t("compatibility.wineCpuTopology")}
          value={advancedValues.wineTopology !== false}
          disabled={advancedSaving}
          onChange={(on) => patchAdvanced({ wineTopology: on })}
        />
      ) : null}
    </>
  );
  const perfControls = (
    <>
      <SliderEdit
        label={t("compatibility.gameProcessPriority")}
        description={t("compatibility.processPriorityDescription")}
        value={advancedValues.nice ?? 0}
        min={-20} max={19} step={1}
        disabled={advancedSaving}
        onChange={(v) => patchAdvanced({ nice: v })}
      />
      <SelectEdit
        label={t("compatibility.gamescopeCpuCores")}
        value={gsCoresIsCustom ? "custom" : gsCoresValue}
        options={gsCoreOptions}
        disabled={advancedSaving}
        onChange={(choice) => {
          const id = String(choice);
          if (id === "custom") {
            setCustomGsCores(true);
            return;
          }
          setCustomGsCores(false);
          setGsCoresDraft(null);
          patchAdvanced({ gamescopeCores: id || undefined });
        }}
      />
      {gsCoresIsCustom ? (
        <TextEdit
          label={t("compatibility.customCores")}
          value={gsCoresText}
          disabled={advancedSaving}
          onChange={(text) => {
            setGsCoresDraft(text);
            if (!cpulistError(text, cpuCount)) patchAdvanced({ gamescopeCores: text });
          }}
        />
      ) : null}
      {gsCoresError ? <SupportingText className="armada-note-error">{gsCoresError}</SupportingText> : null}
      <SliderEdit
        label={t("compatibility.gamescopeProcessPriority")}
        description={t("compatibility.processPriorityDescription")}
        value={advancedValues.gamescopeNice ?? 0}
        min={-20} max={19} step={1}
        disabled={advancedSaving}
        onChange={(v) => patchAdvanced({ gamescopeNice: v })}
      />
      <SelectEdit
        label={t("compatibility.cpuScheduler")}
        value={String(draft.scheduler ?? "")}
        options={schedulerOptions}
        disabled={advancedSaving}
        onChange={(v) => patchAdvanced({ scheduler: String(v) || undefined })}
      />
      {editingDefault ? (
        <ToggleRow
          label={t("compatibility.vulkanRealtimeQueue")}
          value={!!advancedValues.gamescopeVulkanRealtime}
          disabled={advancedSaving}
          onChange={(enabled) => patchAdvanced({ gamescopeVulkanRealtime: enabled })}
        />
      ) : null}
      {pacingSelect("kernelWorkerCores", "compatibility.kernelWorkers", "compatibility.kernelWorkersDescription", [{ data: "auto", label: t("options.auto") }, ...onOff])}
    </>
  );
  const inheritedEnvEntries = Object.entries(globalEnv).filter(([key]) => typeof ownEnv[key] !== "string");
  const ownEnvEntries = Object.entries(ownEnv).filter(([, value]) => typeof value === "string") as [string, string][];
  const pacingControls = (
    <>
      {editingDefault ? null : (
        <SelectEdit
          label={t("compatibility.redZone")}
          description={t("compatibility.redZoneDescription")}
          value={redZoneOwn ? "custom" : ""}
          options={[defaultOption([], milliseconds(tweaks.global.gamescopeRedZoneUs / 1000), ""), { data: "custom", label: t("common.custom") }]}
          disabled={advancedSaving}
          onChange={(choice) => patchAdvanced({ gamescopeRedZoneUs: choice === "" ? undefined : redZone })}
        />
      )}
      {editingDefault || redZoneOwn ? (
        <SliderEdit
          label={t(editingDefault ? "compatibility.redZone" : "compatibility.redZoneTime")}
          description={redZone < RED_ZONE_US ? t("compatibility.redZoneShort") : editingDefault ? t("compatibility.redZoneDescription") : undefined}
          value={redZone / 1000}
          min={0} max={3} step={0.05}
          renderValue={milliseconds}
          disabled={advancedSaving}
          onChange={(value) => patchAdvanced({ gamescopeRedZoneUs: Math.round(value * 1000) })}
        />
      ) : null}
      {perf?.flipQueue ? pacingSelect("hardwareFlipQueue", "compatibility.flipQueue", "compatibility.flipQueueDescription") : null}
      {perf?.commitOnCpu ? pacingSelect("sameCoreDisplayCommit", "compatibility.sameCoreCommit", "compatibility.sameCoreCommitDescription") : null}
    </>
  );
  const envControls = (
    <>
      <ButtonRow variant="primary" layout="below" onClick={() => openEnvVar(null)}>
        {t("compatibility.addVariable")}
      </ButtonRow>
      {inheritedEnvEntries.map(([key, value]) => (
        <ToggleRow
          key={key}
          label={<LabelWithBadge badge={t("compatibility.globalVariable")}>{value ? `${key}=${value}` : key}</LabelWithBadge>}
          value={ownEnv[key] !== null}
          onChange={(on) => patchOwnEnv((next) => {
            if (on) delete next[key];
            else next[key] = null;
          })}
        />
      ))}
      {ownEnvEntries.map(([key, value]) => (
        <ButtonRow key={key} layout="below" onClick={() => openEnvVar(key)}>
          {editingDefault ? (
            <LabelWithBadge badge={t("compatibility.globalVariable")}>{value ? `${key}=${value}` : key}</LabelWithBadge>
          ) : (
            <div className="armada-truncated-label">{value ? `${key}=${value}` : key}</div>
          )}
        </ButtonRow>
      ))}
    </>
  );

  const closeAdvanced = () => {
    if (advancedBusy.current) return;
    const modal = advancedModal.current;
    advancedModal.current = null;
    setAdvancedDraft(null);
    modal?.Close();
  };
  const advancedPatch = advancedChanges(initialAdvanced.current, draft);
  const advancedDirty = Object.keys(advancedPatch).length > 0;
  const saveAdvanced = async () => {
    if (advancedBusy.current || !advancedDirty || gsCoresError || coresError) return;
    advancedBusy.current = true;
    setAdvancedAction("saving");
    setAdvancedError("");
    let restartRequired = false;
    try {
      await saveTweaksNow((current) => {
        const patch = { ...advancedPatch };
        if ("thunks" in patch && !restoredAdvanced.current) {
          const target = game ? current.games[game.appid] : current.global;
          const inherited = game ? current.global.thunks : undefined;
          const changed = advancedChanges(initialThunks.current, draft.thunks || {});
          patch.thunks = { ...(target?.thunks || inherited || {}), ...changed };
        }
        const next = patchGameSettings(current, game, patch);
        restartRequired = editingDefault
          && !!current.global.gamescopeVulkanRealtime !== !!next.global.gamescopeVulkanRealtime;
        return next;
      });
      markConfigFieldChange(setConfig, "tweaks", Object.keys(advancedPatch).map((key) => game ? ["games", game.appid, key] : ["global", key]));
      const running = runtimeGame?.appid;
      if (running && (!game || game.appid === running) && LIVE_PERF_KEYS.some((key) => key in advancedPatch)) {
        setAdvancedAction("applying");
        try {
          await reapplyPerf();
        } catch (error) {
          toaster.toast({ title: t("compatibility.advancedSettings"), body: t("compatibility.applyRunningGameError", { error: String(error) }) });
        }
      }
      advancedBusy.current = false;
      closeAdvanced();
      if (restartRequired) confirmGameModeRestart();
    } catch (error) {
      setAdvancedError(String(error));
    } finally {
      advancedBusy.current = false;
      setAdvancedAction(null);
    }
  };
  const advancedView = useModalView(
    <ArmadaModalRoot closeModal={closeAdvanced} onCancel={closeAdvanced} bAllowFullSize bCancelDisabled={advancedSaving} bDisableBackgroundDismiss={advancedSaving}>
      <ArmadaDialogHeader>{t("compatibility.advancedSettings")}</ArmadaDialogHeader>
      <ArmadaDialogBody>
        {advancedError ? <div role="alert"><SupportingText className="armada-note-error">{advancedError}</SupportingText></div> : null}
        <DialogControlsSection>
          <DialogControlsSectionHeader>{t("options.performance")}</DialogControlsSectionHeader>
          {cpuControls}
          {perfControls}
        </DialogControlsSection>
        <DialogControlsSection>
          <DialogControlsSectionHeader>{t("compatibility.hostThunks")}</DialogControlsSectionHeader>
          {thunkModules.map((thunk) => (
            <ToggleRow key={thunk.module} label={translateLabel(thunk.label)} value={thunks[thunk.module] !== false} disabled={advancedSaving} onChange={(value) => setThunk(thunk.module, value)} />
          ))}
        </DialogControlsSection>
        <DialogControlsSection>
          <DialogControlsSectionHeader>{t("compatibility.framePacing")}</DialogControlsSectionHeader>
          {pacingControls}
        </DialogControlsSection>
        {reapplyStatus ? <Field label={t("common.status")} description={reapplyStatus} bottomSeparator="none" /> : null}
      </ArmadaDialogBody>
      <ArmadaDialogFooter>
        <DialogButtonPrimary disabled={advancedSaving || !advancedDirty || !!gsCoresError || !!coresError} onClick={() => { void saveAdvanced(); }}>{advancedAction === "saving" ? t("common.saving") : advancedAction === "applying" ? t("common.applying") : t("common.saveChanges")}</DialogButtonPrimary>
        <DialogButton disabled={advancedSaving} onClick={closeAdvanced}>{t("common.cancel")}</DialogButton>
        <DialogButton disabled={advancedSaving || (editingDefault && !config.tweaksDefaults)} onClick={restoreAdvanced}>{t("common.resetToDefault")}</DialogButton>
      </ArmadaDialogFooter>
    </ArmadaModalRoot>,
  );
  useEffect(() => () => {
    const modal = advancedModal.current;
    advancedModal.current = null;
    modal?.Close();
  }, []);
  useEffect(() => {
    if (!profileEnabled || switchingProfile) closeAdvanced();
  }, [profileEnabled, switchingProfile]);
  const openAdvanced = () => {
    if (advancedModal.current) return;
    initialAdvanced.current = advancedSettings(editingDefault ? tweaksRef.current.global : tweaksRef.current.games[game!.appid] || {}, editingDefault);
    initialThunks.current = clone(thunks);
    restoredAdvanced.current = false;
    setCustomCores(false);
    setCoresDraft(null);
    setAdvancedDraft(clone(initialAdvanced.current));
    setCustomGsCores(false);
    setGsCoresDraft(null);
    setAdvancedError("");
    setReapplyStatus("");
    advancedModal.current = showArmadaModal(advancedView, undefined, {
      fnOnClose: () => {
        advancedModal.current = null;
        setAdvancedDraft(null);
      },
    });
  };

  return (
    <>
      {!editingDefault ? (
        <PanelSection>
          <ToggleRow
            label={t("gameSettings.usePerGame")}
            description={t("gameSettings.usePerGameDescription")}
            value={profileEnabled}
            disabled={!!resetting || changingProfile || switchingProfile}
            onChange={(enabled) => { void setGameProfileEnabled(enabled); }}
          />
        </PanelSection>
      ) : null}
      {profileMessage ? <SupportingText className="armada-note-error">{profileMessage}</SupportingText> : null}
      {profileEnabled && !switchingProfile ? (
        <PanelSection>
          {editingDefault ? (
            <>
              <SelectEdit
                label={t("compatibility.defaultProton")}
                value={globalTool || activeGlobalTool}
                options={toolOptions}
                onChange={onSelectGlobalDefault}
                disabled={switchingDefault}
                placeholder={globalToolMissing ? t("compatibility.chooseProton") : undefined}
                description={globalToolMissing
                  ? <span className="armada-note-error">{t("compatibility.missingTool", { tool: globalTool })}</span>
                  : activeGlobalTool === FOLLOW_STEAM_COMPAT ? t("compatibility.followSteamDescription") : undefined}
              />
              {retryDefault !== null ? <ButtonRow layout="below" disabled={switchingDefault} onClick={() => { void onSelectGlobalDefault(retryDefault); }}>{t("common.retry")}</ButtonRow> : null}
              {activeGlobalTool !== FOLLOW_STEAM_COMPAT ? (
                <ToggleRow
                  label={t("compatibility.applyToNewGames")}
                  value={tweaks.global.autoApplyCompat !== false}
                  onChange={(enabled) => {
                    setAutoApplyCompat(enabled);
                    patchSettings({ autoApplyCompat: enabled });
                  }}
                />
              ) : null}
              <SelectEdit label={t("compatibility.gameResolution")} value={defaultResolution} options={resolutionChoices(defaultResolution).map((option) => ({ ...option, label: translateLabel(option.label) }))} onChange={setSteamDefaultResolution} />
            </>
          ) : (
            <>
              <SelectEdit label={t("compatibility.tool")} value={currentTool} options={perGameToolOptions} onChange={onSelectPerGameTool}
                description={currentToolMissing
                  ? <span className="armada-note-error">{t("compatibility.toolNotInstalled", { tool: currentTool, fallback: toolLabel(gameDefaultTool()) })}</span>
                  : undefined} />
              <SelectEdit label={t("compatibility.gameResolution")} value={resolution} options={resolutionChoices(resolution).map((option) => ({
                ...option,
                label: option.data === "Default"
                  ? t("gameSettings.inherit", { value: defaultResolutionLabel })
                  : translateLabel(option.label),
              }))} onChange={setSteamResolution} />
            </>
          )}
          {config.hdrSupported ? (
            <SelectEdit
              label={t("compatibility.hdr")}
              description={hdrDescriptions[hdrValue]}
              value={inheritedHdr ? "" : hdrValue}
              options={hdrOptions}
              onChange={(mode) => patchSettings({ hdr: mode || undefined })}
            />
          ) : null}
          {resolutionMessage ? <Field className="armada-note-error" label={t("common.status")} description={resolutionMessage} bottomSeparator="none" /> : null}
          <SelectEdit label={t("compatibility.fexPreset")} value={inheritedFex ? "" : fexValue} options={fexOptions} onChange={onSelectFex} />
          {isCustom ? (
            <Subsection title={t("compatibility.fexSettings")}>
              {fexKnobs.map((knob) => (
                <ToggleRow key={knob.key} label={translateLabel(knob.label)} value={fexConfig[knob.key] === "1"} onChange={(value) => setKnob(knob.key, value)} />
              ))}
            </Subsection>
          ) : null}
          {turnipDrivers.length > 1 ? <Subsection title={t("compatibility.drivers")}>
            <SelectEdit label="Turnip" value={turnipValue} options={turnipOptions} onChange={id => patchSettings({ turnipDriver: String(id) || undefined })}
              description={turnipValue ? t(turnipValue.startsWith("user:") ? "compatibility.turnipUserNote" : "compatibility.turnipBuiltinNote") : undefined} />
          </Subsection> : null}
          <Subsection title={t("compatibility.environment")}>{envControls}</Subsection>
          <Subsection title={t("compatibility.advanced")}>
            <ButtonRow layout="below" bottomSeparator={editingDefault ? "none" : "standard"} onClick={openAdvanced}>{t("compatibility.advancedSettings")}</ButtonRow>
            {!editingDefault && <>
              <ButtonRow layout="below" disabled={!!resetting || changingProfile} onClick={() => confirmResetGame("reset")}>{t("common.resetToDefault")}</ButtonRow>
              <ButtonRow layout="below" disabled={!!resetting || changingProfile} bottomSeparator="none" onClick={() => confirmResetGame("delete")}>
                {resettingGame ? t("common.resetting") : t("gameLibrary.deleteConfig")}
              </ButtonRow>
            </>}
          </Subsection>
        </PanelSection>
      ) : null}
    </>
  );
}
