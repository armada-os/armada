export type HdrMode = "game" | "auto" | "off";

export function hdrSelection(value: unknown, autoSupported: boolean): HdrMode {
  if (value === "off") return "off";
  return value === "auto" && autoSupported ? "auto" : "game";
}

export function hdrModes(autoSupported: boolean): HdrMode[] {
  return autoSupported ? ["game", "auto", "off"] : ["game", "off"];
}
