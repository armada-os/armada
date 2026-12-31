import { FileSelectionType, openFilePicker } from "@decky/api";
import { ButtonItem, PanelSectionRow } from "@decky/ui";
import * as backend from "../backend";
import { t } from "../i18n";
import { addIcon } from "../icons";
import { errorText } from "../lib/errors";
import { addToSteam } from "../lib/shortcuts";

// Steam's own "Add a Non-Steam Game" browse button does nothing on the ARM
// client (ValveSoftware/steam-for-linux#9447).
export function AddNonSteamGameRow({ home, toast }: { home?: string; toast: (title: string, body?: string) => void }) {
  const add = () => {
    openFilePicker(FileSelectionType.FILE, home || "/var/home/armada", true, true)
      .then((result) => {
        const path = result.realpath || result.path;
        if (!path) return;
        backend.prepareShortcut(path)
          .then((launch) => addToSteam(launch).then(() => toast(launch.name, t("notifications.addedToSteam"))))
          .catch((error) => toast(t("notifications.couldNotAdd"), errorText(error)));
      })
      .catch(() => {});
  };

  return (
    <PanelSectionRow>
      <ButtonItem layout="below" onClick={add}>
        <div className="armada-store-row">
          {addIcon}
          <div className="armada-store-row-text">
            <div className="armada-store-row-name">{t("actions.addNonSteamGame")}</div>
          </div>
        </div>
      </ButtonItem>
    </PanelSectionRow>
  );
}
