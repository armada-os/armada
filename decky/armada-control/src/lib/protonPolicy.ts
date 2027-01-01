export interface CompatTool {
  id: string;
  label: string;
}

const LEGACY_WINDOWS_COMPAT_TOOL = "proton-cachyos-11.0-arm64";

// Games move only when the image changes its first choice, never because a tool came or went.
export function factoryDefaultTransition(
  explicitTool: string | undefined,
  stateLoaded: boolean,
  previousTool: string,
  defaults: string[],
  tools: CompatTool[],
): { oldTool: string; newTool: string } | "wait" | null {
  const nextTool = defaults[0];
  if (explicitTool || !stateLoaded || !nextTool) return null;
  if (previousTool === nextTool) return null;
  if (!tools.some((tool) => tool.id === nextTool)) return "wait";
  return {
    oldTool: previousTool || LEGACY_WINDOWS_COMPAT_TOOL,
    newTool: nextTool,
  };
}

export function defaultWindowsCompatTool(
  tools: CompatTool[],
  defaults: string[],
): string {
  const available = new Set(tools.map((tool) => tool.id));
  return defaults.find((tool) => available.has(tool)) || "";
}
