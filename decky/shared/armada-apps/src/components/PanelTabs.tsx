import { useState, type CSSProperties } from "react";
import { TabNavigation, type ArmadaTab } from "./TabNavigation";

export type PanelTab = ArmadaTab;

// The QAM unmounts the panel whenever a menu or modal takes focus, so the
// open tab lives at module scope, one per panel.
const rememberedTabs = new Map<string, string>();

// A panel split into tabs. panelId keys the remembered tab, so two panels
// never share one; the first tab opens until the user picks another.
export function PanelTabs({ panelId, tabs, lang, style }: { panelId: string; tabs: PanelTab[]; lang?: string; style?: CSSProperties }) {
  const [active, setActive] = useState(() => rememberedTabs.get(panelId) ?? tabs[0]?.id ?? "");
  const show = (id: string) => {
    rememberedTabs.set(panelId, id);
    setActive(id);
  };
  // A remembered tab can vanish (one shown only on some devices).
  const activeTab = tabs.some((tab) => tab.id === active) ? active : tabs[0]?.id ?? "";
  return <TabNavigation tabs={tabs} activeTab={activeTab} onShowTab={show} lang={lang} style={style} />;
}
