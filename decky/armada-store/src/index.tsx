import { definePlugin } from "@decky/api";
import { Content } from "./Content";
import { restoreCompatToolLabels, stopWatchingCompatTools } from "./armada-apps/lib/compatTools";

// The labels must be back before the panel is first opened.
void restoreCompatToolLabels();

export default definePlugin(() => ({
  name: "Armada Store",
  content: <Content />,
  onDismount: stopWatchingCompatTools,
  icon: (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M17.5 13v6" />
      <path d="m15 16.5 2.5 2.5 2.5-2.5" />
    </svg>
  ),
}));
