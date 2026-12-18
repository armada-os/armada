import assert from "node:assert/strict";
import test from "node:test";
import * as hdrLib from "../src/lib/hdr.ts";
import { runGameSettingsMutation } from "../src/lib/gameSettingsQueue.ts";
import { elements as allElements, type Element } from "./helpers/elements.ts";
import { loadModule } from "./helpers/loadModule.ts";
import * as envPresets from "../src/lib/envPresets.ts";
import { clone } from "../src/lib/util.ts";
import { markConfigFieldChange } from "../src/lib/configMutation.ts";

const FOLLOW_STEAM_COMPAT = "__steam_default__";
const USE_DEFAULT_COMPAT = "__armada_default__";
const games = [{ appid: "1", name: "First game" }, { appid: "2", name: "Second game" }];

interface Frame {
  slots: any[];
  effects: Map<number, { dependencies: any[]; cleanup?: () => void }>;
  active: boolean;
}

function containsText(value: any, text: string): boolean {
  if (value === text) return true;
  if (Array.isArray(value)) return value.some((child) => containsText(child, text));
  return !!value && typeof value === "object" && containsText(value.props?.children, text);
}
function setup(overrides: Record<string, any> = {}, loadTab = false, startOnList = false, steamNames: Record<number, string> = {}) {
  const installations = new Map<number, boolean>();
  const library = { installedGames: () => clone(games) };
  let config: any = {
    installedGames: clone(games), game: games[0], selectedGame: games[0],
    tweaks: { global: { windowsCompatTool: FOLLOW_STEAM_COMPAT, fexProfile: "default" }, games: { "1": { enabled: true } } },
    fexProfiles: { default: { label: "Default", config: { Multiblock: "1" } }, fast: { label: "Fast", config: { Multiblock: "0" } } },
    protonDefaults: ["stable"], envPresets: [], turnipDrivers: [],
    ...overrides,
  };
  if (startOnList && !("selectedGame" in overrides)) config.selectedGame = null;
  const modals: Element[] = [];
  const modalEntries: Array<{ element: Element; open: boolean; Close: () => void }> = [];
  const modalTrees: any[] = [];
  const advancedWrites: any[] = [];
  let advancedResponse: () => Promise<void> = async () => {};
  const reapplyCalls: number[] = [];
  let reapplyResponse: () => Promise<void> = async () => {};
  const toasts: any[] = [];
  const resolutionWrites: Array<[number, string]> = [];
  const resetPolicyCalls: string[] = [];
  const compatRepairs: string[] = [];
  // Games whose saved Steam pin names a missing tool.
  const danglingPins = new Map<string, string | null | Promise<string | null>>();
  const launchOptions = new Map<string, string>();
  const resolutions = new Map<number, string | Promise<string>>();
  const compatStates = new Map<string, any>();
  const compatListeners = new Map<string, Set<(state: any) => void>>();
  const frames = new Map<string, Frame>();
  let frame: Frame;
  let cursor = 0;
  let tree: any;
  let globalResolution = "Native";
  let pendingEffects: Array<() => void> = [];
  let pendingLayoutEffects: Array<() => void> = [];
  let rootMounted = true;
  let initialState: any;
  const { promise: initialGate, resolve: releaseInitial } = Promise.withResolvers<void>();
  let initialRequest: Promise<any>;
  const initialValues = new Map<string, any>();
  const setConfig = (value: any) => { config = typeof value === "function" ? value(config) : value; };
  const saveTweaksNow = async (update: (current: any) => any) => {
    advancedWrites.push(clone(update(config.tweaks)));
    await advancedResponse();
    config = { ...config, tweaks: update(config.tweaks) };
    return config;
  };
  const componentNames = ["DialogBody", "DialogButton", "DialogControlsSection", "DialogControlsSectionHeader", "DialogFooter", "Dropdown", "Field", "Focusable", "PanelSection", "TextField"];
  const element = (type: Element["type"], props: any, key?: string) => ({ type, props, key });
  const effectHook = (pending: () => Array<() => void>) => (effect: () => (() => void) | undefined, dependencies: any[]) => {
    const owner = frame;
    const index = cursor++;
    const previous = owner.effects.get(index);
    if (previous && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return;
    pending().push(() => {
      previous?.cleanup?.();
      owner.effects.set(index, { dependencies, cleanup: effect() });
    });
  };
  const react = {
    useCallback: (callback: any, dependencies: any[]) => {
      const index = cursor++;
      const previous = frame.slots[index];
      if (!previous || !dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) frame.slots[index] = { callback, dependencies };
      return frame.slots[index].callback;
    },
    useState: (initial: any) => {
      const owner = frame;
      const index = cursor++;
      if (!(index in owner.slots)) owner.slots[index] = typeof initial === "function" ? initial() : initial;
      return [owner.slots[index], (value: any) => {
        if (owner.active) owner.slots[index] = typeof value === "function" ? value(owner.slots[index]) : value;
      }];
    },
    useRef: (initial: any) => {
      const index = cursor++;
      if (!(index in frame.slots)) frame.slots[index] = { current: initial };
      return frame.slots[index];
    },
    useEffect: effectHook(() => pendingEffects),
    useLayoutEffect: effectHook(() => pendingLayoutEffects),
    useSyncExternalStore: (subscribe: (listener: () => void) => () => void, getSnapshot: () => any) => {
      react.useEffect(() => subscribe(() => {}), [subscribe]);
      return getSnapshot();
    },
  };

  const backendState = loadModule("hooks/useBackendState.ts", { react }, { window: { document: { hidden: false, addEventListener: () => {}, removeEventListener: () => {} }, addEventListener: () => {}, removeEventListener: () => {}, setInterval: () => 1, clearInterval: () => {} } });
  const useInitialState = (read: () => Promise<any>, ...args: any[]) => {
    const gated = react.useCallback(() => {
      const request = initialGate.then(read);
      initialRequest ??= request;
      return request;
    }, [read]);
    initialState = backendState.useBackendState(gated, ...args);
    return initialState;
  };
  const apps = {
    GetResolutionOverrideForApp: async (appid: number) => resolutions.get(appid) ?? "Default",
    SetAppResolutionOverride: async (appid: number, value: string) => { resolutionWrites.push([appid, value]); resolutions.set(appid, value); },
    RegisterForAppOverviewChanges: () => ({ unregister: () => {} }),
  };
  const removedTools = new Set<string>();
  const compat = {
    FOLLOW_STEAM_COMPAT, USE_DEFAULT_COMPAT,
    defaultWindowsCompatTool: () => "stable",
    getProtonTools: async () => [{ id: "stable", label: "Stable" }, { id: "preview", label: "Preview" }],
    getAppCompatTools: async () => [],
    subscribeCompatState: (appid: string, listener: (state: any) => void) => {
      const listeners = compatListeners.get(appid) || new Set();
      compatListeners.set(appid, listeners);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    resolveCompatState: async (appid: string) => compatStates.get(appid) ?? { tool: "", priority: 0 },
    compatSelection: (state: any, defaultTool: string) => !state.tool || state.priority < 250
      ? FOLLOW_STEAM_COMPAT : state.tool === defaultTool ? USE_DEFAULT_COMPAT : state.tool,
    specifyCompatTool: async (appid: string, tool: string) => {
      compatStates.set(appid, { tool: tool === FOLLOW_STEAM_COMPAT ? "" : tool, priority: tool && tool !== FOLLOW_STEAM_COMPAT ? 250 : 0 });
    },
    persistHandledGames: (save: (appids: string[]) => Promise<unknown>) => save([]), markCompatHandled: () => {},
    danglingCompatPin: async (appid: string) => danglingPins.has(appid) ? await danglingPins.get(appid) : "",
    setAutoApplyCompat: () => {}, setWindowsCompatTool: () => {},
    setGameCompatProfiles: () => {},
    updateGameCompatProfile: () => {},
    migrateWindowsCompatTool: async () => {},
    repairGameCompat: async (appid: string) => { compatRepairs.push(appid); },
    resetCompatToolToDefault: async (appid: string) => {
      if (!config.installedGames.some((game: any) => game.appid === appid && game.nonSteam)) compatStates.set(appid, { tool: "", priority: 0 });
      return "";
    },
    snapshotGameCompat: async (id: string) => {
      const before = compatStates.get(id);
      return async () => { compatStates.set(id, before); };
    },
    resetLaunchOptionsForGame: async (id: string, mode: string) => {
      const before = launchOptions.get(id);
      resetPolicyCalls.push(id);
      const shortcut = config.installedGames.some((game: any) => game.appid === id && game.nonSteam);
      if (!shortcut) launchOptions.set(id, "default");
      else if (mode === "reset") launchOptions.set(id, "wrapped " + before);
      return async () => { if (before === undefined) launchOptions.delete(id); else launchOptions.set(id, before); };
    },
    resolveProfileAppids: async (appids: string[]) => appids,
  };
  const steamSettings = {
    getGlobalResolution: () => globalResolution,
    setGlobalResolution: async (value: string) => { globalResolution = value; return value; },
    getGameResolution: (appid: string) => apps.GetResolutionOverrideForApp(Number(appid)),
    setGameResolution: (appid: string, value: string) => apps.SetAppResolutionOverride(Number(appid), value),
  };

  const gamePolicy = loadModule("lib/gameSettings.ts", { "./steamCompat": compat, "./steamSettings": steamSettings });
  const saves = loadModule("lib/configSaveQueue.ts", {});
  const queue = loadModule("lib/gameSettingsQueue.ts", {});
  const advanced = loadModule("lib/advancedSettings.ts", { "./util": { clone } });

  const steamGames = loadModule("lib/games.ts", {
    "@decky/ui": { Router: {} },
    "./steamCompat": { isManagedType: (type: number) => type === 1 },
    "../i18n": { t: (key: string) => key },
  }, { window: { appStore: { GetAppOverviewByAppID: (appid: number) => ({
    app_type: 1,
    display_name: steamNames[appid],
    GetPerClientData: () => installations.has(appid) ? { installed: installations.get(appid) } : undefined,
  }) } } });
  const modalView = loadModule("components/useModalView.tsx", { react });
  const exports = loadModule("tabs/Compatibility.tsx", (id: string) => {
    if (id === "react") return react;
    if (id === "@decky/api") return { toaster: { toast: (toast: any) => { toasts.push(toast); } } };
    if (id === "@decky/ui") return { ...Object.fromEntries(componentNames.map((name) => [name, name])), DialogButtonPrimary: "DialogButton", Marquee: "Marquee" };
    if (id === "../components/modalFocusView") return { showArmadaModal: (modal: Element, _parent: unknown, options?: { fnOnClose?: () => void }) => {
      const entry = { element: modal, open: true, Close: () => {
        if (!entry.open) return;
        entry.open = false;
        options?.fnOnClose?.();
      } };
      modals.push(modal);
      modalEntries.push(entry);
      return entry;
    } };
    if (id === "../components/widgets") return {
      ...Object.fromEntries(["ButtonRow", "ControlRow", "LabelWithBadge", "NoticeSection", "SectionDescription", "SearchEdit", "SelectEdit", "SliderEdit", "SupportingText", "TextEdit", "ToggleRow"].map((name) => [name, name])),
      Subsection: ({ title, children }: any) => element("Fragment", { children: [
        element("div", { className: "armada-subheader", role: "heading", "aria-level": 3, children: title }), children,
      ] }),
    };
    if (id === "../components/ArmadaModalRoot") return { ArmadaConfirmModal: "ArmadaConfirmModal", ArmadaModalRoot: "ArmadaModalRoot", ArmadaDialogBody: "DialogBody", ArmadaDialogHeader: "ArmadaDialogHeader", ArmadaDialogFooter: "ArmadaDialogFooter" };
    if (id === "../components/useModalView") return modalView;
    if (id === "../components/LoadingState") return { LoadingState: "LoadingState" };
    if (id === "../components/GameMaintenance") return { GameMaintenanceButton: "GameMaintenanceButton" };
    if (id === "../hooks/useBackendState") return { useBackendState: useInitialState };
    if (id === "../i18n") return {
      t: (key: string, values?: Record<string, string>) => values ? `${key}:${Object.values(values).join(":")}` : key,
      translateLabel: (label: string) => label, getCurrentLocale: () => "en",
    };
    if (id === "../lib/util") return { clone };
    if (id === "../lib/envPresets") return envPresets;
    if (id === "../lib/hdr") return hdrLib;
    if (id === "../lib/steamLibrary") return library;
    if (id === "../lib/games") return steamGames;
    if (id === "../lib/steamCompat") return compat;
    if (id === "../lib/removedComponents") return { isRemovedComponent: (_kind: string, tool: string) => removedTools.has(tool) };
    if (id === "../lib/gameSettings") return gamePolicy;
    if (id === "../lib/gameSettingsQueue") return queue;
    if (id === "../lib/configMutation") return { markConfigFieldChange };
    if (id === "../lib/configSaveQueue") return saves;
    if (id === "../lib/scrollRegion") return { findScrollParent: () => null };
    if (id === "../lib/advancedSettings") return advanced;
    if (id === "../lib/steamSettings") return steamSettings;
    if (id === "../backend") return {
      getCompatMappedAppids: async () => [], saveCompatApplied: async () => {},
      reapplyPerf: async () => { reapplyCalls.push(advancedWrites.length); await reapplyResponse(); return {}; }, restartGameMode: async () => {},
    };
  }, { window: { SteamClient: { Apps: apps }, setTimeout, clearTimeout }, setTimeout, clearTimeout });

  const initialHook = loadModule("hooks/useGameSettingsState.ts", (id: string) => {
    if (id === "react") return react;
    if (id === "../lib/steamCompat") return compat;
    if (id === "../lib/gameSettingsQueue") return queue;
    if (id === "../lib/configSaveQueue") return saves;
    if (id === "../lib/steamSettings") return steamSettings;
    if (id === "./useBackendState") return { useBackendState: useInitialState };
    throw Error(id);
  }, { window: { SteamClient: { Apps: apps } } });
  function LoadedSettings() {
    const state = initialHook.useGameSettingsState(config, { current: null }, true);
    return element(exports.Compatibility, { config, setConfig, saveTweaksNow, state });
  }
  function render() {
    const mounted = new Set<string>();
    const expand = (node: any, path: string): any => {
      if (Array.isArray(node)) return node.map((child, index) => expand(child, `${path}/${index}`));
      if (!node || typeof node !== "object") return node;
      if (typeof node.type === "function") {
        const identity = `${path}/${node.type.name}/${node.key || ""}`;
        mounted.add(identity);
        frame = frames.get(identity) || { slots: [], effects: new Map(), active: true };
        frames.set(identity, frame);
        cursor = 0;
        return { ...node, rendered: expand(node.type(node.props), `${identity}/rendered`) };
      }
      return { ...node, props: { ...node.props, children: expand(node.props?.children, `${path}/children`) } };
    };
    const selected = config.selectedGame;
    const initial = {
      compatTools: [{ id: "stable", label: "Stable" }, { id: "preview", label: "Preview" }],
      globalResolution,
      policy: selected ? { resolution: resolutions.get(Number(selected.appid)) || "Default", tools: [], state: compatStates.get(selected.appid) || { tool: "", priority: 0 } } : null,
    };
    const target = selected?.appid || "";
    if (!initialValues.has(target)) initialValues.set(target, initial);
    tree = rootMounted ? expand(element(loadTab ? LoadedSettings : exports.GameSettingsContent, { config, setConfig, saveTweaksNow, initial: initialValues.get(target), state: initialState }), "root") : null;
    const layoutEffects = pendingLayoutEffects;
    pendingLayoutEffects = [];
    for (const effect of layoutEffects) effect();
    modalEntries.forEach((entry, index) => {
      modalTrees[index] = entry.open ? expand({ ...entry.element, props: { ...entry.element.props, closeModal: entry.Close } }, `modal/${index}`) : null;
    });
    for (const [identity, owner] of frames) {
      if (mounted.has(identity)) continue;
      owner.active = false;
      for (const effect of owner.effects.values()) effect.cleanup?.();
      frames.delete(identity);
    }
    const effects = pendingEffects;
    pendingEffects = [];
    for (const effect of effects) effect();
    return tree;
  }
  function editor(appid: string | null) {
    const node = allElements(tree).find((node) => typeof node.type === "function"
      && Object.prototype.hasOwnProperty.call(node.props, "saveTweaksNow") && Object.prototype.hasOwnProperty.call(node.props, "game") && (node.props.game?.appid ?? null) === appid);
    assert.ok(node, `Missing settings editor for ${appid ?? "defaults"}`);
    return node;
  }
  function control(appid: string | null, type: string, label: string) {
    const node = allElements(editor(appid).rendered).find((node) => node.type === type
      && (containsText(node.props.label, label) || containsText(node.props.children, label)));
    assert.ok(node, `Missing ${type}: ${label}`);
    return node;
  }
  function modalControl(type: string, label?: string, index = modalEntries.length - 1) {
    const node = allElements(modalTrees[index]).find((node) => node.type === type
      && (label === undefined || containsText(node.props.label, label) || containsText(node.props.children, label)));
    assert.ok(node, `Missing modal ${type}: ${label}`);
    return node;
  }
  render();
  return {
    library, render, editor, control, modalControl, modals, removedTools, resolutions, compatStates, resolutionWrites, resetPolicyCalls, compatRepairs, danglingPins, launchOptions, apps, compat, setConfig, advancedWrites,
    setGlobalResolution: (value: string) => { globalResolution = value; },
    notifyCompat: (appid: string, state: any) => { for (const listener of compatListeners.get(appid) || []) listener(state); },
    refreshInitial: () => initialState.refresh(),
    loadInitial: async () => { releaseInitial(); await initialRequest.catch(() => {}); await new Promise((resolve) => setImmediate(resolve)); render(); },
    confirmDeleteAll: () => {
      const button = allElements(tree).find((node) => node.type === "ButtonRow" && containsText(node.props.children, "gameLibrary.deleteAll"));
      assert.ok(button);
      button.props.onClick();
      modals.at(-1)!.props.onConfirm();
    },
    respondAdvanced: (response: () => Promise<void>) => { advancedResponse = response; },
    respondReapply: (response: () => Promise<void>) => { reapplyResponse = response; },
    reapplyCalls, toasts,
    get config() { return config; },
    setInstalled: (appid: number, installed: boolean) => { installations.set(appid, installed); render(); },
    elements: () => allElements(tree),
    modalElements: (index = modalEntries.length - 1) => allElements(modalTrees[index]),
    modalOpen: (index = modalEntries.length - 1) => modalEntries[index]?.open ?? false,
    closeModal: (index = modalEntries.length - 1) => { modalEntries[index].Close(); render(); },
    unmount: () => { rootMounted = false; render(); },
    select: (appid: string) => {
      const back = allElements(tree).find((node) => node.type === "ButtonRow" && node.props.children === "gameLibrary.back");
      back?.props.onClick();
      render();
      if (!appid) return;
      const row = allElements(tree).find((node) => node.props["data-game-target"] === appid)?.props.children;
      if (row) row.props.onClick();
      else setConfig((current: any) => ({ ...current, selectedGame: games.find((game) => game.appid === appid) }));
      render();
    },
    openDefault: () => {
      const back = allElements(tree).find((node) => node.type === "ButtonRow" && node.props.children === "gameLibrary.back");
      back?.props.onClick();
      render();
      const button = allElements(tree).find((node) => node.type === "ButtonRow" && node.props.children === "gameSettings.editDefaults");
      button!.props.onClick();
      render();
    },
    settle: async () => {
      await new Promise((resolve) => setImmediate(resolve));
      render();
      await new Promise((resolve) => setImmediate(resolve));
      render();
    },
  };
}

test("HDR follows display capability and stays below resolution only for active profiles", () => {
  const app = setup({ hdrSupported: false, autoHdrSupported: false });
  const hdrControls = () => app.elements().filter((node) => node.type === "SelectEdit" && node.props.label === "compatibility.hdr");
  assert.equal(hdrControls().length, 0);
  app.setConfig((current: any) => ({ ...current, hdrSupported: true }));
  app.render();
  const controls = allElements(app.editor("1").rendered).filter((node) => node.type === "SelectEdit" || node.type === "ToggleRow");
  const resolution = controls.indexOf(app.control("1", "SelectEdit", "compatibility.gameResolution"));
  const hdr = app.control("1", "SelectEdit", "compatibility.hdr");
  assert.equal(controls[resolution + 1], hdr);
  assert.deepEqual(Array.from(hdr.props.options, (option: any) => option.data), ["", "game", "off"]);
  assert.equal(hdr.props.description, "compatibility.hdrGameDescription");
  app.setConfig((current: any) => ({ ...current, autoHdrSupported: true }));
  app.render();
  assert.deepEqual(Array.from(app.control("1", "SelectEdit", "compatibility.hdr").props.options, (option: any) => option.data), ["", "game", "auto", "off"]);
  app.setConfig((current: any) => ({ ...current, tweaks: { ...current.tweaks,
    games: { ...current.tweaks.games, "1": { enabled: false } },
  } }));
  app.render();
  assert.equal(hdrControls().length, 0);
  app.unmount();
});

test("HDR defaults are inherited and a game can override and return to them", () => {
  const app = setup({ hdrSupported: true, autoHdrSupported: true, tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT, hdr: "game" },
    games: { "1": { enabled: true, nice: -5 }, "2": { enabled: true } },
  } });
  const hdr = (appid: string | null) => app.control(appid, "SelectEdit", "compatibility.hdr").props;
  app.openDefault();
  assert.equal(hdr(null).value, "game");
  hdr(null).onChange("off");
  app.render();
  assert.equal(app.config.tweaks.global.hdr, "off");
  app.select("1");
  assert.equal(hdr("1").value, "");
  assert.equal(hdr("1").options[0].label, "gameSettings.inherit:compatibility.hdrOff");
  assert.equal(hdr("1").description, "compatibility.hdrOffDescription");
  hdr("1").onChange("auto");
  app.render();
  assert.equal(hdr("1").description, "compatibility.autoHdrDescription");
  hdr("1").onChange("game");
  app.render();
  assert.equal(hdr("1").value, "game");
  assert.equal(hdr("1").description, "compatibility.hdrGameDescription");
  assert.equal(app.config.tweaks.games["1"].hdr, "game");
  assert.equal(app.config.tweaks.global.hdr, "off");
  hdr("1").onChange("");
  app.render();
  assert.equal(hdr("1").value, "");
  assert.equal("hdr" in app.config.tweaks.games["1"], false);
  assert.equal(app.config.tweaks.games["1"].nice, -5);
  app.select("2");
  assert.equal("hdr" in app.config.tweaks.games["2"], false);
  app.unmount();
});

test("HDR modes the display or the app does not know show as set by game", () => {
  const app = setup({ hdrSupported: true, autoHdrSupported: false, tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT, hdr: "auto" },
    games: { "1": { enabled: true, hdr: "bogus" } },
  } });
  const hdr = app.control("1", "SelectEdit", "compatibility.hdr").props;
  assert.equal(hdr.value, "game");
  assert.equal(hdr.options[0].label, "gameSettings.inherit:compatibility.hdrGame");
  app.unmount();
});

test("Advanced CPU pickers name the inherited default for games", () => {
  const perf = { governors: [], schedulers: ["eevdf", "lavd"], cpuCount: 8, corePresets: [
    { data: "all", label: "All Cores" }, { data: "prime", label: "Prime Cores (6-7)" }] };
  const app = setup({ perf, tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT, cores: "prime", gamescopeCores: "0,1", scheduler: null },
    games: { "1": { enabled: true } },
  } });
  const firstLabel = (label: string) => app.modalControl("SelectEdit", label).props.options[0].label;
  app.control("1", "ButtonRow", "compatibility.advancedSettings").props.onClick();
  app.render();
  assert.equal(app.modalControl("SelectEdit", "compatibility.gameCpuCores").props.value, "");
  assert.equal(firstLabel("compatibility.gameCpuCores"), "gameSettings.inherit:Prime Cores (6-7)");
  assert.equal(firstLabel("compatibility.gamescopeCpuCores"), "gameSettings.inherit:0,1");
  assert.equal(firstLabel("compatibility.cpuScheduler"), "gameSettings.inherit:EEVDF");
  app.closeModal();
  app.setConfig((current: any) => ({ ...current, tweaks: { ...current.tweaks,
    global: { ...current.tweaks.global, cores: null, scheduler: "lavd" } } }));
  app.render();
  app.control("1", "ButtonRow", "compatibility.advancedSettings").props.onClick();
  app.render();
  assert.equal(firstLabel("compatibility.gameCpuCores"), "gameSettings.inherit:All Cores");
  assert.equal(firstLabel("compatibility.cpuScheduler"), "gameSettings.inherit:LAVD");
  app.closeModal();
  app.openDefault();
  app.control(null, "ButtonRow", "compatibility.advancedSettings").props.onClick();
  app.render();
  assert.equal(firstLabel("compatibility.gameCpuCores"), "common.default");
  assert.equal(firstLabel("compatibility.cpuScheduler"), "common.default");
  app.unmount();
});

test("Advanced Save applies CPU cores, priority and scheduler to the running game it affects", async () => {
  const running = { appid: "1", name: "Game 1" };
  const app = setup({ game: running, tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT },
    games: { "1": { enabled: true }, "2": { enabled: true } },
  } });
  const open = (appid: string | null) => {
    if (appid === null) app.openDefault();
    else app.select(appid);
    app.control(appid, "ButtonRow", "compatibility.advancedSettings").props.onClick();
    app.render();
  };
  const save = async () => {
    app.modalControl("DialogButton", "common.saveChanges").props.onClick();
    await app.settle();
  };
  open("1");
  assert.deepEqual(app.modalElements().filter((node) => node.type === "DialogButton").map((node) => node.props.children),
    ["common.saveChanges", "common.cancel", "common.resetToDefault"]);
  app.modalControl("SelectEdit", "compatibility.gameCpuCores").props.onChange("all");
  app.render();
  await save();
  assert.equal(app.config.tweaks.games["1"].cores, "all");
  assert.deepEqual(app.reapplyCalls, [1], "applied once, after the save");
  assert.equal(app.modalOpen(), false);

  open("1");
  app.modalControl("ToggleRow", "Host Vulkan").props.onChange(false);
  app.render();
  await save();
  assert.equal(app.reapplyCalls.length, 1, "thunks only take effect at launch");

  open("1");
  app.modalControl("SelectEdit", "compatibility.cpuScheduler").props.onChange("cosmos");
  app.render();
  await save();
  assert.equal(app.config.tweaks.games["1"].scheduler, "cosmos");
  assert.equal(app.reapplyCalls.length, 2, "cosmos drops the hard CPU mask");

  open("2");
  app.modalControl("SliderEdit", "compatibility.gameProcessPriority").props.onChange(-5);
  app.render();
  await save();
  assert.equal(app.config.tweaks.games["2"].nice, -5);
  assert.equal(app.reapplyCalls.length, 2, "another game is running");

  open(null);
  app.modalControl("SliderEdit", "compatibility.gameProcessPriority").props.onChange(-3);
  app.render();
  await save();
  assert.equal(app.reapplyCalls.length, 3, "defaults reach the running game");

  app.respondReapply(async () => { throw new Error("no running game to re-apply"); });
  open("1");
  app.modalControl("SliderEdit", "compatibility.gameProcessPriority").props.onChange(-7);
  app.render();
  await save();
  assert.equal(app.config.tweaks.games["1"].nice, -7, "the save stands when applying fails");
  assert.equal(app.modalOpen(), false);
  assert.equal(app.toasts.at(-1).body, "compatibility.applyRunningGameError:Error: no running game to re-apply");

  app.setConfig((current: any) => ({ ...current, game: null }));
  app.respondReapply(async () => {});
  open("1");
  app.modalControl("SliderEdit", "compatibility.gameProcessPriority").props.onChange(-2);
  app.render();
  await save();
  assert.equal(app.reapplyCalls.length, 4, "nothing to apply with no game running");
  app.unmount();
});

const variablePresets = [
  { name: "COMMON_OPTION", description: "A documented choice", options: [{ data: "on", label: "On" }, { data: "off", label: "Off" }] },
  { name: "COMMON_TEXT", description: "A documented text value", example: "example" },
];

test("Advanced Cancel and Back discard drafts, and target changes and unmount close the editor", () => {
  const app = setup({ tweaks: { global: { windowsCompatTool: FOLLOW_STEAM_COMPAT }, games: { "1": { enabled: true }, "2": { enabled: true } } } });
  app.control("1", "ButtonRow", "compatibility.advancedSettings").props.onClick();
  app.render();
  app.control("1", "ButtonRow", "compatibility.advancedSettings").props.onClick();
  assert.equal(app.modals.length, 1);
  app.modalControl("ToggleRow", "Host Vulkan").props.onChange(false);
  app.render();
  app.closeModal();
  assert.equal(app.modalOpen(), false);
  app.control("1", "ButtonRow", "compatibility.advancedSettings").props.onClick();
  app.render();
  assert.equal(app.modalControl("ToggleRow", "Host Vulkan").props.value, true);
  app.modalControl("ToggleRow", "Host OpenGL").props.onChange(false);
  app.render();
  app.modalControl("ArmadaModalRoot").props.onCancel();
  app.render();
  assert.equal(app.modalOpen(), false);
  app.control("1", "ButtonRow", "compatibility.advancedSettings").props.onClick();
  app.render();
  assert.equal(app.modalControl("ToggleRow", "Host OpenGL").props.value, true);
  app.select("2");
  assert.equal(app.modalOpen(), false);
  app.control("2", "ButtonRow", "compatibility.advancedSettings").props.onClick();
  app.render();
  assert.equal(app.modalControl("ToggleRow", "Host Vulkan").props.value, true);
  app.unmount();
  assert.equal(app.modalOpen(), false);
  assert.equal(app.config.tweaks.games["2"].thunks, undefined);
  assert.equal(app.config.tweaks.games["1"].thunks, undefined);
  assert.equal(app.advancedWrites.length, 0);
});

test("Advanced Restore clears only its own overrides after Save and preserves inline settings", async () => {
  const performance = { cores: "0-1", wineTopology: false, nice: -5, gamescopeCores: "2-3", gamescopeNice: -2, scheduler: "eevdf" };
  const app = setup({ tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT, cores: "all", nice: -1 },
    games: { "1": { enabled: true, ...performance, env: { LOCAL_OPTION: "1" }, thunks: { Vulkan: false }, turnipDriver: "preview" } },
  } });
  app.control("1", "ButtonRow", "compatibility.advancedSettings").props.onClick();
  app.render();
  assert.equal(app.modalControl("SelectEdit", "compatibility.gameCpuCores").props.value, "custom");
  assert.equal(app.modalControl("TextEdit", "compatibility.customCoresDescription").props.value, "0-1");
  assert.equal(app.modalControl("ToggleRow", "compatibility.wineCpuTopology").props.value, false);
  assert.equal(app.config.tweaks.games["1"].cores, "0-1");
  app.modalControl("DialogButton", "common.resetToDefault").props.onClick();
  app.render();
  assert.equal(app.config.tweaks.games["1"].nice, -5);
  assert.equal(app.config.tweaks.games["1"].thunks.Vulkan, false);
  assert.equal(app.advancedWrites.length, 0);
  app.modalControl("DialogButton", "common.saveChanges").props.onClick();
  await app.settle();
  for (const key of ["nice", "gamescopeCores", "gamescopeNice", "scheduler", "thunks", "cores", "wineTopology"]) {
    assert.equal(key in app.config.tweaks.games["1"], false, key);
  }
  assert.equal(app.config.tweaks.games["1"].turnipDriver, "preview");
  assert.equal(app.config.tweaks.games["1"].env.LOCAL_OPTION, "1");
  assert.equal(app.config.tweaks.games["1"].enabled, true);
  assert.equal(app.config.tweaks.global.nice, -1);
  assert.equal(app.modalOpen(), false);
});

test("failed Advanced saves retain the draft and retries merge current state without duplicate saves", async () => {
  const app = setup();
  app.respondAdvanced(async () => { throw new Error("write failed"); });
  app.control("1", "ButtonRow", "compatibility.advancedSettings").props.onClick();
  app.render();
  app.modalControl("ToggleRow", "Host Vulkan").props.onChange(false);
  app.render();
  app.modalControl("DialogButton", "common.saveChanges").props.onClick();
  await app.settle();
  assert.equal(app.modalOpen(), true);
  assert.equal(app.modalControl("ToggleRow", "Host Vulkan").props.value, false);
  assert.equal(app.config.tweaks.games["1"].thunks, undefined);
  assert.ok(app.modalElements().some((node) => node.type === "SupportingText" && node.props.children === "Error: write failed"));
  let release!: () => void;
  app.respondAdvanced(() => new Promise<void>((resolve) => { release = resolve; }));
  const save = app.modalControl("DialogButton", "common.saveChanges").props.onClick;
  save();
  save();
  app.render();
  assert.equal(app.advancedWrites.length, 2);
  assert.equal(app.modalControl("DialogButton", "common.cancel").props.disabled, true);
  assert.equal(app.modalControl("DialogButton", "common.resetToDefault").props.disabled, true);
  app.modalControl("ArmadaModalRoot").props.onCancel();
  assert.equal(app.modalOpen(), true);
  app.setConfig((current: any) => ({ ...current, sshEnabled: true, tweaks: { ...current.tweaks, games: {
    ...current.tweaks.games, "1": { ...current.tweaks.games["1"], nice: -7, env: { NEW_OPTION: "1" } }, "2": { nice: -4 },
  } } }));
  app.render();
  release();
  await app.settle();
  assert.equal(app.modalOpen(), false);
  assert.equal(app.config.tweaks.games["1"].thunks.Vulkan, false);
  assert.equal(app.config.tweaks.games["1"].env.NEW_OPTION, "1");
  assert.equal(app.config.tweaks.games["1"].nice, -7);
  assert.equal(app.config.tweaks.games["2"].nice, -4);
  assert.equal(app.config.sshEnabled, true);
});

test("single-game reset cannot replay the cached native policy into the main panel", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT },
    games: { "1": { enabled: true, steamCompatTool: "preview", steamResolution: "960x540" } },
  } }, true);
  app.compatStates.set("1", { tool: "preview", priority: 250 });
  app.resolutions.set(1, "960x540");
  await app.loadInitial();
  await app.settle();
  const publish = app.elements().find((node) => typeof node.type === "function" && node.type.name === "GameSettingsContent")!.props.onPolicyChange;
  app.control("1", "ButtonRow", "gameLibrary.deleteConfig").props.onClick();
  app.modals.at(-1)!.props.onConfirm();
  await app.settle();
  publish({ resolution: "Default", selection: "preview", tools: [{ id: "late-tool", label: "Late tool" }] });
  app.render();
  await app.settle();
  assert.equal(app.config.tweaks.games["1"], undefined);
  assert.equal(app.config.selectedGame, null);
  assert.ok(app.elements().some((node) => node.props.children === "gameLibrary.empty"));
});

test("default settings open from the game library and Back returns to the list", () => {
  const app = setup({ game: null, selectedGame: undefined }, false, true);
  const button = app.elements().find((node) => node.type === "ButtonRow" && node.props.children === "gameSettings.editDefaults");
  assert.ok(button);
  button.props.onClick();
  app.setConfig((current: any) => ({ ...current, game: games[0] }));
  app.render();
  assert.ok(app.editor(null));
  assert.ok(app.elements().some((node) => node.type === "ButtonRow" && node.props.children === "gameLibrary.back"));
  assert.equal(app.elements().some((node) => node.props.children === "gameSettings.defaultsDescription"), false);
  assert.equal(app.elements().some((node) => node.props.game?.appid === "1" && "saveTweaksNow" in node.props), false);
  const scope = app.elements().find((node) => node.type === "Focusable" && node.props.onCancelButton);
  assert.ok(scope);
  scope.props.onCancelButton({ preventDefault() {}, stopPropagation() {} });
  app.render();
  assert.ok(app.elements().some((node) => node.type === "ButtonRow" && node.props.children === "gameSettings.editDefaults"));
});

test("the launch notice only appears in a configuration while a game is running", () => {
  const app = setup({ game: null, selectedGame: games[0] }, false, true);
  assert.equal(app.elements().some((node) => node.type === "NoticeSection"), false);
  app.setConfig((current: any) => ({ ...current, game: games[1] }));
  app.render();
  assert.equal(app.elements().some((node) => node.type === "NoticeSection"), true);
  app.select("");
  assert.equal(app.elements().some((node) => node.type === "NoticeSection"), false);
  app.openDefault();
  assert.equal(app.elements().some((node) => node.type === "NoticeSection"), true);
  app.setConfig((current: any) => ({ ...current, game: null }));
  app.render();
  assert.equal(app.elements().some((node) => node.type === "NoticeSection"), false);
});

test("Game Settings offers Create or Edit for the viewed game, with a running-game fallback", async () => {
  const app = setup({ game: games[1], viewedGame: games[0], selectedGame: undefined, tweaks: { global: {}, games: {} } });
  const currentSection = () => app.elements().find((node) => node.type === "PanelSection" && containsText(node.props.title, "gameLibrary.current"));
  const assertNotInstalled = () => {
    const section = currentSection();
    const label = section?.props.title.props.children.find((node: any) => node?.type === "LabelWithBadge");
    assert.equal(label?.props.badge, "gameLibrary.notInstalled");
    assert.equal(label?.props.inline, true);
    assert.ok(!allElements(section).some((node) => node.type === "ButtonRow"));
  };
  const action = (label: string, game: (typeof games)[number]) => {
    const section = currentSection();
    assert.ok(allElements(section).some((node) => node.props["data-game-target"] === `current:${game.appid}`));
    const button = allElements(section).find((node) => node.type === "ButtonRow" && node.props.children === label);
    assert.ok(button);
    return button;
  };
  assert.ok(app.elements().some((node) => node.props.children === "gameLibrary.empty"));
  app.setConfig((current: any) => ({ ...current, viewedGame: { ...games[0], installed: false } }));
  app.render();
  assertNotInstalled();
  app.setConfig((current: any) => ({ ...current, viewedGame: { ...games[0], installed: true } }));
  app.render();
  app.compatStates.set("1", { tool: "preview", priority: 250 });
  app.resolutions.set(1, "960x540");
  app.launchOptions.set("1", "CUSTOM=1 %command% --user-option");
  action("gameLibrary.createTitle", games[0]).props.onClick();
  assert.equal(app.modals.at(-1)!.props.title, "gameLibrary.createTitle");
  assert.equal(app.config.selectedGame, undefined);
  app.setInstalled(1, false);
  app.modals.at(-1)!.props.onConfirm();
  assert.equal(app.config.selectedGame, undefined);
  app.setInstalled(1, true);
  action("gameLibrary.createTitle", games[0]).props.onClick();
  app.modals.at(-1)!.props.onConfirm();
  await app.settle();
  assert.equal(app.config.tweaks.games["1"].enabled, true);
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, "preview");
  assert.equal(app.config.tweaks.games["1"].steamResolution, "960x540");
  assert.equal(app.compatStates.get("1").tool, "preview");
  assert.deepEqual(app.resolutionWrites, []);
  assert.equal(app.launchOptions.get("1"), "CUSTOM=1 %command% --user-option");
  assert.ok(app.editor("1"));

  const scope = app.elements().find((node) => node.type === "Focusable" && node.props.onCancelButton);
  assert.ok(scope);
  let consumed = 0;
  scope.props.onCancelButton({ preventDefault: () => consumed++, stopPropagation: () => consumed++ });
  assert.equal(consumed, 2);
  app.setConfig((current: any) => ({ ...current, viewedGame: null }));
  app.render();
  assert.equal(app.config.selectedGame, null);
  action("gameLibrary.createTitle", games[1]);

  app.setConfig((current: any) => ({ ...current, viewedGame: { ...games[0], installed: false } }));
  app.render();
  assertNotInstalled();
  app.setConfig((current: any) => ({ ...current, game: games[0], viewedGame: null }));
  app.render();
  const confirmationCount = app.modals.length;
  action("gameLibrary.editTitle", games[0]).props.onClick();
  app.render();
  assert.equal(app.modals.length, confirmationCount);
  assert.ok(app.editor("1"));
});

test("the configuration list, search and editor use Steam's localized title", () => {
  const localizedName = "Título localizado";
  const app = setup({}, false, true, { 1: localizedName });
  const search = app.elements().find((node) => node.type === "SearchEdit");
  assert.ok(search);
  search.props.onChange(localizedName);
  app.render();
  const listRow = () => app.elements().find((node) => node.props["data-game-target"] === "1");
  const row = listRow();
  assert.ok(allElements(row).some((node) => node.props.className === "armada-game-name" && node.props.children === localizedName));
  app.setInstalled(1, false);
  assert.equal(listRow(), undefined);
  app.setInstalled(1, true);
  const button = allElements(listRow()).find((node) => node.type === "DialogButton");
  assert.ok(button);
  button.props.onGamepadFocus();
  app.render();
  app.render();
  assert.ok(allElements(listRow()).some((node) => node.type === "Marquee" && node.props.children === localizedName));
  button.props.onGamepadBlur();
  app.render();
  assert.ok(!allElements(listRow()).some((node) => node.type === "Marquee"));
  app.select("1");
  const heading = app.elements().find((node) => node.props.className === "armada-game-heading");
  assert.ok(allElements(heading).some((node) => node.props.className === "armada-game-name" && node.props.children === localizedName));
});

test("search shows an empty message for each game group", () => {
  const app = setup({}, false, true);
  const search = app.elements().find((node) => node.type === "SearchEdit");
  assert.ok(search);
  search.props.onChange("no matching game");
  app.render();
  assert.equal(app.elements().filter((node) => node.type === "SupportingText" && node.props.children === "gameLibrary.noResults").length, 2);
  assert.ok(app.elements().some((node) => node.type === "ButtonRow" && node.props.children === "gameSettings.editDefaults"));
});

test("the add-game picker confirms before creating a profile", () => {
  const app = setup({}, false, true);
  const add = app.elements().find((node) => node.type === "ButtonRow" && node.props.children === "gameLibrary.add");
  assert.ok(add);
  add.props.onClick();
  app.render();
  const row = app.modalElements().find((node) => node.type === "DialogButton" && node.props.children?.props?.game?.appid === "2");
  assert.ok(row);
  row.props.onClick();
  assert.equal(app.modals.at(-1)!.props.title, "gameLibrary.createTitle");
  assert.equal(app.config.tweaks.games["2"], undefined);
});

test("restoring defaults keeps the game profile and clears its overrides", async () => {
  const app = setup({ tweaks: { global: {}, games: { "1": { enabled: true, fexProfile: "fast", nice: -5, steamCompatTool: "preview", steamResolution: "960x540" } } } }, false, true);
  const row = app.elements().find((node) => node.type === "DialogButton" && node.props.children?.props?.game?.appid === "1");
  assert.ok(row);
  row.props.onClick();
  app.render();
  app.launchOptions.set("1", "--custom");
  app.control("1", "ButtonRow", "common.resetToDefault").props.onClick();
  assert.match(app.modals.at(-1)!.props.description, /resetGameDescription/);
  assert.equal(app.launchOptions.get("1"), "--custom");
  app.modals.at(-1)!.props.onConfirm();
  await app.settle();
  assert.equal(app.launchOptions.get("1"), "default");
  assert.equal(app.config.tweaks.games["1"].enabled, true);
  assert.equal(app.config.tweaks.games["1"].fexProfile, undefined);
  assert.equal(app.config.tweaks.games["1"].nice, undefined);
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, USE_DEFAULT_COMPAT);
  assert.equal(app.config.tweaks.games["1"].steamResolution, "Default");
  assert.ok(app.editor("1"));
});

test("resetting a game returns to the list only after a successful save", async () => {
  const app = setup({}, false, true);
  const row = app.elements().find((node) => node.type === "DialogButton" && node.props.children?.props?.game?.appid === "1");
  assert.ok(row);
  row.props.onClick();
  app.render();
  app.respondAdvanced(async () => { throw new Error("save failed"); });
  app.control("1", "ButtonRow", "gameLibrary.deleteConfig").props.onClick();
  assert.match(app.modals.at(-1)!.props.description, /deleteGameDescription/);
  app.modals.at(-1)!.props.onConfirm();
  await app.settle();
  assert.ok(app.editor("1"));
  assert.ok(app.config.tweaks.games["1"]);
  app.respondAdvanced(async () => {});
  app.control("1", "ButtonRow", "gameLibrary.deleteConfig").props.onClick();
  app.modals.at(-1)!.props.onConfirm();
  await app.settle();
  assert.equal(app.config.tweaks.games["1"], undefined);
  assert.equal(app.elements().some((node) => typeof node.type === "function" && node.props.game?.appid === "1" && "saveTweaksNow" in node.props), false);
});

test("reset all targets saved active profiles, including uninstalled games", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT },
    games: { "1": { enabled: true }, "3": { enabled: true }, "4": { enabled: false, nice: -5 } },
  } }, false, true);
  app.confirmDeleteAll();
  await app.settle();
  assert.deepEqual(app.resetPolicyCalls.sort(), ["1", "3"]);
  assert.deepEqual(app.resolutionWrites.sort((a, b) => a[0] - b[0]), [[1, "Default"], [3, "Default"]]);
  assert.deepEqual(Object.keys(app.config.tweaks.games), []);
});

test("delete all also removes profiles for apps Steam no longer knows, without touching Steam for them", async () => {
  const app = setup({ tweaks: { global: {}, games: { "1": { enabled: true }, "3": { enabled: true } } } }, false, true);
  app.compat.resolveProfileAppids = async () => ["1"];
  app.confirmDeleteAll();
  await app.settle();
  assert.deepEqual(Object.keys(app.config.tweaks.games), []);
  assert.deepEqual(app.resolutionWrites, [[1, "Default"]]);
  assert.deepEqual(app.resetPolicyCalls, ["1"]);
  assert.equal(app.elements().some((node) => String(node.props.children).includes("gameSettings.updateError")), false);
});

test("delete all restores Steam settings for profiles that cannot be deleted", async () => {
  for (const failNative of [true, false]) {
    const app = setup({ tweaks: { global: {}, games: { "1": { enabled: true }, "2": { enabled: true } } } }, false, true);
    app.compatStates.set("1", { tool: "preview", priority: 250 });
    app.launchOptions.set("1", "custom");
    app.resolutions.set(1, "960x540");
    if (failNative) {
      const write = app.apps.SetAppResolutionOverride;
      app.apps.SetAppResolutionOverride = async (id, value) => {
        await write(id, value);
        if (id === 1 && value === "Default") throw new Error("resolution rejected");
      };
    } else app.respondAdvanced(async () => { throw new Error("configuration not saved"); });
    app.confirmDeleteAll();
    await app.settle();
    assert.deepEqual(Object.keys(app.config.tweaks.games), failNative ? ["1"] : ["1", "2"]);
    assert.equal(app.compatStates.get("1").tool, "preview");
    assert.equal(app.launchOptions.get("1"), "custom");
    assert.equal(app.resolutions.get(1), "960x540");
    assert.ok(app.elements().some((node) => String(node.props.children).includes(failNative ? "resolution rejected" : "configuration not saved")));
  }
});

test("reset all preserves a profile added while its save is pending", async () => {
  const app = setup({}, false, true);
  let release!: () => void;
  app.respondAdvanced(() => new Promise<void>((resolve) => { release = resolve; }));
  app.confirmDeleteAll();
  await new Promise((resolve) => setImmediate(resolve));
  app.setConfig((current: any) => ({ ...current, tweaks: { ...current.tweaks, games: { ...current.tweaks.games, "2": { enabled: true, nice: -5 } } } }));
  release();
  await app.settle();
  assert.equal(app.config.tweaks.games["1"], undefined);
  assert.equal(app.config.tweaks.games["2"].nice, -5);
});

test("profile toggles preserve Steam overrides and restore them when reenabling", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT, fexProfile: "default" },
    games: { "1": { fexProfile: "fast", nice: -5, steamCompatTool: "preview", steamResolution: "960x540" }, "2": { scheduler: "lavd" } },
  } });
  app.resolutions.set(1, "960x540");
  app.compatStates.set("1", { tool: "preview", priority: 250 });
  await app.settle();
  assert.equal(app.control("1", "ToggleRow", "gameSettings.usePerGame").props.value, true);
  app.control("1", "ToggleRow", "gameSettings.usePerGame").props.onChange(false);
  await app.settle();
  assert.equal(app.config.tweaks.games["1"].enabled, false);
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, "preview");
  assert.equal(app.config.tweaks.games["1"].steamResolution, "960x540");
  assert.equal(app.config.tweaks.games["1"].fexProfile, "fast");
  assert.equal(app.config.tweaks.games["2"].scheduler, "lavd");
  assert.equal(app.control("1", "ToggleRow", "gameSettings.usePerGame").props.value, false);
  assert.equal(allElements(app.editor("1").rendered).some((node) => node.type === "SelectEdit"), false);
  app.openDefault();
  app.control(null, "SelectEdit", "compatibility.fexPreset").props.onChange("custom");
  app.select("1");
  app.control("1", "ToggleRow", "gameSettings.usePerGame").props.onChange(true);
  await app.settle();
  assert.equal(app.config.tweaks.games["1"].enabled, true);
  assert.equal(app.control("1", "ToggleRow", "gameSettings.usePerGame").props.value, true);
  assert.equal(app.config.tweaks.games["1"].nice, -5);
  assert.equal(app.config.tweaks.global.fexProfile, "custom");
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, "preview");
  assert.equal(app.control("1", "SelectEdit", "compatibility.gameResolution").props.value, "960x540");
});

test("late per-game toggle responses change the original target without replacing another game or newer defaults", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT, fexProfile: "default" },
    games: { "1": { fexProfile: "fast" }, "2": { nice: -2 } },
  } });
  let finish!: (value: string) => void;
  app.resolutions.set(1, new Promise((resolve) => { finish = resolve; }));
  app.control("1", "ToggleRow", "gameSettings.usePerGame").props.onChange(false);
  app.openDefault();
  app.control(null, "SelectEdit", "compatibility.fexPreset").props.onChange("custom");
  app.select("2");
  finish("1280x720");
  await app.settle();
  assert.equal(app.config.selectedGame.appid, "2");
  assert.equal(app.config.tweaks.games["1"].enabled, false);
  assert.equal(app.config.tweaks.games["1"].steamResolution, "1280x720");
  assert.equal(app.config.tweaks.games["2"].nice, -2);
  assert.equal(app.config.tweaks.games["2"].enabled, undefined);
  assert.equal(app.config.tweaks.global.fexProfile, "custom");
});

test("reset waits for pending native saves instead of allowing them to recreate a deleted profile", async () => {
  const app = setup();
  await app.settle();
  const { promise: pending, resolve: release } = Promise.withResolvers<void>();
  const write = app.apps.SetAppResolutionOverride;
  app.apps.SetAppResolutionOverride = async (appid, value) => {
    if (value === "1280x720") await pending;
    await write(appid, value);
  };
  const saving = app.control("1", "SelectEdit", "compatibility.gameResolution").props.onChange("1280x720");
  app.control("1", "ButtonRow", "gameLibrary.deleteConfig").props.onClick();
  app.modals.at(-1)!.props.onConfirm();
  release();
  await saving;
  await app.settle();
  assert.equal(app.config.tweaks.games["1"], undefined);
  assert.equal(app.resolutions.get(1), "Default");
  assert.ok(app.elements().some((node) => node.props.children === "gameLibrary.empty"));
});

test("an explicit Proton equal to the global choice stays selected through refresh and later global changes", async () => {
  const app = setup({ tweaks: { global: { windowsCompatTool: "stable" }, games: { "1": { enabled: true } } } });
  const selecting = app.control("1", "SelectEdit", "compatibility.tool").props.onChange("stable");
  app.render();
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, "stable");
  await selecting;
  await app.settle();
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, "stable");
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, "stable");
  app.setConfig((current: any) => ({ ...current, tweaks: { ...current.tweaks, global: { ...current.tweaks.global, windowsCompatTool: "preview" } } }));
  await app.settle();
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, "stable");
  app.select("2");
  app.select("1");
  await app.settle();
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, "stable");
  assert.equal(app.elements().some((node) => node.type === "LoadingState"), false);
});

test("a selected game's inherited Proton stays stable while a global migration is pending with real cached policy state", async () => {
  const app = setup({ installedGames: [], tweaks: { global: { windowsCompatTool: "stable" }, games: { "1": { enabled: true }, "3": { enabled: false } } } }, true);
  app.compatStates.set("1", { tool: "stable", priority: 250 });
  await app.loadInitial();
  await app.settle();
  const { promise: pending, resolve: release } = Promise.withResolvers<void>();
  let migrated: string[] = [];
  app.compat.migrateWindowsCompatTool = async (appids, _old, next) => {
    migrated = Array.from(appids);
    await pending;
    const state = { tool: next, priority: 250 };
    app.compatStates.set("1", state);
    app.notifyCompat("1", state);
  };
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, USE_DEFAULT_COMPAT);
  app.select("");
  await app.settle();
  app.openDefault();
  await app.settle();
  const changing = app.control(null, "SelectEdit", "compatibility.defaultProton").props.onChange("preview");
  app.select("1");
  await app.settle();
  assert.deepEqual(migrated.sort(), ["1", "2", "3"]);
  release();
  await changing;
  await app.settle();
  app.select("1");
  await app.settle();
  assert.equal(app.config.tweaks.global.windowsCompatTool, "preview");
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, USE_DEFAULT_COMPAT);
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, undefined);
});

test("retry after a library read failure migrates from the original Proton default", async () => {
  const app = setup({ tweaks: { global: { windowsCompatTool: "stable" }, games: {} } });
  app.openDefault();
  const read = app.library.installedGames;
  app.library.installedGames = () => { throw new Error("library loading"); };
  const migrations: Array<[string | string[], string]> = [];
  app.compat.migrateWindowsCompatTool = async (_ids, old, next) => { migrations.push([old, next]); };
  await app.control(null, "SelectEdit", "compatibility.defaultProton").props.onChange("preview");
  await app.settle();
  assert.equal(app.config.tweaks.global.windowsCompatTool, "stable");
  assert.equal(app.advancedWrites.length, 0);
  assert.deepEqual(migrations, []);
  app.library.installedGames = read;
  app.control(null, "ButtonRow", "common.retry").props.onClick();
  await app.settle();
  assert.equal(JSON.stringify(migrations), JSON.stringify([[["stable"], "preview"]]));
  assert.equal(app.config.tweaks.global.windowsCompatTool, "preview");
});

test("a failed global Proton update offers a working Retry action and clears it after propagation succeeds", async () => {
  const app = setup({ tweaks: { global: { windowsCompatTool: "stable" }, games: {} } });
  app.openDefault();
  let attempts = 0;
  app.compat.migrateWindowsCompatTool = async () => { if (++attempts === 1) throw new Error("native propagation failed"); };
  await app.control(null, "SelectEdit", "compatibility.defaultProton").props.onChange("preview");
  await app.settle();
  assert.ok(app.control(null, "ButtonRow", "common.retry"));
  app.control(null, "ButtonRow", "common.retry").props.onClick();
  await app.settle();
  assert.equal(attempts, 2);
  assert.equal(app.config.tweaks.global.windowsCompatTool, "preview");
  assert.equal(allElements(app.editor(null).rendered).some((node) => node.type === "ButtonRow" && node.props.children === "common.retry"), false);
});

test("failed native metadata saves restore Proton, resolution and toggle state before reporting errors", async () => {
  const app = setup({ tweaks: { global: { windowsCompatTool: FOLLOW_STEAM_COMPAT }, games: {
    "1": { enabled: true, steamCompatTool: "stable", steamResolution: "Native" },
  } } });
  app.compatStates.set("1", { tool: "stable", priority: 250 });
  app.resolutions.set(1, "Native");
  await app.settle();
  app.respondAdvanced(async () => { throw new Error("metadata save failed"); });
  await app.control("1", "SelectEdit", "compatibility.tool").props.onChange("preview");
  await app.settle();
  assert.equal(app.compatStates.get("1").tool, "stable");
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, "stable");
  await app.control("1", "SelectEdit", "compatibility.gameResolution").props.onChange("960x540");
  await app.settle();
  assert.equal(app.resolutions.get(1), "Native");
  assert.equal(app.control("1", "SelectEdit", "compatibility.gameResolution").props.value, "Native");
  app.control("1", "ToggleRow", "gameSettings.usePerGame").props.onChange(false);
  await app.settle();
  assert.equal(app.config.tweaks.games["1"].enabled, true);
  assert.equal(app.compatStates.get("1").tool, "stable");
  assert.equal(app.resolutions.get(1), "Native");
  assert.equal(app.control("1", "ToggleRow", "gameSettings.usePerGame").props.value, true);
});

test("external Steam Proton and resolution changes update the active profile", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: "stable" },
    games: { "1": { enabled: true, steamCompatTool: "stable", steamResolution: "Native", env: { CUSTOM: "1" } } },
  } }, true);
  app.compatStates.set("1", { tool: "stable", priority: 250 });
  app.resolutions.set(1, "Native");
  await app.loadInitial();
  await app.settle();
  app.compatStates.set("1", { tool: "preview", priority: 250 });
  app.notifyCompat("1", { tool: "preview", priority: 250 });
  app.resolutions.set(1, "1920x1080");
  await app.refreshInitial();
  await app.settle();
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, "preview");
  const resolution = app.control("1", "SelectEdit", "compatibility.gameResolution").props;
  assert.equal(resolution.value, "1920x1080");
  assert.ok(resolution.options.some((option: any) => option.data === "1920x1080" && option.label === "1920x1080"));
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, "preview");
  assert.equal(app.config.tweaks.games["1"].steamResolution, "1920x1080");
  assert.deepEqual(app.config.tweaks.games["1"].env, { CUSTOM: "1" });
  app.select("");
  app.select("1");
  await app.settle();
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, "preview");
  assert.equal(app.control("1", "SelectEdit", "compatibility.gameResolution").props.value, "1920x1080");
});

test("a saved Proton that is gone stays listed as not installed and cannot be picked", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: "stable" },
    games: { "1": { enabled: true, steamCompatTool: "gone" } },
  } }, true);
  app.compatStates.set("1", { tool: "", priority: 0 });
  // Steam still saves the pin to the removed tool.
  app.danglingPins.set("1", "gone");
  await app.loadInitial();
  await app.settle();
  const picker = () => app.control("1", "SelectEdit", "compatibility.tool").props;
  assert.equal(picker().value, "gone");
  assert.ok(picker().options.some((option: any) => option.data === "gone" && option.label === "compatibility.toolNotInstalled:gone"));
  app.removedTools.add("preview");
  app.render();
  assert.equal(picker().options.some((option: any) => option.data === "preview"), false);
  await picker().onChange("gone");
  await picker().onChange("preview");
  await app.settle();
  assert.equal(JSON.stringify(app.compatStates.get("1")), JSON.stringify({ tool: "", priority: 0 }));
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, "gone");
});

test("Steam updates preserve inactive profile drafts and inherited selections", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT },
    games: { "1": { enabled: false, steamCompatTool: "preview", steamResolution: "960x540" } },
  } }, true);
  app.compatStates.set("1", { tool: "", priority: 0 });
  app.resolutions.set(1, "Default");
  await app.loadInitial();
  await app.settle();
  app.notifyCompat("1", { tool: "stable", priority: 250 });
  app.resolutions.set(1, "Native");
  await app.refreshInitial();
  await app.settle();
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, "preview");
  assert.equal(app.config.tweaks.games["1"].steamResolution, "960x540");
});

test("disabling a profile preserves Steam changes made since the last refresh", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: "stable" },
    games: { "1": { enabled: true, steamCompatTool: "stable", steamResolution: "Native" } },
  } }, true);
  app.compatStates.set("1", { tool: "stable", priority: 250 });
  app.resolutions.set(1, "Native");
  await app.loadInitial();
  await app.settle();
  app.compatStates.set("1", { tool: "preview", priority: 250 });
  app.resolutions.set(1, "1920x1080");
  app.control("1", "ToggleRow", "gameSettings.usePerGame").props.onChange(false);
  await app.settle();
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, "preview");
  assert.equal(app.config.tweaks.games["1"].steamResolution, "1920x1080");
  app.control("1", "ToggleRow", "gameSettings.usePerGame").props.onChange(true);
  await app.settle();
  assert.equal(app.compatStates.get("1").tool, "preview");
  assert.equal(app.resolutions.get(1), "1920x1080");
});

test("unavailable Steam resolution reads do not replace saved settings", async () => {
  const app = setup({ tweaks: { global: {}, games: { "1": { enabled: true, steamResolution: "960x540" } } } }, true);
  app.apps.GetResolutionOverrideForApp = async () => { throw new Error("unavailable"); };
  await app.loadInitial();
  await app.settle();
  assert.equal(app.config.tweaks.games["1"].steamResolution, "960x540");
  assert.equal(app.control("1", "SelectEdit", "compatibility.gameResolution").props.value, "960x540");
});

test("global resolution refresh updates the default selector and inherited label", async () => {
  const app = setup({}, true);
  await app.loadInitial();
  await app.settle();
  app.setGlobalResolution("1920x1080");
  await app.refreshInitial();
  await app.settle();
  const options = app.control("1", "SelectEdit", "compatibility.gameResolution").props.options;
  assert.equal(options.find((option: any) => option.data === "Default").label, "gameSettings.inherit:1920x1080");
  app.select("");
  await app.settle();
  app.openDefault();
  await app.settle();
  assert.equal(app.control(null, "SelectEdit", "compatibility.gameResolution").props.value, "1920x1080");
});

test("native game refresh waits for a pending save and still reflects external resolution changes", async () => {
  const app = setup({}, true);
  await app.loadInitial();
  await app.settle();
  let release!: () => void;
  app.respondAdvanced(() => new Promise<void>((resolve) => { release = resolve; }));
  app.control("1", "ToggleRow", "gameSettings.usePerGame").props.onChange(false);
  await app.settle();
  let reads = 0;
  const read = app.compat.resolveCompatState;
  app.compat.resolveCompatState = async (appid: string) => { reads++; return read(appid); };
  const refreshed = app.refreshInitial();
  await app.settle();
  assert.equal(reads, 0);
  release();
  await refreshed;
  await app.settle();
  assert.ok(reads > 0);
  app.setConfig((current: any) => ({ ...current, tweaks: { ...current.tweaks, games: { "1": { enabled: true } } } }));
  app.resolutions.set(1, "1280x720");
  await app.refreshInitial();
  await app.settle();
  assert.equal(app.control("1", "SelectEdit", "compatibility.gameResolution").props.value, "1280x720");
});

test("consecutive FEX and thunk changes merge the latest target before React renders", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT, fexProfile: "custom", fexConfig: { TSOEnabled: "0", X87ReducedPrecision: "0" }, thunks: { Vulkan: true, GL: true } },
    games: { "1": { enabled: true, fexProfile: "custom", fexConfig: { TSOEnabled: "0", X87ReducedPrecision: "0" } } },
  } });
  for (const target of ["1", null]) {
    if (!target) app.openDefault();
    const tso = app.control(target, "ToggleRow", "TSO Enabled").props.onChange;
    const x87 = app.control(target, "ToggleRow", "X87 Reduced Precision").props.onChange;
    tso(true);
    x87(true);
    const settings = target ? app.config.tweaks.games[target] : app.config.tweaks.global;
    assert.equal(settings.fexConfig.TSOEnabled, "1");
    assert.equal(settings.fexConfig.X87ReducedPrecision, "1");
    app.render();
    app.control(target, "ButtonRow", "compatibility.advancedSettings").props.onClick();
    app.render();
    const vulkan = app.modalControl("ToggleRow", "Host Vulkan").props.onChange;
    const gl = app.modalControl("ToggleRow", "Host OpenGL").props.onChange;
    vulkan(false);
    gl(false);
    app.render();
    assert.equal(app.modalControl("ToggleRow", "Host Vulkan").props.value, false);
    assert.equal(app.modalControl("ToggleRow", "Host OpenGL").props.value, false);
    app.modalControl("DialogButton", "common.saveChanges").props.onClick();
    await app.settle();
    const saved = target ? app.config.tweaks.games[target] : app.config.tweaks.global;
    assert.equal(saved.thunks.Vulkan, false);
    assert.equal(saved.thunks.GL, false);
  }
});

test("explicit per-game settings stay separate from later defaults and a cleared game selection", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT, fexProfile: "fast", cores: "all", env: { EXAMPLE: "1" } },
    games: { "1": { enabled: true } },
  } });
  app.control("1", "ButtonRow", "compatibility.advancedSettings").props.onClick();
  app.render();
  app.modalControl("SelectEdit", "compatibility.gameCpuCores").props.onChange("all");
  app.render();
  app.modalControl("DialogButton", "common.saveChanges").props.onClick();
  await app.settle();
  app.control("1", "SelectEdit", "compatibility.fexPreset").props.onChange("fast");
  await app.control("1", "SelectEdit", "compatibility.gameResolution").props.onChange("Native");
  app.render();
  app.control("1", "ButtonRow", "compatibility.addVariable").props.onClick();
  app.modals.at(-1)!.props.onSave("EXAMPLE", "1");
  app.openDefault();
  app.control(null, "SelectEdit", "compatibility.fexPreset").props.onChange("default");
  app.select("1");
  app.setConfig((current: any) => ({ ...current, tweaks: { ...current.tweaks,
    global: { ...current.tweaks.global, cores: "0-3", env: { EXAMPLE: "2" } },
  } }));
  await app.settle();
  app.control("1", "ButtonRow", "compatibility.advancedSettings").props.onClick();
  app.render();
  assert.equal(app.modalControl("SelectEdit", "compatibility.gameCpuCores").props.value, "all");
  app.modalControl("DialogButton", "common.cancel").props.onClick();
  app.render();
  assert.equal(app.control("1", "SelectEdit", "compatibility.fexPreset").props.value, "fast");
  assert.equal(app.control("1", "SelectEdit", "compatibility.gameResolution").props.value, "Native");
  assert.equal(app.config.tweaks.games["1"].env.EXAMPLE, "1");
  assert.equal(app.config.tweaks.games["2"], undefined);
  app.select("");
  app.render();
  assert.equal(app.config.selectedGame, null);
  assert.equal(app.config.game.appid, "1");
  assert.ok(app.elements().some((node) => node.props.children === "gameSettings.editDefaults"));
});

test("inherited FEX and environment settings follow defaults without deleting unrelated overrides", () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT, fexProfile: "default", env: { GLOBAL: "1" } },
    games: { "1": { fexProfile: "custom", fexConfig: { Multiblock: "0" }, scheduler: "eevdf", env: { LOCAL: "2" } } },
  } });
  app.control("1", "SelectEdit", "compatibility.fexPreset").props.onChange("");
  app.control("1", "ToggleRow", "GLOBAL=1").props.onChange(false);
  assert.equal(app.config.tweaks.games["1"].fexConfig, undefined);
  assert.equal(app.config.tweaks.games["1"].env.GLOBAL, null);
  assert.equal(app.config.tweaks.games["1"].env.LOCAL, "2");
  app.render();
  app.control("1", "ToggleRow", "GLOBAL=1").props.onChange(true);
  app.openDefault();
  app.control(null, "SelectEdit", "compatibility.fexPreset").props.onChange("fast");
  app.select("1");
  assert.equal(app.control("1", "SelectEdit", "compatibility.fexPreset").props.value, "");
  assert.equal(app.config.tweaks.games["1"].scheduler, "eevdf");
  assert.equal(app.config.tweaks.games["1"].env.GLOBAL, undefined);
  assert.equal(app.config.tweaks.global.env.GLOBAL, "1");
});

test("variable drafts survive type changes and save into their original game with newer variables intact", () => {
  const app = setup({ envPresets: variablePresets, tweaks: {
    global: { windowsCompatTool: FOLLOW_STEAM_COMPAT, env: { COMMON_OPTION: "off" } },
    games: { "1": { enabled: true, env: { EXISTING: "1" } }, "2": { enabled: true } },
  } });
  app.control("1", "ButtonRow", "compatibility.addVariable").props.onClick();
  app.render();
  app.modalControl("SelectEdit", "common.name").props.onChange("COMMON_OPTION");
  app.render();
  app.modalControl("SelectEdit", "common.value").props.onChange("on");
  app.modalControl("SelectEdit", "compatibility.variableType").props.onChange("custom");
  app.render();
  app.modalControl("TextEdit", "common.name").props.onChange("CUSTOM_FLAG");
  app.modalControl("TextEdit", "common.value").props.onChange("custom value");
  app.modalControl("SelectEdit", "compatibility.variableType").props.onChange("common");
  app.render();
  assert.equal(app.modalControl("SelectEdit", "common.value").props.value, "on");
  app.modalControl("SelectEdit", "compatibility.variableType").props.onChange("custom");
  app.render();
  assert.equal(app.modalControl("TextEdit", "common.value").props.value, "custom value");
  app.setConfig((current: any) => ({ ...current, tweaks: { ...current.tweaks, games: {
    ...current.tweaks.games, "1": { ...current.tweaks.games["1"], env: { EXISTING: "newer", ADDED: "3" } },
  } } }));
  app.select("2");
  app.modalControl("DialogButton", "common.save").props.onClick();
  app.render();
  assert.deepEqual({ ...app.config.tweaks.games["1"].env }, { EXISTING: "newer", ADDED: "3", CUSTOM_FLAG: "custom value" });
  assert.equal(app.config.tweaks.games["2"].env, undefined);
  assert.equal(app.config.tweaks.global.env.COMMON_OPTION, "off");
  assert.equal(app.modalOpen(), false);
});

test("interactive edits wait for the active write, precede queued background work and release the queue on failure", async () => {
  const events: string[] = [];
  let finish!: () => void;
  const active = runGameSettingsMutation(async () => {
    await new Promise<void>((resolve) => { finish = resolve; });
    events.push("active background");
  }, "background");
  const background = runGameSettingsMutation(async () => { events.push("queued background"); }, "background");
  const edit = runGameSettingsMutation(async () => {
    events.push("interactive edit");
    throw new Error("write failed");
  });
  const failure = assert.rejects(edit, /write failed/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, []);
  finish();
  await Promise.all([active, background, failure]);
  assert.deepEqual(events, ["active background", "interactive edit", "queued background"]);
});

const shortcutGames = [{ appid: "1", name: "First game", nonSteam: true }, { appid: "2", name: "Second game" }];

test("turning off, resetting or deleting a shortcut's profile leaves its Steam compatibility tool alone", async () => {
  for (const action of ["off", "gameLibrary.deleteConfig", "common.resetToDefault"]) {
    const app = setup({
      installedGames: clone(shortcutGames), game: shortcutGames[0], selectedGame: shortcutGames[0],
      tweaks: { global: { windowsCompatTool: "stable" }, games: { "1": { enabled: true, steamCompatTool: "preview" } } },
    });
    app.compatStates.set("1", { tool: "preview", priority: 250 });
    await app.settle();
    app.launchOptions.set("1", "--rom game.iso");
    if (action === "off") app.control("1", "ToggleRow", "gameSettings.usePerGame").props.onChange(false);
    else {
      app.control("1", "ButtonRow", action).props.onClick();
      const expected = action === "gameLibrary.deleteConfig" ? /deleteShortcutDescription/ : /resetShortcutDescription/;
      assert.match(app.modals.at(-1)!.props.description, expected);
      app.modals.at(-1)!.props.onConfirm();
    }
    await app.settle();
    assert.deepEqual(app.compatStates.get("1"), { tool: "preview", priority: 250 }, action);
    assert.equal(app.launchOptions.get("1"), action === "common.resetToDefault" ? "wrapped --rom game.iso" : "--rom game.iso");
  }
});

test("a shortcut pinned to the global default Proton keeps it when its profile is turned off and on", async () => {
  const app = setup({
    installedGames: clone(shortcutGames), game: shortcutGames[0], selectedGame: shortcutGames[0],
    tweaks: { global: { windowsCompatTool: "stable" }, games: { "1": { enabled: true } } },
  });
  const pinned = { tool: "stable", priority: 250 };
  app.compatStates.set("1", pinned);
  await app.settle();
  for (const enabled of [false, true]) {
    app.control("1", "ToggleRow", "gameSettings.usePerGame").props.onChange(enabled);
    await app.settle();
    assert.deepEqual(app.compatStates.get("1"), pinned);
  }
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, "stable");
});

test("picking Default for a shortcut clears its tool instead of pinning the global Proton", async () => {
  const app = setup({
    installedGames: clone(shortcutGames), game: shortcutGames[0], selectedGame: shortcutGames[0],
    tweaks: { global: { windowsCompatTool: "stable" }, games: { "1": { enabled: true, steamCompatTool: "preview" } } },
  });
  app.compatStates.set("1", { tool: "preview", priority: 250 });
  await app.control("1", "SelectEdit", "compatibility.tool").props.onChange(USE_DEFAULT_COMPAT);
  await app.settle();
  assert.deepEqual(app.compatStates.get("1"), { tool: "", priority: 0 });
});

test("a pin Steam lost keeps the profile's Proton choice and asks for a repair", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: "stable" },
    games: {
      "1": { enabled: true, steamCompatTool: USE_DEFAULT_COMPAT, steamResolution: "Native" },
      "2": { enabled: true, steamCompatTool: "preview", steamResolution: "Native" },
    },
  } }, true);
  app.compatStates.set("1", { tool: "stable", priority: 85 });
  app.compatStates.set("2", { tool: "", priority: 0 });
  app.danglingPins.set("1", "removed-proton");
  app.danglingPins.set("2", "removed-proton");
  app.resolutions.set(1, "Native");
  app.resolutions.set(2, "Native");
  await app.loadInitial();
  await app.settle();
  app.notifyCompat("1", { tool: "stable", priority: 85 });
  await app.settle();
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, USE_DEFAULT_COMPAT);
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, USE_DEFAULT_COMPAT);
  app.select("2");
  await app.settle();
  app.notifyCompat("2", { tool: "", priority: 0 });
  await app.settle();
  assert.equal(app.control("2", "SelectEdit", "compatibility.tool").props.value, "preview");
  assert.equal(app.config.tweaks.games["2"].steamCompatTool, "preview");
  assert.deepEqual([...new Set(app.compatRepairs)].sort(), ["1", "2"]);
});

test("a pin the user cleared in Steam reads as Follow Steam and is not put back", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: "stable" },
    games: { "1": { enabled: true, steamCompatTool: "preview", steamResolution: "Native" } },
  } }, true);
  app.compatStates.set("1", { tool: "stable", priority: 85 });
  app.resolutions.set(1, "Native");
  await app.loadInitial();
  await app.settle();
  app.notifyCompat("1", { tool: "stable", priority: 85 });
  await app.settle();
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, FOLLOW_STEAM_COMPAT);
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, FOLLOW_STEAM_COMPAT);
  assert.deepEqual(app.compatRepairs, []);
});

test("an unpinned game keeps its profile choice while Steam's saved pins cannot be read", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: "stable" },
    games: { "1": { enabled: true, steamCompatTool: "preview", steamResolution: "Native" } },
  } }, true);
  app.compatStates.set("1", { tool: "stable", priority: 85 });
  app.danglingPins.set("1", null);
  app.resolutions.set(1, "Native");
  await app.loadInitial();
  await app.settle();
  app.notifyCompat("1", { tool: "stable", priority: 85 });
  await app.settle();
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, "preview");
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, "preview");
  assert.deepEqual(app.compatRepairs, []);
});

test("a failed Reset to Default save restores launch options, compatibility and resolution", async () => {
  const app = setup();
  app.launchOptions.set("1", "--custom");
  app.compatStates.set("1", { tool: "preview", priority: 250 });
  app.resolutions.set(1, "960x540");
  app.respondAdvanced(async () => { throw new Error("save failed"); });
  app.control("1", "ButtonRow", "common.resetToDefault").props.onClick();
  app.modals.at(-1)!.props.onConfirm();
  await app.settle();
  assert.equal(app.launchOptions.get("1"), "--custom");
  assert.deepEqual(app.compatStates.get("1"), { tool: "preview", priority: 250 });
  assert.equal(app.resolutions.get(1), "960x540");
});

test("a lost-pin check that answers after a newer Steam report is ignored", async () => {
  const app = setup({ tweaks: {
    global: { windowsCompatTool: "stable" },
    games: { "1": { enabled: true, steamCompatTool: "preview", steamResolution: "Native" } },
  } }, true);
  app.compatStates.set("1", { tool: "preview", priority: 250 });
  app.resolutions.set(1, "Native");
  await app.loadInitial();
  await app.settle();
  const check = Promise.withResolvers<string | null>();
  app.danglingPins.set("1", check.promise);
  app.notifyCompat("1", { tool: "stable", priority: 85 });
  await app.settle();
  app.notifyCompat("1", { tool: "preview", priority: 250 });
  await app.settle();
  check.resolve("");
  await app.settle();
  assert.equal(app.control("1", "SelectEdit", "compatibility.tool").props.value, "preview");
  assert.equal(app.config.tweaks.games["1"].steamCompatTool, "preview");
});
