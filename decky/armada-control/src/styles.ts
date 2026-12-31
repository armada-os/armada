import { classMap, gamepadSliderClasses } from "@decky/ui";
import { theme } from "./theme";
import { visualStyles } from "./components/visualStyles";
import { tabNavigationStyles } from "./components/TabNavigation.styles";
import { disabledButtonStyles } from "./components/buttonStyles";

// Steam has several section styles, so one class module may not match the rendered section.
const sectionStyles = classMap
  .filter((classes) => classes.PanelSection && classes.PanelSectionTitle)
  .map((classes) => `
      .armada-control-tab-content .${classes.PanelSection} {
        margin-block-end: 0;
      }
      .armada-control-tab-content .${classes.PanelSection} ~ .${classes.PanelSection}:has(> .${classes.PanelSectionTitle}) {
        border-block-start: ${theme.separatorWidth} solid ${theme.separator};
        padding-block-start: ${theme.spaceLarge};
      }
      .armada-control-tab-content .${classes.PanelSectionTitle}:has(+ .armada-section-description, + * .armada-section-description) {
        padding-block-end: 0;
      }
  `).join("");

const descriptionStyles = classMap
  .filter((classes) => classes.FieldDescription)
  .map((classes) => `
      .armada-control-tabs .${classes.FieldDescription},
      .armada-control-dialog .${classes.FieldDescription} {
        color: ${theme.supportingText};
      }
      .armada-control-tabs .armada-notice .${classes.FieldDescription} {
        margin-block-start: 0;
      }
      .armada-control-tabs .armada-note-error .${classes.FieldDescription},
      .armada-control-dialog .armada-note-error .${classes.FieldDescription} {
        color: ${theme.error};
      }
  `).join("");

const nativeSelector = (key: string) => {
  const names = [...new Set(classMap
    .filter((classes) => key !== "PanelSection" || classes.PanelSectionTitle)
    .map((classes) => classes[key]).filter(Boolean))];
  return names.length ? `:is(${names.map((name) => `.${name}`).join(", ")})` : ":not(*)";
};
const nativeSection = nativeSelector("PanelSection");

export const styles = `
      .armada-section-divider { border-block-start: ${theme.separatorWidth} solid ${theme.separator}; padding-block-start: ${theme.spaceLarge}; }
      .armada-notice-text .armada-icon { display: inline-block; vertical-align: text-bottom; margin-inline-end: ${theme.spaceMedium}; }
      .armada-section-title-with-action { display: flex; align-items: center; justify-content: space-between; gap: ${theme.spaceMedium}; }
      .armada-section-title-with-action > .armada-compact-button.DialogButton { flex: none; width: auto; min-width: 0; display: flex; padding: 4px; margin-block: -4px; }
      .armada-section-title-with-action > .armada-compact-button.DialogButton:not(.gpfocus, :hover, :active) { background: transparent; color: inherit; }
      .armada-game-list { display: flex; flex-direction: column; gap: ${theme.spaceMedium}; margin-block-start: ${theme.spaceMedium}; }
      :is(.armada-control-tabs, .armada-control-dialog) .armada-game-list .armada-game-list-button { display: flex; width: 100%; box-sizing: border-box; justify-content: flex-start; align-items: center; text-align: start; padding: ${theme.spaceMedium} ${theme.spaceLarge}; }
      .armada-game-picker-body { margin-block-start: ${theme.spaceLarge}; }
      .armada-control-dialog-position.armada-game-picker-position.Panel { padding-block: ${theme.spaceSmall}; }
      .armada-control-dialog.armada-game-picker { max-block-size: 100%; }
      .armada-game-picker-list { margin-block-start: ${theme.spaceLarge}; max-block-size: var(--armada-picker-list-height, calc(11em + 16 * ${theme.spaceMedium})); overflow-y: auto; }
      .armada-game-label { display: flex; align-items: center; gap: ${theme.spaceMedium}; width: 100%; min-width: 0; }
      .armada-game-name { flex: 1; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .armada-game-label > .armada-label-badge { margin-inline-start: ${theme.spaceMedium}; }
      .armada-game-heading {
        margin-block: 0 ${theme.spaceMedium};
        font-size: var(--armada-game-heading-size, 1.125rem);
        font-weight: 600;
      }
      .armada-game-heading .armada-game-icon { inline-size: 2lh; block-size: 2lh; }
      .armada-game-heading .armada-game-name {
        max-inline-size: 100%;
        display: -webkit-box;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        white-space: normal;
        overflow-wrap: anywhere;
      }
      .armada-game-icon { width: 2em; height: 2em; flex: none; background: ${theme.subtle}; }
      .armada-game-icon img { display: block; width: 100%; height: 100%; object-fit: contain; }

      ${disabledButtonStyles}
      .armada-loading-state {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: ${theme.spaceMedium};
        min-block-size: var(--armada-panel-available-height, 100%);
        min-inline-size: 0;
      }
      .armada-loading-state[data-compact] {
        flex-direction: row;
        min-block-size: 0;
        padding-block: ${theme.spaceMedium};
      }
      .armada-loading-state[data-compact] .armada-loading-spinner {
        inline-size: ${theme.loadingIndicatorCompactSize};
        block-size: ${theme.loadingIndicatorCompactSize};
      }
      .armada-loading-spinner {
        inline-size: ${theme.loadingIndicatorSize};
        block-size: ${theme.loadingIndicatorSize};
        flex: none;
      }
      .armada-loading-state .armada-supporting-text {
        text-align: center;
      }
      .armada-control-tabs {
        box-sizing: border-box;
        margin-block-start: calc(0px - var(--armada-native-content-padding, 0px));
        width: 100%;
        max-width: 100%;
        min-width: 0;
        min-height: 0;
        display: flex;
        flex-direction: column;
      }
      ${tabNavigationStyles}
      .armada-tab-panels {
        min-width: 0;
        padding-block-start: ${theme.spaceLarge};
      }
      .armada-tab-panels:has(> .armada-control-tab-content > ${nativeSection}:first-child .armada-notice),
      .armada-tab-panels:has(> .armada-control-tab-content > .armada-game-settings-scope > ${nativeSection}:first-child .armada-notice),
      .armada-tab-panels:has(> .armada-control-tab-content > .armada-game-settings-scope > .armada-game-editor-start:first-child) {
        padding-block-start: 0;
      }
      ${sectionStyles}
      ${descriptionStyles}
      .armada-slider-label {
        display: flex;
        flex: 1;
        min-inline-size: 0;
        align-items: baseline;
        justify-content: space-between;
        gap: ${theme.spaceMedium};
      }
      .armada-slider-value {
        flex: none;
        min-inline-size: ${theme.sliderValueWidth};
        text-align: end;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      .armada-control-tabs .armada-section-description.armada-supporting-text {
        padding-block-start: 0;
      }
      .armada-control-tabs .armada-control-tab-content {
        padding-block-end: ${theme.spaceMedium};
      }
      .armada-icon { display: block; width: 1.125em; height: 1.125em; flex: none; }
      .armada-truncated-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: start; }
      .armada-label-with-badge {
        display: flex;
        align-items: center;
        gap: ${theme.spaceMedium};
        inline-size: 100%;
        min-inline-size: 0;
      }
      .armada-label-with-badge[data-inline] { display: inline-flex; inline-size: auto; max-inline-size: 100%; vertical-align: middle; }
      .armada-label-with-badge-text {
        flex: 1;
        min-inline-size: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .armada-label-badge {
        flex: 0 1 auto;
        min-inline-size: 0;
        max-inline-size: 100%;
        padding: calc(${theme.spaceSmall} / 2) ${theme.spaceSmall};
        border: 1px solid currentColor;
        border-radius: ${theme.radius};
        font-size: ${theme.textCaption};
        font-weight: 600;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .armada-control-tabs .armada-rgb-hue .${gamepadSliderClasses.SliderTrack} {
        --left-track-color: transparent;
        --colored-toggles-main-color: transparent;
        background: linear-gradient(90deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);
      }
      .armada-control-tabs .armada-rgb-saturation .${gamepadSliderClasses.SliderTrack} {
        --left-track-color: transparent;
        --colored-toggles-main-color: transparent;
        background: linear-gradient(90deg, rgba(255, 255, 255, 0), rgba(255, 255, 255, 1));
        box-shadow: inset 0 0 0 1px ${theme.border};
      }
      :is(.armada-control-tabs, .armada-control-dialog) .armada-subheader {
        text-transform: uppercase;
        font-size: ${theme.textSubheading};
        font-weight: 600;
        letter-spacing: .03em;
        opacity: 0.7;
        margin: 0;
        padding: ${theme.spaceMedium} 0 ${theme.spaceSmall};
      }
      :is(.armada-control-tabs, .armada-control-dialog) .armada-note-error {
        color: ${theme.error};
        opacity: 1;
      }
      .afc-scope .afc-error {
        box-sizing: border-box;
        width: 100%;
        padding: ${theme.spaceMedium} ${theme.spaceLarge};
        font-size: ${theme.textSmall};
        line-height: 1.4;
        color: ${theme.error};
      }
      .afc-scope .afc-modal-error {
        box-sizing: border-box;
        width: 100%;
        padding: 0 0 ${theme.spaceMedium};
        font-size: ${theme.textSmall};
        line-height: 1.4;
        color: ${theme.error};
      }
      .armada-control-dialog { max-block-size: ${theme.dialogMaxHeight}; }
      .armada-control-dialog.armada-fan-dialog { block-size: ${theme.dialogMaxHeight}; }
      .armada-control-dialog .DialogContent_InnerWidth { min-block-size: 0; }
      /* Match Steam's dialog rule specificity on the body. */
      .armada-control-dialog .armada-control-dialog-body { min-block-size: 0; overflow-y: auto; }
      .armada-control-dialog :is(.armada-control-dialog-body, .armada-game-picker-list) {
        scrollbar-width: thin;
        scrollbar-color: ${theme.muted} transparent;
      }
      .armada-remapping-alert {
        display: flex;
        flex: none;
        align-items: center;
        gap: ${theme.spaceMedium};
        padding: ${theme.spaceSmall} ${theme.spaceMedium};
        margin-block-end: ${theme.spaceLarge};
        border-radius: ${theme.radius};
        background: ${theme.warningSurface};
        color: ${theme.warning};
        font-size: ${theme.textSubheading};
      }
      .armada-remapping-alert > svg {
        flex: none;
        width: ${theme.textDisplay};
        height: ${theme.textDisplay};
      }
      .armada-control-dialog-scroll {
        display: contents;
      }
      .armada-control-dialog-footer {
        box-sizing: border-box;
        width: 100%;
        min-width: 0;
        display: flex;
        flex-direction: row;
        flex-wrap: wrap;
        gap: ${theme.spaceMedium};
      }
      .armada-control-dialog-footer > * {
        box-sizing: border-box;
        flex: 1 1 max-content;
        max-width: 100%;
        width: auto;
        margin: 0;
      }
      .afc-scope .afc-curve-section { margin-block-start: 0; }
      .afc-scope .afc-curve-section .afc-curve-heading {
        margin-block-start: ${theme.spaceMedium};
        padding-block-start: ${theme.spaceSmall};
      }
      .afc-scope .afc-graph-focusable[aria-disabled="true"] {
        opacity: ${theme.disabledOpacity};
        cursor: not-allowed;
      }
      .afc-scope .afc-graph-focusable {
        display: block;
        container-type: inline-size;
        padding-block-end: ${theme.spaceSmall};
        inline-size: 100%;
        max-inline-size: ${theme.graphWidth};
        margin-inline: auto;
        box-sizing: border-box;
        border-radius: ${theme.radius};
        border: 2px solid transparent;
      }
      .afc-scope .afc-graph-focusable.afc-graph-focused {
        border-color: ${theme.accent};
        box-shadow: 0 0 0 2px ${theme.accent};
      }
      .afc-scope .afc-graph-focusable.afc-graph-editing.afc-graph-focused {
        border-color: ${theme.warning};
        box-shadow: 0 0 0 2px ${theme.warning};
      }
      .afc-scope .afc-points-drawer {
        display: grid;
        gap: ${theme.spaceMedium};
        margin-block: ${theme.spaceSmall};
        padding: ${theme.spaceMedium};
        border-inline-start: 2px solid ${theme.accent};
      }
      .afc-scope .afc-point-row {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr)) auto;
        align-items: end;
        gap: ${theme.spaceMedium};
        padding: ${theme.spaceMedium};
        background: ${theme.subtle};
        border-radius: ${theme.radius};
        overflow-wrap: anywhere;
      }
      .afc-scope .afc-collapse {
        animation: armada-reveal ${theme.motion} ease;
      }
      @keyframes armada-reveal { from { opacity: 0; } to { opacity: 1; } }
      .afc-scope .afc-controller-hint[aria-hidden="true"] { visibility: hidden; }
      .afc-scope .afc-controller-hint {
        box-sizing: border-box;
        width: 100%;
        padding-block: ${theme.spaceSmall};
        padding-inline: ${theme.spaceMedium};
        font-size: ${theme.textCaption};
        line-height: 1.4;
        color: ${theme.warning};
      }
      ${visualStyles}
    `;
