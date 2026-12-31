import { DialogButton, DialogControlsSection, DialogControlsSectionHeader, Dropdown, Field, Focusable, gamepadDialogClasses, SteamSpinner } from "@decky/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { optimizeEmulator, readAllEmulatorSettings, readEmulatorSettings, writeEmulatorSetting, type OptimizeSwitch } from "../backend";
import { runAction, useActiveAction } from "../actions";
import { resetConfig } from "../armada-apps/backend";
import { confirm, toastDone } from "../dialogs";
import { SWITCHES } from "../prefs";
import { t, type Key } from "../i18n";
import { EmulatorIcon, PathTypeBadge } from "./EmulatorIcon";
import { InstallPane } from "./InstallPane";
import { useLocale } from "../armada-apps/hooks/useLocale";
import { errorText } from "../armada-apps/lib/errors";
import { displayVersion } from "../armada-apps/lib/updates";
import { CUSTOM_VALUE, isEditable, systemName, toSettingEntries, type EmulatorEntry, type EmulatorSettingDefinition, type SettingValue } from "./types";

type Values = Record<string, SettingValue>;

// Values per emulator, read in one go when the settings page opens, so
// switching emulators shows them at once instead of a spinner.
const loaded = new Map<string, Values>();
let loadingAll: Promise<void> | null = null;
// Emulators changed since the last read of all began: its values for them are older.
let changed = new Set<string>();
const panes = new Set<() => void>();

// keep: the earlier values show until the new ones arrive.
export function reloadAllSettings(keep = false): Promise<void> {
  if (!keep) loaded.clear();
  const newer = new Set<string>();
  changed = newer;
  const request: Promise<void> = readAllEmulatorSettings().then((all) => {
    if (loadingAll !== request) return;
    Object.entries(all ?? {}).forEach(([name, values]) => !newer.has(name) && loaded.set(name, values ?? {}));
    panes.forEach((show) => show());
  }).catch((error) => {
    if (loadingAll === request) loaded.clear();
    throw error;
  });
  loadingAll = request;
  return request;
}

async function loadSettings(emulatorName: string): Promise<Values> {
  await loadingAll?.catch(() => {});
  const cached = loaded.get(emulatorName);
  if (cached) return cached;
  const values = (await readEmulatorSettings(emulatorName)) ?? {};
  loaded.set(emulatorName, values);
  return values;
}

const sameValue = (left: SettingValue | undefined, right: SettingValue | undefined) =>
  left !== undefined && right !== undefined && String(left) === String(right);

function groupByCategory(entries: Array<[string, EmulatorSettingDefinition]>) {
  const groups = new Map<string, Array<[string, EmulatorSettingDefinition]>>();
  for (const entry of entries) {
    const category = entry[1].category?.trim() || "";
    groups.set(category, [...(groups.get(category) ?? []), entry]);
  }
  return [...groups.entries()];
}

// Space kept below a row focused at the bottom of the page.
const REVEAL_MARGIN = 12;
const QUIET_MS = 100;
const SETTLE_MS = 1000;
// Lines the name up with the first heading of the General page.
const HEADER_TOP_PX = 8;

// Covers the scroller's top padding with the first opaque background behind
// it, so rows scrolling underneath stay hidden whatever the theme.
export function useStickyHeader() {
  const header = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = header.current;
    if (!element) return;
    let scroller: HTMLElement | null = element.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const padding = scroller ? parseFloat(getComputedStyle(scroller).paddingTop) || 0 : 0;
    let background = "";
    for (let node = element.parentElement; node && !background; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor;
      if (color && color !== "transparent" && !/rgba\(.*,\s*0\)$/.test(color)) background = color;
    }
    Object.assign(element.style, {
      top: `${-padding}px`,
      marginTop: `${-padding}px`,
      paddingTop: `${padding + HEADER_TOP_PX}px`,
      background,
    });
    if (!scroller) return;
    // Rows scrolled into view by gamepad focus land below the header, not under it.
    scroller.style.scrollPaddingTop = `${element.offsetHeight}px`;
    // The plugin runs in a window of its own: timers and focus are the page's.
    const view = element.ownerDocument.defaultView ?? window;
    // Steam scrolls only to bring focus inside the scroller, and counts a row under
    // the header, or in the bottom padding below the visible part, as inside it.
    const reveal = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || element.contains(target)) return;
      const fix = () => {
        const box = target.getBoundingClientRect();
        const hidden = element.getBoundingClientRect().bottom - box.top;
        const below = box.bottom + REVEAL_MARGIN - scroller.getBoundingClientRect().bottom;
        if (hidden > 0) scroller.scrollTop -= hidden;
        else if (below > 0) scroller.scrollTop += below;
      };
      view.requestAnimationFrame(fix);
      // Steam's smooth scroll may still be running and end where it meant to, so
      // again once the scroller is still. Not on scrollend: Steam animates by
      // setting scrollTop each frame, and every step fires it.
      settle?.();
      let quiet = 0;
      const wait = () => {
        view.clearTimeout(quiet);
        quiet = view.setTimeout(() => {
          settle?.();
          if (element.ownerDocument.activeElement === target) fix();
        }, QUIET_MS);
      };
      const limit = view.setTimeout(() => settle?.(), SETTLE_MS);
      settle = () => {
        view.clearTimeout(quiet);
        view.clearTimeout(limit);
        scroller.removeEventListener("scroll", wait);
        settle = null;
      };
      scroller.addEventListener("scroll", wait, { passive: true });
      wait();
    };
    let settle: (() => void) | null = null;
    scroller.addEventListener("focusin", reveal);
    return () => {
      settle?.();
      scroller.removeEventListener("focusin", reveal);
    };
  }, []);
  return header;
}

function PaneHeader({ emulator }: { emulator: EmulatorEntry }) {
  const locale = useLocale();
  const version = displayVersion(locale, emulator.version ?? undefined, emulator.date ?? undefined);
  const header = useStickyHeader();
  return (
    <div ref={header} className="armada-emulation-settings-header">
      <EmulatorIcon emulator={emulator} size={48} />
      <div className="armada-emulation-settings-heading">
        <div className="armada-emulation-settings-name">{emulator.name}</div>
        <div className="armada-emulation-settings-summary">{emulator.summary || systemName(emulator)}</div>
      </div>
      <div className="armada-emulation-settings-install">
        <PathTypeBadge emulator={emulator} />
        {version ? <span className="armada-emulation-settings-version" title={version}>{t("editor.version", { version })}</span> : null}
      </div>
    </div>
  );
}

export function EmulatorPane({ emulator }: { emulator: EmulatorEntry }) {
  return (
    <div className="armada-emulation-settings">
      <PaneHeader emulator={emulator} />
      {isEditable(emulator) ? <SettingsPane emulator={emulator} /> : <InstallPane emulator={emulator} />}
    </div>
  );
}

function SettingsPane({ emulator }: { emulator: EmulatorEntry }) {
  const entries = useMemo(() => toSettingEntries(emulator.settings), [emulator]);
  const [values, setValues] = useState<Values | null>(() => loaded.get(emulator.name) ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({});
  // The latest write per setting wins; older replies must not undo it.
  const writes = useRef<Record<string, number>>({});
  // Bumped to read the settings again after an Optimize button wrote them.
  const [reads, setReads] = useState(0);
  const [optimizing, setOptimizing] = useState<OptimizeSwitch | "all" | null>(null);
  const [optimizeError, setOptimizeError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const job = useActiveAction();

  useEffect(() => {
    if (values !== null) return;
    let cancelled = false;
    loadSettings(emulator.name)
      .then((next) => !cancelled && setValues(next))
      .catch((error) => {
        if (cancelled) return;
        setValues({});
        setLoadError(errorText(error));
      });
    return () => {
      cancelled = true;
    };
  }, [emulator.name, reads]);

  useEffect(() => {
    const show = () => {
      const next = loaded.get(emulator.name);
      if (next) setValues(next);
    };
    panes.add(show);
    return () => {
      panes.delete(show);
    };
  }, [emulator.name]);

  const reread = () => {
    changed.add(emulator.name);
    loaded.delete(emulator.name);
    setValues(null);
    setReads((count) => count + 1);
  };

  const runReset = async () => {
    if (!(await confirm(t("editor.resetTitle", { name: emulator.name }), t("editor.resetText", { name: emulator.name }), t("actions.reset")))) return;
    setResetting(true);
    setResetError(null);
    try {
      await resetConfig(emulator.id);
      reread();
      toastDone(emulator.name, t("editor.resetDone"));
    } catch (error) {
      setResetError(t("editor.resetFailed", { name: emulator.name, error: errorText(error) }));
    } finally {
      setResetting(false);
    }
  };

  const resetSection = () => {
    const busy = resetting || optimizing !== null || job !== null;
    const coresRunning = job?.action === "installRetroArchConfigs";
    return (
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("actions.reset")}</DialogControlsSectionHeader>
        <Focusable flow-children="horizontal" className="armada-emulation-optimize-row">
          <DialogButton className={`${gamepadDialogClasses.NoMinWidth} armada-emulation-optimize-button armada-emulation-reset-button`}
            disabled={busy} onClick={runReset}>
            {t(resetting ? "editor.resetting" : "editor.resetSettings")}
          </DialogButton>
          {emulator.id === "retroarch" ? (
            <DialogButton className={`${gamepadDialogClasses.NoMinWidth} armada-emulation-optimize-button armada-emulation-reset-button`}
              disabled={busy} onClick={() => void runAction(t("editor.resetCores"), "installRetroArchConfigs")}>
              {t(coresRunning ? "editor.resetting" : "editor.resetCores")}
            </DialogButton>
          ) : null}
        </Focusable>
        {resetError ? <div className="armada-emulation-settings-notice armada-emulation-settings-error">{resetError}</div> : null}
      </DialogControlsSection>
    );
  };

  const runOptimize = async (name: OptimizeSwitch | "all") => {
    const label = name === "all" ? t("editor.optimizeAllName") : t(SWITCHES.find((item) => item.name === name)!.label);
    const title = name === "all" ? t("editor.optimizeAllTitle", { emulator: emulator.name }) : t("editor.optimizeTitle", { name: label, emulator: emulator.name });
    if (!(await confirm(title, t("editor.optimizeText", { name: emulator.name }), t("editor.optimizeRun")))) return;
    setOptimizing(name);
    setOptimizeError(null);
    try {
      await optimizeEmulator(emulator.id, name);
      reread();
    } catch (error) {
      setOptimizeError(t("editor.optimizeFailed", { name: label, error: errorText(error) }));
    } finally {
      setOptimizing(null);
    }
  };

  const optimizeSection = () => {
    const available = SWITCHES.filter((item) => emulator.optimize?.includes(item.name));
    if (!available.length) return null;
    // All last, away from where focus enters the row; only when it differs from a single switch.
    const buttons: Array<{ name: OptimizeSwitch | "all"; short: Key }> =
      available.length > 1 ? [...available, { name: "all", short: "editor.optimizeAll" }] : [...available];
    return (
      <DialogControlsSection>
        <DialogControlsSectionHeader>{t("editor.optimize")}</DialogControlsSectionHeader>
        <Focusable flow-children="horizontal" className="armada-emulation-optimize-row">
          {buttons.map((item) => (
            <DialogButton key={item.name} className={`${gamepadDialogClasses.NoMinWidth} armada-emulation-optimize-button`}
              disabled={optimizing !== null || resetting} onClick={() => runOptimize(item.name)}>
              {t(optimizing === item.name ? "editor.optimizeRunning" : item.short)}
            </DialogButton>
          ))}
        </Focusable>
        {optimizeError ? <div className="armada-emulation-settings-notice armada-emulation-settings-error">{optimizeError}</div> : null}
      </DialogControlsSection>
    );
  };

  const update = (apply: (current: Values) => Values) => {
    changed.add(emulator.name);
    setValues((current) => {
      const next = apply(current ?? {});
      loaded.set(emulator.name, next);
      return next;
    });
  };

  const change = (key: string, value: SettingValue) => {
    const previous = values?.[key];
    const write = (writes.current[key] ?? 0) + 1;
    writes.current[key] = write;
    update((current) => ({ ...current, [key]: value }));
    setSaveErrors(({ [key]: _, ...rest }) => rest);

    writeEmulatorSetting(emulator.name, key, value).catch((error) => {
      if (writes.current[key] !== write) return;
      update((current) => {
        const next = { ...current };
        if (previous === undefined) delete next[key];
        else next[key] = previous;
        return next;
      });
      setSaveErrors((current) => ({ ...current, [key]: errorText(error) }));
    });
  };

  const renderSetting = ([key, setting]: [string, EmulatorSettingDefinition]) => {
    const options = (setting.options ?? [])
      .filter((option) => !option.disabled)
      .map((option) => ({ data: option.value, label: option.label }));
    const value = values?.[key];
    const selected = options.find((option) => sameValue(option.data, value));
    const custom = !!setting.properties && value === CUSTOM_VALUE;
    const unlisted = value === undefined ? (loadError ? "" : t("editor.notSet")) : custom ? t("editor.custom") : String(value);
    const description = saveErrors[key] ? (
      <span className="armada-emulation-settings-error">{t("editor.notSaved", { error: saveErrors[key] })}</span>
    ) : undefined;

    return (
      <Field key={key} label={setting.label} description={description} childrenContainerWidth="fixed">
        <Dropdown
          rgOptions={options}
          selectedOption={selected?.data ?? null}
          strDefaultLabel={unlisted}
          menuLabel={setting.label}
          onChange={(option) => change(key, option.data as SettingValue)}
        />
      </Field>
    );
  };

  return (
    <>
      {emulator.note ? <div className="armada-emulation-settings-notice">{emulator.note}</div> : null}
      {!emulator.configFound ? (
        <div className="armada-emulation-settings-notice">{t("editor.createsConfig", { name: emulator.name })}</div>
      ) : null}
      {loadError ? (
        <div className="armada-emulation-settings-notice armada-emulation-settings-error">
          {t("editor.readFailed", { error: loadError })}
        </div>
      ) : null}

      {optimizeSection()}

      {values === null ? (
        <SteamSpinner />
      ) : entries.length === 0 ? (
        <div className="armada-emulation-settings-notice">{t("editor.noSettings", { name: emulator.name })}</div>
      ) : (
        groupByCategory(entries).map(([category, group]) => (
          <DialogControlsSection key={category || "settings"}>
            {category ? <DialogControlsSectionHeader>{category}</DialogControlsSectionHeader> : null}
            {group.map(renderSetting)}
          </DialogControlsSection>
        ))
      )}

      {resetSection()}
    </>
  );
}
