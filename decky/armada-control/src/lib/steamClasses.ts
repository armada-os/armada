import { gamepadDialogClasses } from "@decky/ui";

// Steam can give one name several classes, and classMap misses some modules.
export const classSelector = (names?: string) => names ? `.${names.trim().split(/\s+/).join(".")}` : ":not(*)";
export const fieldSelector = classSelector(gamepadDialogClasses.Field);
