import { useState, type CSSProperties } from "react";
import { theme } from "../theme";
import type { EmulatorEntry, EmulatorMetadata } from "./types";

const badge = (border: string, text: string, background: string) =>
  ({ "--badge-border": border, "--badge-text": text, "--badge-bg": background }) as CSSProperties;

const BADGE_STYLES: Record<string, CSSProperties> = {
  flatpak: badge("rgba(0, 137, 255, 0.6)", "#d7eeff", "rgba(0, 100, 210, 0.45)"),
  appimage: badge("rgba(80, 200, 120, 0.62)", "#defce7", "rgba(40, 130, 70, 0.42)"),
  portable: badge("rgba(255, 149, 0, 0.7)", "#fff1dc", "rgba(184, 96, 0, 0.45)"),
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
  const type = emulator.installType;
  return type ? <span className="armada-emulation-badge" style={BADGE_STYLES[type]}>{type}</span> : null;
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
    background: var(--badge-bg, rgba(25, 54, 78, 0.45));
    font-size: 10px;
    line-height: 1.2;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    white-space: nowrap;
  }
`;
