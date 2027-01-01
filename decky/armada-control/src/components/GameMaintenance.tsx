import { toaster } from "@decky/api";
import { Menu, MenuItem, showContextMenu } from "@decky/ui";
import { clearFexCache, clearShaderCache, deleteGamePrefix, getGameMaintenance } from "../backend";
import { getCurrentLocale, t, type TranslationKey } from "../i18n";
import { moreIcon } from "../icons";
import type { GameMaintenanceState, GameRef } from "../types";
import { ArmadaConfirmModal } from "./ArmadaModalRoot";
import { showArmadaModal } from "./modalFocusView";
import { CompactButton } from "./widgets";

type Action = (appid: string) => Promise<GameMaintenanceState>;

const fail = (title: TranslationKey, error: unknown) => toaster.toast({ title: t(title), body: String(error) });

// Matches Steam's storage sizes: binary multiples labelled KB, MB and GB in every language.
const UNITS = ["KB", "MB", "GB", "TB"];

function formatSize(bytes: number) {
  let value = bytes / 1024;
  let unit = 0;
  // Compared after rounding, so 1023.999 KB reads "1 MB" rather than "1,024 KB".
  while (Math.round(value * 100) >= 1024 * 100 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${new Intl.NumberFormat(getCurrentLocale(), { maximumFractionDigits: 2 }).format(value)} ${UNITS[unit]}`;
}

export function GameMaintenanceButton({ game }: { game: GameRef }) {
  const item = (state: GameMaintenanceState, labelKey: TranslationKey, descriptionKey: TranslationKey, size: number, action: Action) => {
    const label = t(labelKey);
    return <MenuItem disabled={state.busy || !size} onClick={() => showArmadaModal(<ArmadaConfirmModal
      title={label}
      description={t(descriptionKey, { game: game.name })}
      confirmText={label}
      cancelText={t("common.cancel")}
      closeBeforeConfirm
      onConfirm={() => {
        // The backend refuses if the game started after the menu opened.
        action(game.appid)
          .then((after) => { if (after.busy) toaster.toast({ title: t("gameMaintenance.error"), body: t("gameMaintenance.running") }); })
          .catch((error) => fail("gameMaintenance.error", error));
      }}
    />)}>
      {t("gameMaintenance.size", { action: label, size: formatSize(size) })}
    </MenuItem>;
  };
  const openMenu = async (event: MouseEvent) => {
    const target = event.currentTarget ?? window;
    let state: GameMaintenanceState;
    try {
      state = await getGameMaintenance(game.appid);
    } catch (error) {
      fail("gameMaintenance.loadError", error);
      return;
    }
    showContextMenu(<Menu label={state.busy ? t("gameMaintenance.running") : ""} cancelText={t("common.cancel")}>
      {item(state, "gameMaintenance.clearShaderCache", "gameMaintenance.clearShaderCacheDescription", state.shaderCache, clearShaderCache)}
      {item(state, "gameMaintenance.clearFexCache", "gameMaintenance.clearFexCacheDescription", state.fexCache, clearFexCache)}
      {item(state, "gameMaintenance.deletePrefix", "gameMaintenance.deletePrefixDescription", state.prefix, deleteGamePrefix)}
    </Menu>, target);
  };

  return <CompactButton aria-label={t("gameMaintenance.menu")} onOKActionDescription={t("gameMaintenance.menu")} onClick={(event) => { void openMenu(event); }}>
    {moreIcon}
  </CompactButton>;
}
