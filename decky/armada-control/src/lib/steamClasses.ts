import { gamepadDialogClasses, quickAccessControlsClasses } from "@decky/ui";

// Steam can give one name several classes, or drop a whole class module.
const classSelector = (names?: string) => names ? `.${names.trim().split(/\s+/).join(".")}` : ":not(*)";

export const steamSelectors = {
  field: classSelector(gamepadDialogClasses?.Field),
  fieldDescription: classSelector(gamepadDialogClasses?.FieldDescription),
  panelSection: classSelector(quickAccessControlsClasses?.PanelSection),
  panelSectionTitle: classSelector(quickAccessControlsClasses?.PanelSectionTitle),
  // Steam's literal class name, absent from its class modules.
  sliderTrack: ".SliderTrack",
};
