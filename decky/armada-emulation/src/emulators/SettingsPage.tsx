import { findModuleExport, Focusable, GamepadButton, Navigation, SidebarNavigation, SteamSpinner, ToggleField, type SidebarNavigationPage } from "@decky/ui";
import { useEffect, useRef, useState, type FC, type ReactNode } from "react";
import { useLocale } from "../armada-apps/hooks/useLocale";
import { localeStyle, t } from "../i18n";
import { tabIcons } from "../icons";
import { savePrefs, usePrefs } from "../prefs";
import { useEmulatorCatalog } from "./catalog";
import { EmulatorIcon, emulatorStyles } from "./EmulatorIcon";
import { GeneralPane } from "./GeneralPane";
import { emulatorRoute } from "./routes";
import { reloadAllSettings, SettingsPane } from "./SettingsPane";
import { isEditable, systemName, type EmulatorEntry } from "./types";

// No separators: the dialog keeps its uncontrolled selection as a list
// position that skips them, so every page after one would show its neighbour.
type Page = SidebarNavigationPage;

const GENERAL = "general";

export interface PagedSettingsProps {
  title: string;
  showTitle: boolean;
  pages: Page[];
  // Uncontrolled: the dialog keeps the selection itself. Controlling it with
  // `page` re-renders on every move, and the refocus that follows skips an item.
  startingPage: string;
  onPageRequested?: (page: string) => void;
  topControls?: ReactNode;
}

// SidebarNavigation minus its router wrapper, which switches pages by replacing
// the route; every route change drops the footer for a few frames.
export const PagedSettings: FC<PagedSettingsProps> | undefined =
  // Newer clients name it in a template literal (`PagedSettings`), older ones in quotes.
  findModuleExport((e) => typeof e === "function" && /[`"]PagedSettings[`"]/.test(String(e)));

const styles = `
  .armada-emulation-settings-page {
    height: 100%;
  }
  .armada-emulation-settings-page .PageListColumn > :first-child {
    flex-shrink: 0;
  }
  .armada-emulation-list-toggle {
    margin-top: 6px;
  }
  .armada-emulation-settings-page .PageListColumn > div:has(> .armada-emulation-list-toggle) + * {
    padding-top: 4px;
  }
  .armada-emulation-settings-header {
    position: sticky;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 14px;
    padding-bottom: 12px;
    margin-bottom: 4px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }
  .armada-emulation-settings-page .armada-emulation-settings-header + .DialogControlsSection,
  .armada-emulation-settings-page .armada-emulation-settings-notice + .DialogControlsSection {
    margin-top: 8px;
  }
  .armada-emulation-settings-heading {
    flex: 1;
    min-width: 0;
  }
  .armada-emulation-settings-name {
    font-size: 22px;
    font-weight: 700;
    line-height: 1.2;
  }
  .armada-emulation-settings-summary {
    font-size: 13px;
    opacity: 0.7;
  }
  .armada-emulation-settings-install {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
  }
  .armada-emulation-settings-version {
    max-width: 240px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 13px;
    opacity: 0.7;
  }
  .armada-emulation-settings-notice {
    margin: 8px 0;
    font-size: 13px;
    opacity: 0.8;
  }
  .armada-emulation-settings-error {
    color: #ffc4c4;
    opacity: 1;
  }
  .armada-emulation-optimize-row {
    display: flex;
    justify-content: center;
    gap: 12px;
    padding: 10px 0;
  }
  .armada-emulation-optimize-row .armada-emulation-optimize-button {
    flex: 0 1 150px;
    width: auto;
  }
  .armada-emulation-optimize-row .armada-emulation-reset-button {
    flex-basis: 220px;
  }
  .armada-emulation-optimize-row .armada-emulation-optimize-button {
    min-width: 0;
    padding-left: 8px;
    padding-right: 8px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
`;

// Marks where the emulators without a config start. The list cannot hold a
// separator, so this is styling on the tabs themselves.
const missingStyles = (firstMissing: number, label: string) => `
  .armada-emulation-settings-page .PageListColumn [role=tablist] > [role=tab]:nth-child(${firstMissing}) {
    margin-top: 28px;
    border-top: 1px solid rgba(255, 255, 255, 0.15);
    overflow: visible;
  }
  .armada-emulation-settings-page .PageListColumn [role=tablist] > [role=tab]:nth-child(${firstMissing})::before {
    content: ${JSON.stringify(label)};
    position: absolute;
    top: -24px;
    left: 16px;
    font-size: 11px;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    opacity: 0.7;
  }
  .armada-emulation-settings-page .PageListColumn [role=tablist] > [role=tab]:nth-child(n + ${firstMissing}) {
    position: relative;
    opacity: 0.55;
  }
`;

type ListBy = "name" | "system";

// By system, two emulators for one system are told apart by name.
function listTitles(emulators: EmulatorEntry[], listBy: ListBy): Map<string, string> {
  const titles = new Map<string, string>();
  const systems = emulators.map(systemName);
  emulators.forEach((emulator, index) => {
    const system = systems[index];
    const shared = systems.filter((other) => other === system).length > 1;
    titles.set(emulator.id, listBy === "name" ? emulator.name : shared ? `${system} (${emulator.name})` : system);
  });
  return titles;
}

const byTitle = (titles: Map<string, string>) => (a: EmulatorEntry, b: EmulatorEntry) =>
  (titles.get(a.id) ?? "").localeCompare(titles.get(b.id) ?? "", undefined, { sensitivity: "base" });

// The Settings page's Emulators tab. That page owns B and L1/R1 (its tabs), so
// the emulator list moves with L2/R2.
export function SettingsPage({ id }: { id?: string }) {
  const locale = useLocale();
  // Once per visit, before any pane reads the cache.
  useState(() => void reloadAllSettings().catch(() => {}));
  const { emulators, error } = useEmulatorCatalog();
  const prefs = usePrefs();
  const listBy: ListBy = prefs?.listBy ?? "name";
  // The dialog keeps its own selection, as a list position. Reordering the list
  // remounts it on the emulator it showed, then puts focus back on the toggle.
  const shown = useRef(id ?? GENERAL);
  const toggleNav = useRef<{ TakeFocus?: () => void } | null>(null);
  const refocusToggle = useRef(false);
  const [mount, setMount] = useState({ key: 0, start: id ?? GENERAL });
  // The pages in sidebar order, for L2 and R2.
  const order = useRef<string[]>([]);

  useEffect(() => {
    shown.current = id ?? GENERAL;
    setMount((current) => ({ key: current.key + 1, start: id ?? GENERAL }));
  }, [id]);

  useEffect(() => {
    if (!refocusToggle.current) return;
    refocusToggle.current = false;
    window.requestAnimationFrame(() => toggleNav.current?.TakeFocus?.());
  }, [mount.key]);

  // From Y, focus stays with the page as L2 and R2 leave it.
  const toggleList = (refocus = true) => {
    savePrefs({ listBy: listBy === "system" ? "name" : "system" })
      .then(() => {
        refocusToggle.current = refocus;
        setMount((current) => ({ key: current.key + 1, start: shown.current }));
      })
      .catch(() => {});
  };

  const step = (by: number) => {
    const next = order.current[order.current.indexOf(shown.current) + by];
    if (!next) return;
    shown.current = next;
    if (PagedSettings) setMount((current) => ({ key: current.key + 1, start: next }));
    else Navigation.Navigate(emulatorRoute(next));
  };

  const previous = GamepadButton.TRIGGER_LEFT;
  const next = GamepadButton.TRIGGER_RIGHT;

  let body;
  if (emulators === null) {
    body = <SteamSpinner />;
  } else if (emulators.length === 0) {
    body = <div className="armada-emulation-settings-notice">{error ? t("editor.loadFailed", { error }) : t("editor.noDefs")}</div>;
  } else {
    const routed = !PagedSettings;
    const titles = listTitles(emulators, listBy);
    const page = (emulator: EmulatorEntry): SidebarNavigationPage => ({
      title: titles.get(emulator.id),
      icon: <EmulatorIcon emulator={emulator} size={20} />,
      identifier: emulator.id,
      route: routed ? emulatorRoute(emulator.id) : undefined,
      hideTitle: true,
      content: <SettingsPane key={emulator.id} emulator={emulator} />,
    });
    const found = emulators.filter(isEditable).sort(byTitle(titles));
    const missing = emulators.filter((emulator) => !isEditable(emulator)).sort(byTitle(titles));
    const pages: Page[] = [{
      title: t("editor.general"),
      icon: tabIcons.Settings,
      identifier: GENERAL,
      route: routed ? emulatorRoute(GENERAL) : undefined,
      hideTitle: true,
      content: <GeneralPane onApplied={() => void reloadAllSettings().catch(() => {})} />,
    }, ...found.map(page), ...missing.map(page)];
    order.current = pages.map((entry) => entry.identifier ?? "");
    // A anywhere in the dialog's sidebar column sends focus into the page
    // content, so the toggle handles its own A and stops it there.
    const listToggle = (
      <Focusable
        className="armada-emulation-list-toggle"
        {...{ navRef: toggleNav }}
        onButtonDown={(event) => {
          if ((event as CustomEvent<{ button?: number }>).detail?.button !== GamepadButton.OK) return;
          event.stopPropagation();
          toggleList();
        }}
      >
        <ToggleField label={t("editor.showSystems")} checked={listBy === "system"} onChange={() => toggleList()} />
      </Focusable>
    );
    const missingCss = missing.length && found.length ? missingStyles(found.length + 2, t("editor.missingGroup")) : "";
    body = PagedSettings
      ? (
        <>
          <style>{missingCss}</style>
          <PagedSettings
            key={mount.key}
            title={t("editor.title")}
            showTitle={false}
            pages={pages}
            startingPage={mount.start}
            onPageRequested={(page) => {
              shown.current = page;
            }}
            topControls={listToggle}
          />
        </>
      )
      : <SidebarNavigation title={t("editor.title")} showTitle={false} pages={pages} />;
  }

  return (
    <Focusable
      className="armada-emulation-settings-page"
      lang={locale}
      style={localeStyle(locale)}
      onButtonDown={(event) => {
        const button = (event as CustomEvent<{ button?: number }>).detail?.button;
        if (button === GamepadButton.OPTIONS) {
          event.stopPropagation();
          if (emulators?.length) toggleList(false);
          return;
        }
        if (button !== previous && button !== next) return;
        event.stopPropagation();
        step(button === previous ? -1 : 1);
      }}
      actionDescriptionMap={{
        [previous]: t("setup.previous"),
        [next]: t("setup.next"),
        [GamepadButton.OPTIONS]: t(listBy === "system" ? "editor.showNames" : "editor.showSystems"),
      }}
    >
      <style>{emulatorStyles + styles}</style>
      {body}
    </Focusable>
  );
}
