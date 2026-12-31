import { fanChartLayout } from "./lib/fanChartLayout";

const color = (name: string, fallback: string, native?: string) =>
  `var(--armada-theme-${name}, ${native ? `var(--${native}, ${fallback})` : fallback})`;

const warning = color("warning", "#ffd166", "gpColor-Yellow");
const surface = "var(--armada-theme-surface, var(--armada-native-surface, var(--gpBackground-DarkSofter, #0d141c)))";

export const theme = {
  accent: color("accent", "#5cc8ff", "gpColor-Blue"),
  warning,
  warningSurface: color("warning-surface", `color-mix(in srgb, ${warning} 14%, ${surface})`),
  success: color("success", "#59bf40", "gpColor-Green"),
  error: color("error", "#ff6b6b", "gpColor-Red"),
  surface,
  subtle: color("subtle", "rgba(255,255,255,.055)"),
  border: color("border", "rgba(255,255,255,.34)"),
  separator: color("separator", "rgba(255,255,255,.1)"),
  separatorWidth: "var(--armada-separator-width, 2px)",
  grid: color("grid", "rgba(255,255,255,.08)"),
  text: color("text", "#fff", "gpColor-White"),
  supportingText: color("supporting-text", "#969696"),
  muted: color("muted", "rgba(255,255,255,.55)"),
  disabledText: color("disabled-text", "#7a838d"),
  disabledSurface: color("disabled-surface", "#1b2027"),
  disabledSelectedSurface: color("disabled-selected-surface", "#2b323b"),
  disabledOpacity: "var(--armada-disabled-opacity, .55)",
  spaceSmall: "var(--armada-space-small, .25rem)",
  spaceMedium: "var(--armada-space-medium, .5rem)",
  spaceLarge: "var(--armada-space-large, 1rem)",
  textDisplay: "var(--armada-text-display, 1.5rem)",
  textSmall: "var(--armada-text-small, .75rem)",
  textSubheading: "var(--armada-text-subheading, .875rem)",
  textCaption: "var(--armada-text-caption, .6875rem)",
  tabText: "var(--armada-tab-text-size, .9375rem)",
  radius: "var(--armada-radius, .25rem)",
  motion: "var(--armada-motion-duration, 200ms)",
  motionFast: "var(--armada-motion-fast-duration, 90ms)",
  tabHintSize: "var(--armada-tab-hint-size, 1.5rem)",
  loadingIndicatorCompactSize: "var(--armada-loading-indicator-compact-size, 1.25em)",
  sliderValueWidth: "var(--armada-slider-value-width, 4ch)",
  loadingIndicatorSize: "var(--armada-loading-indicator-size, 48px)",
  stickSize: "var(--armada-calibration-stick-size, 8.25em)",
  markerSize: "var(--armada-calibration-marker-size, 1.125em)",
  markerGutter: "var(--armada-calibration-marker-gutter, 1.5em)",
  dialogMaxHeight: "var(--armada-dialog-max-height, calc(100vh - 7rem))",
  graphMinHeight: "var(--armada-graph-min-height, 8rem)",
  graphLabelSize: `var(--armada-graph-label-size, ${fanChartLayout.labelSize}px)`,
  graphWidth: "var(--armada-graph-max-width, 100%)",
};
