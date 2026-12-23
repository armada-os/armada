import { useEffect } from "react";
import { useLocale } from "./armada-apps/hooks/useLocale";
import { localeStyle } from "./i18n";
import { AppsTab } from "./tabs/Apps";
import { offerDetectedData } from "./tabs/Files";

export function Content() {
  const locale = useLocale();
  useEffect(() => {
    void offerDetectedData();
  }, []);
  return (
    <div lang={locale} style={localeStyle(locale)}>
      <AppsTab />
    </div>
  );
}
