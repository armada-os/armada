import { Focusable, GamepadButton, Tabs, useParams } from "@decky/ui";
import { useEffect, useState } from "react";
import { useLocale } from "../armada-apps/hooks/useLocale";
import { leaveFullPage, type SettingsTab } from "../emulators/routes";
import { SettingsPage } from "../emulators/SettingsPage";
import { localeStyle, t } from "../i18n";
import { notifyNewData } from "../home";
import { fixedControlStyles, theme } from "../theme";
import { BackupsPage } from "./BackupsPage";
import { DataPage } from "./DataPage";

const TABS: SettingsTab[] = ["emulators", "data", "backups"];

const styles = `
  .armada-emulation-settings-app {
    margin-top: 40px;
    height: calc(100% - 40px);
  }
  /* No slide between tabs and sidebar pages (hashed classes, so by position). Steam drops the old page only when its
     transition ends, else after 10 s on top taking touches, so opacity steps over 50 ms, ending after Steam listens. */
  .armada-emulation-settings-app *:has(> * > ._TabContentsScroll),
  .armada-emulation-settings-app .DialogContentTransition > * > * {
    transform: none !important;
    transition-property: opacity !important;
    transition-duration: 50ms !important;
    transition-delay: 0s !important;
    transition-timing-function: step-start !important;
  }
  /* Below the tab bar, as in Steam's desktop UI: scrolled under it, touch scrolling flickers the content over it. */
  .armada-emulation-settings-app ._TabContentsScroll {
    top: 58px;
    padding-top: 0;
    scroll-padding-top: 58px;
  }
  /* Room for the page title, which the tabs replace: level with the sidebar's first row. */
  .armada-emulation-settings-app .armada-emulation-settings-page .DialogContent {
    padding-top: 6px;
  }
  .armada-emulation-settings-app-page {
    padding-bottom: 24px;
  }
  /* As Steam spaces sections, which it does only inside its dialog content. */
  .armada-emulation-settings-app-page .DialogControlsSection:not(:first-child) {
    margin-top: 24px;
  }
  .armada-emulation-settings-app-page .armada-emulation-settings-app-lines {
    white-space: pre-line;
  }
  .armada-emulation-settings-app-page .armada-emulation-settings-app-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
  .armada-emulation-settings-app-page .armada-emulation-settings-app-buttons > * {
    flex: 0 1 auto;
    width: auto;
    min-width: 120px;
  }
  .armada-emulation-settings-app-page .armada-emulation-settings-app-place {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .armada-emulation-dash {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px;
    margin: 8px 0 12px;
  }
  /* Steam's row classes draw the surface and focus; only the layout is changed. Three classes
     outrank Steam's margin between consecutive rows. */
  .armada-emulation-settings-app .armada-emulation-dash > .armada-emulation-dash-tile {
    display: block;
    box-sizing: border-box;
    align-self: stretch;
    height: auto;
    margin: 0;
    padding: 14px 16px;
    min-width: 0;
  }
  .armada-emulation-dash-label {
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    opacity: 0.6;
    margin-bottom: 6px;
  }
  .armada-emulation-dash-status {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 22px;
    font-weight: 700;
  }
  .armada-emulation-dash-dot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    flex: none;
  }
  .armada-emulation-dash-ok {
    background: ${theme.success};
    box-shadow: 0 0 8px ${theme.success};
  }
  .armada-emulation-dash-bad {
    background: ${theme.error};
    box-shadow: 0 0 8px ${theme.error};
  }
  .armada-emulation-dash-wait {
    background: ${theme.warning};
    box-shadow: 0 0 8px ${theme.warning};
  }
  .armada-emulation-dash-off {
    background: ${theme.muted};
  }
  .armada-emulation-dash-line {
    margin-top: 4px;
    font-size: 13px;
    line-height: 18px;
    opacity: 0.7;
    overflow-wrap: anywhere;
  }
  .armada-emulation-dash-free {
    font-size: 28px;
    font-weight: 700;
    line-height: 1.1;
  }
  .armada-emulation-dash-free.armada-emulation-dash-full {
    color: ${theme.errorText};
  }
  .armada-emulation-dash-bar {
    height: 10px;
    margin-top: 10px;
    border-radius: 5px;
    background: ${theme.track};
    overflow: hidden;
  }
  .armada-emulation-dash-used {
    display: flex;
    gap: 2px;
    height: 100%;
  }
  .armada-emulation-dash-used > div {
    min-width: 3px;
  }
  .armada-emulation-dash-bios {
    background: ${theme.storageBios};
  }
  .armada-emulation-dash-data {
    background: ${theme.storageData};
  }
  .armada-emulation-dash-roms {
    background: ${theme.storageRoms};
  }
  .armada-emulation-dash-other {
    background: ${theme.muted};
  }
  /* The sizes go below the bar where the tile is too narrow for both. */
  .armada-emulation-dash-columns {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 24px;
  }
  .armada-emulation-dash-columns > div {
    flex: 1 1 140px;
    min-width: 0;
  }
  .armada-emulation-dash-columns > div:first-child {
    flex-basis: 170px;
  }
  .armada-emulation-dash-legend {
    display: grid;
    gap: 6px;
    font-size: 13px;
    line-height: 18px;
  }
  .armada-emulation-dash-legend > div {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .armada-emulation-dash-swatch {
    width: 10px;
    height: 10px;
    border-radius: 2px;
    flex: none;
  }
  .armada-emulation-dash-size {
    margin-left: auto;
    text-align: right;
    opacity: 0.7;
  }
  .armada-emulation-settings-app-page .DialogButton.armada-emulation-delete-button:enabled:hover,
  .armada-emulation-settings-app-page .DialogButton.armada-emulation-delete-button:enabled.gpfocus {
    background: ${theme.danger} !important;
    color: #fff !important;
  }
`;

// Whether nothing focusable in the page's scroller is above focus, so a held
// up press would run on into the tab bar. Steam marks focusable nodes Focusable.
function atTop(focused: HTMLElement | null) {
  let scroller = focused?.parentElement ?? null;
  while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
  if (!focused || !scroller) return false;
  const top = focused.getBoundingClientRect().top;
  return ![...scroller.querySelectorAll<HTMLElement>(".Focusable:not(:has(.Focusable)):not([disabled])")].some((node) =>
    node !== focused && !node.contains(focused) && !focused.contains(node) && node.offsetParent !== null
    && node.getBoundingClientRect().top < top - 1);
}

// The tab shown last, for coming back.
let remembered: SettingsTab = "emulators";

// The Settings page: emulator settings, the Emulation folder's data, backups
// and the plugin's settings. Steam's tabs change with L1 and R1.
export function SettingsApp() {
  const locale = useLocale();
  const { tab, id } = useParams<{ tab?: string; id?: string }>();
  const routed = TABS.includes(tab as SettingsTab) ? (tab as SettingsTab) : null;
  const [active, setActive] = useState<SettingsTab>(() => routed ?? remembered);

  useEffect(() => {
    void notifyNewData();
  }, []);

  // Opened again for another emulator while showing.
  useEffect(() => {
    if (routed) setActive(routed);
  }, [routed, id]);

  const show = (next: string) => {
    if (!TABS.includes(next as SettingsTab)) return;
    remembered = next as SettingsTab;
    setActive(next as SettingsTab);
  };

  const tabs = [
    { id: "emulators", title: t("app.settings"), content: <SettingsPage id={id} /> },
    { id: "data", title: t("app.data"), content: <DataPage /> },
    { id: "backups", title: t("app.backups"), content: <BackupsPage /> },
  ];

  return (
    <Focusable
      className="armada-emulation-settings-app"
      lang={locale}
      style={localeStyle(locale)}
      onCancelButton={(event: Event) => {
        event.stopPropagation();
        leaveFullPage();
      }}
      onButtonDown={(event) => {
        if (event.detail?.button !== GamepadButton.DIR_UP || !event.detail.is_repeat || !atTop(event.target as HTMLElement)) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <style>{styles + fixedControlStyles(".armada-emulation-settings-app")}</style>
      <Tabs tabs={tabs} activeTab={active} onShowTab={show} autoFocusContents />
    </Focusable>
  );
}
