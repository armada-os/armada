import { gamepadDialogClasses } from "@decky/ui";

// Colours for what Steam's own classes do not draw. Each can be overridden
// with its --armada-theme-* variable, and falls back to Steam's palette.
const color = (name: string, fallback: string, native?: string) =>
  `var(--armada-theme-${name}, ${native ? `var(--${native}, ${fallback})` : fallback})`;

export const theme = {
  accent: color("accent", "#1a9fff", "color-blue-8"),
  success: color("success", "#59bf40", "color-grass-10"),
  warning: color("warning", "#ffc53d", "color-amber-9"),
  error: color("error", "#d94126", "color-red-9"),
  danger: color("danger", "#b3261e", "color-red-8"),
  errorText: color("error-text", "#ffc4c4"),
  track: color("track", "rgba(255, 255, 255, 0.15)"),
  separator: color("separator", "rgba(255, 255, 255, 0.1)"),
  muted: color("muted", "rgba(255, 255, 255, 0.35)"),
  storageBios: color("storage-bios", "#c98500"),
  storageData: color("storage-data", "#3987e5"),
  storageRoms: color("storage-roms", "#199e70"),
  supportingText: color("supporting-text", "#c7d5e0"),
};

// A tinted fill from one of the colours above.
export const tint = (value: string, percent: number) => `color-mix(in srgb, ${value} ${percent}%, transparent)`;

// Steam's settings row surface, so CSS Loader themes that restyle rows restyle
// these too. Background is missing from decky-ui's class types.
const classes = gamepadDialogClasses as Record<string, string>;
export const panelClass = [classes.Field, classes.Background, classes.HighlightOnFocus].filter(Boolean).join(" ");

// Steam gives a fixed-width row's control 250px but caps its column at half the
// row, so on a narrow page the control spills past the row: there it takes half.
export const fixedControlStyles = (scope: string) =>
  classes.ChildrenWidthFixed && classes.FieldRightColumn && classes.FieldChildrenInner ? `
  ${scope} .${classes.ChildrenWidthFixed} .${classes.FieldRightColumn} {
    min-width: min(var(--gamepad-field-control-min-width, 250px), 50%);
  }
  ${scope} .${classes.ChildrenWidthFixed} .${classes.FieldRightColumn} .${classes.FieldChildrenInner} {
    min-width: 0;
  }
` : "";
