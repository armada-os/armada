import { useState, type CSSProperties } from "react";
import { theme } from "../theme";
import type { EmulatorEntry, EmulatorMetadata } from "./types";

const getPrimaryPathType = (emulator: EmulatorMetadata): string | null => {
  const paths = emulator.paths;
  if (!paths) return null;

  const entries = Object.entries(paths);
  const primary = entries.find(([, pathConfig]) => Boolean(pathConfig?.primary));
  if (primary) return primary[0];

  if (entries.length === 1) return entries[0][0];
  return null;
};

const getPathTypeBadgeStyle = (pathType: string): CSSProperties => {
  const normalized = pathType.toLowerCase();

  if (normalized === "flatpak") {
    return {
      ["--badge-border" as string]: "rgba(0, 137, 255, 0.6)",
      ["--badge-text" as string]: "#d7eeff",
      ["--badge-bg" as string]: "rgba(0, 100, 210, 0.45)",
    };
  }

  if (normalized === "appimage") {
    return {
      ["--badge-border" as string]: "rgba(80, 200, 120, 0.62)",
      ["--badge-text" as string]: "#defce7",
      ["--badge-bg" as string]: "rgba(40, 130, 70, 0.42)",
    };
  }

  if (normalized === "portable") {
    return {
      ["--badge-border" as string]: "rgba(255, 149, 0, 0.7)",
      ["--badge-text" as string]: "#fff1dc",
      ["--badge-bg" as string]: "rgba(184, 96, 0, 0.45)",
    };
  }

  if (normalized === "all") {
    return {
      ["--badge-border" as string]: "rgba(160, 174, 192, 0.58)",
      ["--badge-text" as string]: "#e6ecf5",
      ["--badge-bg" as string]: "rgba(74, 85, 104, 0.42)",
    };
  }

  if (normalized === "native" || normalized === "native_x64") {
    return {
      ["--badge-border" as string]: "rgba(235, 87, 87, 0.6)",
      ["--badge-text" as string]: "#ffe3e3",
      ["--badge-bg" as string]: "rgba(155, 45, 45, 0.42)",
    };
  }

  return {
    ["--badge-border" as string]: "rgba(126, 184, 228, 0.45)",
    ["--badge-text" as string]: "#b9dcf6",
    ["--badge-bg" as string]: "rgba(25, 54, 78, 0.45)",
  };
};

export function EmulatorIcon({ emulator, size = 28 }: { emulator: EmulatorMetadata; size?: number }) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size };
  if (emulator.icon && !failed) {
    return <img className="armada-emulation-icon" style={style} src={emulator.icon} alt="" loading="lazy" onError={() => setFailed(true)} />;
  }
  return <div className="armada-emulation-icon armada-emulation-icon-fallback" style={style}>{emulator.name.slice(0, 1)}</div>;
}

export function PathTypeBadge({ emulator }: { emulator: EmulatorEntry }) {
  const pathType = emulator.installType ?? getPrimaryPathType(emulator);
  return pathType ? (
    <span className="armada-emulation-badge" style={getPathTypeBadgeStyle(pathType)}>
      {pathType}
    </span>
  ) : null;
}

export const emulatorStyles = `
  .armada-emulation-icon {
    border-radius: 6px;
    flex: none;
    object-fit: contain;
  }
  .armada-emulation-icon-fallback {
    background: var(--armada-emulation-icon-fallback-bg, transparent);
    color: ${theme.supportingText};
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
    font-size: 14px;
    text-transform: uppercase;
  }
  .armada-emulation-badge {
    flex: none;
    margin-left: auto;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--badge-border, rgba(126, 184, 228, 0.45));
    color: var(--badge-text, #b9dcf6);
    background: var(--badge-bg, transparent);
    font-size: 10px;
    line-height: 1.2;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    white-space: nowrap;
  }
`;
