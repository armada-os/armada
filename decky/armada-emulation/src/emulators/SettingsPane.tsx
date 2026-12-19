import { DialogButton, DialogControlsSection, DialogControlsSectionHeader, Dropdown, Field, Focusable, gamepadDialogClasses, SteamSpinner } from "@decky/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { optimizeEmulator, readAllEmulatorSettings, readEmulatorSettings, writeEmulatorSetting, type OptimizeSwitch } from "../backend";
import { confirm } from "../dialogs";
import { SWITCHES } from "../prefs";
import { t, type Key } from "../i18n";
import { EmulatorIcon, PathTypeBadge } from "./EmulatorIcon";
import { errorText } from "../armada-apps/lib/errors";
import { CUSTOM_VALUE, isEditable, systemName, toSettingEntries, type EmulatorEntry, type EmulatorSettingDefinition, type SettingValue } from "./types";

type Values = Record<string, SettingValue>;

// Values per emulator for one visit to the settings page, read in one go when
// it opens, so switching emulators shows them at once instead of a spinner.
const loaded = new Map<string, Values>();
let loadingAll: Promise<void> | null = null;

export function reloadAllSettings(): Promise<void> {
  loaded.clear();
  const request: Promise<void> = readAllEmulatorSettings().then((all) => {
    if (loadingAll !== request) return;
    Object.entries(all ?? {}).forEach(([name, values]) => loaded.set(name, values ?? {}));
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
      paddingTop: `${padding}px`,
      background,
    });
    // Rows scrolled into view by gamepad focus land below the header, not under it.
    if (scroller) scroller.style.scrollPaddingTop = `${element.offsetHeight}px`;
  }, []);
  return header;
}

export function SettingsPane({ emulator }: { emulator: EmulatorEntry }) {
  const entries = useMemo(() => toSettingEntries(emulator.settings), [emulator]);
  const [values, setValues] = useState<Values | null>(() => loaded.get(emulator.name) ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({});
  // The latest write per setting wins; older replies must not undo it.
  const writes = useRef<Record<string, number>>({});
  const header = useStickyHeader();
  // Bumped to read the settings again after an Optimize button wrote them.
  const [reads, setReads] = useState(0);
  const [optimizing, setOptimizing] = useState<OptimizeSwitch | "all" | null>(null);
  const [optimizeError, setOptimizeError] = useState<string | null>(null);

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

  const runOptimize = async (name: OptimizeSwitch | "all") => {
    const label = name === "all" ? t("editor.optimizeAllName") : t(SWITCHES.find((item) => item.name === name)!.label);
    const title = name === "all" ? t("editor.optimizeAllTitle") : t("editor.optimizeTitle", { name: label });
    if (!(await confirm(title, t("editor.optimizeText", { name: emulator.name }), t("editor.optimizeRun")))) return;
    setOptimizing(name);
    setOptimizeError(null);
    try {
      await optimizeEmulator(emulator.id, name);
      loaded.delete(emulator.name);
      setValues(null);
      setReads((count) => count + 1);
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
              disabled={!isEditable(emulator) || optimizing !== null} onClick={() => runOptimize(item.name)}>
              {t(optimizing === item.name ? "editor.optimizeRunning" : item.short)}
            </DialogButton>
          ))}
        </Focusable>
        {optimizeError ? <div className="armada-emulation-settings-notice armada-emulation-settings-error">{optimizeError}</div> : null}
      </DialogControlsSection>
    );
  };

  const update = (apply: (current: Values) => Values) => {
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
      <Field key={key} label={setting.label} description={description} childrenContainerWidth="fixed" disabled={!isEditable(emulator)}>
        <Dropdown
          rgOptions={options}
          selectedOption={selected?.data ?? null}
          strDefaultLabel={unlisted}
          menuLabel={setting.label}
          disabled={!isEditable(emulator)}
          onChange={(option) => change(key, option.data as SettingValue)}
        />
      </Field>
    );
  };

  return (
    <div className="armada-emulation-settings">
      <div ref={header} className="armada-emulation-settings-header">
        <EmulatorIcon emulator={emulator} size={48} />
        <div className="armada-emulation-settings-heading">
          <div className="armada-emulation-settings-name">{emulator.name}</div>
          <div className="armada-emulation-settings-summary">{emulator.summary || systemName(emulator)}</div>
        </div>
        <div className="armada-emulation-settings-install">
          {emulator.version ? <span className="armada-emulation-settings-version">{t("editor.version", { version: emulator.version })}</span> : null}
          <PathTypeBadge emulator={emulator} />
        </div>
      </div>

      {emulator.note ? <div className="armada-emulation-settings-notice">{emulator.note}</div> : null}
      {!emulator.configFound ? (
        <div className="armada-emulation-settings-notice">
          {t(isEditable(emulator) ? "editor.createsConfig" : "editor.noConfig", { name: emulator.name })}
        </div>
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
    </div>
  );
}
