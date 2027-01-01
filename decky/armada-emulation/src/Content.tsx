import { useEffect } from "react";
import { useLocale } from "./armada-apps/hooks/useLocale";
import { localeStyle } from "./i18n";
import { preloadCatalog } from "./emulators/catalog";
import { AppsTab } from "./tabs/Apps";
import { notifyNewData } from "./home";

export function Content() {
  const locale = useLocale();
  useEffect(() => {
    void notifyNewData();
    preloadCatalog();
  }, []);
  return (
    <div lang={locale} style={localeStyle(locale)}>
      <AppsTab />
    </div>
  );
}
