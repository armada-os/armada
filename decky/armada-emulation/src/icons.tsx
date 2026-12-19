import type { ReactNode } from "react";

function Icon({ path, size = 18, viewBox = "0 0 24 24" }: { path: ReactNode; size?: number; viewBox?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: "block" }}
    >
      {path}
    </svg>
  );
}

export const tabIcons = {
  Apps: (
    <Icon
      path={
        <>
          <rect x="3" y="3" width="7" height="7" rx="1" />
          <rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" />
          <path d="M17.5 14v7" />
          <path d="M14 17.5h7" />
        </>
      }
    />
  ),
  Settings: (
    <Icon
      path={
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.86l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21a2 2 0 1 1-4 0v-.08A1.7 1.7 0 0 0 9.4 19.4a1.7 1.7 0 0 0-1.86.34l-.06.06A2 2 0 1 1 4.65 16.8l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H2.8a2 2 0 1 1 0-4h.08A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.86l-.06-.06A2 2 0 1 1 7.03 4.25l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V2.8a2 2 0 1 1 4 0v.08A1.7 1.7 0 0 0 14.6 4.6a1.7 1.7 0 0 0 1.86-.34l.06-.06A2 2 0 1 1 19.35 7.2l-.06.06A1.7 1.7 0 0 0 19.4 9a1.7 1.7 0 0 0 .6 1c.31.31.72.48 1.1.4h.08a2 2 0 1 1 0 4h-.08A1.7 1.7 0 0 0 19.4 15Z" />
        </>
      }
    />
  ),
  Files: (
    <Icon
      path={
        <>
          <path d="M6 3h7l5 5v13H6z" />
          <path d="M13 3v5h5" />
          <path d="M9 13h6" />
          <path d="M9 17h6" />
        </>
      }
    />
  ),
  Setup: (
    <Icon
      path={
        <>
          <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h13A2.5 2.5 0 0 1 21 7.5v9A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5z" />
          <path d="M8 9h8" />
          <path d="M8 13h8" />
          <path d="M8 17h5" />
        </>
      }
    />
  ),
};
