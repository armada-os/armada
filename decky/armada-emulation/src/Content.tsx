import { PanelTabs } from "./armada-apps/components/PanelTabs";
import { useLocale } from "./armada-apps/hooks/useLocale";
import { localeStyle, t } from "./i18n";
import { tabIcons } from "./icons";
import { AppsTab } from "./tabs/Apps";
import { FilesTab } from "./tabs/Files";
import { SettingsTab } from "./tabs/Settings";

export function Content() {
  const locale = useLocale();
  return (
    <PanelTabs
      panelId="armada-emulation"
      lang={locale}
      style={localeStyle(locale)}
      tabs={[
        { id: "Apps", title: t("apps.title"), icon: tabIcons.Apps, content: <AppsTab /> },
        { id: "Files", title: t("files.tab"), icon: tabIcons.Files, content: <FilesTab /> },
        { id: "Settings", title: t("settings.title"), icon: tabIcons.Settings, content: <SettingsTab /> },
      ]}
    />
  );
}
