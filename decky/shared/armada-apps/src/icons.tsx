import type { ReactNode } from "react";

function Icon({ path }: { path: ReactNode }) {
  return (
    <svg
      style={{ display: "block" }}
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {path}
    </svg>
  );
}

function StateIcon({ path }: { path: ReactNode }) {
  return (
    <svg
      style={{ display: "block" }}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {path}
    </svg>
  );
}

export const searchIcon = <Icon path={<><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>} />;

export const stateIcons: Record<string, ReactNode> = {
  installed: <StateIcon path={<path d="M20 6 9 17l-5-5" />} />,
  update: (
    <StateIcon
      path={
        <>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" x2="12" y1="15" y2="3" />
        </>
      }
    />
  ),
  // "pin" icon from Lucide (https://lucide.dev), ISC License.
  pinned: (
    <StateIcon
      path={
        <>
          <path d="M12 17v5" />
          <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
        </>
      }
    />
  ),
  error: (
    <StateIcon
      path={
        <>
          <circle cx="12" cy="12" r="10" />
          <line x1="12" x2="12" y1="8" y2="12" />
          <line x1="12" x2="12.01" y1="16" y2="16" />
        </>
      }
    />
  ),
};

// Panel controls; catalog sections bring their own icons.
export const addIcon = (
  <Icon
    path={
      <>
        <path d="M5 12h14" />
        <path d="M12 5v14" />
      </>
    }
  />
);

export const updatesIcon = (
  <Icon
    path={
      <>
        <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
        <path d="M3 21v-5h5" />
        <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
        <path d="M21 3v5h-5" />
      </>
    }
  />
);

export const backIcon = <Icon path={<><path d="m12 19-7-7 7-7" /><path d="M19 12H5" /></>} />;

export const cancelIcon = <Icon path={<><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>} />;
