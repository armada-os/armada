export interface CompatTool {
  id: string;
  label: string;
}

const LEGACY_WINDOWS_COMPAT_TOOL = "proton-cachyos-11.0-arm64";

// Moves games from the default Armada last pinned to the one now in effect, e.g. after a tool is removed or returns.
export function appliedDefaultTransition(
  explicitTool: string | undefined,
  stateLoaded: boolean,
  record: { protonDefault: string; appliedTool?: string },
  effectiveTool: string,
): { oldTool: string; newTool: string } | null {
  if (!stateLoaded || !effectiveTool) return null;
  const previous = record.appliedTool || explicitTool || record.protonDefault || LEGACY_WINDOWS_COMPAT_TOOL;
  return previous === effectiveTool ? null : { oldTool: previous, newTool: effectiveTool };
}

export function defaultWindowsCompatTool(
  tools: CompatTool[],
  defaults: string[],
): string {
  const available = new Set(tools.map((tool) => tool.id));
  return defaults.find((tool) => available.has(tool)) || "";
}
